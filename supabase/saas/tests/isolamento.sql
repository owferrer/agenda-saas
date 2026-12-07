-- =====================================================================
-- tests/isolamento.sql — teste de isolamento entre empresas
--
-- RODE SÓ EM PROJETO SUPABASE DE TESTE. Nunca no projeto da Fanny nem no agenda-empresa atual.
-- Pré-requisito: base atual (schema.sql + migration-02 a 20) e 001 a 004 desta pasta aplicadas.
--
-- Tudo roda dentro de BEGIN ... ROLLBACK: nada fica gravado (nem os usuários de teste).
-- Como ler o resultado:
--   - terminou sem erro            -> passou;
--   - erro começando com "FALHOU"  -> há vazamento entre empresas (ou a policy bloqueia o próprio dono);
--   - qualquer outro erro          -> problema de preparação; o teste não chegou ao fim.
-- No psql (psql -f isolamento.sql) cada verificação aparece como NOTICE "ok: ...".
--
-- Ids fixos (fictícios):
--   empresa A  aaaaaaaa-aaaa-4aaa-8aaa-000000000001  (slug empresa-teste-a)
--   empresa B  bbbbbbbb-bbbb-4bbb-8bbb-000000000001  (slug empresa-teste-b)
--   sufixos: ...002 admin, ...003 cliente, ...004 serviço, ...005 agendamento,
--            ...006 mensagem, ...007 foto da galeria, ...008 foto de cliente
-- =====================================================================
begin;

-- ---------- 1. Preparação (como postgres, sem RLS) -----------------------------------
insert into auth.users (id, email, aud, role) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000002', 'admin-a@teste.invalid', 'authenticated', 'authenticated'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000002', 'admin-b@teste.invalid', 'authenticated', 'authenticated');

insert into public.empresas (id, slug, nome) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'empresa-teste-a', 'Empresa Teste A'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000001', 'empresa-teste-b', 'Empresa Teste B');

insert into public.empresa_admins (empresa_id, user_id) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000001', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000002');

-- mesmo telefone nas duas empresas (testa a unicidade por empresa da 003)
insert into public.clients (id, empresa_id, name, phone) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000003', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'Cliente Teste A', '5511987650001'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000003', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', 'Cliente Teste B', '5511987650001');

insert into public.services (id, empresa_id, name, price_min) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000004', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'Serviço Teste A', 10),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000004', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', 'Serviço Teste B', 20);

-- mesmo horário nas duas empresas (testa o no_overlap por empresa da 003)
insert into public.appointments (id, empresa_id, client_id, service_id, service_name, price_min, starts_at, ends_at) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000005', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000003',
   'aaaaaaaa-aaaa-4aaa-8aaa-000000000004', 'Serviço Teste A', 10, '2030-01-08 10:00-03', '2030-01-08 11:00-03'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000005', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000003',
   'bbbbbbbb-bbbb-4bbb-8bbb-000000000004', 'Serviço Teste B', 20, '2030-01-08 10:00-03', '2030-01-08 11:00-03');

-- mesmo dedup_key nas duas empresas
insert into public.message_outbox (id, empresa_id, client_id, kind, body, dedup_key) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000006', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000003',
   'teste', 'Mensagem teste A', 'teste:isolamento'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000006', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000003',
   'teste', 'Mensagem teste B', 'teste:isolamento');

-- chave de teste (não usa app_url/slot_hours: as funções atuais ainda leem essas chaves sem filtro)
insert into public.app_settings (empresa_id, key, value) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'teste_isolamento', 'valor A'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000001', 'teste_isolamento', 'valor B');

insert into public.day_overrides (empresa_id, day, open) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '2030-01-07', true),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000001', '2030-01-07', false);

insert into public.day_slot_hours (empresa_id, day, slots) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '2030-01-08', '{9-11}'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000001', '2030-01-08', '{13-15}');

insert into public.gallery_photos (id, empresa_id, client_id, path) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000007', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', null, 'teste/a-galeria.jpg'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000008', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000003', 'teste/a-cliente.jpg'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000007', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', null, 'teste/b-galeria.jpg');

-- ids 9001/9002: as funções atuais ainda leem "where id = 1"
insert into public.empresa_config (id, empresa_id, nome) values
  (9001, 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'Empresa Teste A'),
  (9002, 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', 'Empresa Teste B');

insert into public.whatsapp_status (id, empresa_id, status) values
  (9001, 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'conectado'),
  (9002, 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', 'conectado');

insert into public.client_sessions (token_hash, client_id, empresa_id) values
  ('teste-hash-a', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000003', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001'),
  ('teste-hash-b', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000003', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001');

insert into public.rate_limit_hits (bucket, empresa_id) values
  ('teste:a', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001'),
  ('teste:b', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001');

-- ---------- 2. Como admin da empresa A --------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-000000000002","role":"authenticated"}', true);

-- 2a. is_empresa_admin
do $$
begin
  if not public.is_empresa_admin('aaaaaaaa-aaaa-4aaa-8aaa-000000000001') then
    raise exception 'FALHOU (controle): is_empresa_admin(A) deveria ser true para o admin de A';
  end if;
  if public.is_empresa_admin('bbbbbbbb-bbbb-4bbb-8bbb-000000000001') then
    raise exception 'FALHOU: is_empresa_admin(B) é true para o admin de A';
  end if;
  raise notice 'ok: is_empresa_admin';
end $$;

-- 2b. Leitura: nada de B; as próprias linhas aparecem (controle contra teste "vazio")
do $$
declare
  a uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001';
  b uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001';
  t text; n bigint;
begin
  foreach t in array array['clients', 'appointments', 'services', 'gallery_photos', 'message_outbox',
                           'app_settings', 'day_overrides', 'day_slot_hours', 'empresa_config',
                           'whatsapp_status', 'client_sessions', 'rate_limit_hits'] loop
    begin
      execute format('select count(*) from public.%I where empresa_id = $1', t) into n using b;
      if n > 0 then raise exception 'FALHOU: admin de A leu % linha(s) da empresa B em %', n, t; end if;
      execute format('select count(*) from public.%I where empresa_id = $1', t) into n using a;
      if n = 0 then raise exception 'FALHOU (controle): admin de A não vê as próprias linhas em %', t; end if;
      raise notice 'ok: % (B invisível, A visível)', t;
    exception when insufficient_privilege then
      raise notice 'ok: % (authenticated sem SELECT na tabela)', t;
    end;
  end loop;

  select count(*) into n from public.empresas where id = b;
  if n > 0 then raise exception 'FALHOU: admin de A vê a empresa B em empresas'; end if;
  select count(*) into n from public.empresa_admins where empresa_id = b;
  if n > 0 then raise exception 'FALHOU: admin de A vê os admins da empresa B'; end if;
  raise notice 'ok: empresas e empresa_admins';
end $$;

-- 2c. Alteração e exclusão: nenhuma linha de B é alcançada
do $$
declare
  b uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001';
  t text; n bigint;
begin
  foreach t in array array['clients', 'appointments', 'services', 'gallery_photos', 'message_outbox',
                           'app_settings', 'day_overrides', 'day_slot_hours', 'empresa_config',
                           'whatsapp_status', 'client_sessions', 'rate_limit_hits'] loop
    begin
      execute format('update public.%I set empresa_id = empresa_id where empresa_id = $1', t) using b;
      get diagnostics n = row_count;
      if n > 0 then raise exception 'FALHOU: admin de A alterou % linha(s) da empresa B em %', n, t; end if;
      raise notice 'ok: update em % não alcança B', t;
    exception when insufficient_privilege then
      raise notice 'ok: % (authenticated sem UPDATE)', t;
    end;
    begin
      execute format('delete from public.%I where empresa_id = $1', t) using b;
      get diagnostics n = row_count;
      if n > 0 then raise exception 'FALHOU: admin de A apagou % linha(s) da empresa B em %', n, t; end if;
      raise notice 'ok: delete em % não alcança B', t;
    exception when insufficient_privilege then
      raise notice 'ok: % (authenticated sem DELETE)', t;
    end;
  end loop;

  -- WhatsApp: o painel só pode mudar "comando"; o de B não pode ser tocado
  begin
    update public.whatsapp_status set comando = 'novo_qr' where empresa_id = b;
    get diagnostics n = row_count;
    if n > 0 then raise exception 'FALHOU: admin de A mandou comando para o WhatsApp de B'; end if;
    raise notice 'ok: comando no WhatsApp de B não alcança';
  exception when insufficient_privilege then
    raise notice 'ok: whatsapp_status (sem UPDATE em comando)';
  end;

  -- mover uma cliente de A para B
  begin
    update public.clients set empresa_id = b where id = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000003';
    get diagnostics n = row_count;
    if n > 0 then raise exception 'FALHOU: admin de A moveu uma cliente para a empresa B'; end if;
    raise exception 'FALHOU (controle): admin de A não encontrou a própria cliente';
  exception when insufficient_privilege then
    raise notice 'ok: mover cliente de A para B recusado';
  end;
end $$;

-- 2d. Inserção com empresa_id de B: recusada em todas as tabelas ($1 = empresa B, $2 = cliente B)
do $$
declare
  r record;
begin
  for r in select * from (values
    ('clients',         '(empresa_id, name, phone) values ($1, ''Invasora'', ''5511912340009'')'),
    ('services',        '(empresa_id, name, price_min) values ($1, ''Invasor'', 1)'),
    ('appointments',    '(empresa_id, client_id, service_name, price_min, starts_at, ends_at) values ($1, $2, ''Invasor'', 1, ''2030-02-01 10:00-03'', ''2030-02-01 11:00-03'')'),
    ('message_outbox',  '(empresa_id, to_phone, kind, body, dedup_key) values ($1, ''5511912340009'', ''teste'', ''invasao'', ''teste:invasao'')'),
    ('app_settings',    '(empresa_id, key, value) values ($1, ''invasao'', ''x'')'),
    ('day_overrides',   '(empresa_id, day, open) values ($1, ''2030-02-01'', true)'),
    ('day_slot_hours',  '(empresa_id, day, slots) values ($1, ''2030-02-01'', ''{9-11}'')'),
    ('gallery_photos',  '(empresa_id, path) values ($1, ''teste/invasao.jpg'')'),
    ('empresa_config',  '(id, empresa_id, nome) values (9999, $1, ''Invasora'')'),
    ('whatsapp_status', '(id, empresa_id) values (9999, $1)'),
    ('client_sessions', '(token_hash, client_id, empresa_id) values (''teste-invasao'', $2, $1)'),
    ('rate_limit_hits', '(bucket, empresa_id) values (''teste:invasao'', $1)')
  ) as v(tabela, valores) loop
    begin
      execute format('insert into public.%I %s', r.tabela, r.valores)
        using 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001'::uuid, 'bbbbbbbb-bbbb-4bbb-8bbb-000000000003'::uuid;
      raise exception 'FALHOU: admin de A inseriu em % com empresa_id de B', r.tabela;
    exception when insufficient_privilege then
      raise notice 'ok: insert em % com empresa de B recusado', r.tabela;
    end;
  end loop;
end $$;

-- 2e. Agendamento de A apontando para cliente de B (chave composta da 003)
do $$
begin
  begin
    insert into public.appointments (empresa_id, client_id, service_name, price_min, starts_at, ends_at)
    values ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000003',
            'Teste FK', 1, '2030-02-02 10:00-03', '2030-02-02 11:00-03');
    raise exception 'FALHOU: agendamento de A com cliente de B foi aceito';
  exception
    when foreign_key_violation then
      raise notice 'ok: agendamento de A com cliente de B recusado (chave composta)';
    when insufficient_privilege then
      raise notice 'aviso: authenticated sem INSERT em appointments; chave composta não testada aqui';
  end;
end $$;

reset role;

-- ---------- 3. Como visitante (anon) ----------------------------------------------------
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);

do $$
declare
  t text; n bigint;
begin
  -- nenhuma leitura direta
  foreach t in array array['clients', 'appointments', 'services', 'gallery_photos', 'message_outbox',
                           'app_settings', 'day_overrides', 'day_slot_hours', 'empresa_config',
                           'whatsapp_status', 'client_sessions', 'rate_limit_hits',
                           'empresas', 'empresa_admins'] loop
    begin
      execute format('select count(*) from public.%I', t) into n;
      if n > 0 then raise exception 'FALHOU: anon leu % linha(s) direto em %', n, t; end if;
      raise notice 'ok: anon não lê % direto', t;
    exception when insufficient_privilege then
      raise notice 'ok: anon sem SELECT em %', t;
    end;
  end loop;

  -- serviços pelo slug: só os da empresa do slug
  select count(*) into n from public.servicos_publicos('empresa-teste-a') s
  where s.id = 'bbbbbbbb-bbbb-4bbb-8bbb-000000000004';
  if n > 0 then raise exception 'FALHOU: servicos_publicos(A) devolveu serviço de B'; end if;
  select count(*) into n from public.servicos_publicos('empresa-teste-a') s
  where s.id = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000004';
  if n <> 1 then raise exception 'FALHOU (controle): servicos_publicos(A) não devolveu o serviço de A'; end if;
  select count(*) into n from public.servicos_publicos('empresa-que-nao-existe');
  if n > 0 then raise exception 'FALHOU: slug inexistente devolveu serviços'; end if;
  raise notice 'ok: servicos_publicos';

  -- galeria pelo slug: só fotos da empresa, sem fotos de clientes
  select count(*) into n from public.galeria_publica('empresa-teste-a') g
  where g.id in ('bbbbbbbb-bbbb-4bbb-8bbb-000000000007', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000008');
  if n > 0 then raise exception 'FALHOU: galeria_publica(A) devolveu foto de B ou foto de cliente'; end if;
  select count(*) into n from public.galeria_publica('empresa-teste-a') g
  where g.id = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000007';
  if n <> 1 then raise exception 'FALHOU (controle): galeria_publica(A) não devolveu a foto da galeria de A'; end if;
  raise notice 'ok: galeria_publica';
end $$;

reset role;

-- Nada fica gravado
rollback;
