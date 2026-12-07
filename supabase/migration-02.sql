-- =====================================================================
-- Migração 02: notificações por WhatsApp (cancelamento / novo agendamento / remarcação)
--              + categorias de serviço + tabela de valores real + pacotes mensais
-- Rode no SQL Editor depois do schema.sql.
-- =====================================================================

-- ---------- Serviços: categoria, descrição e "agendável" ----------------
alter table services add column category    text    not null default 'Serviços';
alter table services add column description text;
alter table services add column bookable    boolean not null default true;  -- false = só informativo (pacotes, adicionais)

-- ---------- Fila de mensagens: destinatário pode ser um telefone avulso (a Fanny) ----
alter table message_outbox alter column client_id drop not null;
alter table message_outbox add column to_phone text;
alter table message_outbox add constraint outbox_dest check (client_id is not null or to_phone is not null);

-- WhatsApp que recebe os avisos da administradora (troque pelo número da Fanny)
insert into app_settings values ('salon_phone', '5511999999999') on conflict (key) do nothing;

-- ---------- Novo agendamento: avisa a Fanny pelo WhatsApp -------------------
create or replace function book_appointment(p_client uuid, p_service uuid, p_starts timestamptz)
returns appointments language plpgsql security definer set search_path = public as $$
declare local_ts timestamp := p_starts at time zone 'America/Sao_Paulo'; s services; a appointments; ov boolean;
        c clients; salon text := (select value from app_settings where key = 'salon_phone');
begin
  select open into ov from day_overrides where day = local_ts::date;
  if coalesce(ov, extract(dow from local_ts) <> 1) is not true then raise exception 'CLOSED_DAY'; end if;
  if extract(hour from local_ts) not in (9, 11, 13, 15, 17) or extract(minute from local_ts) <> 0 then
    raise exception 'INVALID_SLOT';
  end if;
  if p_starts <= now() then raise exception 'PAST_SLOT'; end if;
  select * into s from services where id = p_service and active and bookable;
  if not found then raise exception 'INVALID_SERVICE'; end if;
  insert into appointments (client_id, service_id, service_name, price_min, starts_at)
  values (p_client, s.id, s.name, s.price_min, p_starts)
  returning * into a;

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
    format('Oi, %s! Seu agendamento de %s em %s foi cancelado. Quando quiser remarcar, é só acessar o app: %s',
           split_part(c.name, ' ', 1), a.service_name, when_txt, url))
  on conflict do nothing;
  return a;
end $$;

-- ---------- Administradora cancela ou remarca: avisa a cliente --------------
create function notify_admin_change() returns trigger language plpgsql security definer set search_path = public as $$
declare c clients; url text := (select value from app_settings where key = 'app_url');
begin
  if not is_admin() then return new; end if;   -- cancelamento da própria cliente já é tratado na função acima
  select * into c from clients where id = new.client_id;

  if old.status = 'confirmed' and new.status = 'cancelled' then
    insert into message_outbox (client_id, kind, dedup_key, body)
    values (c.id, 'cancel_by_salon', 'cb:' || new.id,
      format('Oi, %s! Infelizmente precisamos cancelar seu horário de %s em %s. Para remarcar, acesse o app: %s',
             split_part(c.name, ' ', 1), new.service_name,
             to_char(old.starts_at at time zone 'America/Sao_Paulo', 'DD/MM "às" HH24:MI'), url))
    on conflict do nothing;
  elsif new.status = 'confirmed' and old.starts_at <> new.starts_at then
    insert into message_outbox (client_id, kind, dedup_key, body)
    values (c.id, 'rescheduled', 'mv:' || new.id || ':' || extract(epoch from new.starts_at)::bigint,
      format('Oi, %s! Seu horário de %s foi remarcado para %s. Qualquer dúvida, é só chamar!',
             split_part(c.name, ' ', 1), new.service_name,
             to_char(new.starts_at at time zone 'America/Sao_Paulo', 'DD/MM "às" HH24:MI')))
    on conflict do nothing;
  end if;
  return new;
end $$;
create trigger trg_admin_change after update of status, starts_at on appointments
  for each row execute function notify_admin_change();

-- ---------- Tabela de valores real da Fanny ---------------------------------
-- (o campo "até R$" é a faixa; os preços abaixo são o valor mínimo/inicial e podem ser editados no painel)
delete from services;
insert into services (category, name, price_min, price_max, description, bookable, sort_order) values
  ('Mão e pé',           'Mão',                              35, null, null, true,  1),
  ('Mão e pé',           'Pé',                               40, null, null, true,  2),
  ('Mão e pé',           'Pé e mão',                         65, null, null, true,  3),
  ('Mão e pé',           'Esmaltação comum',                 20, null, null, true,  4),
  ('Mão e pé',           'Spa dos pés',                      80, null, null, true,  5),
  ('Procedimentos em gel','Esmaltação em gel (mãos)',        70, 100,  null, true, 10),
  ('Procedimentos em gel','Blindagem',                       80, null, null, true, 11),
  ('Procedimentos em gel','Banho de gel',                   115, null, null, true, 12),
  ('Procedimentos em gel','Alongamento em gel',             185, 210,  null, true, 13),
  ('Procedimentos em gel','Alongamento de fibra de vidro',  215, 230,  null, true, 14),
  ('Manutenção',         'Manutenção em gel',               130, 140,  null, true, 20),
  ('Manutenção',         'Manutenção de fibra de vidro',    150, null, null, true, 21),
  ('Manutenção',         'Manutenção banho de gel',          95, null, null, true, 22),
  ('Manutenção',         'Remoção de alongamento',           75, null, null, true, 23),
  ('Manutenção',         'Remoção de esmalte em gel',        25, null, null, true, 24),
  ('Sobrancelha',        'Design de sobrancelhas',           25, null, null, true, 30),
  ('Sobrancelha',        'Design de sobrancelha com henna',  50, null, null, true, 31),
  ('Adicionais',         'Decoração',                        10, null, null, false, 40),
  ('Adicionais',         'Reposição de unha quebrada (unid.)', 20, null, null, false, 41),
  ('Adicionais',         'Reconstrução de unha dos pés (unid.)', 25, null, null, false, 42),
  ('Pacotes mensais',    '4 mãos e 2 pés',                  190, null, 'Intercalados entre pé e mão. Decoração não inclusa.', false, 50),
  ('Pacotes mensais',    '2 esmaltações em gel e 2 pés',    205, null, 'Intercalados entre pé e mão. Decoração não inclusa.', false, 51),
  ('Pacotes mensais',    '2 esmaltações em gel e 1 pé',     165, null, 'Intercalados entre pé e mão. Decoração não inclusa.', false, 52),
  ('Pacotes mensais',    '2 esmaltações em gel',            125, null, 'Decoração não inclusa.', false, 53),
  ('Pacotes mensais',    '2 blindagens e 2 pés',            220, null, 'Intercalados entre pé e mão. Decoração não inclusa.', false, 54);
