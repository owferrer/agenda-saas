-- =====================================================================
-- 006_mensagens_por_empresa.sql — fila de mensagens (WhatsApp) por empresa
--
-- NÃO APLICADO. Rode depois da 005_funcoes_por_empresa.sql, só em projeto de TESTE.
-- Pode rodar de novo: CREATE OR REPLACE, DROP TRIGGER IF EXISTS e DROP FUNCTION IF EXISTS.
-- Revisado à mão (não há Postgres onde foi escrito): ver "Sem validação em banco" no LEIA-ME.
--
-- O que faz:
--   1. Toda mensagem enfileirada grava empresa_id (a do cliente/agendamento que a gerou), e o texto usa
--      o link (app_settings 'app_url'), o nome e a assinatura DESSA empresa:
--        enqueue_welcome()               [gatilho trg_welcome, clients]
--        enqueue_automations()           [chamada pelo sender; mesma assinatura, sem parâmetro]
--        enqueue_booking_confirmation()  [gatilho trg_booking_confirmed, appointments]
--        notify_admin_change()           [gatilho trg_admin_change, appointments]
--        outbox_fill_empresa()           [gatilho trg_outbox_empresa, message_outbox: {empresa} na campanha]
--   2. Boas-vindas e avisos de cancelamento/remarcação pelo painel: a condição deixa de ser is_admin()
--      (admin de tudo) e passa a ser is_empresa_admin(empresa_id da linha).
--   3. Apaga empresa_nome(), empresa_whatsapp_avisos() e msg_assinatura() sem empresa (as novas, com
--      p_empresa, são da 005).
--   4. Confere que não sobrou função global antiga e que nenhuma função que anon executa recebe empresa_id.
--
-- enqueue_automations() continua sem parâmetro (o sender chama uma vez por ciclo para o banco todo):
-- passa por todas as empresas de uma vez, e cada linha da fila sai com o empresa_id do agendamento.
-- Linhas antigas (empresa_id nulo, antes do backfill) não geram mensagem.
-- Quem ENVIA a fila e por qual número é o sender (branch do WhatsApp, 007): não muda aqui.
-- =====================================================================
begin;

-- ---------- 0. Pré-requisitos --------------------------------------------------------
do $$
begin
  if to_regprocedure('public.msg_assinatura(uuid)') is null
     or to_regprocedure('public.app_setting_da_empresa(uuid, text)') is null
     or to_regprocedure('public.empresa_nome(uuid)') is null then
    raise exception 'Aplique a 005_funcoes_por_empresa.sql antes da 006_mensagens_por_empresa.sql';
  end if;
end $$;

-- ---------- 1. Boas-vindas (só quando a administradora DA EMPRESA cadastra) ---------------
create or replace function public.enqueue_welcome() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  url      text;
  empresa  text;
  primeiro text := nullif(split_part(btrim(coalesce(new.name, '')), ' ', 1), '');
  abertura text;
begin
  if new.empresa_id is null then return new; end if;   -- linha antiga, sem empresa: sem mensagem
  url      := public.app_setting_da_empresa(new.empresa_id, 'app_url');
  empresa  := public.empresa_nome(new.empresa_id);
  abertura := (select nullif(btrim(cfg.mensagem_boas_vindas), '')
                 from public.empresa_config cfg where cfg.empresa_id = new.empresa_id);
  abertura := coalesce(
    replace(replace(abertura, '{empresa}', empresa), '{nome}', coalesce(primeiro, '')),
    'Seja bem-vindo(a)! Que bom ter você com a gente. Pelo nosso app você agenda seus horários de forma rápida, sempre que quiser:');
  insert into public.message_outbox (empresa_id, client_id, kind, dedup_key, body)
  values (new.empresa_id, new.id, 'welcome', 'welcome:' || new.id,
    public.msg_greeting(new.name) || ' ' || abertura
    || coalesce(E'\n\n👉 ' || url, '')
    || E'\n\nPara entrar, é só informar o seu celular. Pelo app você agenda, acompanha e cancela seus horários.'
    || E'\n\nDica: instale o app na tela inicial do celular e acesse com um toque:'
    || E'\n• Android: abra o link no Chrome, toque em ⋮ e depois em "Instalar app".'
    || E'\n• iPhone: abra o link no Safari, toque em Compartilhar e depois em "Adicionar à Tela de Início".'
    || public.msg_assinatura(new.empresa_id))
  on conflict do nothing;
  return new;
end $$;

-- Gatilho: antes is_admin() (qualquer admin); agora só a administradora da empresa da cliente.
-- Cadastro público (client_register, anon) não dispara: auth.uid() nulo.
drop trigger if exists trg_welcome on public.clients;
create trigger trg_welcome after insert on public.clients
  for each row when (public.is_empresa_admin(new.empresa_id)) execute function public.enqueue_welcome();

-- ---------- 2. Lembretes e reativação (sender chama a cada ciclo; todas as empresas) ----------
-- Mesma lógica, janelas e dedup_key da migration-13; agora cada linha leva o empresa_id do agendamento,
-- e o link e a assinatura são os da empresa. Cliente e agendamento precisam ser da mesma empresa.
create or replace function public.enqueue_automations() returns void
language plpgsql security definer set search_path = public as $$
begin
  -- 24h antes
  insert into public.message_outbox (empresa_id, client_id, kind, dedup_key, body)
  select a.empresa_id, c.id, 'reminder_24h', 'r24:' || a.id,
    format('%s Passando para lembrar que amanhã, às %s, você tem horário marcado com a gente. Até lá!%s',
           public.msg_greeting(c.name), to_char(a.starts_at at time zone 'America/Sao_Paulo', 'HH24:MI'),
           public.msg_assinatura(a.empresa_id))
  from public.appointments a
  join public.clients c on c.id = a.client_id and c.empresa_id = a.empresa_id
  where a.empresa_id is not null
    and a.status = 'confirmed'
    and a.starts_at >= now() + interval '23 hours 30 minutes'
    and a.starts_at <  now() + interval '24 hours 30 minutes'
  on conflict do nothing;

  -- 1h antes
  insert into public.message_outbox (empresa_id, client_id, kind, dedup_key, body)
  select a.empresa_id, c.id, 'reminder_1h', 'r1:' || a.id,
    format('%s Daqui a 1 hora (às %s) é o seu horário. Já estamos preparando tudo para te receber. Até já!%s',
           public.msg_greeting(c.name), to_char(a.starts_at at time zone 'America/Sao_Paulo', 'HH24:MI'),
           public.msg_assinatura(a.empresa_id))
  from public.appointments a
  join public.clients c on c.id = a.client_id and c.empresa_id = a.empresa_id
  where a.empresa_id is not null
    and a.status = 'confirmed'
    and a.starts_at >= now() + interval '45 minutes'
    and a.starts_at <  now() + interval '75 minutes'
  on conflict do nothing;

  -- Reativação: clientes sem agendamento futuro, pelo dia do último atendimento
  -- (%1$s = saudação, %2$s = link do app da empresa, %3$s = assinatura da empresa)
  insert into public.message_outbox (empresa_id, client_id, kind, dedup_key, body)
  select l.empresa_id, l.id,
    case when l.d < 60 then 'reengage_30' when l.d < 90 then 'reengage_60' else 'reengage_90' end,
    -- 30 e 60: uma vez por último atendimento; 90+: uma vez a cada bloco de 30 dias
    case when l.d < 60 then 'e30:' || l.id || ':' || l.last_at::date
         when l.d < 90 then 'e60:' || l.id || ':' || l.last_at::date
         else 'e90:' || l.id || ':' || (l.d / 30) end,
    format(case when l.d < 60 then '%1$s Já faz um mês desde o seu último atendimento e a gente está com saudade! Que tal garantir seu próximo horário? É só acessar: %2$s%3$s'
                when l.d < 90 then '%1$s Já faz 2 meses desde o seu último atendimento. Escolha seu próximo horário pelo app: %2$s%3$s'
                else '%1$s Que saudade de você! Faz tempo que você não vem nos visitar. Estamos te esperando, é só marcar seu horário: %2$s%3$s' end,
           public.msg_greeting(l.name), public.app_setting_da_empresa(l.empresa_id, 'app_url'),
           public.msg_assinatura(l.empresa_id))
  from (
    select c.id, c.name, c.empresa_id, max(a.starts_at) as last_at,
           floor(extract(epoch from now() - max(a.starts_at)) / 86400)::int as d
    from public.clients c
    join public.appointments a on a.client_id = c.id and a.empresa_id = c.empresa_id
                              and a.status = 'confirmed' and a.starts_at <= now()
    where c.empresa_id is not null
      and not exists (select 1 from public.appointments f
                      where f.client_id = c.id and f.status = 'confirmed' and f.starts_at > now())
    group by c.id, c.name, c.empresa_id
  ) l
  where l.d >= 30
  on conflict do nothing;
end $$;

-- ---------- 3. Confirmação do agendamento (cliente ou painel) ------------------------------
create or replace function public.enqueue_booking_confirmation() returns trigger
language plpgsql security definer set search_path = public as $$
declare c public.clients;
        url text;
        dias text[] := array['domingo','segunda-feira','terça-feira','quarta-feira','quinta-feira','sexta-feira','sábado'];
        loc timestamp := new.starts_at at time zone 'America/Sao_Paulo';
begin
  if new.status <> 'confirmed' or new.empresa_id is null then return new; end if;
  select * into c from public.clients cl where cl.id = new.client_id and cl.empresa_id = new.empresa_id;
  if not found then return new; end if;
  url := public.app_setting_da_empresa(new.empresa_id, 'app_url');
  insert into public.message_outbox (empresa_id, client_id, kind, dedup_key, body)
  values (new.empresa_id, c.id, 'booking_confirmed', 'bc:' || new.id,
    format(E'%s Seu horário está confirmado! ✅\n\nServiço: %s\nData: %s, %s\nHorário: das %s às %s\n\nSe precisar cancelar ou remarcar, é só acessar o app: %s%s',
           public.msg_greeting(c.name), new.service_name || coalesce((select ' + ' || string_agg(e->>'name', ' + ') from jsonb_array_elements(new.extras) e), ''),
           dias[extract(dow from loc)::int + 1], to_char(loc, 'DD/MM'),
           to_char(loc, 'HH24:MI'), to_char(new.ends_at at time zone 'America/Sao_Paulo', 'HH24:MI'), url,
           public.msg_assinatura(new.empresa_id)))
  on conflict do nothing;
  return new;
end $$;

-- ---------- 4. Administradora da empresa cancela ou remarca: avisa a cliente ---------------
-- (o gatilho trg_admin_change da migration-02 continua apontando para esta função)
create or replace function public.notify_admin_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare c public.clients; url text;
begin
  -- só quando quem alterou administra a empresa do agendamento (cancelamento da própria cliente já é
  -- tratado em cancel_my_appointment)
  if new.empresa_id is null or not public.is_empresa_admin(new.empresa_id) then return new; end if;
  select * into c from public.clients cl where cl.id = new.client_id and cl.empresa_id = new.empresa_id;
  if not found then return new; end if;
  url := public.app_setting_da_empresa(new.empresa_id, 'app_url');

  if old.status = 'confirmed' and new.status = 'cancelled' then
    insert into public.message_outbox (empresa_id, client_id, kind, dedup_key, body)
    values (new.empresa_id, c.id, 'cancel_by_salon', 'cb:' || new.id,
      format(E'%s Precisamos cancelar o seu horário de %s no dia %s. Pedimos desculpas! Para escolher um novo horário, é só acessar o app: %s%s',
             public.msg_greeting(c.name), new.service_name,
             to_char(old.starts_at at time zone 'America/Sao_Paulo', 'DD/MM "às" HH24:MI'), url,
             public.msg_assinatura(new.empresa_id)))
    on conflict do nothing;
  elsif new.status = 'confirmed' and old.starts_at <> new.starts_at then
    insert into public.message_outbox (empresa_id, client_id, kind, dedup_key, body)
    values (new.empresa_id, c.id, 'rescheduled', 'mv:' || new.id || ':' || extract(epoch from new.starts_at)::bigint,
      format('%s Seu horário de %s foi remarcado para o dia %s. Qualquer dúvida, é só chamar por aqui.%s',
             public.msg_greeting(c.name), new.service_name,
             to_char(new.starts_at at time zone 'America/Sao_Paulo', 'DD/MM "às" HH24:MI'),
             public.msg_assinatura(new.empresa_id)))
    on conflict do nothing;
  end if;
  return new;
end $$;

-- ---------- 5. Campanhas: {empresa} no texto vira o nome DA EMPRESA da linha ---------------
-- (o gatilho trg_outbox_empresa da migration-13 continua apontando para esta função)
create or replace function public.outbox_fill_empresa() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if position('{empresa}' in new.body) > 0 then
    new.body := replace(new.body, '{empresa}', public.empresa_nome(new.empresa_id));
  end if;
  return new;
end $$;

-- ---------- 6. Versões sem empresa (substituídas pelas da 005) ------------------------------
drop function if exists public.empresa_nome();
drop function if exists public.empresa_whatsapp_avisos();
drop function if exists public.msg_assinatura();

-- ---------- 7. Permissões ------------------------------------------------------------
-- enqueue_automations: só o sender (service_role), como na migration-19
revoke execute on function public.enqueue_automations() from public, anon, authenticated;
grant  execute on function public.enqueue_automations() to service_role;
-- (funções de gatilho não podem ser chamadas pela API)

-- ---------- 8. Conferência (para a migração se algo estiver errado) -----------------------
do $$
declare sobra text;
begin
  -- nenhuma assinatura global antiga sobrou
  select string_agg(x, ', ') into sobra
  from unnest(array[
    'public.empresa_publica()', 'public.busy_slots(date)', 'public.busy_slots_range(date, date)',
    'public.day_overrides_between(date, date)', 'public.day_slot_hours_between(date, date)', 'public.slot_hours()',
    'public.register_client(text, text)', 'public.book_appointment(uuid, uuid, timestamptz, uuid[])',
    'public.cancel_my_appointment(uuid, uuid)', 'public.my_appointments(uuid)', 'public.client_from_token(text)',
    'public.client_issue_token(uuid)', 'public.client_login(text)', 'public.client_register(text, text)',
    'public.client_appointments(text)', 'public.client_book(text, uuid, timestamptz, uuid[])',
    'public.client_cancel(text, uuid)', 'public.empresa_nome()', 'public.empresa_whatsapp_avisos()',
    'public.msg_assinatura()']) as x
  where to_regprocedure(x) is not null;
  if sobra is not null then
    raise exception 'Funções sem empresa ainda existem: %. Aplique a 005 inteira antes.', sobra;
  end if;

  -- nenhuma função SECURITY DEFINER que anon executa recebe empresa_id de fora
  select string_agg(p.oid::regprocedure::text, ', ') into sobra
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace
    and p.prosecdef
    and has_function_privilege('anon', p.oid, 'execute')
    and 'p_empresa' = any (coalesce(p.proargnames, '{}'::text[]));
  if sobra is not null then
    raise exception 'anon executa função que recebe p_empresa: %. Revogue antes de seguir.', sobra;
  end if;
end $$;

commit;

notify pgrst, 'reload schema';

-- ---------- Conferência (opcional; não altera nada) ----------------------------------
-- Gatilhos de mensagem ativos e a condição do trg_welcome (esperado: is_empresa_admin(new.empresa_id)).
-- select tgname, tgrelid::regclass, pg_get_triggerdef(oid) from pg_trigger
-- where tgname in ('trg_welcome', 'trg_booking_confirmed', 'trg_admin_change', 'trg_outbox_empresa');
-- Fila sem empresa gerada depois desta migração (esperado: nenhuma linha nova):
-- select kind, count(*) from message_outbox where empresa_id is null group by 1;
