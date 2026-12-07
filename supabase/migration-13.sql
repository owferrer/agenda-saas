-- =====================================================================
-- Migração 13: agenda genérica (qualquer empresa) + login da cliente só pelo telefone
--
-- ORDEM DE APLICAÇÃO: rode no SQL Editor DEPOIS da migration-12.sql (que depende das 02 a 11).
-- Esta migração usa o que a 12 criou: normalize_br_phone, rate_limit_hit, request_ip, hash_token,
-- client_sessions e o gatilho trg_welcome. Se a 12 não estiver aplicada, ela para logo no começo
-- com uma mensagem clara e não altera nada. Pode rodar de novo sem problema.
--
-- O que muda:
--   1. Tabela empresa_config (uma linha só, id = 1): nome, whatsapp, endereco, mensagem_boas_vindas.
--        - RLS ligado. Escrita e leitura direta só para a administradora (is_admin()).
--        - Leitura pública pela função empresa_publica() (devolve só nome, whatsapp, endereco e
--          mensagem_boas_vindas; nada de admin).
--        - whatsapp = número público da empresa E o número que recebe os avisos de novo agendamento
--          e de cancelamento. Substitui a chave app_settings 'salon_phone' (gravada pela migração 02
--          com o número do salão original), que deixa de ser lida.
--   2. Textos do WhatsApp genéricos: as funções que enfileiram mensagens (boas-vindas, lembretes de
--      24h e 1h, reativação 30/60/90 dias, confirmação, cancelamento e remarcação) não têm mais nome
--      fixo de empresa nem de pessoa. Cada mensagem termina com "— <nome da empresa>", lido de
--      empresa_config. A saudação fica neutra ("Boa tarde, Maria!"), sem adjetivos.
--      Lógica, filtros, horários e deduplicação (dedup_key) continuam iguais às migrações 10, 11 e 12.
--   3. Campanhas (mensagem em massa, inseridas pelo painel direto em message_outbox): o texto pode
--      usar {empresa}, trocado pelo nome da empresa ao entrar na fila (gatilho trg_outbox_empresa).
--   4. Login da cliente simplificado:
--        - client_login(p_telefone text): só o telefone. Cliente existente recebe { token, cliente }.
--          Telefone não cadastrado: { "error": "CLIENT_NOT_FOUND" }. A versão antiga
--          client_login(p_name, p_phone) é removida.
--        - client_register(p_nome text, p_telefone text): cadastro público de cliente nova, devolve
--          { token, cliente }. A register_client (só administradora, migração 12) não muda.
--        - Continuam: validação do telefone (Brasil), limites de tentativas por IP e por telefone,
--          token aleatório com hash SHA-256 no banco e validade de 180 dias.
--
-- ATENÇÃO: publique junto com o front novo (client_login com p_telefone e client_register).
--          O front antigo chama client_login(p_name, p_phone), que deixa de existir: a cliente não
--          consegue entrar até o front novo ir ao ar.
-- Depois de rodar, preencha a empresa (exemplo, como administradora ou no SQL Editor):
--   update empresa_config set nome = 'Nome da Empresa', whatsapp = '5511999999999',
--          endereco = 'Rua Exemplo, 123', mensagem_boas_vindas = null where id = 1;
-- =====================================================================
begin;

-- ---------- 0. Pré-requisito: migração 12 aplicada ---------------------------------
do $$
begin
  if to_regclass('public.client_sessions') is null
     or to_regclass('public.rate_limit_hits') is null
     or to_regprocedure('public.normalize_br_phone(text)') is null
     or to_regprocedure('public.rate_limit_hit(text, integer, interval)') is null
     or to_regprocedure('public.request_ip()') is null
     or to_regprocedure('public.hash_token(text)') is null then
    raise exception 'Aplique a migration-12.sql antes da migration-13.sql';
  end if;
end $$;

-- ---------- 1. Configuração da empresa ----------------------------------------------
create table if not exists empresa_config (
  id                   int  primary key default 1 check (id = 1),   -- uma linha só
  nome                 text not null default 'Sua Empresa' check (length(btrim(nome)) between 1 and 120),
  whatsapp             text,   -- DDD + número (ou 55 + DDD + número); recebe os avisos da administradora
  endereco             text,
  mensagem_boas_vindas text    -- opcional; aceita {empresa} e {nome} (primeiro nome da cliente)
);
insert into empresa_config (id) values (1) on conflict (id) do nothing;

alter table empresa_config enable row level security;
drop policy if exists empresa_config_admin on empresa_config;
create policy empresa_config_admin on empresa_config for all to authenticated
  using (is_admin()) with check (is_admin());
-- anon não acessa a tabela; a administradora lê e grava (RLS acima); apagar a linha não é permitido
revoke all on table empresa_config from anon, authenticated;
grant select, insert, update on table empresa_config to authenticated;

-- Nome da empresa (nunca vazio)
create or replace function empresa_nome() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select nullif(btrim(nome), '') from empresa_config where id = 1), 'Sua Empresa')
$$;

-- Número que recebe os avisos (novo agendamento, cancelamento). null se vazio ou inválido: sem aviso.
create or replace function empresa_whatsapp_avisos() returns text
language sql stable security definer set search_path = public as $$
  select normalize_br_phone((select whatsapp from empresa_config where id = 1))
$$;

-- Assinatura no fim das mensagens para a cliente
create or replace function msg_assinatura() returns text
language sql stable security definer set search_path = public as $$
  select E'\n\n— ' || empresa_nome()
$$;

-- Leitura pública (app da cliente, tela de login, sender): só campos não sensíveis
create or replace function empresa_publica() returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'nome',                 empresa_nome(),
    'whatsapp',             coalesce(normalize_br_phone(e.whatsapp),
                                     nullif(regexp_replace(coalesce(e.whatsapp, ''), '\D', '', 'g'), '')),
    'endereco',             nullif(btrim(e.endereco), ''),
    'mensagem_boas_vindas', nullif(btrim(e.mensagem_boas_vindas), ''))
  from (select 1) as um
  left join empresa_config e on e.id = 1
$$;

-- ---------- 2. Saudação neutra ------------------------------------------------------
-- "<Bom dia|Boa tarde|Boa noite>, <primeiro nome>!" pelo horário de Brasília. Sem nome: "Boa tarde!".
create or replace function msg_greeting(p_name text) returns text
language plpgsql stable set search_path = public as $$
declare
  h    int  := extract(hour from now() at time zone 'America/Sao_Paulo')::int;
  nome text := nullif(split_part(btrim(coalesce(p_name, '')), ' ', 1), '');
begin
  return case when h < 12 then 'Bom dia' when h < 18 then 'Boa tarde' else 'Boa noite' end
         || coalesce(', ' || nome, '') || '!';
end $$;

-- ---------- 3. Boas-vindas (só quando a administradora cadastra: gatilho da migração 12) ----
create or replace function enqueue_welcome() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  url      text := (select value from app_settings where key = 'app_url');
  empresa  text := empresa_nome();
  primeiro text := nullif(split_part(btrim(coalesce(new.name, '')), ' ', 1), '');
  abertura text := (select nullif(btrim(mensagem_boas_vindas), '') from empresa_config where id = 1);
begin
  abertura := coalesce(
    replace(replace(abertura, '{empresa}', empresa), '{nome}', coalesce(primeiro, '')),
    'Seja bem-vindo(a)! Que bom ter você com a gente. Pelo nosso app você agenda seus horários de forma rápida, sempre que quiser:');
  insert into message_outbox (client_id, kind, dedup_key, body)
  values (new.id, 'welcome', 'welcome:' || new.id,
    msg_greeting(new.name) || ' ' || abertura
    || coalesce(E'\n\n👉 ' || url, '')
    || E'\n\nPara entrar, é só informar o seu celular. Pelo app você agenda, acompanha e cancela seus horários.'
    || E'\n\nDica: instale o app na tela inicial do celular e acesse com um toque:'
    || E'\n• Android: abra o link no Chrome, toque em ⋮ e depois em "Instalar app".'
    || E'\n• iPhone: abra o link no Safari, toque em Compartilhar e depois em "Adicionar à Tela de Início".'
    || msg_assinatura())
  on conflict do nothing;
  return new;
end $$;

-- ---------- 4. Lembretes e reativação (chamada pelo sender a cada POLL_SEC) ------------
create or replace function enqueue_automations() returns void
language plpgsql security definer set search_path = public as $$
declare
  url text := (select value from app_settings where key = 'app_url');
  ass text := msg_assinatura();
begin
  -- 24h antes
  insert into message_outbox (client_id, kind, dedup_key, body)
  select c.id, 'reminder_24h', 'r24:' || a.id,
    format('%s Passando para lembrar que amanhã, às %s, você tem horário marcado com a gente. Até lá!%s',
           msg_greeting(c.name), to_char(a.starts_at at time zone 'America/Sao_Paulo', 'HH24:MI'), ass)
  from appointments a join clients c on c.id = a.client_id
  where a.status = 'confirmed'
    and a.starts_at >= now() + interval '23 hours 30 minutes'
    and a.starts_at <  now() + interval '24 hours 30 minutes'
  on conflict do nothing;

  -- 1h antes
  insert into message_outbox (client_id, kind, dedup_key, body)
  select c.id, 'reminder_1h', 'r1:' || a.id,
    format('%s Daqui a 1 hora (às %s) é o seu horário. Já estamos preparando tudo para te receber. Até já!%s',
           msg_greeting(c.name), to_char(a.starts_at at time zone 'America/Sao_Paulo', 'HH24:MI'), ass)
  from appointments a join clients c on c.id = a.client_id
  where a.status = 'confirmed'
    and a.starts_at >= now() + interval '45 minutes'
    and a.starts_at <  now() + interval '75 minutes'
  on conflict do nothing;

  -- Reativação: clientes sem agendamento futuro, pelo dia do último atendimento
  -- (%1$s = saudação, %2$s = link do app, %3$s = assinatura)
  insert into message_outbox (client_id, kind, dedup_key, body)
  select l.id,
    case when d < 60 then 'reengage_30' when d < 90 then 'reengage_60' else 'reengage_90' end,
    -- 30 e 60: uma vez por último atendimento; 90+: uma vez a cada bloco de 30 dias
    case when d < 60 then 'e30:' || l.id || ':' || l.last_at::date
         when d < 90 then 'e60:' || l.id || ':' || l.last_at::date
         else 'e90:' || l.id || ':' || (d / 30) end,
    format(case when d < 60 then '%1$s Já faz um mês desde o seu último atendimento e a gente está com saudade! Que tal garantir seu próximo horário? É só acessar: %2$s%3$s'
                when d < 90 then '%1$s Já faz 2 meses desde o seu último atendimento. Escolha seu próximo horário pelo app: %2$s%3$s'
                else '%1$s Que saudade de você! Faz tempo que você não vem nos visitar. Estamos te esperando, é só marcar seu horário: %2$s%3$s' end,
           msg_greeting(l.name), url, ass)
  from (
    select c.id, c.name, max(a.starts_at) as last_at,
           floor(extract(epoch from now() - max(a.starts_at)) / 86400)::int as d
    from clients c join appointments a on a.client_id = c.id and a.status = 'confirmed' and a.starts_at <= now()
    where not exists (select 1 from appointments f where f.client_id = c.id and f.status = 'confirmed' and f.starts_at > now())
    group by c.id, c.name
  ) l
  where d >= 30
  on conflict do nothing;
end $$;

-- ---------- 5. Confirmação do agendamento (lista todos os serviços do carrinho) ---------
create or replace function enqueue_booking_confirmation() returns trigger
language plpgsql security definer set search_path = public as $$
declare c clients;
        url text := (select value from app_settings where key = 'app_url');
        dias text[] := array['domingo','segunda-feira','terça-feira','quarta-feira','quinta-feira','sexta-feira','sábado'];
        loc timestamp := new.starts_at at time zone 'America/Sao_Paulo';
begin
  if new.status <> 'confirmed' then return new; end if;
  select * into c from clients where id = new.client_id;
  insert into message_outbox (client_id, kind, dedup_key, body)
  values (c.id, 'booking_confirmed', 'bc:' || new.id,
    format(E'%s Seu horário está confirmado! ✅\n\nServiço: %s\nData: %s, %s\nHorário: das %s às %s\n\nSe precisar cancelar ou remarcar, é só acessar o app: %s%s',
           msg_greeting(c.name), new.service_name || coalesce((select ' + ' || string_agg(e->>'name', ' + ') from jsonb_array_elements(new.extras) e), ''),
           dias[extract(dow from loc)::int + 1], to_char(loc, 'DD/MM'),
           to_char(loc, 'HH24:MI'), to_char(new.ends_at at time zone 'America/Sao_Paulo', 'HH24:MI'), url,
           msg_assinatura()))
  on conflict do nothing;
  return new;
end $$;

-- ---------- 6. Agendamento: aviso para o WhatsApp da empresa (regra igual à migração 10) ----
-- Só muda de onde vem o número do aviso: empresa_config.whatsapp em vez de app_settings 'salon_phone'.
create or replace function book_appointment(p_client uuid, p_service uuid, p_starts timestamptz, p_extras uuid[] default '{}')
returns appointments language plpgsql security definer set search_path = public as $$
declare local_ts timestamp := p_starts at time zone 'America/Sao_Paulo'; s services; a appointments; ov boolean;
        c clients; salon text := empresa_whatsapp_avisos();
        hrs text[]; w text; ex jsonb;
begin
  select open into ov from day_overrides where day = local_ts::date;
  if coalesce(ov, extract(dow from local_ts) <> 1) is not true then raise exception 'CLOSED_DAY'; end if;
  select d.slots into hrs from day_slot_hours d where d.day = local_ts::date;
  select x into w from unnest(coalesce(hrs, slot_hours())) x
    where split_part(x, '-', 1)::int = extract(hour from local_ts)::int limit 1;
  if w is null or extract(minute from local_ts) <> 0 then raise exception 'INVALID_SLOT'; end if;
  if p_starts <= now() then raise exception 'PAST_SLOT'; end if;
  select * into s from services where id = p_service and active and bookable;
  if not found then raise exception 'INVALID_SERVICE'; end if;
  -- serviços a mais do carrinho: viram extras com o valor mínimo, na ordem em que a cliente escolheu
  select coalesce(jsonb_agg(jsonb_build_object('name', x.name, 'price', x.price_min) order by array_position(p_extras, x.id)), '[]'::jsonb)
    into ex from services x where x.id = any(p_extras) and x.id <> s.id and x.active and x.bookable;
  if jsonb_array_length(ex) <> (select count(distinct v) from unnest(p_extras) v where v <> s.id) then
    raise exception 'INVALID_SERVICE';
  end if;
  insert into appointments (client_id, service_id, service_name, price_min, extras, starts_at, ends_at)
  values (p_client, s.id, s.name, s.price_min, ex, p_starts,
          p_starts + (split_part(w, '-', 2)::int - split_part(w, '-', 1)::int) * interval '1 hour')
  returning * into a;   -- conflito => erro 23P01 (SLOT_TAKEN no app)

  select * into c from clients where id = a.client_id;
  if salon is not null then
    insert into message_outbox (to_phone, kind, dedup_key, body)
    values (salon, 'new_booking_salon', 'ns:' || a.id,
      format('✅ Novo agendamento: %s (%s) marcou %s em %s.', c.name, c.phone, a.service_name || coalesce((select ' + ' || string_agg(e->>'name', ' + ') from jsonb_array_elements(a.extras) e), ''),
             to_char(a.starts_at at time zone 'America/Sao_Paulo', 'DD/MM "às" HH24:MI')))
    on conflict do nothing;
  end if;
  return a;
end $$;

-- ---------- 7. Cliente cancela: avisa a empresa e confirma para a cliente ----------------
create or replace function cancel_my_appointment(p_client uuid, p_appointment uuid)
returns appointments language plpgsql security definer set search_path = public as $$
declare a appointments; c clients; when_txt text;
        salon text := empresa_whatsapp_avisos();
        url text := (select value from app_settings where key = 'app_url');
begin
  update appointments set status = 'cancelled'
  where id = p_appointment and client_id = p_client and status = 'confirmed' and starts_at > now()
  returning * into a;
  if not found then raise exception 'CANNOT_CANCEL'; end if;

  select * into c from clients where id = a.client_id;
  when_txt := to_char(a.starts_at at time zone 'America/Sao_Paulo', 'DD/MM "às" HH24:MI');

  if salon is not null then
    insert into message_outbox (to_phone, kind, dedup_key, body)
    values (salon, 'cancel_salon', 'cs:' || a.id,
      format('❌ Cancelamento: %s (%s) cancelou %s de %s.', c.name, c.phone, a.service_name, when_txt))
    on conflict do nothing;
  end if;

  insert into message_outbox (client_id, kind, dedup_key, body)
  values (c.id, 'cancel_client', 'cc:' || a.id,
    format(E'%s Prontinho, seu horário de %s no dia %s foi cancelado. Quando quiser remarcar, é só acessar o app: %s%s',
           msg_greeting(c.name), a.service_name, when_txt, url, msg_assinatura()))
  on conflict do nothing;
  return a;
end $$;

-- ---------- 8. Administradora cancela ou remarca: avisa a cliente ------------------------
-- (o gatilho trg_admin_change da migração 02 continua apontando para esta função)
create or replace function notify_admin_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare c clients; url text := (select value from app_settings where key = 'app_url');
begin
  if not is_admin() then return new; end if;   -- cancelamento da própria cliente já é tratado em cancel_my_appointment
  select * into c from clients where id = new.client_id;

  if old.status = 'confirmed' and new.status = 'cancelled' then
    insert into message_outbox (client_id, kind, dedup_key, body)
    values (c.id, 'cancel_by_salon', 'cb:' || new.id,
      format(E'%s Precisamos cancelar o seu horário de %s no dia %s. Pedimos desculpas! Para escolher um novo horário, é só acessar o app: %s%s',
             msg_greeting(c.name), new.service_name,
             to_char(old.starts_at at time zone 'America/Sao_Paulo', 'DD/MM "às" HH24:MI'), url, msg_assinatura()))
    on conflict do nothing;
  elsif new.status = 'confirmed' and old.starts_at <> new.starts_at then
    insert into message_outbox (client_id, kind, dedup_key, body)
    values (c.id, 'rescheduled', 'mv:' || new.id || ':' || extract(epoch from new.starts_at)::bigint,
      format('%s Seu horário de %s foi remarcado para o dia %s. Qualquer dúvida, é só chamar por aqui.%s',
             msg_greeting(c.name), new.service_name,
             to_char(new.starts_at at time zone 'America/Sao_Paulo', 'DD/MM "às" HH24:MI'), msg_assinatura()))
    on conflict do nothing;
  end if;
  return new;
end $$;

-- ---------- 9. Campanhas: {empresa} no texto vira o nome da empresa ----------------------
create or replace function outbox_fill_empresa() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if position('{empresa}' in new.body) > 0 then
    new.body := replace(new.body, '{empresa}', empresa_nome());
  end if;
  return new;
end $$;
drop trigger if exists trg_outbox_empresa on message_outbox;
create trigger trg_outbox_empresa before insert on message_outbox
  for each row execute function outbox_fill_empresa();

-- ---------- 10. Login da cliente só pelo telefone ----------------------------------------
-- Gera o token de sessão (no banco fica só o hash SHA-256; validade: default da tabela, 180 dias)
create or replace function client_issue_token(p_client uuid) returns text
language plpgsql security definer set search_path = public as $$
declare tok text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
begin
  insert into client_sessions (token_hash, client_id) values (hash_token(tok), p_client);
  if random() < 0.02 then delete from client_sessions where expires_at < now(); end if;
  return tok;
end $$;

-- Remove a versão antiga (nome + telefone) e recria a nova (o drop da nova permite rodar de novo)
drop function if exists client_login(text, text);
drop function if exists client_login(text);

-- Devolve { token, cliente: { id, name, phone, created_at }, is_new: false } ou { error: CODIGO }.
-- Códigos (JSON, sem raise, para a tentativa contar no limite): INVALID_PHONE, CLIENT_NOT_FOUND.
-- Excesso de tentativas: erro RATE_LIMITED (exceção).
create function client_login(p_telefone text) returns json
language plpgsql security definer set search_path = public as $$
declare
  d  text := normalize_br_phone(p_telefone);
  ip text := request_ip();
  c  clients;
begin
  -- até 30 tentativas por hora por IP
  if ip is not null then perform rate_limit_hit('login:ip:' || ip, 30, interval '1 hour'); end if;
  if d is null then return json_build_object('error', 'INVALID_PHONE'); end if;

  -- até 6 tentativas a cada 15 min e 30 por dia para o mesmo telefone
  perform rate_limit_hit('login:phone15:' || d, 6, interval '15 minutes');
  perform rate_limit_hit('login:phone24:' || d, 30, interval '1 day');

  select * into c from clients where phone = d;
  if not found then return json_build_object('error', 'CLIENT_NOT_FOUND'); end if;

  return json_build_object(
    'token',   client_issue_token(c.id),
    'cliente', json_build_object('id', c.id, 'name', c.name, 'phone', c.phone, 'created_at', c.created_at),
    'is_new',  false);
end $$;

-- Cadastro público de cliente nova. Não troca o nome de quem já existe e não envia boas-vindas
-- (o gatilho trg_welcome só dispara para a administradora, migração 12).
-- Devolve { token, cliente: { id, name, phone, created_at }, is_new: true } ou { error: CODIGO }.
-- Códigos (JSON): INVALID_NAME, INVALID_PHONE, PHONE_EXISTS. Excesso de tentativas: erro RATE_LIMITED.
drop function if exists client_register(text, text);
create function client_register(p_nome text, p_telefone text) returns json
language plpgsql security definer set search_path = public as $$
declare
  nm text := btrim(regexp_replace(coalesce(p_nome, ''), '\s+', ' ', 'g'));
  d  text := normalize_br_phone(p_telefone);
  ip text := request_ip();
  c  clients;
begin
  -- mesmo balde do login (30/h por IP) e no máximo 10 cadastros por hora por IP
  if ip is not null then
    perform rate_limit_hit('login:ip:' || ip, 30, interval '1 hour');
    perform rate_limit_hit('register:ip:' || ip, 10, interval '1 hour');
  end if;
  if length(nm) < 2 or length(nm) > 80 then return json_build_object('error', 'INVALID_NAME'); end if;
  if d is null then return json_build_object('error', 'INVALID_PHONE'); end if;

  perform rate_limit_hit('login:phone15:' || d, 6, interval '15 minutes');
  perform rate_limit_hit('login:phone24:' || d, 30, interval '1 day');

  insert into clients (name, phone) values (nm, d)
  on conflict (phone) do nothing
  returning * into c;
  if c.id is null then return json_build_object('error', 'PHONE_EXISTS'); end if;   -- já cadastrado: use client_login

  return json_build_object(
    'token',   client_issue_token(c.id),
    'cliente', json_build_object('id', c.id, 'name', c.name, 'phone', c.phone, 'created_at', c.created_at),
    'is_new',  true);
end $$;

-- ---------- 11. Permissões ------------------------------------------------------------
-- Internas (só chamadas de dentro das funções acima)
revoke execute on function empresa_nome()                from public, anon, authenticated;
revoke execute on function empresa_whatsapp_avisos()     from public, anon, authenticated;
revoke execute on function msg_assinatura()              from public, anon, authenticated;
revoke execute on function client_issue_token(uuid)      from public, anon, authenticated;
-- (funções de gatilho, como outbox_fill_empresa, não podem ser chamadas pela API)

-- Reafirma o que a migração 12 fechou (create or replace mantém, isto só garante)
revoke execute on function book_appointment(uuid, uuid, timestamptz, uuid[]) from public, anon, authenticated;
revoke execute on function cancel_my_appointment(uuid, uuid)                 from public, anon, authenticated;
revoke execute on function enqueue_automations()                             from public, anon, authenticated;

-- Públicas
revoke execute on function empresa_publica()              from public;
grant  execute on function empresa_publica()              to anon, authenticated, service_role;
revoke execute on function client_login(text)             from public;
grant  execute on function client_login(text)             to anon, authenticated;
revoke execute on function client_register(text, text)    from public;
grant  execute on function client_register(text, text)    to anon, authenticated;

commit;

-- Avisa o PostgREST (API do Supabase) para recarregar as funções
notify pgrst, 'reload schema';

-- Opcional: a chave antiga app_settings 'salon_phone' (número do salão original, gravado pela
-- migração 02) não é mais lida por nenhuma função. Para tirar esse número do banco:
-- delete from app_settings where key = 'salon_phone';

-- ---------- Conferência (opcional, rode depois; não altera nada) ---------------------------
-- 1) Funções e quem pode executar. Esperado: client_login só com "p_telefone text";
--    client_login, client_register e empresa_publica com anon_pode = true;
--    book_appointment, cancel_my_appointment, register_client, enqueue_automations e as internas
--    (empresa_nome, empresa_whatsapp_avisos, msg_assinatura, client_issue_token) com anon_pode = false.
-- select p.proname, pg_get_function_identity_arguments(p.oid) as args,
--        has_function_privilege('anon', p.oid, 'execute') as anon_pode
-- from pg_proc p join pg_namespace n on n.oid = p.pronamespace
-- where n.nspname = 'public'
--   and p.proname in ('client_login','client_register','empresa_publica','empresa_nome',
--                     'empresa_whatsapp_avisos','msg_assinatura','client_issue_token','register_client',
--                     'book_appointment','cancel_my_appointment','enqueue_automations')
-- order by 1, 2;
--
-- 2) Tabela da empresa: RLS ligado e uma linha.
-- select relrowsecurity from pg_class where oid = 'public.empresa_config'::regclass;   -- esperado: true
-- select * from empresa_config;                                                      -- esperado: id = 1
-- select empresa_publica();
--
-- 3) Nenhuma função ainda com o nome da empresa antiga (troque NOME_ANTIGO; esperado: nenhuma linha).
-- select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
-- where n.nspname = 'public' and p.prosrc ilike '%NOME_ANTIGO%';
--
-- 4) Gatilhos de mensagem ativos.
-- select tgname, tgrelid::regclass from pg_trigger
-- where tgname in ('trg_welcome','trg_booking_confirmed','trg_admin_change','trg_outbox_empresa');
