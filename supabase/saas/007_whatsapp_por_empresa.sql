-- =====================================================================
-- 007_whatsapp_por_empresa.sql — whatsapp_status com uma linha por empresa (sender multi-empresa)
--
-- NÃO APLICADO. Rode depois da 003_unicidade_por_empresa.sql (e da 004), só em projeto de TESTE.
-- Requer PostgreSQL 15+ (UNIQUE NULLS NOT DISTINCT), como a 003.
-- Pode rodar de novo: ADD COLUMN IF NOT EXISTS, DROP CONSTRAINT IF EXISTS antes de cada ADD
-- CONSTRAINT, CREATE INDEX IF NOT EXISTS e GRANT repetido.
--
-- Por que existe:
--   O sender (sender/index.js) passa a abrir uma sessão do WhatsApp por empresa. Ele precisa saber
--   QUAIS empresas têm WhatsApp ligado e gravar o status de cada uma na linha dela. Até a 003,
--   whatsapp_status tinha empresa_id (002) e a unicidade por empresa (003), mas não tinha como dizer
--   "esta empresa deve ter sessão aberta", e a coluna id continuava com padrão 1 (toda linha nova
--   nascia com id = 1, e o sender antigo, que grava com .eq('id', 1), escreveria em todas).
--
-- O que faz:
--   1. Garante empresa_id e a unicidade por empresa (já criadas pela 002/003; aqui só confere).
--   2. id deixa de ter padrão 1 e passa a aceitar nulo: linhas novas (por empresa) não têm id, então
--      um sender ou painel antigo (.eq('id', 1)) só alcança a linha antiga, nunca a de uma empresa.
--   3. Garante as colunas que o sender grava/lê: status, qr, qr_at, numero, ultimo_codigo,
--      ultimo_erro, comando, comando_em, heartbeat_at, updated_at (já existem desde a migration-18).
--   4. Coluna nova ativo (padrão false): o sender só abre sessão para linha com ativo = true.
--      Linha ativa sem empresa_id é recusada pelo banco (nenhuma sessão sem empresa).
--   5. Status novo 'desativado' (o sender grava quando a empresa deixa de ter WhatsApp ativo).
--   6. Índice da fila por empresa em message_outbox (leitura do sender: pendentes de UMA empresa).
--   7. service_role pode ler empresas (o sender lê id, slug e nome).
--
-- O que NÃO faz:
--   - não cria linha para nenhuma empresa e não liga o WhatsApp de ninguém (exemplo no fim);
--   - não preenche empresa_id na linha antiga (id = 1): isso é o backfill (ver LEIA-ME);
--   - não muda quem pode o quê no painel: authenticated continua só com UPDATE em comando e
--     comando_em (migration-18) e só na linha da própria empresa (policies da 004). ativo não é
--     gravável pelo painel: quem liga/desliga é o dono do SaaS (SQL Editor / service_role).
--   - não reescreve enqueue_automations() (ainda grava a fila sem empresa_id: essas mensagens
--     NÃO são enviadas pelo sender novo, que só lê linhas com empresa_id da sessão).
-- =====================================================================
begin;

-- ---------- 0. Pré-requisitos --------------------------------------------------------
do $$
begin
  if current_setting('server_version_num')::int < 150000 then
    raise exception 'Precisa de PostgreSQL 15 ou mais novo (UNIQUE NULLS NOT DISTINCT)';
  end if;
  if to_regclass('public.whatsapp_status') is null then
    raise exception 'Tabela whatsapp_status não encontrada: aplique a migration-18.sql antes';
  end if;
  if to_regclass('public.empresas') is null then
    raise exception 'Aplique a 001_empresas.sql antes da 007_whatsapp_por_empresa.sql';
  end if;
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'message_outbox' and column_name = 'empresa_id') then
    raise exception 'Aplique a 002_tenant_columns.sql antes da 007_whatsapp_por_empresa.sql';
  end if;
  if not exists (select 1 from pg_constraint where conname = 'whatsapp_status_empresa_key') then
    raise exception 'Aplique a 003_unicidade_por_empresa.sql antes da 007_whatsapp_por_empresa.sql';
  end if;
end $$;

-- ---------- 1. empresa_id e uma linha por empresa (garantia; feito na 002/003) -----------
alter table public.whatsapp_status add column if not exists empresa_id uuid references public.empresas(id);
alter table public.whatsapp_status drop constraint if exists whatsapp_status_id_check;   -- regra antiga "id = 1"
alter table public.whatsapp_status drop constraint if exists whatsapp_status_pkey;       -- PK antiga (id)
alter table public.whatsapp_status drop constraint if exists whatsapp_status_empresa_key;
alter table public.whatsapp_status add constraint whatsapp_status_empresa_key
  unique nulls not distinct (empresa_id);

-- ---------- 2. id sem padrão 1 --------------------------------------------------------
-- A linha antiga continua com id = 1 (o sender e o painel atuais ainda a usam). Linhas novas: id nulo.
alter table public.whatsapp_status alter column id drop default;
alter table public.whatsapp_status alter column id drop not null;

-- ---------- 3. Colunas usadas pelo sender (garantia; criadas na migration-18) ------------
alter table public.whatsapp_status add column if not exists status        text not null default 'iniciando';
alter table public.whatsapp_status add column if not exists qr            text;
alter table public.whatsapp_status add column if not exists qr_at         timestamptz;
alter table public.whatsapp_status add column if not exists numero        text;
alter table public.whatsapp_status add column if not exists ultimo_codigo int;
alter table public.whatsapp_status add column if not exists ultimo_erro   text;
alter table public.whatsapp_status add column if not exists comando       text;
alter table public.whatsapp_status add column if not exists comando_em    timestamptz;
alter table public.whatsapp_status add column if not exists heartbeat_at  timestamptz;
alter table public.whatsapp_status add column if not exists updated_at    timestamptz not null default now();

alter table public.whatsapp_status drop constraint if exists whatsapp_status_comando_valido;
alter table public.whatsapp_status add constraint whatsapp_status_comando_valido
  check (comando is null or comando in ('novo_qr', 'desconectar'));

-- ---------- 4. ativo: o sender abre sessão só para estas linhas -------------------------
alter table public.whatsapp_status add column if not exists ativo boolean not null default false;

alter table public.whatsapp_status drop constraint if exists whatsapp_status_ativo_exige_empresa;
alter table public.whatsapp_status add constraint whatsapp_status_ativo_exige_empresa
  check (not ativo or empresa_id is not null);

-- ---------- 5. Status 'desativado' ----------------------------------------------------
alter table public.whatsapp_status drop constraint if exists whatsapp_status_status_valido;
alter table public.whatsapp_status add constraint whatsapp_status_status_valido
  check (status in ('iniciando', 'aguardando_qr', 'conectado', 'reconectando', 'sessao_encerrada', 'desativado'));

comment on column public.whatsapp_status.empresa_id is 'Empresa dona desta conexão. Uma linha por empresa.';
comment on column public.whatsapp_status.ativo is
  'true = o sender abre e mantém a sessão do WhatsApp desta empresa (pasta auth_state/<empresa_id>). Só o dono do SaaS altera.';

-- ---------- 6. Fila por empresa (leitura do sender) -------------------------------------
create index if not exists message_outbox_fila_empresa_idx
  on public.message_outbox (empresa_id, created_at)
  where sent_at is null and error is null;

-- ---------- 7. Privilégios do sender (service_role) ------------------------------------
grant select on table public.empresas to service_role;                          -- id, slug, nome
grant select, insert, update on table public.whatsapp_status to service_role;   -- igual à migration-18
grant select, update on table public.message_outbox to service_role;            -- igual à migration-19
grant select on table public.clients to service_role;                           -- igual à migration-19

commit;

notify pgrst, 'reload schema';

-- ---------- Ligar o WhatsApp de uma empresa (exemplo; NÃO roda sozinho) ------------------
-- insert into public.whatsapp_status (empresa_id, status, ativo)
-- select id, 'iniciando', true from public.empresas where slug = 'slug-da-empresa'
-- on conflict on constraint whatsapp_status_empresa_key do update set ativo = true;
-- Desligar: update public.whatsapp_status set ativo = false where empresa_id = '<uuid>';
-- O sender percebe a mudança em até 5 s (abre ou fecha a sessão daquela empresa só).

-- ---------- Conferência (opcional; não altera nada) ----------------------------------
-- select empresa_id, id, ativo, status, heartbeat_at from public.whatsapp_status order by empresa_id nulls first;
-- Esperado: no máximo uma linha por empresa_id; nenhuma linha com ativo = true e empresa_id nulo.
-- select conname, pg_get_constraintdef(oid) from pg_constraint
-- where conrelid = 'public.whatsapp_status'::regclass order by 1;
-- select column_name, is_nullable, column_default from information_schema.columns
-- where table_schema = 'public' and table_name = 'whatsapp_status' and column_name = 'id';
-- Esperado: is_nullable = YES, column_default = null.
