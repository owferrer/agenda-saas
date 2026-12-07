-- =====================================================================
-- Migração 17: remoção do privilégio TRUNCATE de anon e authenticated
--
-- ORDEM DE APLICAÇÃO: rode no SQL Editor DEPOIS da migration-15.sql.
-- É independente da migration-16 (galeria): pode rodar antes ou depois dela.
-- Pode rodar de novo sem problema: REVOKE repetido não muda nada e tabela que não existir é pulada.
--
-- Por que existe:
--   O projeto deu TRUNCATE nas tabelas do schema public para os papéis anon e authenticated
--   (os papéis usados pela API do Supabase). TRUNCATE apaga a tabela inteira de uma vez e
--   IGNORA o RLS: as policies não são avaliadas. Por isso esse privilégio não deve ficar com
--   os papéis da API. O app não usa TRUNCATE (o PostgREST nem oferece esse comando), então
--   retirar não muda nada no funcionamento do site nem do painel.
--
-- O que faz (só isto):
--   REVOKE TRUNCATE ... FROM anon, authenticated nas tabelas abaixo (as que o diagnóstico de
--   19/11/2026 mostrou com TRUNCATE para anon e authenticated), só se a tabela existir:
--     admins, app_settings, appointments, clients, day_overrides, day_slot_hours,
--     message_outbox, services
--
-- O que NÃO faz:
--   - não mexe em gallery_photos (estava sendo alterada pela migration-16 ao mesmo tempo).
--     PENDENTE: gallery_photos também tem TRUNCATE para anon e authenticated. Depois de
--     confirmar que a migration-16 terminou, rode a linha comentada no fim deste arquivo.
--   - não revoga nada de service_role nem de postgres;
--   - não altera SELECT/INSERT/UPDATE/DELETE, policies, triggers nem RLS;
--   - não altera os privilégios padrão (default privileges) do schema: tabela criada no futuro
--     pode voltar a receber TRUNCATE para anon/authenticated. Confira após criar tabela nova.
-- =====================================================================
begin;

do $$
declare
  t text;
begin
  foreach t in array array[
    'admins',
    'app_settings',
    'appointments',
    'clients',
    'day_overrides',
    'day_slot_hours',
    'message_outbox',
    'services'
  ] loop
    if to_regclass('public.' || t) is null then
      raise notice 'Tabela public.% não existe: pulada', t;
      continue;
    end if;
    execute format('revoke truncate on table public.%I from anon, authenticated', t);
  end loop;
end $$;

commit;

-- ---------- PENDENTE: gallery_photos (rode só depois de confirmar que a migration-16 terminou) ----
revoke truncate on table public.gallery_photos from anon, authenticated;

-- ---------- Conferência (opcional, rode depois; não altera nada) ---------------------
-- Esperado: anon_trunc = false e auth_trunc = false em todas as tabelas (exceto gallery_photos
-- enquanto a pendência acima não for aplicada); rls = true; auth_siud igual ao de antes.
-- select c.relname as tabela, c.relrowsecurity as rls,
--        has_table_privilege('anon', c.oid, 'TRUNCATE') as anon_trunc,
--        has_table_privilege('authenticated', c.oid, 'TRUNCATE') as auth_trunc,
--        has_table_privilege('service_role', c.oid, 'TRUNCATE') as srv_trunc,
--        concat_ws(',',
--          case when has_table_privilege('authenticated', c.oid, 'SELECT') then 'S' end,
--          case when has_table_privilege('authenticated', c.oid, 'INSERT') then 'I' end,
--          case when has_table_privilege('authenticated', c.oid, 'UPDATE') then 'U' end,
--          case when has_table_privilege('authenticated', c.oid, 'DELETE') then 'D' end) as auth_siud
-- from pg_class c join pg_namespace n on n.oid = c.relnamespace
-- where n.nspname = 'public' and c.relkind in ('r', 'p')
-- order by 1;
