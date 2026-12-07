-- =====================================================================
-- 004_rls_por_empresa.sql — RLS por empresa nas tabelas de negócio
--
-- NÃO APLICADO. Rode depois da 003_unicidade_por_empresa.sql, só em projeto de TESTE.
-- Pode rodar de novo: DROP POLICY IF EXISTS antes de cada CREATE POLICY e CREATE OR REPLACE nas funções.
--
-- O que faz:
--   1. Apaga as policies antigas (is_admin(), uma empresa só) das 12 tabelas de negócio.
--   2. Cria, para authenticated, SELECT/INSERT/UPDATE/DELETE com is_empresa_admin(empresa_id).
--   3. anon perde todo acesso direto às tabelas. A leitura pública que o app faz direto hoje
--      (services e gallery_photos) passa a ser por função com o slug da empresa.
--   4. Confere que não sobrou nenhuma outra policy nessas tabelas (uma policy esquecida somaria
--      acesso e vazaria dados entre empresas).
--
-- O que NÃO faz:
--   - não concede privilégio novo a authenticated (continuam os GRANTs das migrations 14 a 18;
--     client_sessions e rate_limit_hits seguem sem GRANT: as policies delas são segunda barreira);
--   - não reescreve as funções SECURITY DEFINER existentes (lista abaixo);
--   - não mexe nas policies do Storage (bucket 'galeria' ainda usa is_admin()).
--
-- ATENÇÃO: linhas com empresa_id nulo (dados antigos) somem do painel. O app atual (uma empresa,
-- is_admin(), select direto em services) para de funcionar até o backfill e o front novo.
--
-- ---------- Funções SECURITY DEFINER existentes (grep "security definer" em supabase/*.sql) ----------
-- Ignoram RLS. Situação de cada uma (versão final):
--   is_admin()                                        schema.sql    precisa de empresa_id (trocar por is_empresa_admin;
--                                                                   ainda usada em register_client, notify_admin_change,
--                                                                   gatilho trg_welcome e policies do Storage 'galeria')
--   register_client(text, text)                       migration-12  precisa de empresa_id (on conflict (phone) quebra com a 003)
--   my_appointments(uuid)                             schema.sql    ok (sem EXECUTE para anon/authenticated desde a 12; apagar)
--   book_appointment(uuid, uuid, timestamptz, uuid[]) migration-13  precisa de empresa_id (lê services, day_overrides,
--                                                                   day_slot_hours e app_settings sem filtro)
--   cancel_my_appointment(uuid, uuid)                 migration-13  precisa de empresa_id (aviso e link globais)
--   busy_slots(date)                                  migration-08  precisa de empresa_id (anon vê horários de todas)
--   busy_slots_range(date, date)                      migration-08  precisa de empresa_id (idem)
--   day_overrides_between(date, date)                 schema.sql    precisa de empresa_id (idem)
--   day_slot_hours_between(date, date)                migration-08  precisa de empresa_id (idem)
--   slot_hours()                                      migration-08  precisa de empresa_id (app_settings sem filtro)
--   enqueue_welcome()                  [gatilho]      migration-13  precisa de empresa_id (link e nome globais)
--   enqueue_automations()                             migration-13  precisa de empresa_id (link e assinatura globais;
--                                                                   grava message_outbox sem empresa_id)
--   enqueue_booking_confirmation()     [gatilho]      migration-13  precisa de empresa_id
--   notify_admin_change()              [gatilho]      migration-13  precisa de empresa_id (usa is_admin())
--   outbox_fill_empresa()              [gatilho]      migration-13  precisa de empresa_id ({empresa} vira o nome global)
--   empresa_nome()                                    migration-13  precisa de empresa_id (where id = 1)
--   empresa_whatsapp_avisos()                         migration-13  precisa de empresa_id (where id = 1)
--   msg_assinatura()                                  migration-13  precisa de empresa_id
--   empresa_publica()                                 migration-13  precisa de empresa_id (virar empresa_publica(p_slug))
--   rate_limit_hit(text, int, interval)               migration-12  ok (genérica; quem chama deve pôr a empresa no balde por telefone)
--   client_from_token(text)                           migration-12  precisa de empresa_id (conferir token x empresa do slug)
--   client_issue_token(uuid)                          migration-13  precisa de empresa_id (gravar empresa_id na sessão)
--   client_login(text)                                migration-13  precisa de empresa_id (procura o telefone em todas as empresas)
--   client_register(text, text)                       migration-13  precisa de empresa_id (on conflict (phone) quebra com a 003)
--   client_appointments(text)                         migration-12  precisa de empresa_id (conferir empresa do token)
--   client_book(text, uuid, timestamptz, uuid[])      migration-12  precisa de empresa_id (aceita serviço de outra empresa)
--   client_cancel(text, uuid)                         migration-12  precisa de empresa_id (conferir empresa do token)
--   client_logout(text)                               migration-12  ok (apaga só a sessão do próprio token)
--   (client_login(text, text), da migration-12, foi removida na migration-13.)
-- Total: 28 existentes. 25 precisam de empresa_id, 3 ok.
-- Cuidado: "(select value from app_settings where key = ...)" e "from empresa_config where id = 1" dão erro
-- "more than one row returned by a subquery" assim que duas empresas tiverem linha: agendar e confirmar
-- param para todas. Reescrever essas funções antes de cadastrar a segunda empresa de verdade.
--
-- Funções SECURITY DEFINER NOVAS neste pacote (REVISAR antes de aplicar):
--   is_empresa_admin(uuid)   001  usada nas policies; só confere auth.uid() em empresa_admins.
--   servicos_publicos(text)  004  serviços ativos da empresa do slug (colunas públicas).
--   galeria_publica(text)    004  fotos da galeria da empresa do slug, sem as fotos de clientes.
-- =====================================================================
begin;

-- ---------- 0. Pré-requisitos --------------------------------------------------------
do $$
begin
  if to_regprocedure('public.is_empresa_admin(uuid)') is null then
    raise exception 'Aplique a 001_empresas.sql antes da 004_rls_por_empresa.sql';
  end if;
  if not exists (select 1 from pg_constraint where conname = 'clients_empresa_phone_key') then
    raise exception 'Aplique a 002 e a 003 antes da 004_rls_por_empresa.sql';
  end if;
end $$;

-- ---------- 1. Policies antigas (is_admin(), sem empresa) ------------------------------
drop policy if exists services_public_read          on public.services;
drop policy if exists services_admin_write          on public.services;
drop policy if exists clients_admin                 on public.clients;
drop policy if exists appts_admin                   on public.appointments;
drop policy if exists outbox_admin                  on public.message_outbox;
drop policy if exists settings_admin                on public.app_settings;
drop policy if exists day_overrides_admin           on public.day_overrides;
drop policy if exists day_slot_hours_admin          on public.day_slot_hours;
drop policy if exists gallery_public_read           on public.gallery_photos;
drop policy if exists gallery_admin_write           on public.gallery_photos;
drop policy if exists empresa_config_admin          on public.empresa_config;
drop policy if exists whatsapp_status_admin_select  on public.whatsapp_status;
drop policy if exists whatsapp_status_admin_update  on public.whatsapp_status;
-- client_sessions e rate_limit_hits não tinham policy.

-- ---------- 2. Policies por empresa (authenticated) ------------------------------------
-- Nomes: <tabela>_empresa_select | _insert | _update | _delete
-- O UPDATE confere antes e depois: não dá para mover uma linha para empresa que não é sua.
do $$
declare t text;
begin
  foreach t in array array['clients', 'appointments', 'services', 'gallery_photos', 'message_outbox',
                           'app_settings', 'day_overrides', 'day_slot_hours', 'empresa_config',
                           'whatsapp_status', 'client_sessions', 'rate_limit_hits'] loop
    execute format('alter table public.%I enable row level security', t);

    execute format('drop policy if exists %I on public.%I', t || '_empresa_select', t);
    execute format('create policy %I on public.%I for select to authenticated '
                   'using (public.is_empresa_admin(empresa_id))', t || '_empresa_select', t);

    execute format('drop policy if exists %I on public.%I', t || '_empresa_insert', t);
    execute format('create policy %I on public.%I for insert to authenticated '
                   'with check (public.is_empresa_admin(empresa_id))', t || '_empresa_insert', t);

    execute format('drop policy if exists %I on public.%I', t || '_empresa_update', t);
    execute format('create policy %I on public.%I for update to authenticated '
                   'using (public.is_empresa_admin(empresa_id)) '
                   'with check (public.is_empresa_admin(empresa_id))', t || '_empresa_update', t);

    execute format('drop policy if exists %I on public.%I', t || '_empresa_delete', t);
    execute format('create policy %I on public.%I for delete to authenticated '
                   'using (public.is_empresa_admin(empresa_id))', t || '_empresa_delete', t);

    -- anon nunca lê nem grava direto (leitura pública só pelas funções do item 3)
    execute format('revoke all on table public.%I from anon', t);
  end loop;
end $$;

-- ---------- 3. Leitura pública por slug (anon) ------------------------------------------
-- Substitui o que o app lê direto hoje: services (lista de serviços) e gallery_photos (galeria).
-- As outras leituras públicas já são por função (busy_slots, slot_hours, empresa_publica...) e
-- ganham o slug quando forem reescritas (lista acima). Slug inexistente devolve lista vazia.

-- Interna: slug -> id da empresa. SECURITY INVOKER; só é chamada de dentro das funções abaixo.
create or replace function public.empresa_id_do_slug(p_slug text) returns uuid
language sql stable set search_path = public as $$
  select e.id from public.empresas e where e.slug = lower(btrim(coalesce(p_slug, '')))
$$;
revoke execute on function public.empresa_id_do_slug(text) from public, anon, authenticated;

-- NOVA, SECURITY DEFINER (ignora RLS): REVISAR. Só serviços ativos da empresa do slug.
create or replace function public.servicos_publicos(p_slug text)
returns table (id uuid, category text, name text, description text, price_min numeric, price_max numeric,
               sort_order int, active boolean, bookable boolean)
language sql stable security definer set search_path = public as $$
  select s.id, s.category, s.name, s.description, s.price_min, s.price_max, s.sort_order, s.active, s.bookable
  from public.services s
  where s.empresa_id = public.empresa_id_do_slug(p_slug)
    and s.active
  order by s.sort_order, s.name
$$;

-- NOVA, SECURITY DEFINER (ignora RLS): REVISAR. Só a galeria da empresa (client_id nulo):
-- fotos vinculadas a clientes nunca saem por aqui (resolve a pendência de privacidade da migration-20).
create or replace function public.galeria_publica(p_slug text)
returns table (id uuid, path text, sort_order int, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select g.id, g.path, g.sort_order, g.created_at
  from public.gallery_photos g
  where g.empresa_id = public.empresa_id_do_slug(p_slug)
    and g.client_id is null
  order by g.sort_order, g.created_at desc
$$;

revoke execute on function public.servicos_publicos(text) from public;
revoke execute on function public.galeria_publica(text)   from public;
grant  execute on function public.servicos_publicos(text) to anon, authenticated;
grant  execute on function public.galeria_publica(text)   to anon, authenticated;

-- ---------- 4. Conferência: nenhuma policy fora do padrão nas 12 tabelas -----------------
do $$
declare sobra text;
begin
  select string_agg(tablename || '.' || policyname, ', ') into sobra
  from pg_policies
  where schemaname = 'public'
    and tablename in ('clients', 'appointments', 'services', 'gallery_photos', 'message_outbox',
                      'app_settings', 'day_overrides', 'day_slot_hours', 'empresa_config',
                      'whatsapp_status', 'client_sessions', 'rate_limit_hits')
    and policyname not in (tablename || '_empresa_select', tablename || '_empresa_insert',
                           tablename || '_empresa_update', tablename || '_empresa_delete');
  if sobra is not null then
    raise exception 'Policies fora do padrão (somariam acesso entre empresas): %. Revise e apague antes.', sobra;
  end if;
end $$;

commit;

notify pgrst, 'reload schema';

-- ---------- Conferência (opcional; não altera nada) ----------------------------------
-- 1) Policies: esperado 4 por tabela, todas "to authenticated" com is_empresa_admin(empresa_id).
-- select tablename, policyname, cmd, roles, qual, with_check from pg_policies
-- where schemaname = 'public' order by 1, 2;
-- 2) anon sem nada direto nas tabelas de negócio. Esperado: tudo false.
-- select c.relname, has_table_privilege('anon', c.oid, 'SELECT') as anon_sel,
--        has_table_privilege('anon', c.oid, 'INSERT') as anon_ins
-- from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' order by 1;
-- 3) Todas as funções SECURITY DEFINER do schema public (comparar com a lista do cabeçalho).
-- select p.proname, pg_get_function_identity_arguments(p.oid) as args
-- from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef order by 1;
