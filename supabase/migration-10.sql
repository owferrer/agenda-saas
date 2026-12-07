-- Migração 10: carrinho. A cliente agenda mais de um serviço no mesmo horário.
-- O primeiro é o principal; os outros entram em extras (nome e valor mínimo), como os complementos da administradora.
-- As mensagens (aviso para a Fanny e confirmação para a cliente) listam todos os serviços.
-- Rode no SQL Editor depois das outras migrações. Pode rodar de novo sem problema.

drop function if exists book_appointment(uuid, uuid, timestamptz);
drop function if exists book_appointment(uuid, uuid, timestamptz, uuid[]);
create function book_appointment(p_client uuid, p_service uuid, p_starts timestamptz, p_extras uuid[] default '{}')
returns appointments language plpgsql security definer set search_path = public as $$
declare local_ts timestamp := p_starts at time zone 'America/Sao_Paulo'; s services; a appointments; ov boolean;
        c clients; salon text := (select value from app_settings where key = 'salon_phone');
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
grant execute on function book_appointment(uuid, uuid, timestamptz, uuid[]) to anon, authenticated;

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
           split_part(c.name, ' ', 1), new.service_name || coalesce((select ' + ' || string_agg(e->>'name', ' + ') from jsonb_array_elements(new.extras) e), ''),
           dias[extract(dow from loc)::int + 1], to_char(loc, 'DD/MM'),
           to_char(loc, 'HH24:MI'), to_char(new.ends_at at time zone 'America/Sao_Paulo', 'HH24:MI'), url))
  on conflict do nothing;
  return new;
end $$;
