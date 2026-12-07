-- Calendario mensal: horarios ocupados de varios dias numa so consulta (so datas, sem dados pessoais).
-- Opcional: sem esta funcao o app consulta dia a dia (mais lento).
create or replace function busy_slots_range(p_from date, p_to date)
returns setof timestamptz language sql stable security definer set search_path = public as $$
  select starts_at from appointments
  where status = 'confirmed'
    and starts_at >= (p_from::text || ' 00:00 America/Sao_Paulo')::timestamptz
    and starts_at <  (p_to::text   || ' 00:00 America/Sao_Paulo')::timestamptz + interval '1 day'
$$;
grant execute on function busy_slots_range to anon, authenticated;
