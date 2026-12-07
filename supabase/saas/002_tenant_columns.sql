-- =====================================================================
-- 002_tenant_columns.sql — coluna empresa_id nas tabelas de negócio
--
-- NÃO APLICADO. Rode depois da 001_empresas.sql, só em projeto de TESTE.
-- Pode rodar de novo: ADD COLUMN IF NOT EXISTS e CREATE INDEX IF NOT EXISTS.
--
-- A coluna fica NULA por enquanto. Preencher (backfill) e tornar NOT NULL vem depois.
--
-- Tabelas de negócio (todas confirmadas em supabase/*.sql):
--   clients, appointments, services, message_outbox, app_settings, day_overrides   schema.sql
--   gallery_photos                                                                 migration-06
--   day_slot_hours                                                                 migration-08
--   client_sessions, rate_limit_hits                                               migration-12
--   empresa_config                                                                 migration-13
--   whatsapp_status                                                                migration-18
-- Encontradas: 12 de 12. Nenhuma ficou de fora.
-- Fora de propósito: admins (vai ser substituída por empresa_admins, 001).
-- rate_limit_hits: baldes por IP continuam globais (empresa_id nulo); só os por telefone ganham empresa.
-- =====================================================================
begin;

-- ---------- 0. Pré-requisitos --------------------------------------------------------
do $$
declare t text; faltando text[] := '{}';
begin
  if to_regclass('public.empresas') is null then
    raise exception 'Aplique a 001_empresas.sql antes da 002_tenant_columns.sql';
  end if;
  foreach t in array array['clients', 'appointments', 'services', 'gallery_photos', 'message_outbox',
                           'app_settings', 'day_overrides', 'day_slot_hours', 'empresa_config',
                           'whatsapp_status', 'client_sessions', 'rate_limit_hits'] loop
    if to_regclass('public.' || t) is null then faltando := faltando || t; end if;
  end loop;
  if cardinality(faltando) > 0 then
    raise exception 'Tabelas ausentes (aplique a base atual antes): %', faltando;
  end if;
end $$;

-- ---------- 1. Coluna empresa_id ----------------------------------------------------
alter table public.clients         add column if not exists empresa_id uuid references public.empresas(id);
alter table public.appointments    add column if not exists empresa_id uuid references public.empresas(id);
alter table public.services        add column if not exists empresa_id uuid references public.empresas(id);
alter table public.gallery_photos  add column if not exists empresa_id uuid references public.empresas(id);
alter table public.message_outbox  add column if not exists empresa_id uuid references public.empresas(id);
alter table public.app_settings    add column if not exists empresa_id uuid references public.empresas(id);
alter table public.day_overrides   add column if not exists empresa_id uuid references public.empresas(id);
alter table public.day_slot_hours  add column if not exists empresa_id uuid references public.empresas(id);
alter table public.empresa_config  add column if not exists empresa_id uuid references public.empresas(id);
alter table public.whatsapp_status add column if not exists empresa_id uuid references public.empresas(id);
alter table public.client_sessions add column if not exists empresa_id uuid references public.empresas(id);
alter table public.rate_limit_hits add column if not exists empresa_id uuid references public.empresas(id);

-- ---------- 2. Índices (filtro por empresa no painel e nas funções) --------------------
create index if not exists clients_empresa_id_idx         on public.clients (empresa_id);
create index if not exists appointments_empresa_id_idx    on public.appointments (empresa_id, starts_at);
create index if not exists services_empresa_id_idx        on public.services (empresa_id);
create index if not exists gallery_photos_empresa_id_idx  on public.gallery_photos (empresa_id);
create index if not exists message_outbox_empresa_id_idx  on public.message_outbox (empresa_id);
create index if not exists app_settings_empresa_id_idx    on public.app_settings (empresa_id);
create index if not exists day_overrides_empresa_id_idx   on public.day_overrides (empresa_id);
create index if not exists day_slot_hours_empresa_id_idx  on public.day_slot_hours (empresa_id);
create index if not exists empresa_config_empresa_id_idx  on public.empresa_config (empresa_id);
create index if not exists whatsapp_status_empresa_id_idx on public.whatsapp_status (empresa_id);
create index if not exists client_sessions_empresa_id_idx on public.client_sessions (empresa_id);
create index if not exists rate_limit_hits_empresa_id_idx on public.rate_limit_hits (empresa_id);

commit;

-- ---------- Conferência (opcional; não altera nada) ----------------------------------
-- select table_name from information_schema.columns
-- where table_schema = 'public' and column_name = 'empresa_id' order by 1;
-- Esperado: as 12 tabelas acima (mais empresa_admins, da 001).
