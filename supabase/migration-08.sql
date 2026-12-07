-- Migração 08: horários de atendimento editáveis pela administradora (agenda).
-- Cada horário é uma janela 'início-fim' em horas (ex.: '9-11'). Padrão: 09:00 às 19:00 em blocos de 2h.
-- Padrão para todos os dias: app_settings 'slot_hours'. Dia específico: day_slot_hours (sobrepõe o padrão só naquela data).
-- Cada agendamento guarda o próprio horário de fim (ends_at), que vem da janela escolhida.
-- Rode no SQL Editor depois das outras migrações. Pode rodar de novo sem problema.

insert into app_settings values ('slot_hours', '9-11,11-13,13-15,15-17,17-19') on conflict (key) do nothing;

-- Clientes não leem app_settings direto (RLS): só por esta função. Sem valor gravado, usa o padrão.
create or replace function slot_hours() returns text[] language sql stable security definer set search_path = public as $$
  select coalesce(string_to_array((select value from app_settings where key = 'slot_hours'), ','),
                  array['9-11', '11-13', '13-15', '15-17', '17-19'])
$$;
grant execute on function slot_hours to anon, authenticated;

-- Horários de um dia específico (só os dias que a administradora mudou)
create table if not exists day_slot_hours (day date primary key, slots text[] not null);
alter table day_slot_hours enable row level security;
drop policy if exists day_slot_hours_admin on day_slot_hours;
create policy day_slot_hours_admin on day_slot_hours for all to authenticated using (is_admin()) with check (is_admin());

create or replace function day_slot_hours_between(p_from date, p_to date)
returns table (day date, slots text[]) language sql stable security definer set search_path = public as $$
  select d.day, d.slots from day_slot_hours d where d.day between p_from and p_to
$$;
grant execute on function day_slot_hours_between to anon, authenticated;

-- Duração: quem cria define o fim (book_appointment e cadastro pela administradora). Ao mudar só o início
-- (realocar), a duração se mantém.
create or replace function set_ends_at() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.ends_at is null then new.ends_at := new.starts_at + interval '2 hours'; end if;
  elsif new.ends_at = old.ends_at then
    new.ends_at := new.starts_at + (old.ends_at - old.starts_at);
  end if;
  return new;
end $$;

-- Ocupados com início e fim (para a tela calcular sobreposição)
drop function if exists busy_slots(date);
create function busy_slots(p_day date)
returns table (starts_at timestamptz, ends_at timestamptz) language sql stable security definer set search_path = public as $$
  select starts_at, ends_at from appointments
  where status = 'confirmed'
    and starts_at >= (p_day::text || ' 00:00 America/Sao_Paulo')::timestamptz
    and starts_at <  (p_day::text || ' 00:00 America/Sao_Paulo')::timestamptz + interval '1 day'
$$;
grant execute on function busy_slots to anon, authenticated;

drop function if exists busy_slots_range(date, date);
create function busy_slots_range(p_from date, p_to date)
returns table (starts_at timestamptz, ends_at timestamptz) language sql stable security definer set search_path = public as $$
  select starts_at, ends_at from appointments
  where status = 'confirmed'
    and starts_at >= (p_from::text || ' 00:00 America/Sao_Paulo')::timestamptz
    and starts_at <  (p_to::text || ' 00:00 America/Sao_Paulo')::timestamptz + interval '1 day'
$$;
grant execute on function busy_slots_range to anon, authenticated;

-- Agendamento de cliente: a hora de início precisa ser o começo de um horário configurado (do dia ou o padrão)
create or replace function book_appointment(p_client uuid, p_service uuid, p_starts timestamptz)
returns appointments language plpgsql security definer set search_path = public as $$
declare local_ts timestamp := p_starts at time zone 'America/Sao_Paulo'; s services; a appointments; ov boolean;
        c clients; salon text := (select value from app_settings where key = 'salon_phone');
        hrs text[]; w text;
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
  insert into appointments (client_id, service_id, service_name, price_min, starts_at, ends_at)
  values (p_client, s.id, s.name, s.price_min, p_starts,
          p_starts + (split_part(w, '-', 2)::int - split_part(w, '-', 1)::int) * interval '1 hour')
  returning * into a;   -- conflito => erro 23P01 (SLOT_TAKEN no app)

  select * into c from clients where id = a.client_id;
  if salon is not null then
    insert into message_outbox (to_phone, kind, dedup_key, body)
    values (salon, 'new_booking_salon', 'ns:' || a.id,
      format('✅ Novo agendamento: %s (%s) marcou %s em %s.', c.name, c.phone, a.service_name,
             to_char(a.starts_at at time zone 'America/Sao_Paulo', 'DD/MM "às" HH24:MI')))
    on conflict do nothing;
  end if;
  return a;
end $$;

-- Mensagem de confirmação com o fim real do atendimento
create or replace function enqueue_booking_confirmation() returns trigger language plpgsql security definer set search_path = public as $$
declare c clients;
        url text := (select value from app_settings where key = 'app_url');
        dias text[] := array['domingo','segunda-feira','terça-feira','quarta-feira','quinta-feira','sexta-feira','sábado'];
        loc timestamp := new.starts_at at time zone 'America/Sao_Paulo';
begin
  if new.status <> 'confirmed' then return new; end if;
  select * into c from clients where id = new.client_id;
  insert into message_outbox (client_id, kind, dedup_key, body)
  values (c.id, 'booking_confirmed', 'bc:' || new.id,
    format(E'Oi, %s! Seu horário na Fanny Unhas está confirmado ✅\n\n✨ %s\n📅 %s, %s\n⏰ %s às %s\n\nSe precisar cancelar ou remarcar, acesse o app: %s',
           split_part(c.name, ' ', 1), new.service_name,
           dias[extract(dow from loc)::int + 1], to_char(loc, 'DD/MM'),
           to_char(loc, 'HH24:MI'), to_char(new.ends_at at time zone 'America/Sao_Paulo', 'HH24:MI'), url))
  on conflict do nothing;
  return new;
end $$;

-- Padrão em janelas (início-fim). Troca o valor antigo, que era só a hora de início (ex.: 7,9,11,...).
update app_settings set value = '9-11,11-13,13-15,15-17,17-19' where key = 'slot_hours' and value not like '%-%';
