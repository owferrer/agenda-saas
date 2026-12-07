-- =====================================================================
-- 003_unicidade_por_empresa.sql — restrições globais passam a valer por empresa
--
-- NÃO APLICADO. Rode depois da 002_tenant_columns.sql, só em projeto de TESTE.
-- Requer PostgreSQL 15+ (UNIQUE NULLS NOT DISTINCT e ON DELETE SET NULL (coluna)); o Supabase atual atende.
-- Pode rodar de novo: cada restrição é apagada (DROP CONSTRAINT IF EXISTS) antes de ser criada.
--
-- Por que NULLS NOT DISTINCT: enquanto empresa_id estiver nulo (antes do backfill), as linhas antigas
-- continuam únicas entre si, como hoje. Depois do NOT NULL, as restrições viram chave primária.
--
-- Restrições trocadas (nome antigo -> novo):
--   clients.phone único              clients_phone_key            -> clients_empresa_phone_key (empresa_id, phone)
--   message_outbox.dedup_key único   message_outbox_dedup_key_key -> message_outbox_empresa_dedup_key (empresa_id, dedup_key)
--   app_settings.key (PK)            app_settings_pkey            -> app_settings_empresa_key_key (empresa_id, key)
--   day_overrides.day (PK)           day_overrides_pkey           -> day_overrides_empresa_day_key (empresa_id, day)
--   day_slot_hours.day (PK)          day_slot_hours_pkey          -> day_slot_hours_empresa_day_key (empresa_id, day)
--   empresa_config linha única       empresa_config_pkey + _id_check (id = 1)  -> empresa_config_empresa_key (empresa_id)
--   whatsapp_status linha única      whatsapp_status_pkey + _id_check (id = 1) -> whatsapp_status_empresa_key (empresa_id)
--   appointments sem sobreposição    no_overlap (global)          -> no_overlap (por empresa; mesmo nome)
--
-- Citadas no pedido e NÃO encontradas: nenhuma (telefone, dedup_key, app_settings, day_overrides e
-- day_slot_hours existem todas no repositório).
-- Continuam globais de propósito: chaves primárias uuid (id) de cada tabela e client_sessions_pkey
-- (token_hash: hash de token aleatório, não é dado de negócio). rate_limit_hits, services e
-- gallery_photos não tinham unicidade de negócio.
--
-- QUEBRA o código atual (até as funções e o front serem reescritos):
--   - register_client e client_register usam "on conflict (phone)": passam a dar erro 42P10.
--   - o painel grava app_settings, day_overrides e day_slot_hours com upsert pela chave antiga.
--   - o sender lê/grava whatsapp_status com .eq('id', 1).
-- =====================================================================
begin;

-- ---------- 0. Pré-requisitos --------------------------------------------------------
do $$
begin
  if current_setting('server_version_num')::int < 150000 then
    raise exception 'Precisa de PostgreSQL 15 ou mais novo (UNIQUE NULLS NOT DISTINCT)';
  end if;
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'clients' and column_name = 'empresa_id') then
    raise exception 'Aplique a 002_tenant_columns.sql antes da 003_unicidade_por_empresa.sql';
  end if;
end $$;

-- ---------- 1. Chaves estrangeiras compostas (apagadas antes, para poder rodar de novo) ----
alter table public.appointments    drop constraint if exists appointments_empresa_client_fkey;
alter table public.appointments    drop constraint if exists appointments_empresa_service_fkey;
alter table public.message_outbox  drop constraint if exists message_outbox_empresa_client_fkey;
alter table public.client_sessions drop constraint if exists client_sessions_empresa_client_fkey;
alter table public.gallery_photos  drop constraint if exists gallery_photos_empresa_client_fkey;

-- ---------- 2. clients: telefone único por empresa -------------------------------------
alter table public.clients drop constraint if exists clients_phone_key;
alter table public.clients drop constraint if exists clients_empresa_phone_key;
alter table public.clients add constraint clients_empresa_phone_key
  unique nulls not distinct (empresa_id, phone);

-- ---------- 3. message_outbox: dedup_key único por empresa -----------------------------
alter table public.message_outbox drop constraint if exists message_outbox_dedup_key_key;
alter table public.message_outbox drop constraint if exists message_outbox_empresa_dedup_key;
alter table public.message_outbox add constraint message_outbox_empresa_dedup_key
  unique nulls not distinct (empresa_id, dedup_key);

-- ---------- 4. app_settings: chave por empresa -----------------------------------------
alter table public.app_settings drop constraint if exists app_settings_pkey;
alter table public.app_settings drop constraint if exists app_settings_empresa_key_key;
alter table public.app_settings alter column key set not null;   -- continua obrigatória sem a PK
alter table public.app_settings add constraint app_settings_empresa_key_key
  unique nulls not distinct (empresa_id, key);

-- ---------- 5. day_overrides: uma exceção por dia, por empresa -------------------------
alter table public.day_overrides drop constraint if exists day_overrides_pkey;
alter table public.day_overrides drop constraint if exists day_overrides_empresa_day_key;
alter table public.day_overrides alter column day set not null;
alter table public.day_overrides add constraint day_overrides_empresa_day_key
  unique nulls not distinct (empresa_id, day);

-- ---------- 6. day_slot_hours: horários de um dia, por empresa --------------------------
alter table public.day_slot_hours drop constraint if exists day_slot_hours_pkey;
alter table public.day_slot_hours drop constraint if exists day_slot_hours_empresa_day_key;
alter table public.day_slot_hours alter column day set not null;
alter table public.day_slot_hours add constraint day_slot_hours_empresa_day_key
  unique nulls not distinct (empresa_id, day);

-- ---------- 7. empresa_config e whatsapp_status: uma linha por empresa ------------------
-- Sai a regra "uma linha só" (id = 1). A coluna id fica (padrão 1) até as funções pararem de usar
-- "where id = 1"; depois do NOT NULL, empresa_id vira a chave primária e id sai.
alter table public.empresa_config drop constraint if exists empresa_config_id_check;
alter table public.empresa_config drop constraint if exists empresa_config_pkey;
alter table public.empresa_config drop constraint if exists empresa_config_empresa_key;
alter table public.empresa_config add constraint empresa_config_empresa_key
  unique nulls not distinct (empresa_id);

alter table public.whatsapp_status drop constraint if exists whatsapp_status_id_check;
alter table public.whatsapp_status drop constraint if exists whatsapp_status_pkey;
alter table public.whatsapp_status drop constraint if exists whatsapp_status_empresa_key;
alter table public.whatsapp_status add constraint whatsapp_status_empresa_key
  unique nulls not distinct (empresa_id);

-- ---------- 8. appointments: sem sobreposição dentro da MESMA empresa -------------------
-- Duas empresas podem ter o mesmo horário. Linhas com empresa_id nulo (antigas) continuam
-- protegidas entre si pelo coalesce. btree_gist já existe (schema.sql).
alter table public.appointments drop constraint if exists no_overlap;
alter table public.appointments add constraint no_overlap
  exclude using gist (
    (coalesce(empresa_id, '00000000-0000-0000-0000-000000000000'::uuid)) with =,
    tstzrange(starts_at, ends_at) with &&
  ) where (status = 'confirmed');

-- ---------- 9. Extra: impedir ligar dado de A a cliente/serviço de B --------------------
-- (empresa_id, id) único em clients e services, e chaves estrangeiras compostas nos filhos.
-- Linhas com empresa_id nulo não são conferidas (MATCH SIMPLE): nada muda antes do backfill.
-- No backfill, preencha clients e services ANTES das tabelas filhas.
alter table public.clients  drop constraint if exists clients_empresa_id_id_key;
alter table public.clients  add constraint clients_empresa_id_id_key unique (empresa_id, id);
alter table public.services drop constraint if exists services_empresa_id_id_key;
alter table public.services add constraint services_empresa_id_id_key unique (empresa_id, id);

alter table public.appointments add constraint appointments_empresa_client_fkey
  foreign key (empresa_id, client_id) references public.clients (empresa_id, id) on delete cascade;
alter table public.appointments add constraint appointments_empresa_service_fkey
  foreign key (empresa_id, service_id) references public.services (empresa_id, id)
  on delete set null (service_id);   -- igual a hoje: serviço apagado deixa o agendamento sem serviço
alter table public.message_outbox add constraint message_outbox_empresa_client_fkey
  foreign key (empresa_id, client_id) references public.clients (empresa_id, id) on delete cascade;
alter table public.client_sessions add constraint client_sessions_empresa_client_fkey
  foreign key (empresa_id, client_id) references public.clients (empresa_id, id) on delete cascade;
alter table public.gallery_photos add constraint gallery_photos_empresa_client_fkey
  foreign key (empresa_id, client_id) references public.clients (empresa_id, id) on delete cascade;

commit;

-- ---------- Conferência (opcional; não altera nada) ----------------------------------
-- select conrelid::regclass as tabela, conname, pg_get_constraintdef(oid) as definicao
-- from pg_constraint
-- where connamespace = 'public'::regnamespace
--   and conrelid::regclass::text in ('clients', 'message_outbox', 'app_settings', 'day_overrides', 'day_slot_hours',
--                                    'empresa_config', 'whatsapp_status', 'appointments', 'services',
--                                    'client_sessions', 'gallery_photos')
--   and contype in ('p', 'u', 'x', 'f')
-- order by 1, 2;
