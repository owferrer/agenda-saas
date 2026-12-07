-- Migração 11: mensagens do WhatsApp para a cliente mais carinhosas, com saudação pelo horário.
-- Toda mensagem começa com "Bom dia/Boa tarde/Boa noite, <primeiro nome>, <adjetivo>!" (ex.: "Boa tarde, Maria, linda!").
-- A saudação usa o horário de Brasília no momento em que a mensagem entra na fila; o adjetivo é sorteado a cada mensagem
-- entre 5 opções: gatinha, linda, querida, maravilhosa, luminosa.
-- Só os textos mudam: gatilhos, filtros, deduplicação (dedup_key) e datas continuam iguais às migrações 02, 07 e 10.
-- Os avisos para a Fanny (cancel_salon) não mudam.
-- Rode no SQL Editor do Supabase depois das outras migrações. Pode rodar de novo sem problema.

-- ---------- Saudação: "<Bom dia|Boa tarde|Boa noite>, <primeiro nome>, <adjetivo>!" ----------
-- Antes das 12h: Bom dia; das 12h às 17h59: Boa tarde; a partir das 18h: Boa noite.
-- Sem nome: "Boa tarde, linda!". volatile: sorteia um adjetivo novo (1 de 5) a cada chamada.
create or replace function msg_greeting(p_name text) returns text language plpgsql volatile set search_path = public as $$
declare
  h    int  := extract(hour from now() at time zone 'America/Sao_Paulo')::int;
  adj  text := (array['gatinha','linda','querida','maravilhosa','luminosa'])[1 + floor(random() * 5)::int];
  nome text := nullif(split_part(btrim(coalesce(p_name, '')), ' ', 1), '');
begin
  return case when h < 12 then 'Bom dia' when h < 18 then 'Boa tarde' else 'Boa noite' end
         || ', ' || coalesce(nome || ', ', '') || adj || '!';
end $$;

-- ---------- Boas-vindas (nova cliente) ----------------------------------------
create or replace function enqueue_welcome() returns trigger language plpgsql security definer set search_path = public as $$
declare url text := (select value from app_settings where key = 'app_url');
begin
  insert into message_outbox (client_id, kind, dedup_key, body)
  values (new.id, 'welcome', 'welcome:' || new.id,
    msg_greeting(new.name) || ' Seja muito bem-vinda à Fanny Unhas! 🌸 Que alegria ter você como nossa cliente. No nosso app você agenda suas unhas rapidinho, sempre que quiser:'
    || E'\n\n👉 ' || url
    || E'\n\nÉ só informar seu nome e celular para agendar e acompanhar seus horários.'
    || E'\n\nDica: instale o app na tela inicial do seu celular e acesse com um toque:'
    || E'\n• Android: abra o link no Chrome, toque em ⋮ e depois em "Instalar app".'
    || E'\n• iPhone: abra o link no Safari, toque em Compartilhar e depois em "Adicionar à Tela de Início".'
    || E'\n\nEstamos te esperando com muito carinho!')
  on conflict do nothing;
  return new;
end $$;

-- ---------- Régua de automações (lembretes e reengajamento) --------------------
create or replace function enqueue_automations() returns void language plpgsql security definer set search_path = public as $$
declare url text := (select value from app_settings where key = 'app_url');
begin
  -- 24h antes
  insert into message_outbox (client_id, kind, dedup_key, body)
  select c.id, 'reminder_24h', 'r24:' || a.id,
    format('%s Passando para lembrar, com carinho, que amanhã às %s você tem horário marcado na Fanny Unhas. Vai ser um prazer te receber! 💅',
           msg_greeting(c.name), to_char(a.starts_at at time zone 'America/Sao_Paulo', 'HH24:MI'))
  from appointments a join clients c on c.id = a.client_id
  where a.status = 'confirmed'
    and a.starts_at >= now() + interval '23 hours 30 minutes'
    and a.starts_at <  now() + interval '24 hours 30 minutes'
  on conflict do nothing;

  -- 1h antes
  insert into message_outbox (client_id, kind, dedup_key, body)
  select c.id, 'reminder_1h', 'r1:' || a.id,
    format('%s Daqui a 1 hora (às %s) é o seu horário na Fanny Unhas. Já estamos preparando tudo para te receber. Até já! ✨',
           msg_greeting(c.name), to_char(a.starts_at at time zone 'America/Sao_Paulo', 'HH24:MI'))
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
    format(case when d < 60 then '%s Este mês você ainda não agendou suas unhas, e a gente já está com saudade! 🌸 Que tal garantir seu horário na Fanny Unhas esta semana?'
                when d < 90 then '%s Já faz 2 meses que você não agenda, e suas unhas estão com saudade de um mimo! 💅 É só clicar aqui para escolher seu horário: ' || url
                else '%s Que saudade de você aqui na Fanny Unhas! 🌸 Separe um tempinho para se cuidar e marque seu horário. Estamos te esperando de braços abertos!' end,
           msg_greeting(l.name))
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

-- ---------- Confirmação do agendamento (lista todos os serviços do carrinho) ----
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
    format(E'%s Seu horário na Fanny Unhas está confirmado! ✨\n\nServiço: %s\nData: %s, %s\nHorário: das %s às %s\n\nSe precisar cancelar ou remarcar, é só acessar o app: %s\n\nMal podemos esperar para te ver! 💅',
           msg_greeting(c.name), new.service_name || coalesce((select ' + ' || string_agg(e->>'name', ' + ') from jsonb_array_elements(new.extras) e), ''),
           dias[extract(dow from loc)::int + 1], to_char(loc, 'DD/MM'),
           to_char(loc, 'HH24:MI'), to_char(new.ends_at at time zone 'America/Sao_Paulo', 'HH24:MI'), url))
  on conflict do nothing;
  return new;
end $$;

-- ---------- Cliente cancela: avisa a Fanny e confirma para a cliente --------
create or replace function cancel_my_appointment(p_client uuid, p_appointment uuid)
returns appointments language plpgsql security definer set search_path = public as $$
declare a appointments; c clients; when_txt text;
        salon text := (select value from app_settings where key = 'salon_phone');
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
    format(E'%s Prontinho, seu horário de %s no dia %s foi cancelado. Quando quiser remarcar, é só acessar o app: %s\n\nVamos adorar te receber em outro dia! 🌸',
           msg_greeting(c.name), a.service_name, when_txt, url))
  on conflict do nothing;
  return a;
end $$;

-- ---------- Administradora cancela ou remarca: avisa a cliente --------------
-- (o trigger trg_admin_change da migração 02 continua apontando para esta função)
create or replace function notify_admin_change() returns trigger language plpgsql security definer set search_path = public as $$
declare c clients; url text := (select value from app_settings where key = 'app_url');
begin
  if not is_admin() then return new; end if;   -- cancelamento da própria cliente já é tratado na função acima
  select * into c from clients where id = new.client_id;

  if old.status = 'confirmed' and new.status = 'cancelled' then
    insert into message_outbox (client_id, kind, dedup_key, body)
    values (c.id, 'cancel_by_salon', 'cb:' || new.id,
      format(E'%s Passando para avisar que precisamos cancelar seu horário de %s no dia %s. Mas fica tranquila: é só acessar o app para escolher um novo horário: %s\n\nVamos te receber com todo o carinho! 🌸',
             msg_greeting(c.name), new.service_name,
             to_char(old.starts_at at time zone 'America/Sao_Paulo', 'DD/MM "às" HH24:MI'), url))
    on conflict do nothing;
  elsif new.status = 'confirmed' and old.starts_at <> new.starts_at then
    insert into message_outbox (client_id, kind, dedup_key, body)
    values (c.id, 'rescheduled', 'mv:' || new.id || ':' || extract(epoch from new.starts_at)::bigint,
      format('%s Passando para avisar que seu horário de %s foi remarcado para o dia %s ✨ Qualquer dúvida, é só chamar por aqui. Te esperamos com carinho!',
             msg_greeting(c.name), new.service_name,
             to_char(new.starts_at at time zone 'America/Sao_Paulo', 'DD/MM "às" HH24:MI')))
    on conflict do nothing;
  end if;
  return new;
end $$;
