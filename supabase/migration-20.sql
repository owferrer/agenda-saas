-- =====================================================================
-- Migração 20: fotos POR CLIENTE na galeria (até 10 fotos por cliente)
--
-- ORDEM DE APLICAÇÃO: rode no SQL Editor DEPOIS da migration-18.sql.
--   (Não depende da migration-19, que trata do WhatsApp/sender e é independente desta.)
-- Pode rodar de novo sem problema: add column if not exists, create index if not exists,
-- create or replace function e drop trigger if exists antes do create trigger.
--
-- Por que existe:
--   A tabela gallery_photos guardava só as fotos da galeria da EMPRESA (aba Galeria das clientes).
--   Agora cada foto pode, opcionalmente, ser vinculada a uma cliente (coluna client_id).
--     - client_id NULO     = foto da galeria pública da empresa (continua como antes, sem limite).
--     - client_id PREENCHIDO = foto da cliente; cada cliente pode ter NO MÁXIMO 10 fotos.
--
-- O que faz (só isto):
--   1. Coluna client_id (uuid, opcional) em public.gallery_photos, com chave estrangeira para
--      public.clients(id) ON DELETE CASCADE: se a cliente for excluída, as linhas das fotos dela
--      também saem da tabela (o painel apaga os arquivos do Storage antes; ver src/lib/api.js).
--   2. Índice em client_id (contagem e listagem por cliente).
--   3. Função de gatilho gallery_photos_limite_cliente() + gatilho BEFORE INSERT: se a nova foto
--      tem client_id e essa cliente já tem 10 fotos, a inclusão é recusada com a exceção
--      'LIMITE_10_FOTOS' (o painel mostra: "Esta cliente já tem 10 fotos. Exclua uma para enviar
--      outra."). Usa um bloqueio por cliente (pg_advisory_xact_lock) para que dois envios ao mesmo
--      tempo não passem juntos do limite.
--      SECURITY INVOKER: roda com as permissões de quem insere; NÃO contorna o RLS.
--   4. Confere (sem conceder) que authenticated já tem INSERT e DELETE em gallery_photos
--      (concedidos pela migration-16). Se faltar, a migração para com erro explicando.
--
-- O que NÃO faz:
--   - não concede nada para anon;
--   - não concede UPDATE (o painel só inclui e exclui fotos; não troca a cliente de uma foto);
--   - não cria, não altera e não remove policy: continuam gallery_public_read (leitura) e
--     gallery_admin_write (escrita só para is_admin()), da migration-06/14;
--   - não apaga nem altera fotos existentes: todas ficam com client_id nulo (galeria da empresa).
--
-- ATENÇÃO (privacidade, decisão pendente):
--   A policy gallery_public_read (migration-06/14) é "using (true)": anon consegue LISTAR todas as
--   linhas de gallery_photos pela API, inclusive as fotos vinculadas a clientes (path e client_id).
--   O app da cliente filtra client_id is null (src/lib/api.js), mas o filtro do app não é barreira
--   de segurança. Para que só a administradora veja as fotos das clientes, ver o bloco OPCIONAL no
--   final deste arquivo (comentado; NÃO é aplicado por esta migração).
-- =====================================================================
begin;

-- ---------- 0. Pré-requisitos -------------------------------------------------------
do $$
begin
  if to_regclass('public.gallery_photos') is null then
    raise exception 'Tabela public.gallery_photos não encontrada: aplique a migration-06.sql antes da migration-20.sql';
  end if;
  if to_regclass('public.clients') is null then
    raise exception 'Tabela public.clients não encontrada: aplique o schema.sql antes da migration-20.sql';
  end if;
  if not has_table_privilege('authenticated', 'public.gallery_photos', 'INSERT')
     or not has_table_privilege('authenticated', 'public.gallery_photos', 'DELETE') then
    raise exception 'authenticated sem INSERT/DELETE em public.gallery_photos: aplique a migration-16.sql antes da migration-20.sql';
  end if;
end $$;

-- ---------- 1. Coluna client_id -----------------------------------------------------
alter table public.gallery_photos
  add column if not exists client_id uuid null references public.clients(id) on delete cascade;

comment on column public.gallery_photos.client_id is
  'Cliente dona da foto. Nulo = galeria pública da empresa. Máximo de 10 fotos por cliente (gatilho gallery_photos_limite_cliente).';

-- ---------- 2. Índice ---------------------------------------------------------------
create index if not exists gallery_photos_client_id_idx on public.gallery_photos (client_id);

-- ---------- 3. Limite de 10 fotos por cliente ---------------------------------------
create or replace function public.gallery_photos_limite_cliente()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_total int;
begin
  if new.client_id is null then
    return new;  -- foto da galeria da empresa: sem limite
  end if;

  -- um envio por vez para a mesma cliente (até o fim da transação)
  perform pg_advisory_xact_lock(hashtext('gallery_photos_cliente:' || new.client_id::text));

  select count(*) into v_total
  from public.gallery_photos
  where client_id = new.client_id;

  if v_total >= 10 then
    raise exception 'LIMITE_10_FOTOS'
      using errcode = 'P0001',
            detail  = 'A cliente já tem 10 fotos vinculadas.',
            hint    = 'Exclua uma foto da cliente para enviar outra.';
  end if;

  return new;
end;
$$;

drop trigger if exists gallery_photos_limite_cliente on public.gallery_photos;
create trigger gallery_photos_limite_cliente
  before insert on public.gallery_photos
  for each row execute function public.gallery_photos_limite_cliente();

commit;

-- ---------- Conferência (opcional, rode depois; não altera nada) ---------------------
-- Esperado: tem_client_id = true; tem_gatilho = true; anon_ins/anon_upd/anon_del = false;
-- auth_ins = true; auth_del = true; auth_upd = false.
-- select
--   exists (select 1 from information_schema.columns
--           where table_schema = 'public' and table_name = 'gallery_photos' and column_name = 'client_id') as tem_client_id,
--   exists (select 1 from pg_trigger
--           where tgrelid = 'public.gallery_photos'::regclass and tgname = 'gallery_photos_limite_cliente'
--             and not tgisinternal) as tem_gatilho,
--   has_table_privilege('anon', 'public.gallery_photos', 'INSERT')          as anon_ins,
--   has_table_privilege('anon', 'public.gallery_photos', 'UPDATE')          as anon_upd,
--   has_table_privilege('anon', 'public.gallery_photos', 'DELETE')          as anon_del,
--   has_table_privilege('authenticated', 'public.gallery_photos', 'INSERT') as auth_ins,
--   has_table_privilege('authenticated', 'public.gallery_photos', 'UPDATE') as auth_upd,
--   has_table_privilege('authenticated', 'public.gallery_photos', 'DELETE') as auth_del;

-- ---------- OPCIONAL (NÃO aplicado): esconder fotos de clientes do público -----------
-- Restringe a leitura pública às fotos da empresa (client_id nulo). A administradora continua
-- vendo todas pela policy gallery_admin_write (for all, is_admin()). Rode só se a dona aprovar.
-- alter policy gallery_public_read on public.gallery_photos using (client_id is null);
