-- =====================================================================
-- Migração 15: correção de permissões do PAINEL ADMINISTRATIVO
--
-- ORDEM DE APLICAÇÃO: rode no SQL Editor DEPOIS da migration-14.sql.
-- Pode rodar de novo sem problema: GRANT repetido não muda nada e tabela que não existir é pulada.
--
-- Por que existe:
--   Projetos Supabase novos não dão mais privilégios automáticos (SELECT/INSERT/UPDATE/DELETE) nas
--   tabelas do schema public para o papel authenticated. As policies de admin (is_admin()) estavam
--   certas, mas sem o GRANT a API responde "permission denied for table ..." e o painel da
--   administradora não lê nem grava a agenda, as clientes, os horários etc.
--
-- SEGURANÇA: o acesso real continua limitado por RLS e por is_admin().
--   O GRANT só deixa o papel authenticated "bater na porta" da tabela; quem decide quais linhas
--   aparecem ou podem ser gravadas são as policies de admin (using/with check is_admin()), e
--   is_admin() só é verdadeiro para quem está na tabela admins. Um usuário logado que não seja
--   admin continua sem ver nem gravar nada nessas tabelas.
--
-- O que faz (só isto): GRANT para authenticated, somente o que o painel usa direto pela API
-- (supabase.from(...) em src/lib/api.js), e só se a tabela existir, estiver com RLS ativo e tiver
-- policy de admin com is_admin() para o comando. Se faltar algo, avisa (notice) e NÃO concede.
--
--   tabela           privilégios               uso no painel
--   clients          SELECT, UPDATE, DELETE    lista/busca de clientes, editar, apagar (o cadastro
--                                              é pela função register_client, não precisa de INSERT)
--   appointments     SELECT, INSERT, UPDATE    agenda, relatórios, lançar agendamento, complementos,
--                                              remarcar, cancelar (não há DELETE direto: ao apagar
--                                              uma cliente, o cascade do banco remove o histórico)
--   message_outbox   INSERT                    mensagem em massa (o painel não lê a fila)
--   app_settings     SELECT, INSERT, UPDATE    salvar horários padrão (upsert; o upsert precisa de
--                                              SELECT na chave do conflito)
--   day_overrides    SELECT, INSERT, UPDATE,   abrir/fechar dia (upsert e delete com filtro; o filtro
--                    DELETE                    do delete precisa de SELECT)
--   day_slot_hours   SELECT, INSERT, UPDATE,   horários de um dia específico (upsert e delete)
--                    DELETE
--
-- O que NÃO faz:
--   - não concede nada para anon;
--   - não desativa RLS e não cria nem altera policy;
--   - não mexe em services nem em gallery_photos (a migration-14 cuidou da leitura pública).
--     PENDENTE: o painel também grava nessas duas tabelas (serviços: incluir/editar/excluir;
--     galeria: incluir/excluir foto). Elas têm policy de admin (services_admin_write e
--     gallery_admin_write, is_admin()), mas o papel authenticated ainda não tem INSERT/UPDATE/DELETE
--     nelas. Isso fica para uma decisão/migração separada.
--   - não remove o privilégio TRUNCATE que anon e authenticated já tinham em várias tabelas
--     (vem da configuração do projeto; o PostgREST não oferece TRUNCATE). Ver relatório.
-- =====================================================================
begin;

do $$
declare
  r record;
  p text;
begin
  for r in
    select * from (values
      ('clients',        array['SELECT', 'UPDATE', 'DELETE']),
      ('appointments',   array['SELECT', 'INSERT', 'UPDATE']),
      ('message_outbox', array['INSERT']),
      ('app_settings',   array['SELECT', 'INSERT', 'UPDATE']),
      ('day_overrides',  array['SELECT', 'INSERT', 'UPDATE', 'DELETE']),
      ('day_slot_hours', array['SELECT', 'INSERT', 'UPDATE', 'DELETE'])
    ) as t(tabela, privs)
  loop
    if to_regclass('public.' || r.tabela) is null then
      raise notice 'Tabela public.% não existe: pulada', r.tabela;
      continue;
    end if;

    -- sem RLS o GRANT abriria a tabela para qualquer usuário logado: nesse caso não concede nada
    if not (select c.relrowsecurity from pg_class c where c.oid = to_regclass('public.' || r.tabela)) then
      raise notice 'public.%: RLS desativado, nada concedido', r.tabela;
      continue;
    end if;

    foreach p in array r.privs loop
      if exists (
        select 1 from pg_policies pol
        where pol.schemaname = 'public'
          and pol.tablename  = r.tabela
          and pol.permissive = 'PERMISSIVE'
          and pol.cmd in ('ALL', p)
          and 'authenticated'::name = any (pol.roles)
          and (coalesce(pol.qual, '') || ' ' || coalesce(pol.with_check, '')) like '%is_admin()%'
      ) then
        execute format('grant %s on table public.%I to authenticated', p, r.tabela);
      else
        raise notice 'public.%: sem policy de admin (is_admin()) para %, privilégio NÃO concedido', r.tabela, p;
      end if;
    end loop;
  end loop;
end $$;

commit;

-- Avisa o PostgREST (API do Supabase) para recarregar o cache
notify pgrst, 'reload schema';

-- ---------- Conferência (opcional, rode depois; não altera nada) ---------------------
-- Esperado nas 6 tabelas acima: rls = true; authenticated com os privilégios da lista;
-- anon sem SELECT/INSERT/UPDATE/DELETE.
-- select c.relname as tabela, c.relrowsecurity as rls,
--        has_table_privilege('authenticated', c.oid, 'SELECT') as auth_sel,
--        has_table_privilege('authenticated', c.oid, 'INSERT') as auth_ins,
--        has_table_privilege('authenticated', c.oid, 'UPDATE') as auth_upd,
--        has_table_privilege('authenticated', c.oid, 'DELETE') as auth_del,
--        has_table_privilege('anon', c.oid, 'SELECT') as anon_sel,
--        has_table_privilege('anon', c.oid, 'INSERT') as anon_ins,
--        has_table_privilege('anon', c.oid, 'UPDATE') as anon_upd,
--        has_table_privilege('anon', c.oid, 'DELETE') as anon_del
-- from pg_class c join pg_namespace n on n.oid = c.relnamespace
-- where n.nspname = 'public'
--   and c.relname in ('clients', 'appointments', 'message_outbox', 'app_settings', 'day_overrides', 'day_slot_hours')
-- order by 1;
