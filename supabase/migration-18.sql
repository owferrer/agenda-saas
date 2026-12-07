-- =====================================================================
-- Migração 18: correção de status do WhatsApp (tabela whatsapp_status)
--
-- ORDEM DE APLICAÇÃO: rode no SQL Editor DEPOIS da migration-17.sql.
-- Pode rodar de novo sem problema: create table if not exists, insert ... on conflict do nothing,
-- drop policy if exists antes de cada create policy, e revoke/grant repetidos dão o mesmo resultado.
--
-- Por que existe:
--   O painel não tinha como saber se o enviador de WhatsApp (pasta sender/) estava conectado, nem
--   mostrar o QR para conectar outro aparelho. Esta tabela guarda esse estado, em UMA linha (id = 1).
--
-- Quem faz o quê:
--   - O SENDER GRAVA: status, qr, qr_at, numero, ultimo_codigo, ultimo_erro, heartbeat_at (a cada
--     30 s) e updated_at. Ele usa a chave service_role, que ignora o RLS. Também é o sender que lê
--     o comando pedido pelo painel, executa e limpa (comando = null, comando_em = null).
--   - O PAINEL SÓ LÊ a linha e PEDE comandos: a administradora (is_admin()) pode alterar apenas as
--     colunas comando ('novo_qr' ou 'desconectar') e comando_em. Não pode inserir nem apagar.
--   - anon (visitante sem login) não tem acesso nenhum.
--
-- Valores:
--   status : iniciando | aguardando_qr | conectado | reconectando | sessao_encerrada
--   comando: null | novo_qr | desconectar
-- =====================================================================
begin;

-- ---------- 0. Pré-requisito: função is_admin() (schema.sql) -------------------------
do $$
begin
  if to_regprocedure('public.is_admin()') is null then
    raise exception 'Função public.is_admin() não encontrada: aplique o schema.sql e as migrações anteriores antes da migration-18.sql';
  end if;
end $$;

-- ---------- 1. Tabela (uma linha só, id = 1) -----------------------------------------
create table if not exists public.whatsapp_status (
  id            int         primary key default 1 check (id = 1),
  status        text        not null default 'iniciando'
                constraint whatsapp_status_status_valido
                check (status in ('iniciando', 'aguardando_qr', 'conectado', 'reconectando', 'sessao_encerrada')),
  qr            text,          -- texto bruto do QR entregue pelo Baileys (evento qr); null quando conectado
  qr_at         timestamptz,   -- quando o QR atual foi gerado
  numero        text,          -- número conectado, sem o sufixo do WhatsApp; null se não conectado
  ultimo_codigo int,           -- último código de desconexão (ex.: 401 = sessão encerrada no celular)
  ultimo_erro   text,          -- última mensagem de erro de conexão
  comando       text
                constraint whatsapp_status_comando_valido
                check (comando is null or comando in ('novo_qr', 'desconectar')),   -- preenchido pelo painel
  comando_em    timestamptz,   -- quando o painel pediu o comando
  heartbeat_at  timestamptz,   -- o sender atualiza a cada 30 s enquanto está rodando
  updated_at    timestamptz not null default now()
);

insert into public.whatsapp_status (id, status) values (1, 'iniciando')
on conflict (id) do nothing;

-- ---------- 2. RLS e policies ---------------------------------------------------------
alter table public.whatsapp_status enable row level security;

-- leitura: só a administradora logada
drop policy if exists whatsapp_status_admin_select on public.whatsapp_status;
create policy whatsapp_status_admin_select on public.whatsapp_status
  for select to authenticated
  using (is_admin());

-- alteração: só a administradora logada (e o GRANT abaixo limita às colunas comando e comando_em)
drop policy if exists whatsapp_status_admin_update on public.whatsapp_status;
create policy whatsapp_status_admin_update on public.whatsapp_status
  for update to authenticated
  using (is_admin())
  with check (is_admin());

-- nenhuma policy para anon; nenhuma policy de insert/delete

-- ---------- 3. Privilégios -------------------------------------------------------------
-- O Supabase costuma dar ALL (inclusive TRUNCATE) para anon e authenticated em tabela nova do
-- schema public. Primeiro tira tudo; depois concede só o necessário. REVOKE ALL também retira
-- privilégios de coluna, então reaplicar este arquivo sempre volta ao mesmo estado.
revoke all on table public.whatsapp_status from public, anon, authenticated;

grant select on table public.whatsapp_status to authenticated;
grant update (comando, comando_em) on table public.whatsapp_status to authenticated;

-- o sender grava com a service_role (ignora o RLS, mas precisa do privilégio da tabela)
grant select, insert, update on table public.whatsapp_status to service_role;

commit;

-- ---------- Conferência (opcional, rode depois; não altera nada) ---------------------
-- Esperado: 1 linha (id = 1); rls = true; anon sem nada; authenticated com SELECT e
-- UPDATE só em comando e comando_em; sem INSERT/DELETE/TRUNCATE para authenticated.
-- select * from public.whatsapp_status;
-- select c.relrowsecurity as rls,
--        has_table_privilege('anon', c.oid, 'SELECT')            as anon_select,
--        has_table_privilege('authenticated', c.oid, 'SELECT')   as auth_select,
--        has_table_privilege('authenticated', c.oid, 'INSERT')   as auth_insert,
--        has_table_privilege('authenticated', c.oid, 'UPDATE')   as auth_update_tabela,
--        has_table_privilege('authenticated', c.oid, 'DELETE')   as auth_delete,
--        has_table_privilege('authenticated', c.oid, 'TRUNCATE') as auth_truncate,
--        has_column_privilege('authenticated', c.oid, 'comando', 'UPDATE')    as auth_upd_comando,
--        has_column_privilege('authenticated', c.oid, 'comando_em', 'UPDATE') as auth_upd_comando_em,
--        has_column_privilege('authenticated', c.oid, 'status', 'UPDATE')     as auth_upd_status
-- from pg_class c where c.oid = 'public.whatsapp_status'::regclass;
-- Esperado: rls=t, anon_select=f, auth_select=t, auth_insert=f, auth_update_tabela=f,
--           auth_delete=f, auth_truncate=f, auth_upd_comando=t, auth_upd_comando_em=t, auth_upd_status=f
-- select policyname, cmd, roles from pg_policies where tablename = 'whatsapp_status';
