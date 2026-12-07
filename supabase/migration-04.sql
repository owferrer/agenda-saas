-- Migração 04: confirmação automática do agendamento para a cliente (WhatsApp)
-- Vale para agendamentos feitos pela cliente no app e para os lançados pela administradora.
-- (O aviso para a Fanny quando a cliente agenda já existe em book_appointment.)
create function enqueue_booking_confirmation() returns trigger language plpgsql security definer set search_path = public as $$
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
           to_char(loc, 'HH24:MI'), to_char(loc + interval '2 hours', 'HH24:MI'), url))
  on conflict do nothing;
  return new;
end $$;
create trigger trg_booking_confirmed after insert on appointments
  for each row execute function enqueue_booking_confirmation();
