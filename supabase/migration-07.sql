-- Migração 07: textos das mensagens com "a Fanny Unhas" (feminino) em vez de "o Fanny Unhas".
-- Atualiza só as funções que geram mensagens. Rode no SQL Editor do Supabase.

create or replace function enqueue_welcome() returns trigger language plpgsql security definer set search_path = public as $$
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

create or replace function enqueue_automations() returns void language plpgsql security definer set search_path = public as $$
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
           to_char(loc, 'HH24:MI'), to_char(loc + interval '2 hours', 'HH24:MI'), url))
  on conflict do nothing;
  return new;
end $$;
