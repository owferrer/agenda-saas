-- =====================================================================
-- Migração 12: segurança do fluxo público da cliente
--
-- Problema corrigido:
--   * register_client(nome, telefone) era pública (anon): qualquer pessoa que soubesse um telefone
--     recebia o id da cliente (e ainda trocava o nome dela). Com esse id, my_appointments,
--     cancel_my_appointment e book_appointment (também públicas) liam o histórico, cancelavam e
--     criavam horários em nome dela. Ou seja: só o telefone bastava.
--   * Todo cadastro público disparava um WhatsApp de boas-vindas (gatilho trg_welcome): qualquer
--     pessoa podia fazer o número do salão mandar mensagem para qualquer telefone.
--
-- O que muda:
--   1. register_client, my_appointments, cancel_my_appointment e book_appointment deixam de ser
--      executáveis por anon/public. register_client passa a exigir is_admin() (administradora logada).
--   2. Login novo da cliente: client_login(nome, telefone)
--        - valida o telefone (Brasil) e o nome;
--        - limita tentativas por IP e por telefone;
--        - telefone já cadastrado: só entra com o mesmo primeiro nome do cadastro (não troca o nome);
--        - devolve um token de sessão aleatório (no banco fica só o hash SHA-256, validade 180 dias).
--   3. As ações da cliente passam a usar o token (e não o id):
--        client_appointments, client_book, client_cancel, client_logout.
--   4. Boas-vindas por WhatsApp só quando quem cadastra é a administradora (is_admin()).
--      Cadastro público não enfileira mais mensagem nenhuma.
--
-- ATENÇÃO: publique junto com o front novo (src/lib/api.js usa client_login / client_*).
--          Depois desta migração o front antigo não consegue mais entrar como cliente.
-- Rode no SQL Editor depois das migrações 02 a 11. Pode rodar de novo sem problema.
-- =====================================================================
begin;

-- ---------- 1. Telefone: normaliza e valida (Brasil) --------------------------
-- Aceita 10/11 dígitos (DDD + número) ou já com 55 na frente. Celular: 9 + 8 dígitos;
-- fixo ou número antigo: 8 dígitos começando de 2 a 9. Recusa DDD com zero e números com os
-- 8 últimos dígitos iguais (ex.: 99999-9999). Devolve null se for inválido.
create or replace function normalize_br_phone(p_phone text) returns text
language plpgsql immutable set search_path = public as $$
declare d text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
begin
  if length(d) in (10, 11) then d := '55' || d; end if;
  if d !~ '^55[1-9]{2}(9[0-9]{8}|[2-9][0-9]{7})$' then return null; end if;
  if right(d, 8) = repeat(left(right(d, 8), 1), 8) then return null; end if;
  return d;
end $$;

-- Primeiro nome sem acento e em minúsculas (confere o nome de quem entra com telefone já cadastrado)
create or replace function name_key(p text) returns text
language sql immutable set search_path = public as $$
  select lower(translate(split_part(btrim(regexp_replace(coalesce(p, ''), '\s+', ' ', 'g')), ' ', 1),
    'ÁÀÂÃÄáàâãäÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇçÑñ',
    'AAAAAaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCcNn'))
$$;

-- ---------- 2. Limite de frequência (por IP, telefone e cliente) --------------
create table if not exists rate_limit_hits (
  bucket text        not null,
  hit_at timestamptz not null default now()
);
create index if not exists rate_limit_hits_bucket_idx on rate_limit_hits (bucket, hit_at);
alter table rate_limit_hits enable row level security;   -- sem policy: ninguém lê/grava pela API
revoke all on table rate_limit_hits from anon, authenticated;

-- Conta uma tentativa no balde. Se já passou de p_max dentro de p_window, recusa com RATE_LIMITED.
-- Obs.: um "raise" depois desfaz a transação inteira (e a tentativa deixa de contar). Por isso o
-- client_login devolve os erros de validação como JSON, sem raise.
create or replace function rate_limit_hit(p_bucket text, p_max int, p_window interval) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_bucket is null then return; end if;
  if (select count(*) from rate_limit_hits where bucket = p_bucket and hit_at > now() - p_window) >= p_max then
    raise exception 'RATE_LIMITED';
  end if;
  insert into rate_limit_hits (bucket) values (p_bucket);
  if random() < 0.02 then delete from rate_limit_hits where hit_at < now() - interval '2 days'; end if;
end $$;

-- IP de quem chamou, pelos cabeçalhos que o PostgREST/Supabase repassa (melhor esforço).
-- Sem cabeçalho (ex.: SQL Editor) devolve null e o limite por IP é ignorado.
create or replace function request_ip() returns text
language plpgsql stable set search_path = public as $$
declare h json;
begin
  begin
    h := nullif(current_setting('request.headers', true), '')::json;
  exception when others then
    return null;
  end;
  return nullif(btrim(coalesce(h ->> 'cf-connecting-ip', h ->> 'x-real-ip',
                               split_part(h ->> 'x-forwarded-for', ',', 1))), '');
end $$;

-- ---------- 3. Sessão da cliente (token aleatório; no banco só o hash) ---------
create table if not exists client_sessions (
  token_hash text        primary key,
  client_id  uuid        not null references clients(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '180 days'
);
create index if not exists client_sessions_client_idx on client_sessions (client_id);
alter table client_sessions enable row level security;   -- sem policy: só as funções abaixo acessam
revoke all on table client_sessions from anon, authenticated;

create or replace function hash_token(p_token text) returns text
language sql immutable set search_path = public as $$
  select encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')
$$;

-- id da cliente dona do token (null se o token não existe ou venceu)
create or replace function client_from_token(p_token text) returns uuid
language sql stable security definer set search_path = public as $$
  select s.client_id from client_sessions s
  where length(coalesce(p_token, '')) >= 32
    and s.token_hash = hash_token(p_token)
    and s.expires_at > now()
$$;

-- ---------- 4. Login público da cliente -----------------------------------------
-- Devolve JSON: { id, name, phone, created_at, is_new, token } ou { error: CODIGO }.
-- Códigos: INVALID_NAME, INVALID_PHONE, NAME_MISMATCH, TRY_AGAIN. Excesso de tentativas: erro RATE_LIMITED.
create or replace function client_login(p_name text, p_phone text) returns json
language plpgsql security definer set search_path = public as $$
declare
  nm   text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  d    text := normalize_br_phone(p_phone);
  ip   text := request_ip();
  c    clients;
  novo boolean := false;
  tok  text;
begin
  -- até 30 tentativas por hora por IP
  if ip is not null then perform rate_limit_hit('login:ip:' || ip, 30, interval '1 hour'); end if;

  if length(nm) < 2 or length(nm) > 80 then return json_build_object('error', 'INVALID_NAME'); end if;
  if d is null then return json_build_object('error', 'INVALID_PHONE'); end if;

  -- até 6 tentativas a cada 15 min e 30 por dia para o mesmo telefone
  perform rate_limit_hit('login:phone15:' || d, 6, interval '15 minutes');
  perform rate_limit_hit('login:phone24:' || d, 30, interval '1 day');

  select * into c from clients where phone = d;
  if found then
    -- telefone já cadastrado: precisa do mesmo primeiro nome do cadastro; o nome gravado não muda
    if name_key(c.name) <> name_key(nm) then
      return json_build_object('error', 'NAME_MISMATCH');   -- sem raise: a tentativa conta no limite
    end if;
  else
    -- cadastro público: o gatilho trg_welcome não dispara (só para a administradora)
    insert into clients (name, phone) values (nm, d)
    on conflict (phone) do nothing
    returning * into c;
    if c.id is null then return json_build_object('error', 'TRY_AGAIN'); end if;   -- corrida rara
    novo := true;
  end if;

  tok := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into client_sessions (token_hash, client_id) values (hash_token(tok), c.id);
  if random() < 0.02 then delete from client_sessions where expires_at < now(); end if;

  return json_build_object('id', c.id, 'name', c.name, 'phone', c.phone, 'created_at', c.created_at,
                           'is_new', novo, 'token', tok);
end $$;

-- ---------- 5. Ações da cliente com o token ---------------------------------------
create or replace function client_appointments(p_token text) returns setof appointments
language plpgsql stable security definer set search_path = public as $$
declare cid uuid := client_from_token(p_token);
begin
  if cid is null then raise exception 'INVALID_SESSION'; end if;
  return query select * from appointments where client_id = cid order by starts_at desc;
end $$;

-- Agenda pela regra de book_appointment (migração 10). Cada agendamento gera WhatsApp para a
-- cliente e para o salão, então há limite: 5 por hora por cliente e 15 por hora por IP.
create or replace function client_book(p_token text, p_service uuid, p_starts timestamptz, p_extras uuid[] default '{}')
returns appointments language plpgsql security definer set search_path = public as $$
declare cid uuid := client_from_token(p_token); ip text := request_ip();
begin
  if cid is null then raise exception 'INVALID_SESSION'; end if;
  perform rate_limit_hit('book:client:' || cid, 5, interval '1 hour');
  if ip is not null then perform rate_limit_hit('book:ip:' || ip, 15, interval '1 hour'); end if;
  return book_appointment(cid, p_service, p_starts, coalesce(p_extras, '{}'));
end $$;

-- Cancela pela regra de cancel_my_appointment (migração 11)
create or replace function client_cancel(p_token text, p_appointment uuid) returns appointments
language plpgsql security definer set search_path = public as $$
declare cid uuid := client_from_token(p_token);
begin
  if cid is null then raise exception 'INVALID_SESSION'; end if;
  return cancel_my_appointment(cid, p_appointment);
end $$;

create or replace function client_logout(p_token text) returns void
language sql security definer set search_path = public as $$
  delete from client_sessions where token_hash = hash_token(p_token)
$$;

-- ---------- 6. register_client: só a administradora --------------------------------
-- Continua sendo usada pelo painel (cadastro manual e agendamento lançado pela administradora).
create or replace function register_client(p_name text, p_phone text)
returns clients language plpgsql security definer set search_path = public as $$
declare d text := normalize_br_phone(p_phone); c clients;
begin
  if not is_admin() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if d is null then raise exception 'INVALID_PHONE'; end if;
  if length(btrim(coalesce(p_name, ''))) < 2 then raise exception 'INVALID_NAME'; end if;
  insert into clients (name, phone) values (btrim(p_name), d)
  on conflict (phone) do update set name = excluded.name
  returning * into c;
  return c;
end $$;

-- ---------- 7. Boas-vindas: só quando a administradora cadastra ---------------------
-- A função enqueue_welcome (texto da migração 11) não muda; só o gatilho ganha a condição.
drop trigger if exists trg_welcome on clients;
create trigger trg_welcome after insert on clients
  for each row when (is_admin()) execute function enqueue_welcome();

-- ---------- 8. Permissões ------------------------------------------------------------
-- Funções antigas que aceitavam telefone/id como credencial: fora do alcance de anon/public.
revoke execute on function register_client(text, text)                       from public, anon;
grant  execute on function register_client(text, text)                       to authenticated;   -- checa is_admin() dentro
revoke execute on function my_appointments(uuid)                             from public, anon, authenticated;
revoke execute on function cancel_my_appointment(uuid, uuid)                 from public, anon, authenticated;
revoke execute on function book_appointment(uuid, uuid, timestamptz, uuid[]) from public, anon, authenticated;

-- Funções internas (chamadas só de dentro das funções acima)
revoke execute on function normalize_br_phone(text)               from public, anon, authenticated;
revoke execute on function name_key(text)                         from public, anon, authenticated;
revoke execute on function rate_limit_hit(text, int, interval)    from public, anon, authenticated;
revoke execute on function request_ip()                           from public, anon, authenticated;
revoke execute on function hash_token(text)                       from public, anon, authenticated;
revoke execute on function client_from_token(text)                from public, anon, authenticated;

-- Funções públicas novas da cliente
revoke execute on function client_login(text, text)                              from public;
revoke execute on function client_appointments(text)                            from public;
revoke execute on function client_book(text, uuid, timestamptz, uuid[])         from public;
revoke execute on function client_cancel(text, uuid)                             from public;
revoke execute on function client_logout(text)                                   from public;
grant  execute on function client_login(text, text)                              to anon, authenticated;
grant  execute on function client_appointments(text)                            to anon, authenticated;
grant  execute on function client_book(text, uuid, timestamptz, uuid[])         to anon, authenticated;
grant  execute on function client_cancel(text, uuid)                             to anon, authenticated;
grant  execute on function client_logout(text)                                   to anon, authenticated;

commit;

-- ---------- Conferência (opcional, rode depois) ---------------------------------------
-- select p.proname, pg_get_function_identity_arguments(p.oid) as args,
--        has_function_privilege('anon', p.oid, 'execute') as anon_pode
-- from pg_proc p join pg_namespace n on n.oid = p.pronamespace
-- where n.nspname = 'public'
--   and p.proname in ('register_client','my_appointments','cancel_my_appointment','book_appointment',
--                     'client_login','client_appointments','client_book','client_cancel','client_logout')
-- order by 1;
-- Esperado: anon_pode = false nas 4 primeiras e true nas client_*.
