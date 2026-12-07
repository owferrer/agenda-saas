-- =====================================================================
-- 008_cadastro_hotmart.sql — cadastro de autoatendimento e aviso de compra da Hotmart
--
-- NÃO APLICADO. Rode só em projeto Supabase de TESTE, depois de 001 (empresas) e das demais
-- migrações desta pasta (ver supabase/saas/LEIA-ME.md, seção "Cadastro de autoatendimento").
-- Pode rodar de novo: IF NOT EXISTS e CREATE OR REPLACE.
--
-- O que faz:
--   1. Colunas de contato e aparência em public.empresas (whatsapp, endereco, cor_principal).
--   2. compras_hotmart: uma linha por compra aprovada (chave: transaction_id da Hotmart).
--   3. fichas_pendentes: a ficha preenchida pela cliente, ligada ao transaction_id.
--   4. RLS ligado nas duas tabelas, SEM policy para anon/authenticated: só service_role
--      (as Edge Functions hotmart-webhook e cadastro-ficha) lê e grava.
--
-- O que NÃO faz: não cria função no banco. A criação da empresa e do administrador é feita
-- pela Edge Function (supabase/functions/_shared/criacao.ts), com service_role.
-- =====================================================================
begin;

do $$
begin
  if to_regclass('public.empresas') is null then
    raise exception 'Falta a tabela public.empresas: aplique 001_empresas.sql antes do 008.';
  end if;
end $$;

-- ---------- 1. Colunas novas em empresas (contato e cor da ficha) ------------------------
alter table public.empresas add column if not exists whatsapp      text;   -- DDI + DDD + número, só dígitos
alter table public.empresas add column if not exists endereco      text;
alter table public.empresas add column if not exists cor_principal text;   -- #rrggbb

-- ---------- 2. Compras da Hotmart -------------------------------------------------------
create table if not exists public.compras_hotmart (
  id            uuid primary key default gen_random_uuid(),
  transaction_id text unique not null,
  status        text not null check (status in ('aprovada', 'aguardando_ficha', 'concluida', 'erro_slug', 'erro_criacao')),
  email_comprador text,
  payload       jsonb,                                  -- evento completo da Hotmart (dados do comprador: só service_role)
  recebido_em   timestamptz default now(),
  empresa_id    uuid null references public.empresas(id) on delete set null
);

-- ---------- 3. Fichas preenchidas pela cliente -------------------------------------------
create table if not exists public.fichas_pendentes (
  id             uuid primary key default gen_random_uuid(),
  transaction_id text unique not null,                  -- liga a ficha à compra (sem FK: a ficha pode chegar antes do aviso)
  nome_empresa   text not null,
  slug           text not null
                 check (slug ~ '^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$'
                        and slug not in ('www', 'painel', 'api', 'admin', 'app', 'cadastro', 'login')),
  whatsapp       text not null,
  endereco       text not null,
  cor_principal  text not null check (cor_principal ~ '^#[0-9a-f]{6}$'),
  email_admin    text not null,
  senha_admin    text,                                  -- some (null) quando a empresa é criada
  status         text not null default 'pendente' check (status in ('pendente', 'usada')),
  enviado_em     timestamptz default now()
);
create index if not exists fichas_pendentes_slug_idx on public.fichas_pendentes (slug);

-- ---------- 4. RLS: ligado, sem policy para anon/authenticated ---------------------------
alter table public.compras_hotmart  enable row level security;
alter table public.fichas_pendentes enable row level security;

revoke all on table public.compras_hotmart, public.fichas_pendentes from public, anon, authenticated;
grant select, insert, update, delete on table public.compras_hotmart, public.fichas_pendentes to service_role;

commit;

notify pgrst, 'reload schema';

-- ---------- Conferência (opcional; não altera nada) ----------------------------------
-- select relname, relrowsecurity from pg_class where oid in ('public.compras_hotmart'::regclass, 'public.fichas_pendentes'::regclass);
-- Esperado: relrowsecurity = true nas duas. Sem policy: select polname from pg_policy where polrelid in ('public.compras_hotmart'::regclass, 'public.fichas_pendentes'::regclass);  -> vazio.
