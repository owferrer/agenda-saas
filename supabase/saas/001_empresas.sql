-- =====================================================================
-- 001_empresas.sql — empresas e administradores por empresa (SaaS multi-empresa)
--
-- NÃO APLICADO. Desenho da etapa A (ver supabase/saas/LEIA-ME.md).
-- Rode só em projeto Supabase de TESTE, depois da base atual (schema.sql + migration-02 a 20).
-- Pode rodar de novo: IF NOT EXISTS, CREATE OR REPLACE e DROP POLICY IF EXISTS.
--
-- O que faz:
--   1. Tabela empresas (slug = endereço público da empresa, ex.: /studio-ana).
--   2. Tabela empresa_admins (quem administra qual empresa). Substitui a tabela admins no futuro.
--   3. Função is_empresa_admin(p_empresa): o usuário logado administra essa empresa?
--   4. RLS ligado nas duas tabelas. Leitura só do que é do próprio usuário; escrita só pelo
--      SQL Editor / service_role (criar empresa e vincular admin ainda não tem tela).
-- =====================================================================
begin;

-- ---------- 1. Empresas -------------------------------------------------------------
create table if not exists public.empresas (
  id        uuid primary key default gen_random_uuid(),
  slug      text unique not null check (slug ~ '^[a-z0-9-]{3,40}$'),   -- minúsculas, números e hífen
  nome      text not null,
  criado_em timestamptz default now()
);

-- ---------- 2. Administradores por empresa -------------------------------------------
create table if not exists public.empresa_admins (
  empresa_id uuid references public.empresas(id) on delete cascade,
  user_id    uuid references auth.users(id) on delete cascade,
  primary key (empresa_id, user_id)
);
create index if not exists empresa_admins_user_idx on public.empresa_admins (user_id);   -- busca por usuário

alter table public.empresas       enable row level security;
alter table public.empresa_admins enable row level security;

-- ---------- 3. is_empresa_admin ------------------------------------------------------
-- SECURITY DEFINER: lê empresa_admins sem passar pelo RLS dela (evita recursão nas policies).
-- Só confere o usuário logado (auth.uid()); sem login devolve false.
create or replace function public.is_empresa_admin(p_empresa uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p_empresa is not null
     and exists (select 1 from public.empresa_admins ea
                 where ea.empresa_id = p_empresa and ea.user_id = auth.uid())
$$;
revoke execute on function public.is_empresa_admin(uuid) from public, anon;
grant  execute on function public.is_empresa_admin(uuid) to authenticated;   -- usada nas policies

-- ---------- 4. Policies (só leitura) -------------------------------------------------
-- Admin vê as empresas que administra e os próprios vínculos. Ninguém grava pela API.
drop policy if exists empresas_admin_select on public.empresas;
create policy empresas_admin_select on public.empresas
  for select to authenticated using (public.is_empresa_admin(id));

drop policy if exists empresa_admins_proprio_select on public.empresa_admins;
create policy empresa_admins_proprio_select on public.empresa_admins
  for select to authenticated using (user_id = auth.uid());

-- Privilégios: tira o padrão do Supabase (ALL, inclusive TRUNCATE) e deixa só SELECT para authenticated
revoke all on table public.empresas, public.empresa_admins from public, anon, authenticated;
grant select on table public.empresas, public.empresa_admins to authenticated;

commit;

notify pgrst, 'reload schema';

-- ---------- Conferência (opcional; não altera nada) ----------------------------------
-- select relname, relrowsecurity from pg_class where oid in ('public.empresas'::regclass, 'public.empresa_admins'::regclass);
-- Esperado: relrowsecurity = true nas duas.
