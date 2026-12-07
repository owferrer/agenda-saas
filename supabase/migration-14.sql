-- =====================================================================
-- Migração 14: correção de permissões da área pública (leitura de serviços e galeria)
--
-- ORDEM DE APLICAÇÃO: rode no SQL Editor DEPOIS da migration-13.sql.
-- Pode rodar de novo sem problema: GRANT repetido não muda nada, tabela que não existir é pulada
-- e as policies só são criadas se estiverem faltando.
--
-- Por que existe:
--   Projetos Supabase novos não dão mais privilégios automáticos nas tabelas do schema public
--   para os papéis anon e authenticated. As policies de RLS estavam certas, mas sem o GRANT a API
--   responde "permission denied for table services" e a tela de agendamento não lista os serviços.
--
-- O que faz (só isto):
--   1. GRANT SELECT para anon e authenticated nas duas tabelas que o app da cliente lê direto:
--        - services        lista de serviços da tela de agendamento. A policy services_public_read
--                          já limita a leitura pública aos serviços ativos.
--        - gallery_photos  galeria de trabalhos (aba da cliente). A policy gallery_public_read
--                          libera só a leitura; a tabela guarda apenas o caminho da foto.
--   2. Se alguma dessas tabelas estiver sem a policy de SELECT pública, cria a mesma policy das
--      migrações anteriores (schema.sql e migration-06). Onde ela já existe, nada é criado.
--
-- O que NÃO faz:
--   - não concede INSERT, UPDATE nem DELETE para anon;
--   - não desativa RLS (a leitura continua filtrada pelas policies);
--   - não mexe nas outras tabelas (clients, appointments, client_sessions etc.): a cliente só
--     chega a elas pelas funções security definer (client_login, client_book, client_appointments,
--     client_cancel...), que já têm EXECUTE para anon.
-- =====================================================================
begin;

-- ---------- 1. Leitura pública (somente SELECT) -------------------------------------
do $$
declare t text;
begin
  foreach t in array array['services', 'gallery_photos'] loop
    if to_regclass('public.' || t) is null then
      raise notice 'Tabela public.% não existe: pulada', t;
      continue;
    end if;
    execute format('grant select on table public.%I to anon, authenticated', t);
  end loop;
end $$;

-- ---------- 2. Policies de leitura pública (só se estiverem faltando) ----------------
do $$
begin
  if to_regclass('public.services') is not null
     and not exists (select 1 from pg_policies
                     where schemaname = 'public' and tablename = 'services' and policyname = 'services_public_read') then
    -- público vê só serviços ativos; a administradora (is_admin()) vê todos
    create policy services_public_read on public.services for select to anon, authenticated
      using (active or is_admin());
  end if;

  if to_regclass('public.gallery_photos') is not null
     and not exists (select 1 from pg_policies
                     where schemaname = 'public' and tablename = 'gallery_photos' and policyname = 'gallery_public_read') then
    -- galeria é pública por definição (fotos de trabalhos); só leitura
    create policy gallery_public_read on public.gallery_photos for select to anon, authenticated
      using (true);
  end if;
end $$;

commit;

-- Avisa o PostgREST (API do Supabase) para recarregar o cache
notify pgrst, 'reload schema';

-- ---------- Conferência (opcional, rode depois; não altera nada) ---------------------
-- Esperado: anon_sel = true em services e gallery_photos; anon_ins, anon_upd e anon_del = false
-- em todas as tabelas; rls = true em todas.
-- select c.relname as tabela, c.relrowsecurity as rls,
--        has_table_privilege('anon', c.oid, 'SELECT') as anon_sel,
--        has_table_privilege('anon', c.oid, 'INSERT') as anon_ins,
--        has_table_privilege('anon', c.oid, 'UPDATE') as anon_upd,
--        has_table_privilege('anon', c.oid, 'DELETE') as anon_del
-- from pg_class c join pg_namespace n on n.oid = c.relnamespace
-- where n.nspname = 'public' and c.relkind in ('r', 'p')
-- order by 1;
