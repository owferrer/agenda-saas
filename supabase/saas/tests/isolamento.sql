-- =====================================================================
-- tests/isolamento.sql — teste de isolamento entre empresas
--
-- RODE SÓ EM PROJETO SUPABASE DE TESTE. Nunca no projeto da Fanny nem no agenda-empresa atual.
-- Pré-requisito: base atual (schema.sql + migration-02 a 20) e 001 a 006 desta pasta aplicadas.
--
-- Tudo roda dentro de BEGIN ... ROLLBACK: nada fica gravado (nem os usuários de teste).
-- Como ler o resultado:
--   - terminou sem erro            -> passou;
--   - erro começando com "FALHOU"  -> há vazamento entre empresas (ou a regra bloqueia o próprio dono);
--   - qualquer outro erro          -> problema de preparação; o teste não chegou ao fim.
-- No psql (psql -f isolamento.sql) cada verificação aparece como NOTICE "ok: ...".
--
-- Seções:
--   1. preparação (postgres)            5. painel por empresa (admin de A): register_client, gatilhos
--   2. tabelas com RLS (admin de A)     6. fila de mensagens com a empresa certa (postgres)
--   3. leitura direta e por slug (anon) 7. inventário das funções SECURITY DEFINER (postgres)
--   4. funções da cliente por slug e token (anon)
--
-- Ids fixos (fictícios):
--   empresa A  aaaaaaaa-aaaa-4aaa-8aaa-000000000001  (slug empresa-teste-a)
--   empresa B  bbbbbbbb-bbbb-4bbb-8bbb-000000000001  (slug empresa-teste-b)
--   sufixos: ...002 admin, ...003 cliente, ...004 serviço, ...005 agendamento,
--            ...006 mensagem, ...007 foto da galeria, ...008 foto de cliente,
--            ...009 cliente sem retorno (reativação), ...010 agendamento antigo dela,
--            ...011 agendamento daqui a 24 h (lembrete)
-- Valores guardados entre os blocos (set_config local da transação): teste.token_a, teste.token_b,
-- teste.agendamento_a, teste.agendamento_b, teste.cliente_nova_a, teste.admin_cancelou, teste.campanha.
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

-- configuração por empresa (antes dos agendamentos: os gatilhos de mensagem já leem link e assinatura)
-- slot_hours diferentes: o horário de A não vale em B
insert into public.app_settings (empresa_id, key, value) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'teste_isolamento', 'valor A'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000001', 'teste_isolamento', 'valor B'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'app_url',    'https://a.teste.invalid'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000001', 'app_url',    'https://b.teste.invalid'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'slot_hours', '9-11,11-13'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000001', 'slot_hours', '13-15,15-17');

-- ids 9001/9002: a coluna id (padrão 1) ainda existe até o backfill; nenhuma função usa mais "id = 1"
insert into public.empresa_config (id, empresa_id, nome, whatsapp) values
  (9001, 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'Empresa Teste A', '5511912340001'),
  (9002, 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', 'Empresa Teste B', '5511912340002');

insert into public.whatsapp_status (id, empresa_id, status) values
  (9001, 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'conectado'),
  (9002, 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', 'conectado');

-- mesmo telefone nas duas empresas (testa a unicidade por empresa da 003)
insert into public.clients (id, empresa_id, name, phone) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000003', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'Cliente Teste A', '5511987650001'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000003', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', 'Cliente Teste B', '5511987650001'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000009', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'Sumida Teste A',  '5511987650003'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000009', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', 'Sumida Teste B',  '5511987650003');

insert into public.services (id, empresa_id, name, price_min) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000004', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'Serviço Teste A', 10),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000004', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', 'Serviço Teste B', 20);

insert into public.day_overrides (empresa_id, day, open) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '2030-01-07', true),    -- segunda: A abre
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000001', '2030-01-07', false);   -- B continua fechada

insert into public.day_slot_hours (empresa_id, day, slots) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '2030-01-08', '{9-11}'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000001', '2030-01-08', '{13-15}');

-- mesmo horário nas duas empresas (testa o no_overlap por empresa da 003)
insert into public.appointments (id, empresa_id, client_id, service_id, service_name, price_min, starts_at, ends_at) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000005', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000003',
   'aaaaaaaa-aaaa-4aaa-8aaa-000000000004', 'Serviço Teste A', 10, '2030-01-08 10:00-03', '2030-01-08 11:00-03'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000005', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000003',
   'bbbbbbbb-bbbb-4bbb-8bbb-000000000004', 'Serviço Teste B', 20, '2030-01-08 10:00-03', '2030-01-08 11:00-03');

-- para enqueue_automations (seção 6): lembrete de 24 h (mesmo horário em A e B) e reativação (35 dias atrás)
insert into public.appointments (id, empresa_id, client_id, service_id, service_name, price_min, starts_at, ends_at) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000011', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000003',
   'aaaaaaaa-aaaa-4aaa-8aaa-000000000004', 'Serviço Teste A', 10, now() + interval '24 hours', now() + interval '25 hours'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000011', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000003',
   'bbbbbbbb-bbbb-4bbb-8bbb-000000000004', 'Serviço Teste B', 20, now() + interval '24 hours', now() + interval '25 hours'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000010', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000009',
   'aaaaaaaa-aaaa-4aaa-8aaa-000000000004', 'Serviço Teste A', 10, now() - interval '35 days', now() - interval '35 days' + interval '1 hour'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000010', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000009',
   'bbbbbbbb-bbbb-4bbb-8bbb-000000000004', 'Serviço Teste B', 20, now() - interval '35 days', now() - interval '35 days' + interval '1 hour');

-- mesmo dedup_key nas duas empresas
insert into public.message_outbox (id, empresa_id, client_id, kind, body, dedup_key) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000006', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000003',
   'teste', 'Mensagem teste A', 'teste:isolamento'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000006', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000003',
   'teste', 'Mensagem teste B', 'teste:isolamento');

insert into public.gallery_photos (id, empresa_id, client_id, path) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000007', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', null, 'teste/a-galeria.jpg'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-000000000008', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-000000000003', 'teste/a-cliente.jpg'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-000000000007', 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001', null, 'teste/b-galeria.jpg');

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

-- 3b. Leituras públicas por slug (005): só dados da empresa do slug
do $$
declare
  n bigint; j json; h text[];
begin
  j := public.empresa_publica('empresa-teste-a');
  if j is null or j->>'nome' is distinct from 'Empresa Teste A' or j->>'whatsapp' is distinct from '5511912340001' then
    raise exception 'FALHOU: empresa_publica(A) devolveu %', j;
  end if;
  if public.empresa_publica('empresa-que-nao-existe') is not null then
    raise exception 'FALHOU: empresa_publica com slug inexistente devolveu dados';
  end if;
  raise notice 'ok: empresa_publica';

  -- A e B têm agendamento no mesmo horário de 08/01/2030: A só pode ver o seu
  select count(*) into n from public.busy_slots('empresa-teste-a', '2030-01-08');
  if n <> 1 then raise exception 'FALHOU: busy_slots(A) devolveu % horário(s) em 08/01/2030; esperado 1 (só o de A)', n; end if;
  select count(*) into n from public.busy_slots_range('empresa-teste-a', '2030-01-01', '2030-01-31');
  if n <> 1 then raise exception 'FALHOU: busy_slots_range(A) devolveu % horário(s) em jan/2030; esperado 1', n; end if;
  select count(*) into n from public.busy_slots('empresa-que-nao-existe', '2030-01-08');
  if n > 0 then raise exception 'FALHOU: busy_slots com slug inexistente devolveu horários'; end if;
  raise notice 'ok: busy_slots e busy_slots_range';

  -- 07/01/2030: A abriu, B fechou
  select count(*) into n from public.day_overrides_between('empresa-teste-a', '2030-01-01', '2030-01-31') d
  where d.open is not true;
  if n > 0 then raise exception 'FALHOU: day_overrides_between(A) devolveu o dia fechado de B'; end if;
  select count(*) into n from public.day_overrides_between('empresa-teste-a', '2030-01-01', '2030-01-31');
  if n <> 1 then raise exception 'FALHOU (controle): day_overrides_between(A) devolveu % linha(s); esperado 1', n; end if;
  raise notice 'ok: day_overrides_between';

  select count(*) into n from public.day_slot_hours_between('empresa-teste-a', '2030-01-01', '2030-01-31');
  if n <> 1 then raise exception 'FALHOU: day_slot_hours_between(A) devolveu % linha(s); esperado 1', n; end if;
  select d.slots into h from public.day_slot_hours_between('empresa-teste-a', '2030-01-08', '2030-01-08') d;
  if h is distinct from array['9-11'] then
    raise exception 'FALHOU: day_slot_hours_between(A) devolveu % (esperado {9-11})', h;
  end if;
  raise notice 'ok: day_slot_hours_between';

  if public.slot_hours('empresa-teste-a') is distinct from array['9-11', '11-13']
     or public.slot_hours('empresa-teste-b') is distinct from array['13-15', '15-17'] then
    raise exception 'FALHOU: slot_hours misturou empresas (A = %, B = %)',
      public.slot_hours('empresa-teste-a'), public.slot_hours('empresa-teste-b');
  end if;
  if public.slot_hours('empresa-que-nao-existe') is not null then
    raise exception 'FALHOU: slot_hours com slug inexistente devolveu horários';
  end if;
  raise notice 'ok: slot_hours';
end $$;

-- ---------- 4. Funções da cliente por slug e token (anon) -------------------------------
-- 4a. Login e cadastro: o telefone é procurado só na empresa do slug; o token sai com a empresa
do $$
declare r json;
begin
  r := public.client_login('empresa-teste-a', '5511987650001');
  if r->>'token' is null or (r->'cliente'->>'id')::uuid is distinct from 'aaaaaaaa-aaaa-4aaa-8aaa-000000000003'::uuid then
    raise exception 'FALHOU: client_login(A) com o telefone da cliente de A devolveu %', r;
  end if;
  perform set_config('teste.token_a', r->>'token', true);

  r := public.client_login('empresa-teste-b', '5511987650001');   -- mesmo telefone, outra empresa
  if r->>'token' is null or (r->'cliente'->>'id')::uuid is distinct from 'bbbbbbbb-bbbb-4bbb-8bbb-000000000003'::uuid then
    raise exception 'FALHOU: client_login(B) com o mesmo telefone não devolveu a cliente de B: %', r;
  end if;
  perform set_config('teste.token_b', r->>'token', true);

  r := public.client_login('empresa-que-nao-existe', '5511987650001');
  if r->>'error' is distinct from 'EMPRESA_NOT_FOUND' then
    raise exception 'FALHOU: client_login com slug inexistente devolveu %', r;
  end if;

  -- cliente nova em B; o telefone dela não entra em A
  r := public.client_register('empresa-teste-b', 'Nova Cliente B', '5511987650004');
  if (r->>'is_new')::boolean is not true then
    raise exception 'FALHOU (controle): client_register(B) não cadastrou: %', r;
  end if;
  r := public.client_login('empresa-teste-a', '5511987650004');
  if r->>'error' is distinct from 'CLIENT_NOT_FOUND' then
    raise exception 'FALHOU: cliente cadastrada em B entrou na empresa A: %', r;
  end if;
  r := public.client_register('empresa-teste-a', 'Cliente Teste A', '5511987650001');
  if r->>'error' is distinct from 'PHONE_EXISTS' then
    raise exception 'FALHOU: client_register(A) com telefone já cadastrado em A devolveu %', r;
  end if;
  r := public.client_register('empresa-que-nao-existe', 'Alguém Teste', '5511987650005');
  if r->>'error' is distinct from 'EMPRESA_NOT_FOUND' then
    raise exception 'FALHOU: client_register com slug inexistente devolveu %', r;
  end if;
  raise notice 'ok: client_login e client_register por empresa';
end $$;

-- 4b. Token de A não lê B
do $$
declare
  tok_a text := current_setting('teste.token_a');
  n bigint; erro text;
begin
  erro := null;
  begin
    select count(*) into n from public.client_appointments('empresa-teste-b', tok_a);
  exception when others then erro := sqlerrm;
  end;
  if erro is distinct from 'INVALID_SESSION' then
    raise exception 'FALHOU: token de A aceito no slug de B (client_appointments): %', coalesce(erro, n || ' linha(s)');
  end if;

  select count(*) into n from public.client_appointments('empresa-teste-a', tok_a) x
  where x.empresa_id is distinct from 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001'::uuid;
  if n > 0 then raise exception 'FALHOU: client_appointments(A) devolveu % agendamento(s) de outra empresa', n; end if;
  select count(*) into n from public.client_appointments('empresa-teste-a', tok_a);
  if n = 0 then raise exception 'FALHOU (controle): client_appointments(A) não devolveu os agendamentos da cliente de A'; end if;

  erro := null;
  begin
    select count(*) into n from public.client_appointments('empresa-teste-a', 'token-inexistente-000000000000000000000');
  exception when others then erro := sqlerrm;
  end;
  if erro is distinct from 'INVALID_SESSION' then
    raise exception 'FALHOU: token inexistente aceito: %', coalesce(erro, n || ' linha(s)');
  end if;
  raise notice 'ok: client_appointments (token de A não lê B)';
end $$;

-- 4c. Cliente de A não agenda em B (nem com serviço, nem com o token, nem com as regras de horário de A)
do $$
declare
  tok_a text := current_setting('teste.token_a');
  tok_b text := current_setting('teste.token_b');
  r record; ap public.appointments; erro text;
begin
  for r in select * from (values
    -- (slug, token, serviço, início, extras, erro esperado, o que testa)
    ('empresa-teste-a', tok_a, 'bbbbbbbb-bbbb-4bbb-8bbb-000000000004'::uuid, '2030-01-07 09:00-03'::timestamptz,
     '{}'::uuid[], 'INVALID_SERVICE', 'serviço de B agendado em A'),
    ('empresa-teste-a', tok_a, 'aaaaaaaa-aaaa-4aaa-8aaa-000000000004'::uuid, '2030-01-07 09:00-03'::timestamptz,
     array['bbbbbbbb-bbbb-4bbb-8bbb-000000000004']::uuid[], 'INVALID_SERVICE', 'serviço de B como extra em A'),
    ('empresa-teste-b', tok_a, 'bbbbbbbb-bbbb-4bbb-8bbb-000000000004'::uuid, '2030-01-09 13:00-03'::timestamptz,
     '{}'::uuid[], 'INVALID_SESSION', 'token de A usado no slug de B'),
    ('empresa-teste-b', tok_b, 'bbbbbbbb-bbbb-4bbb-8bbb-000000000004'::uuid, '2030-01-07 13:00-03'::timestamptz,
     '{}'::uuid[], 'CLOSED_DAY', 'dia aberto por A valendo em B'),
    ('empresa-teste-b', tok_b, 'bbbbbbbb-bbbb-4bbb-8bbb-000000000004'::uuid, '2030-01-09 09:00-03'::timestamptz,
     '{}'::uuid[], 'INVALID_SLOT', 'horário padrão de A valendo em B'),
    ('empresa-teste-b', tok_b, 'bbbbbbbb-bbbb-4bbb-8bbb-000000000004'::uuid, '2030-01-08 09:00-03'::timestamptz,
     '{}'::uuid[], 'INVALID_SLOT', 'horário do dia de A valendo em B')
  ) as v(slug, tok, servico, inicio, extras, esperado, caso) loop
    erro := null;
    begin
      perform public.client_book(r.slug, r.tok, r.servico, r.inicio, r.extras);
    exception when others then erro := sqlerrm;
    end;
    if erro is distinct from r.esperado then
      raise exception 'FALHOU: client_book (%): esperado %, veio %', r.caso, r.esperado, coalesce(erro, 'agendado');
    end if;
    raise notice 'ok: client_book recusou: %', r.caso;
  end loop;

  -- controles: cada cliente agenda na própria empresa, e o agendamento sai com a empresa certa
  ap := public.client_book('empresa-teste-a', tok_a, 'aaaaaaaa-aaaa-4aaa-8aaa-000000000004', '2030-01-07 09:00-03');
  if ap.empresa_id is distinct from 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001'::uuid
     or ap.client_id is distinct from 'aaaaaaaa-aaaa-4aaa-8aaa-000000000003'::uuid then
    raise exception 'FALHOU: client_book(A) gravou empresa % / cliente %', ap.empresa_id, ap.client_id;
  end if;
  perform set_config('teste.agendamento_a', ap.id::text, true);

  ap := public.client_book('empresa-teste-b', tok_b, 'bbbbbbbb-bbbb-4bbb-8bbb-000000000004', '2030-01-09 13:00-03');
  if ap.empresa_id is distinct from 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001'::uuid then
    raise exception 'FALHOU: client_book(B) gravou empresa %', ap.empresa_id;
  end if;
  perform set_config('teste.agendamento_b', ap.id::text, true);
  raise notice 'ok: client_book (cliente de A não agenda em B)';
end $$;

-- 4d. Cliente de A não cancela agendamento de B
do $$
declare
  tok_a text := current_setting('teste.token_a');
  ap public.appointments; erro text;
begin
  erro := null;
  begin
    perform public.client_cancel('empresa-teste-a', tok_a, 'bbbbbbbb-bbbb-4bbb-8bbb-000000000005');
  exception when others then erro := sqlerrm;
  end;
  if erro is distinct from 'CANNOT_CANCEL' then
    raise exception 'FALHOU: cliente de A cancelou agendamento de B: %', coalesce(erro, 'cancelado');
  end if;

  erro := null;
  begin
    perform public.client_cancel('empresa-teste-b', tok_a, 'bbbbbbbb-bbbb-4bbb-8bbb-000000000005');
  exception when others then erro := sqlerrm;
  end;
  if erro is distinct from 'INVALID_SESSION' then
    raise exception 'FALHOU: token de A aceito no slug de B (client_cancel): %', coalesce(erro, 'cancelado');
  end if;

  -- controle: A cancela o próprio agendamento da seção 4c
  ap := public.client_cancel('empresa-teste-a', tok_a, current_setting('teste.agendamento_a')::uuid);
  if ap.status is distinct from 'cancelled' then
    raise exception 'FALHOU (controle): client_cancel(A) não cancelou o agendamento da própria cliente';
  end if;
  raise notice 'ok: client_cancel (token de A não alcança B)';
end $$;

reset role;

-- ---------- 5. Painel por empresa (admin de A) ------------------------------------------
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-000000000002","role":"authenticated"}', true);

do $$
declare c public.clients; erro text; n bigint;
begin
  -- register_client: empresa de outro admin é recusada
  erro := null;
  begin
    perform public.register_client('bbbbbbbb-bbbb-4bbb-8bbb-000000000001', 'Invasora Teste', '5511912340009');
  exception when others then erro := sqlerrm;
  end;
  if erro is distinct from 'FORBIDDEN' then
    raise exception 'FALHOU: admin de A cadastrou cliente na empresa B: %', coalesce(erro, 'cadastrada');
  end if;

  -- controle: mesmo telefone da cliente nova de B (4a) vira outro cadastro, na empresa A
  c := public.register_client('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', 'Nova Cliente A', '5511987650004');
  if c.empresa_id is distinct from 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001'::uuid then
    raise exception 'FALHOU: register_client(A) gravou a cliente na empresa %', c.empresa_id;
  end if;
  perform set_config('teste.cliente_nova_a', c.id::text, true);
  raise notice 'ok: register_client por empresa';

  -- cancelamento pelo painel (gatilho notify_admin_change); sem GRANT de UPDATE, só avisa
  perform set_config('teste.admin_cancelou', 'nao', true);
  begin
    update public.appointments set status = 'cancelled' where id = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000005';
    get diagnostics n = row_count;
    if n <> 1 then raise exception 'FALHOU (controle): admin de A não cancelou o próprio agendamento'; end if;
    perform set_config('teste.admin_cancelou', 'sim', true);
  exception when insufficient_privilege then
    raise notice 'aviso: authenticated sem UPDATE em appointments; notify_admin_change não testado';
  end;

  -- campanha com {empresa} (gatilho outbox_fill_empresa); sem GRANT de INSERT, só avisa
  perform set_config('teste.campanha', 'nao', true);
  begin
    insert into public.message_outbox (empresa_id, to_phone, kind, body, dedup_key)
    values ('aaaaaaaa-aaaa-4aaa-8aaa-000000000001', '5511912340009', 'campanha', 'Novidades da {empresa}', 'teste:campanha');
    perform set_config('teste.campanha', 'sim', true);
  exception when insufficient_privilege then
    raise notice 'aviso: authenticated sem INSERT em message_outbox; outbox_fill_empresa não testado';
  end;
end $$;

reset role;

-- ---------- 6. Fila de mensagens com a empresa certa (postgres) -------------------------
do $$
declare
  a uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001';
  b uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001';
  ag_a text := current_setting('teste.agendamento_a');
  ag_b text := current_setting('teste.agendamento_b');
  r record; n bigint;
begin
  perform public.enqueue_automations();

  -- (dedup_key, empresa esperada, assinatura esperada no fim do texto ou null, telefone de destino ou null)
  for r in select * from (values
    ('r24:aaaaaaaa-aaaa-4aaa-8aaa-000000000011', a, 'Empresa Teste A', null::text),
    ('r24:bbbbbbbb-bbbb-4bbb-8bbb-000000000011', b, 'Empresa Teste B', null),
    ('bc:' || ag_a,                              a, 'Empresa Teste A', null),
    ('ns:' || ag_a,                              a, null,              '5511912340001'),
    ('cc:' || ag_a,                              a, 'Empresa Teste A', null),
    ('cs:' || ag_a,                              a, null,              '5511912340001'),
    ('bc:' || ag_b,                              b, 'Empresa Teste B', null),
    ('ns:' || ag_b,                              b, null,              '5511912340002'),
    ('welcome:' || current_setting('teste.cliente_nova_a'), a, 'Empresa Teste A', null)
  ) as v(dedup, empresa, assinatura, telefone) loop
    select count(*) into n from public.message_outbox m
    where m.dedup_key = r.dedup and m.empresa_id is distinct from r.empresa;
    if n > 0 then raise exception 'FALHOU: mensagem % gravada em outra empresa ou sem empresa', r.dedup; end if;
    select count(*) into n from public.message_outbox m
    where m.dedup_key = r.dedup and m.empresa_id = r.empresa
      and (r.assinatura is null or m.body like ('%— ' || r.assinatura))
      and (r.telefone is null or m.to_phone = r.telefone);
    if n <> 1 then
      raise exception 'FALHOU: mensagem % não foi enfileirada com empresa, assinatura e destino certos', r.dedup;
    end if;
  end loop;

  -- reativação: cada empresa com o próprio link e a própria assinatura
  select count(*) into n from public.message_outbox m
  where m.dedup_key like 'e30:aaaaaaaa-aaaa-4aaa-8aaa-000000000009:%' and m.empresa_id = a
    and m.body like '%https://a.teste.invalid%' and m.body like '%— Empresa Teste A';
  if n <> 1 then raise exception 'FALHOU: reativação da cliente de A sem a empresa, o link ou a assinatura de A'; end if;
  select count(*) into n from public.message_outbox m
  where m.dedup_key like 'e30:bbbbbbbb-bbbb-4bbb-8bbb-000000000009:%' and m.empresa_id = b
    and m.body like '%https://b.teste.invalid%' and m.body like '%— Empresa Teste B';
  if n <> 1 then raise exception 'FALHOU: reativação da cliente de B sem a empresa, o link ou a assinatura de B'; end if;

  -- nenhuma mensagem nova sem empresa (as do teste são todas de A ou B)
  select count(*) into n from public.message_outbox m
  where m.empresa_id is null
    and (m.client_id in (select c.id from public.clients c where c.empresa_id in (a, b))
         or m.to_phone in ('5511912340001', '5511912340002'));
  if n > 0 then raise exception 'FALHOU: % mensagem(ns) das empresas de teste gravadas sem empresa_id', n; end if;

  -- painel (seção 5)
  if current_setting('teste.admin_cancelou') = 'sim' then
    select count(*) into n from public.message_outbox m
    where m.dedup_key = 'cb:aaaaaaaa-aaaa-4aaa-8aaa-000000000005' and m.empresa_id = a
      and m.body like '%— Empresa Teste A';
    if n <> 1 then raise exception 'FALHOU: cancelamento pelo painel de A não avisou com a empresa A'; end if;
  end if;
  if current_setting('teste.campanha') = 'sim' then
    select count(*) into n from public.message_outbox m
    where m.dedup_key = 'teste:campanha' and m.empresa_id = a and m.body = 'Novidades da Empresa Teste A';
    if n <> 1 then raise exception 'FALHOU: {empresa} da campanha de A não virou o nome de A'; end if;
  end if;
  raise notice 'ok: enfileiramento grava a empresa certa (automações, confirmação, avisos, boas-vindas)';

  -- sessões e cadastros com a empresa certa
  select count(*) into n from public.client_sessions s
  where s.token_hash = public.hash_token(current_setting('teste.token_a')) and s.empresa_id = a;
  if n <> 1 then raise exception 'FALHOU: sessão do login em A não gravou a empresa A'; end if;
  select count(*) into n from public.client_sessions s
  where s.token_hash = public.hash_token(current_setting('teste.token_b')) and s.empresa_id = b;
  if n <> 1 then raise exception 'FALHOU: sessão do login em B não gravou a empresa B'; end if;
  select count(*) into n from public.clients c
  where c.phone = '5511987650004' and c.empresa_id in (a, b);
  if n <> 2 then raise exception 'FALHOU: o mesmo telefone deveria ter 1 cadastro em A e 1 em B (veio %)', n; end if;
  select count(*) into n from public.appointments x
  where x.id = 'bbbbbbbb-bbbb-4bbb-8bbb-000000000005' and x.status = 'confirmed';
  if n <> 1 then raise exception 'FALHOU: o agendamento de B foi alterado por ações de A'; end if;
  raise notice 'ok: sessões, cadastros e agendamento de B intactos';
end $$;

-- ---------- 7. Inventário das funções SECURITY DEFINER (postgres) -----------------------
-- Falha se aparecer função SECURITY DEFINER fora da lista revisada, se anon executar uma interna,
-- ou se uma função que anon executa receber empresa_id (p_empresa).
do $$
declare
  revisadas text[] := array[
    'public.is_admin()', 'public.is_empresa_admin(uuid)',
    'public.servicos_publicos(text)', 'public.galeria_publica(text)',
    'public.empresa_publica(text)', 'public.busy_slots(text, date)', 'public.busy_slots_range(text, date, date)',
    'public.day_overrides_between(text, date, date)', 'public.day_slot_hours_between(text, date, date)',
    'public.slot_hours(text)',
    'public.client_login(text, text)', 'public.client_register(text, text, text)',
    'public.client_appointments(text, text)', 'public.client_book(text, text, uuid, timestamptz, uuid[])',
    'public.client_cancel(text, text, uuid)', 'public.client_logout(text)',
    'public.register_client(uuid, text, text)',
    'public.empresa_nome(uuid)', 'public.empresa_whatsapp_avisos(uuid)', 'public.msg_assinatura(uuid)',
    'public.book_appointment(uuid, uuid, uuid, timestamptz, uuid[])', 'public.cancel_my_appointment(uuid, uuid, uuid)',
    'public.client_from_token(uuid, text)', 'public.client_issue_token(uuid, uuid)',
    'public.rate_limit_hit(text, integer, interval)',
    'public.enqueue_welcome()', 'public.enqueue_automations()', 'public.enqueue_booking_confirmation()',
    'public.notify_admin_change()', 'public.outbox_fill_empresa()'];
  -- podem ser executadas por anon (is_admin: legado, só confere auth.uid(); usada nas policies do Storage)
  publicas text[] := array[
    'public.is_admin()', 'public.servicos_publicos(text)', 'public.galeria_publica(text)',
    'public.empresa_publica(text)', 'public.busy_slots(text, date)', 'public.busy_slots_range(text, date, date)',
    'public.day_overrides_between(text, date, date)', 'public.day_slot_hours_between(text, date, date)',
    'public.slot_hours(text)',
    'public.client_login(text, text)', 'public.client_register(text, text, text)',
    'public.client_appointments(text, text)', 'public.client_book(text, text, uuid, timestamptz, uuid[])',
    'public.client_cancel(text, text, uuid)', 'public.client_logout(text)'];
  -- authenticated pode, além das públicas: o painel (confere is_empresa_admin) e a própria checagem
  painel text[] := array['public.register_client(uuid, text, text)', 'public.is_empresa_admin(uuid)'];
  oids_rev oid[]; oids_pub oid[]; oids_auth oid[]; faltando text; sobra text;
begin
  select array_agg(to_regprocedure(x)::oid),
         string_agg(x, ', ') filter (where to_regprocedure(x) is null)
    into oids_rev, faltando
  from unnest(revisadas) as x;
  if faltando is not null then
    raise exception 'Preparação: funções esperadas não encontradas (aplique 001 a 006): %', faltando;
  end if;
  select array_agg(to_regprocedure(x)::oid) into oids_pub from unnest(publicas) as x;
  select array_agg(to_regprocedure(x)::oid) into oids_auth from unnest(publicas || painel) as x;

  select string_agg(p.oid::regprocedure::text, ', ') into sobra
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.prosecdef and p.oid <> all (oids_rev);
  if sobra is not null then
    raise exception 'FALHOU: função SECURITY DEFINER fora da lista revisada (revise e inclua no teste): %', sobra;
  end if;

  select string_agg(p.oid::regprocedure::text, ', ') into sobra
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.prosecdef
    and p.prorettype <> 'trigger'::regtype
    and has_function_privilege('anon', p.oid, 'execute')
    and p.oid <> all (oids_pub);
  if sobra is not null then raise exception 'FALHOU: anon executa função SECURITY DEFINER interna: %', sobra; end if;

  select string_agg(p.oid::regprocedure::text, ', ') into sobra
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.prosecdef
    and p.prorettype <> 'trigger'::regtype
    and has_function_privilege('authenticated', p.oid, 'execute')
    and p.oid <> all (oids_auth);
  if sobra is not null then raise exception 'FALHOU: authenticated executa função SECURITY DEFINER interna: %', sobra; end if;

  select string_agg(p.oid::regprocedure::text, ', ') into sobra
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.prosecdef
    and has_function_privilege('anon', p.oid, 'execute')
    and 'p_empresa' = any (coalesce(p.proargnames, '{}'::text[]));
  if sobra is not null then raise exception 'FALHOU: função pública recebe empresa_id de fora: %', sobra; end if;

  -- controle: as públicas continuam executáveis por anon (senão o app da cliente para)
  select string_agg(x, ', ') into sobra
  from unnest(publicas) as x
  where x <> 'public.is_admin()' and not has_function_privilege('anon', to_regprocedure(x)::oid, 'execute');
  if sobra is not null then raise exception 'FALHOU (controle): anon sem EXECUTE nas funções públicas: %', sobra; end if;
  raise notice 'ok: inventário das funções SECURITY DEFINER';
end $$;

-- Nada fica gravado
rollback;
