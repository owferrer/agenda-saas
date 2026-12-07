-- =====================================================================
-- 005_funcoes_por_empresa.sql — funções públicas, do painel e internas passam a saber a empresa
--
-- NÃO APLICADO. Rode depois da 004_rls_por_empresa.sql, só em projeto de TESTE.
-- Pode rodar de novo: CREATE OR REPLACE nas funções e DROP FUNCTION IF EXISTS nas assinaturas antigas.
-- Revisado à mão (não há Postgres onde foi escrito): ver "Sem validação em banco" no LEIA-ME.
--
-- Regras seguidas em todas as funções deste arquivo:
--   a) Função pública (anon) recebe o SLUG, nunca empresa_id. O slug vira empresa_id dentro da função
--      (empresa_id_do_slug, 004). Slug inexistente: lista vazia, null, erro de sessão ou
--      { "error": "EMPRESA_NOT_FOUND" }.
--      Função do painel (register_client) recebe empresa_id e confere is_empresa_admin(empresa_id).
--      Funções internas recebem empresa_id e NÃO são executáveis por anon nem authenticated.
--   b) O token da cliente carrega a empresa: client_issue_token grava empresa_id em client_sessions.
--      client_appointments, client_book e client_cancel só aceitam o token na empresa do slug
--      (token de A no endereço de B = INVALID_SESSION) e só leem/gravam dados dessa empresa.
--   c) "on conflict (phone)" virou "on conflict (empresa_id, phone)" (clients_empresa_phone_key, 003).
--   d) app_settings e empresa_config são lidos sempre com filtro de empresa_id.
--   e) Mensagens gravadas por book_appointment e cancel_my_appointment levam empresa_id.
--      (Gatilhos e enqueue_automations: 006_mensagens_por_empresa.sql.)
--   Linhas antigas, com empresa_id nulo (antes do backfill), não são vistas por nenhuma função daqui.
--
-- Assinaturas (antiga -> nova). As antigas são apagadas: nenhuma função global fica para trás.
--   Públicas (anon e authenticated), por slug:
--     empresa_publica()                          -> empresa_publica(p_slug)
--     busy_slots(p_day)                          -> busy_slots(p_slug, p_day)
--     busy_slots_range(p_from, p_to)             -> busy_slots_range(p_slug, p_from, p_to)
--     day_overrides_between(p_from, p_to)        -> day_overrides_between(p_slug, p_from, p_to)
--     day_slot_hours_between(p_from, p_to)       -> day_slot_hours_between(p_slug, p_from, p_to)
--     slot_hours()                               -> slot_hours(p_slug)
--     client_login(p_telefone)                   -> client_login(p_slug, p_telefone)
--     client_register(p_nome, p_telefone)        -> client_register(p_slug, p_nome, p_telefone)
--     client_appointments(p_token)               -> client_appointments(p_slug, p_token)
--     client_book(p_token, p_service, p_starts, p_extras)
--                                                -> client_book(p_slug, p_token, p_service, p_starts, p_extras)
--     client_cancel(p_token, p_appointment)      -> client_cancel(p_slug, p_token, p_appointment)
--     client_logout(p_token)                     sem mudança (apaga só a sessão do próprio token)
--   Painel (authenticated, confere is_empresa_admin):
--     register_client(p_name, p_phone)           -> register_client(p_empresa, p_name, p_phone)
--   Internas (sem EXECUTE para anon/authenticated):
--     empresa_nome()                             -> empresa_nome(p_empresa)        (a antiga sai na 006)
--     empresa_whatsapp_avisos()                  -> empresa_whatsapp_avisos(p_empresa) (idem)
--     msg_assinatura()                           -> msg_assinatura(p_empresa)      (idem)
--     book_appointment(p_client, ...)            -> book_appointment(p_empresa, p_client, ...)
--     cancel_my_appointment(p_client, p_appt)    -> cancel_my_appointment(p_empresa, p_client, p_appt)
--     client_from_token(p_token)                 -> client_from_token(p_empresa, p_token)
--     client_issue_token(p_client)               -> client_issue_token(p_empresa, p_client)
--     my_appointments(p_client)                  apagada (sem uso desde a migration-12)
--   Novas, internas e SECURITY INVOKER: app_setting_da_empresa(p_empresa, p_key) e
--     slot_hours_da_empresa(p_empresa).
--
-- Contrato com o front (branch feat/front-multiempresa): nomes de parâmetros iguais aos que o
-- src/lib/api.js de lá envia pelo PostgREST (p_slug, p_token, p_empresa, ...).
--
-- QUEBRA: o front atual da main (chama as funções sem p_slug) e o sender atual (empresa_publica()
-- sem slug, só no modo teste). Ver LEIA-ME.
-- =====================================================================
begin;

-- ---------- 0. Pré-requisitos --------------------------------------------------------
do $$
begin
  if to_regprocedure('public.empresa_id_do_slug(text)') is null
     or to_regprocedure('public.is_empresa_admin(uuid)') is null then
    raise exception 'Aplique a 001 e a 004_rls_por_empresa.sql antes da 005_funcoes_por_empresa.sql';
  end if;
  if not exists (select 1 from pg_constraint where conname = 'clients_empresa_phone_key')
     or not exists (select 1 from pg_constraint where conname = 'app_settings_empresa_key_key')
     or not exists (select 1 from pg_constraint where conname = 'empresa_config_empresa_key') then
    raise exception 'Aplique a 003_unicidade_por_empresa.sql antes da 005_funcoes_por_empresa.sql';
  end if;
  if to_regprocedure('public.normalize_br_phone(text)') is null
     or to_regprocedure('public.hash_token(text)') is null
     or to_regprocedure('public.request_ip()') is null
     or to_regprocedure('public.rate_limit_hit(text, integer, interval)') is null
     or to_regprocedure('public.msg_greeting(text)') is null
     or to_regclass('public.empresa_config') is null then
    raise exception 'Base atual incompleta (migration-12 e migration-13): aplique a base antes da 005';
  end if;
end $$;

-- ---------- 1. Assinaturas antigas (globais) ------------------------------------------
-- Apagadas antes de criar as novas: nenhuma versão sem empresa continua executável pela API.
drop function if exists public.empresa_publica();
drop function if exists public.busy_slots(date);
drop function if exists public.busy_slots_range(date, date);
drop function if exists public.day_overrides_between(date, date);
drop function if exists public.day_slot_hours_between(date, date);
drop function if exists public.slot_hours();
drop function if exists public.register_client(text, text);
drop function if exists public.book_appointment(uuid, uuid, timestamptz);
drop function if exists public.book_appointment(uuid, uuid, timestamptz, uuid[]);
drop function if exists public.cancel_my_appointment(uuid, uuid);
drop function if exists public.my_appointments(uuid);
drop function if exists public.client_from_token(text);
drop function if exists public.client_issue_token(uuid);
drop function if exists public.client_login(text);
drop function if exists public.client_register(text, text);
drop function if exists public.client_appointments(text);
drop function if exists public.client_book(text, uuid, timestamptz, uuid[]);
drop function if exists public.client_cancel(text, uuid);
-- client_login(text, text) da migration-12 (p_name, p_phone) tem a mesma assinatura da nova
-- (p_slug, p_telefone): só é apagada se for a antiga (a migration-13 já a removia).
do $$
begin
  if exists (select 1 from pg_proc p
             where p.oid = to_regprocedure('public.client_login(text, text)')::oid
               and p.proargnames is distinct from array['p_slug', 'p_telefone']) then
    drop function public.client_login(text, text);
  end if;
end $$;

-- ---------- 2. Internas: configuração da empresa ---------------------------------------
-- Valor de uma chave de app_settings DA EMPRESA (null se não existir). Unicidade (empresa_id, key), 003.
-- SECURITY INVOKER: só é chamada de dentro das funções SECURITY DEFINER deste pacote.
create or replace function public.app_setting_da_empresa(p_empresa uuid, p_key text) returns text
language sql stable set search_path = public as $$
  select s.value from public.app_settings s
  where s.empresa_id = p_empresa and s.key = p_key
$$;

-- Horários padrão da empresa (app_settings 'slot_hours'); sem valor gravado, o padrão de sempre.
create or replace function public.slot_hours_da_empresa(p_empresa uuid) returns text[]
language sql stable set search_path = public as $$
  select coalesce(string_to_array(public.app_setting_da_empresa(p_empresa, 'slot_hours'), ','),
                  array['9-11', '11-13', '13-15', '15-17', '17-19'])
$$;

-- Nome da empresa (nunca vazio): empresa_config.nome; sem ele (ou com o valor de fábrica), empresas.nome.
create or replace function public.empresa_nome(p_empresa uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select nullif(nullif(btrim(cfg.nome), ''), 'Sua Empresa')
       from public.empresa_config cfg where cfg.empresa_id = p_empresa),
    (select nullif(btrim(e.nome), '') from public.empresas e where e.id = p_empresa),
    'Sua Empresa')
$$;

-- Número que recebe os avisos da empresa (novo agendamento, cancelamento). null se vazio ou inválido.
create or replace function public.empresa_whatsapp_avisos(p_empresa uuid) returns text
language sql stable security definer set search_path = public as $$
  select public.normalize_br_phone(
    (select cfg.whatsapp from public.empresa_config cfg where cfg.empresa_id = p_empresa))
$$;

-- Assinatura no fim das mensagens para a cliente
create or replace function public.msg_assinatura(p_empresa uuid) returns text
language sql stable security definer set search_path = public as $$
  select E'\n\n— ' || public.empresa_nome(p_empresa)
$$;

-- ---------- 3. Leituras públicas por slug ----------------------------------------------
-- Dados públicos da empresa do slug. Slug inexistente: null (o front mostra "Empresa não encontrada").
-- Campos de marca (cores, logo, Pix, Instagram) ainda não existem em empresa_config: o front usa os do
-- arquivo de configuração quando o campo não vem (etapa E do plano).
create or replace function public.empresa_publica(p_slug text) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'slug',                 e.slug,
    'nome',                 public.empresa_nome(e.id),
    'whatsapp',             coalesce(public.normalize_br_phone(cfg.whatsapp),
                                     nullif(regexp_replace(coalesce(cfg.whatsapp, ''), '\D', '', 'g'), '')),
    'endereco',             nullif(btrim(cfg.endereco), ''),
    'mensagem_boas_vindas', nullif(btrim(cfg.mensagem_boas_vindas), ''))
  from public.empresas e
  left join public.empresa_config cfg on cfg.empresa_id = e.id
  where e.id = public.empresa_id_do_slug(p_slug)
$$;

-- Horários ocupados de um dia, só da empresa do slug (só datas, sem dados pessoais)
create or replace function public.busy_slots(p_slug text, p_day date)
returns table (starts_at timestamptz, ends_at timestamptz)
language sql stable security definer set search_path = public as $$
  select a.starts_at, a.ends_at from public.appointments a
  where a.empresa_id = public.empresa_id_do_slug(p_slug)
    and a.status = 'confirmed'
    and a.starts_at >= (p_day::text || ' 00:00 America/Sao_Paulo')::timestamptz
    and a.starts_at <  (p_day::text || ' 00:00 America/Sao_Paulo')::timestamptz + interval '1 day'
$$;

create or replace function public.busy_slots_range(p_slug text, p_from date, p_to date)
returns table (starts_at timestamptz, ends_at timestamptz)
language sql stable security definer set search_path = public as $$
  select a.starts_at, a.ends_at from public.appointments a
  where a.empresa_id = public.empresa_id_do_slug(p_slug)
    and a.status = 'confirmed'
    and a.starts_at >= (p_from::text || ' 00:00 America/Sao_Paulo')::timestamptz
    and a.starts_at <  (p_to::text   || ' 00:00 America/Sao_Paulo')::timestamptz + interval '1 day'
$$;

-- Dias abertos/fechados fora do padrão, só da empresa do slug
create or replace function public.day_overrides_between(p_slug text, p_from date, p_to date)
returns table (day date, open boolean)
language sql stable security definer set search_path = public as $$
  select d.day, d.open from public.day_overrides d
  where d.empresa_id = public.empresa_id_do_slug(p_slug)
    and d.day between p_from and p_to
$$;

-- Horários de dias específicos, só da empresa do slug
create or replace function public.day_slot_hours_between(p_slug text, p_from date, p_to date)
returns table (day date, slots text[])
language sql stable security definer set search_path = public as $$
  select d.day, d.slots from public.day_slot_hours d
  where d.empresa_id = public.empresa_id_do_slug(p_slug)
    and d.day between p_from and p_to
$$;

-- Horários padrão da empresa do slug. Slug inexistente: null.
create or replace function public.slot_hours(p_slug text) returns text[]
language sql stable security definer set search_path = public as $$
  select public.slot_hours_da_empresa(e.id) from public.empresas e
  where e.id = public.empresa_id_do_slug(p_slug)
$$;

-- ---------- 4. Agendar e cancelar (internas; chamadas por client_book / client_cancel) ----------
-- Regra igual à da migration-13, agora presa à empresa: cliente, serviço, extras, dias, horários e
-- aviso, tudo da empresa p_empresa. Conflito de horário (só dentro da empresa, no_overlap da 003)
-- continua dando erro 23P01 (SLOT_TAKEN no app).
create or replace function public.book_appointment(p_empresa uuid, p_client uuid, p_service uuid,
                                                   p_starts timestamptz, p_extras uuid[] default '{}')
returns public.appointments language plpgsql security definer set search_path = public as $$
declare
  local_ts timestamp := p_starts at time zone 'America/Sao_Paulo';
  v_extras uuid[]    := coalesce(p_extras, '{}');
  s public.services; a public.appointments; c public.clients; ov boolean;
  salon text; hrs text[]; w text; ex jsonb;
begin
  if p_empresa is null then raise exception 'INVALID_EMPRESA'; end if;
  select * into c from public.clients cl where cl.id = p_client and cl.empresa_id = p_empresa;
  if not found then raise exception 'INVALID_CLIENT'; end if;

  select d.open into ov from public.day_overrides d where d.empresa_id = p_empresa and d.day = local_ts::date;
  if coalesce(ov, extract(dow from local_ts) <> 1) is not true then raise exception 'CLOSED_DAY'; end if;
  select d.slots into hrs from public.day_slot_hours d where d.empresa_id = p_empresa and d.day = local_ts::date;
  select x into w from unnest(coalesce(hrs, public.slot_hours_da_empresa(p_empresa))) x
    where split_part(x, '-', 1)::int = extract(hour from local_ts)::int limit 1;
  if w is null or extract(minute from local_ts) <> 0 then raise exception 'INVALID_SLOT'; end if;
  if p_starts <= now() then raise exception 'PAST_SLOT'; end if;

  select * into s from public.services sv
  where sv.id = p_service and sv.empresa_id = p_empresa and sv.active and sv.bookable;
  if not found then raise exception 'INVALID_SERVICE'; end if;
  -- serviços a mais do carrinho: só da mesma empresa; viram extras com o valor mínimo, na ordem escolhida
  select coalesce(jsonb_agg(jsonb_build_object('name', x.name, 'price', x.price_min)
                            order by array_position(v_extras, x.id)), '[]'::jsonb)
    into ex from public.services x
    where x.empresa_id = p_empresa and x.id = any(v_extras) and x.id <> s.id and x.active and x.bookable;
  if jsonb_array_length(ex) <> (select count(distinct v) from unnest(v_extras) v where v <> s.id) then
    raise exception 'INVALID_SERVICE';
  end if;

  insert into public.appointments (empresa_id, client_id, service_id, service_name, price_min, extras, starts_at, ends_at)
  values (p_empresa, c.id, s.id, s.name, s.price_min, ex, p_starts,
          p_starts + (split_part(w, '-', 2)::int - split_part(w, '-', 1)::int) * interval '1 hour')
  returning * into a;   -- conflito => erro 23P01 (SLOT_TAKEN no app)

  salon := public.empresa_whatsapp_avisos(p_empresa);
  if salon is not null then
    insert into public.message_outbox (empresa_id, to_phone, kind, dedup_key, body)
    values (p_empresa, salon, 'new_booking_salon', 'ns:' || a.id,
      format('✅ Novo agendamento: %s (%s) marcou %s em %s.', c.name, c.phone,
             a.service_name || coalesce((select ' + ' || string_agg(e->>'name', ' + ') from jsonb_array_elements(a.extras) e), ''),
             to_char(a.starts_at at time zone 'America/Sao_Paulo', 'DD/MM "às" HH24:MI')))
    on conflict do nothing;
  end if;
  return a;
end $$;

-- Cliente cancela: só agendamento dela, da empresa p_empresa, ainda não iniciado. Avisa a empresa e a cliente.
create or replace function public.cancel_my_appointment(p_empresa uuid, p_client uuid, p_appointment uuid)
returns public.appointments language plpgsql security definer set search_path = public as $$
declare a public.appointments; c public.clients; when_txt text; salon text; url text;
begin
  update public.appointments set status = 'cancelled'
  where id = p_appointment and empresa_id = p_empresa and client_id = p_client
    and status = 'confirmed' and starts_at > now()
  returning * into a;
  if not found then raise exception 'CANNOT_CANCEL'; end if;

  select * into c from public.clients cl where cl.id = a.client_id and cl.empresa_id = p_empresa;
  when_txt := to_char(a.starts_at at time zone 'America/Sao_Paulo', 'DD/MM "às" HH24:MI');
  salon    := public.empresa_whatsapp_avisos(p_empresa);
  url      := public.app_setting_da_empresa(p_empresa, 'app_url');

  if salon is not null then
    insert into public.message_outbox (empresa_id, to_phone, kind, dedup_key, body)
    values (p_empresa, salon, 'cancel_salon', 'cs:' || a.id,
      format('❌ Cancelamento: %s (%s) cancelou %s de %s.', c.name, c.phone, a.service_name, when_txt))
    on conflict do nothing;
  end if;

  insert into public.message_outbox (empresa_id, client_id, kind, dedup_key, body)
  values (p_empresa, c.id, 'cancel_client', 'cc:' || a.id,
    format(E'%s Prontinho, seu horário de %s no dia %s foi cancelado. Quando quiser remarcar, é só acessar o app: %s%s',
           public.msg_greeting(c.name), a.service_name, when_txt, url, public.msg_assinatura(p_empresa)))
  on conflict do nothing;
  return a;
end $$;

-- ---------- 5. Painel: cadastro de cliente pela administradora da empresa ----------------
-- Recebe empresa_id (o painel sabe a empresa) e confere que quem chama administra essa empresa.
-- Telefone já cadastrado NA MESMA empresa: atualiza o nome. Em outra empresa: é outro cadastro.
create or replace function public.register_client(p_empresa uuid, p_name text, p_phone text)
returns public.clients language plpgsql security definer set search_path = public as $$
declare d text := public.normalize_br_phone(p_phone); c public.clients;
begin
  if not public.is_empresa_admin(p_empresa) then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if d is null then raise exception 'INVALID_PHONE'; end if;
  if length(btrim(coalesce(p_name, ''))) < 2 then raise exception 'INVALID_NAME'; end if;
  insert into public.clients (empresa_id, name, phone) values (p_empresa, btrim(p_name), d)
  on conflict (empresa_id, phone) do update set name = excluded.name
  returning * into c;
  return c;
end $$;

-- ---------- 6. Sessão da cliente (token com empresa) --------------------------------------
-- id da cliente dona do token, só se o token foi emitido para a empresa p_empresa (null se não existe,
-- venceu, é de outra empresa ou a cliente não é mais dessa empresa).
create or replace function public.client_from_token(p_empresa uuid, p_token text) returns uuid
language sql stable security definer set search_path = public as $$
  select s.client_id
  from public.client_sessions s
  join public.clients c on c.id = s.client_id and c.empresa_id = s.empresa_id
  where p_empresa is not null
    and s.empresa_id = p_empresa
    and length(coalesce(p_token, '')) >= 32
    and s.token_hash = public.hash_token(p_token)
    and s.expires_at > now()
$$;

-- Gera o token de sessão da cliente NA empresa (no banco fica só o hash SHA-256; validade: 180 dias).
create or replace function public.client_issue_token(p_empresa uuid, p_client uuid) returns text
language plpgsql security definer set search_path = public as $$
declare tok text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
begin
  if not exists (select 1 from public.clients cl where cl.id = p_client and cl.empresa_id = p_empresa) then
    raise exception 'INVALID_CLIENT';
  end if;
  insert into public.client_sessions (token_hash, client_id, empresa_id)
  values (public.hash_token(tok), p_client, p_empresa);
  if random() < 0.02 then delete from public.client_sessions where expires_at < now(); end if;
  return tok;
end $$;

-- ---------- 7. Login e cadastro públicos da cliente (por slug) -----------------------------
-- Devolve { token, cliente: { id, name, phone, created_at }, is_new: false } ou { error: CODIGO }.
-- Códigos (JSON, sem raise, para a tentativa contar no limite): EMPRESA_NOT_FOUND, INVALID_PHONE,
-- CLIENT_NOT_FOUND. Excesso de tentativas: erro RATE_LIMITED (exceção).
-- Limites: por IP continua global (30/h, vale para todas as empresas); por telefone passa a ser por
-- empresa (o balde leva o empresa_id): o mesmo telefone em duas empresas não divide o limite.
create or replace function public.client_login(p_slug text, p_telefone text) returns json
language plpgsql security definer set search_path = public as $$
declare
  emp uuid := public.empresa_id_do_slug(p_slug);
  d   text := public.normalize_br_phone(p_telefone);
  ip  text := public.request_ip();
  c   public.clients;
begin
  if ip is not null then perform public.rate_limit_hit('login:ip:' || ip, 30, interval '1 hour'); end if;
  if emp is null then return json_build_object('error', 'EMPRESA_NOT_FOUND'); end if;
  if d is null then return json_build_object('error', 'INVALID_PHONE'); end if;

  perform public.rate_limit_hit('login:phone15:' || emp || ':' || d, 6, interval '15 minutes');
  perform public.rate_limit_hit('login:phone24:' || emp || ':' || d, 30, interval '1 day');

  select * into c from public.clients cl where cl.empresa_id = emp and cl.phone = d;
  if not found then return json_build_object('error', 'CLIENT_NOT_FOUND'); end if;

  return json_build_object(
    'token',   public.client_issue_token(emp, c.id),
    'cliente', json_build_object('id', c.id, 'name', c.name, 'phone', c.phone, 'created_at', c.created_at),
    'is_new',  false);
end $$;

-- Cadastro público de cliente nova NA empresa do slug. Não troca o nome de quem já existe e não envia
-- boas-vindas (o gatilho trg_welcome só dispara para a administradora da empresa, 006).
-- Devolve { token, cliente, is_new: true } ou { error: CODIGO }.
-- Códigos (JSON): EMPRESA_NOT_FOUND, INVALID_NAME, INVALID_PHONE, PHONE_EXISTS. Excesso: RATE_LIMITED.
create or replace function public.client_register(p_slug text, p_nome text, p_telefone text) returns json
language plpgsql security definer set search_path = public as $$
declare
  emp uuid := public.empresa_id_do_slug(p_slug);
  nm  text := btrim(regexp_replace(coalesce(p_nome, ''), '\s+', ' ', 'g'));
  d   text := public.normalize_br_phone(p_telefone);
  ip  text := public.request_ip();
  c   public.clients;
begin
  -- mesmo balde do login (30/h por IP) e no máximo 10 cadastros por hora por IP (globais)
  if ip is not null then
    perform public.rate_limit_hit('login:ip:' || ip, 30, interval '1 hour');
    perform public.rate_limit_hit('register:ip:' || ip, 10, interval '1 hour');
  end if;
  if emp is null then return json_build_object('error', 'EMPRESA_NOT_FOUND'); end if;
  if length(nm) < 2 or length(nm) > 80 then return json_build_object('error', 'INVALID_NAME'); end if;
  if d is null then return json_build_object('error', 'INVALID_PHONE'); end if;

  perform public.rate_limit_hit('login:phone15:' || emp || ':' || d, 6, interval '15 minutes');
  perform public.rate_limit_hit('login:phone24:' || emp || ':' || d, 30, interval '1 day');

  insert into public.clients (empresa_id, name, phone) values (emp, nm, d)
  on conflict (empresa_id, phone) do nothing
  returning * into c;
  if c.id is null then return json_build_object('error', 'PHONE_EXISTS'); end if;   -- já cadastrada: client_login

  return json_build_object(
    'token',   public.client_issue_token(emp, c.id),
    'cliente', json_build_object('id', c.id, 'name', c.name, 'phone', c.phone, 'created_at', c.created_at),
    'is_new',  true);
end $$;

-- ---------- 8. Ações da cliente com o token (por slug) --------------------------------------
-- Em todas: empresa = a do slug; o token precisa ser dessa empresa (senão INVALID_SESSION).
create or replace function public.client_appointments(p_slug text, p_token text) returns setof public.appointments
language plpgsql stable security definer set search_path = public as $$
declare
  emp uuid := public.empresa_id_do_slug(p_slug);
  cid uuid := public.client_from_token(emp, p_token);
begin
  if cid is null then raise exception 'INVALID_SESSION'; end if;
  return query
    select * from public.appointments ap
    where ap.empresa_id = emp and ap.client_id = cid
    order by ap.starts_at desc;
end $$;

-- Agenda pela regra de book_appointment, na empresa do token. Limites: 5 por hora por cliente e
-- 15 por hora por IP (global).
create or replace function public.client_book(p_slug text, p_token text, p_service uuid, p_starts timestamptz,
                                              p_extras uuid[] default '{}')
returns public.appointments language plpgsql security definer set search_path = public as $$
declare
  emp uuid := public.empresa_id_do_slug(p_slug);
  cid uuid := public.client_from_token(emp, p_token);
  ip  text := public.request_ip();
begin
  if cid is null then raise exception 'INVALID_SESSION'; end if;
  perform public.rate_limit_hit('book:client:' || cid, 5, interval '1 hour');
  if ip is not null then perform public.rate_limit_hit('book:ip:' || ip, 15, interval '1 hour'); end if;
  return public.book_appointment(emp, cid, p_service, p_starts, coalesce(p_extras, '{}'));
end $$;

-- Cancela pela regra de cancel_my_appointment, só agendamento da empresa do token
create or replace function public.client_cancel(p_slug text, p_token text, p_appointment uuid)
returns public.appointments language plpgsql security definer set search_path = public as $$
declare
  emp uuid := public.empresa_id_do_slug(p_slug);
  cid uuid := public.client_from_token(emp, p_token);
begin
  if cid is null then raise exception 'INVALID_SESSION'; end if;
  return public.cancel_my_appointment(emp, cid, p_appointment);
end $$;

-- ---------- 9. Permissões ------------------------------------------------------------
-- O Supabase dá EXECUTE em função nova para anon/authenticated por padrão: as internas precisam do revoke.
-- Internas (recebem empresa_id): nunca pela API
revoke execute on function public.app_setting_da_empresa(uuid, text)                       from public, anon, authenticated;
revoke execute on function public.slot_hours_da_empresa(uuid)                              from public, anon, authenticated;
revoke execute on function public.empresa_nome(uuid)                                       from public, anon, authenticated;
revoke execute on function public.empresa_whatsapp_avisos(uuid)                            from public, anon, authenticated;
revoke execute on function public.msg_assinatura(uuid)                                     from public, anon, authenticated;
revoke execute on function public.book_appointment(uuid, uuid, uuid, timestamptz, uuid[])  from public, anon, authenticated;
revoke execute on function public.cancel_my_appointment(uuid, uuid, uuid)                  from public, anon, authenticated;
revoke execute on function public.client_from_token(uuid, text)                            from public, anon, authenticated;
revoke execute on function public.client_issue_token(uuid, uuid)                           from public, anon, authenticated;

-- Painel: só authenticated (a função confere is_empresa_admin)
revoke execute on function public.register_client(uuid, text, text) from public, anon;
grant  execute on function public.register_client(uuid, text, text) to authenticated;

-- Públicas por slug
revoke execute on function public.empresa_publica(text)                                   from public;
revoke execute on function public.busy_slots(text, date)                                  from public;
revoke execute on function public.busy_slots_range(text, date, date)                      from public;
revoke execute on function public.day_overrides_between(text, date, date)                 from public;
revoke execute on function public.day_slot_hours_between(text, date, date)                from public;
revoke execute on function public.slot_hours(text)                                        from public;
revoke execute on function public.client_login(text, text)                                from public;
revoke execute on function public.client_register(text, text, text)                       from public;
revoke execute on function public.client_appointments(text, text)                         from public;
revoke execute on function public.client_book(text, text, uuid, timestamptz, uuid[])      from public;
revoke execute on function public.client_cancel(text, text, uuid)                         from public;
grant  execute on function public.empresa_publica(text)                                   to anon, authenticated, service_role;
grant  execute on function public.busy_slots(text, date)                                  to anon, authenticated;
grant  execute on function public.busy_slots_range(text, date, date)                      to anon, authenticated;
grant  execute on function public.day_overrides_between(text, date, date)                 to anon, authenticated;
grant  execute on function public.day_slot_hours_between(text, date, date)                to anon, authenticated;
grant  execute on function public.slot_hours(text)                                        to anon, authenticated;
grant  execute on function public.client_login(text, text)                                to anon, authenticated;
grant  execute on function public.client_register(text, text, text)                       to anon, authenticated;
grant  execute on function public.client_appointments(text, text)                         to anon, authenticated;
grant  execute on function public.client_book(text, text, uuid, timestamptz, uuid[])      to anon, authenticated;
grant  execute on function public.client_cancel(text, text, uuid)                         to anon, authenticated;
-- client_logout(text) e rate_limit_hit(text, int, interval) não mudam (permissões da migration-12).

commit;

notify pgrst, 'reload schema';

-- ---------- Conferência (opcional; não altera nada) ----------------------------------
-- Funções com p_empresa que anon consegue executar. Esperado: nenhuma linha.
-- select p.oid::regprocedure from pg_proc p
-- where p.pronamespace = 'public'::regnamespace and p.prosecdef
--   and has_function_privilege('anon', p.oid, 'execute') and 'p_empresa' = any (coalesce(p.proargnames, '{}'));
