-- =====================================================================
-- Fanny Unhas — schema completo (Supabase / PostgreSQL)
-- Rode no SQL Editor do Supabase.
-- =====================================================================
create extension if not exists btree_gist;   -- exclusão de horários sobrepostos

-- ---------- Tabelas ---------------------------------------------------
create table clients (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(trim(name)) >= 2),
  phone      text not null unique check (phone ~ '^[0-9]{12,13}$'),  -- 55 + DDD + número
  created_at timestamptz not null default now()
);

create table services (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  price_min  numeric(10,2) not null check (price_min >= 0),  -- valor mínimo / inicial
  price_max  numeric(10,2) check (price_max is null or price_max >= price_min),  -- faixa (observação)
  sort_order int not null default 0,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

create table appointments (
  id           uuid primary key default gen_random_uuid(),
  client_id    uuid not null references clients(id) on delete cascade,
  service_id   uuid references services(id) on delete set null,
  service_name text not null,                 -- snapshot (serviço pode ser editado/excluído depois)
  price_min    numeric(10,2) not null,
  starts_at    timestamptz not null,
  ends_at      timestamptz not null,
  status       text not null default 'confirmed' check (status in ('confirmed','cancelled')),
  created_at   timestamptz not null default now(),
  -- anti-overbooking: dois agendamentos confirmados não podem se sobrepor
  constraint no_overlap exclude using gist (tstzrange(starts_at, ends_at) with &&)
    where (status = 'confirmed')
);
create index on appointments (client_id, starts_at desc);
create index on appointments (starts_at) where status = 'confirmed';

-- atendimento fixo de 1 hora
create function set_ends_at() returns trigger language plpgsql as $$
begin
  new.ends_at := new.starts_at + interval '1 hour';
  return new;
end $$;
create trigger trg_ends_at before insert or update of starts_at on appointments
  for each row execute function set_ends_at();

-- fila de mensagens WhatsApp (automações + boas-vindas). dedup_key evita envio duplicado.
create table message_outbox (
  id         uuid primary key default gen_random_uuid(),
  client_id  uuid not null references clients(id) on delete cascade,
  kind       text not null,        -- welcome | reminder_24h | reminder_1h | reengage_30 | reengage_60 | reengage_90
  body       text not null,
  dedup_key  text not null unique,
  created_at timestamptz not null default now(),
  sent_at    timestamptz,
  error      text
);
create index on message_outbox (created_at) where sent_at is null;

create table app_settings (key text primary key, value text not null);
insert into app_settings values ('app_url', 'https://SEU-DOMINIO.com');

create table admins (user_id uuid primary key references auth.users(id) on delete cascade);

create function is_admin() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from admins where user_id = auth.uid())
$$;

-- ---------- Serviços iniciais (valores mínimos, editáveis) -------------
insert into services (name, price_min, price_max, sort_order) values
  ('Esmaltação em gel (mãos)',        70, 100, 1),
  ('Alongamento em gel',             180, 210, 2),
  ('Alongamento em gel + esmaltação',210, null, 3),
  ('Fibra de vidro',                 190, 230, 4),
  ('Manutenção de gel',              110, 140, 5),
  ('Remoção',                         15,  40, 6);

-- ---------- RLS ---------------------------------------------------------
alter table clients        enable row level security;
alter table services       enable row level security;
alter table appointments   enable row level security;
alter table message_outbox enable row level security;
alter table app_settings   enable row level security;
alter table admins         enable row level security;

create policy services_public_read on services for select to anon, authenticated using (active or is_admin());
create policy services_admin_write on services for all to authenticated using (is_admin()) with check (is_admin());
create policy clients_admin        on clients        for all to authenticated using (is_admin()) with check (is_admin());
create policy appts_admin          on appointments   for all to authenticated using (is_admin()) with check (is_admin());
create policy outbox_admin         on message_outbox for all to authenticated using (is_admin()) with check (is_admin());
create policy settings_admin       on app_settings   for all to authenticated using (is_admin()) with check (is_admin());
-- clientes (anon) nunca leem/escrevem tabelas direto: só pelas funções abaixo.

-- ---------- Funções (RPC) para o app do cliente ------------------------
create function register_client(p_name text, p_phone text)
returns clients language plpgsql security definer set search_path = public as $$
declare d text := regexp_replace(p_phone, '\D', '', 'g'); c clients;
begin
  if length(d) in (10, 11) then d := '55' || d; end if;
  insert into clients (name, phone) values (trim(p_name), d)
  on conflict (phone) do update set name = excluded.name
  returning * into c;
  return c;
end $$;

-- horários ocupados de um dia (só datas, sem dados pessoais)
create function busy_slots(p_day date)
returns setof timestamptz language sql stable security definer set search_path = public as $$
  select starts_at from appointments
  where status = 'confirmed'
    and starts_at >= (p_day::text || ' 00:00 America/Sao_Paulo')::timestamptz
    and starts_at <  (p_day::text || ' 00:00 America/Sao_Paulo')::timestamptz + interval '1 day'
$$;

-- Terça a Domingo, blocos 09-11, 11-13, 13-15, 15-17, 17-19
create function book_appointment(p_client uuid, p_service uuid, p_starts timestamptz)
returns appointments language plpgsql security definer set search_path = public as $$
declare local_ts timestamp := p_starts at time zone 'America/Sao_Paulo'; s services; a appointments; ov boolean;
begin
  select open into ov from day_overrides where day = local_ts::date;
  if coalesce(ov, extract(dow from local_ts) <> 1) is not true then raise exception 'CLOSED_DAY'; end if;
  if extract(hour from local_ts) not in (9, 11, 13, 15, 17) or extract(minute from local_ts) <> 0 then
    raise exception 'INVALID_SLOT';
  end if;
  if p_starts <= now() then raise exception 'PAST_SLOT'; end if;
  select * into s from services where id = p_service and active;
  if not found then raise exception 'INVALID_SERVICE'; end if;
  insert into appointments (client_id, service_id, service_name, price_min, starts_at)
  values (p_client, s.id, s.name, s.price_min, p_starts)
  returning * into a;   -- conflito => erro 23P01 (SLOT_TAKEN no app)
  return a;
end $$;

create function my_appointments(p_client uuid)
returns setof appointments language sql stable security definer set search_path = public as $$
  select * from appointments where client_id = p_client order by starts_at desc
$$;

grant execute on function register_client, busy_slots, book_appointment, my_appointments to anon, authenticated;

-- ---------- Boas-vindas automática (novo cliente) ----------------------
create function enqueue_welcome() returns trigger language plpgsql security definer set search_path = public as $$
declare url text := (select value from app_settings where key = 'app_url');
begin
  insert into message_outbox (client_id, kind, dedup_key, body)
  values (new.id, 'welcome', 'welcome:' || new.id,
    'Seja muito bem-vinda à Fanny Unhas! É um prazer ter você como nossa cliente. Acesse o app sempre que quiser para agendar suas unhas de forma rápida.'
    || E'\n\n👉 ' || url
    || E'\n\nÉ só informar seu nome e celular para agendar e acompanhar seu agendamento.'
    || E'\n\nInstale o app na tela inicial do seu celular para acessar com um toque:'
    || E'\n• Android: abra o link no Chrome, toque em ⋮ e depois em "Instalar app".'
    || E'\n• iPhone: abra o link no Safari, toque em Compartilhar e depois em "Adicionar à Tela de Início".')
  on conflict do nothing;
  return new;
end $$;
create trigger trg_welcome after insert on clients for each row execute function enqueue_welcome();

-- ---------- Régua de automações ----------------------------------------
-- Chamada a cada 15 min. Só ENFILEIRA; a Edge Function envia. dedup_key garante 1 envio por gatilho.
create function enqueue_automations() returns void language plpgsql security definer set search_path = public as $$
declare url text := (select value from app_settings where key = 'app_url');
begin
  -- 24h antes
  insert into message_outbox (client_id, kind, dedup_key, body)
  select c.id, 'reminder_24h', 'r24:' || a.id,
    format('Oi, %s! Passando para lembrar que amanhã às %s você tem horário marcado na Fanny Unhas. Te esperamos!',
           split_part(c.name, ' ', 1), to_char(a.starts_at at time zone 'America/Sao_Paulo', 'HH24:MI'))
  from appointments a join clients c on c.id = a.client_id
  where a.status = 'confirmed'
    and a.starts_at >= now() + interval '23 hours 30 minutes'
    and a.starts_at <  now() + interval '24 hours 30 minutes'
  on conflict do nothing;

  -- 1h antes
  insert into message_outbox (client_id, kind, dedup_key, body)
  select c.id, 'reminder_1h', 'r1:' || a.id,
    format('Oi, %s! Daqui a 1 hora (às %s) é o seu horário na Fanny Unhas. Tudo pronto para vir?',
           split_part(c.name, ' ', 1), to_char(a.starts_at at time zone 'America/Sao_Paulo', 'HH24:MI'))
  from appointments a join clients c on c.id = a.client_id
  where a.status = 'confirmed'
    and a.starts_at >= now() + interval '45 minutes'
    and a.starts_at <  now() + interval '75 minutes'
  on conflict do nothing;

  -- Reengajamento: clientes sem agendamento futuro, pelo dia do último atendimento
  insert into message_outbox (client_id, kind, dedup_key, body)
  select l.id,
    case when d < 60 then 'reengage_30' when d < 90 then 'reengage_60' else 'reengage_90' end,
    -- 30 e 60: uma vez por último atendimento; 90+: uma vez a cada bloco de 30 dias
    case when d < 60 then 'e30:' || l.id || ':' || l.last_at::date
         when d < 90 then 'e60:' || l.id || ':' || l.last_at::date
         else 'e90:' || l.id || ':' || (d / 30) end,
    format(case when d < 60 then 'Oi, %s! Este mês você ainda não agendou suas unhas. Que tal garantir seu horário na Fanny Unhas esta semana?'
                when d < 90 then 'Oi, %s! Notamos que você não agenda há 2 meses. Suas unhas estão com saudades! Clique aqui para escolher seu horário: ' || url
                else 'Oi, %s! Você sumiu da Fanny Unhas! Não deixe de marcar seu horário e cuidar de você. Estamos te esperando!' end,
           split_part(l.name, ' ', 1))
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

-- O servico /sender chama enqueue_automations() a cada minuto (service_role) e envia a fila.
revoke execute on function enqueue_automations from public, anon, authenticated;

-- Cliente cancela o proprio agendamento enquanto o horario ainda nao chegou
create function cancel_my_appointment(p_client uuid, p_appointment uuid)
returns appointments language plpgsql security definer set search_path = public as $$
declare a appointments;
begin
  update appointments set status = 'cancelled'
  where id = p_appointment and client_id = p_client and status = 'confirmed' and starts_at > now()
  returning * into a;
  if not found then raise exception 'CANNOT_CANCEL'; end if;
  return a;
end $$;
grant execute on function cancel_my_appointment to anon, authenticated;

-- Dias ativos/inativos definidos pela administradora (excecao ao padrao terca a domingo)
-- open=false fecha a data (ex.: feriado); open=true abre uma data normalmente fechada (ex.: uma segunda)
create table day_overrides (day date primary key, open boolean not null);
alter table day_overrides enable row level security;
create policy day_overrides_admin on day_overrides for all to authenticated using (is_admin()) with check (is_admin());

create function day_overrides_between(p_from date, p_to date)
returns table (day date, open boolean) language sql stable security definer set search_path = public as $$
  select d.day, d.open from day_overrides d where d.day between p_from and p_to
$$;
grant execute on function day_overrides_between to anon, authenticated;
