# Multi-empresa: desenho do banco (SQL NÃO aplicado)

Estes arquivos são um desenho para revisão. Nenhum foi rodado em banco nenhum.
Base: `PLANO-SAAS.md` (decisões D1 e D5) e o estado atual de `supabase/schema.sql` + `migration-02` a `migration-20`.

- Etapa A (001 a 004): empresas, coluna `empresa_id`, unicidades por empresa e RLS por empresa.
- Funções por empresa (005 e 006, branch `feat/sql-multiempresa`): as funções SECURITY DEFINER passam a receber o
  slug (públicas) ou o `empresa_id` (painel e internas), e a fila de mensagens grava a empresa.

## Onde NÃO aplicar
- Projeto Supabase da Fanny (`bxqagokuxhbujoysxdet`): nunca.
- Projeto `jsredqtmafdlhuasuhaa`: nunca.
- Use um projeto Supabase de teste novo, só com dados fictícios.

## Ordem de aplicação (projeto de teste)
Requer PostgreSQL 15 ou mais novo (o Supabase atual atende).

0. Base atual: `supabase/schema.sql` e `migration-02.sql` a `migration-20.sql`, em ordem.
1. `001_empresas.sql`: tabelas `empresas` e `empresa_admins`, função `is_empresa_admin(p_empresa)`, RLS ligado.
2. `002_tenant_columns.sql`: coluna `empresa_id` (nula) nas 12 tabelas de negócio, com índice.
3. `003_unicidade_por_empresa.sql`: unicidades globais passam a valer por empresa; chaves compostas impedem ligar dado de A a cliente/serviço de B.
4. `004_rls_por_empresa.sql`: policies por empresa (`is_empresa_admin(empresa_id)`), anon sem acesso direto, leitura pública por slug (`servicos_publicos`, `galeria_publica`).
5. `005_funcoes_por_empresa.sql`: funções públicas por slug, `register_client` com `is_empresa_admin`, internas com `empresa_id`, token da cliente preso à empresa; apaga as versões globais.
6. `006_mensagens_por_empresa.sql`: gatilhos de mensagem e `enqueue_automations()` gravam `empresa_id` e usam link, nome e assinatura da empresa; `trg_welcome` com `is_empresa_admin`; confere que não sobrou função global.
7. `tests/isolamento.sql`: teste de isolamento (só em projeto de teste; ver abaixo).

Cada arquivo confere se o anterior foi aplicado e pode ser rodado de novo.
O número 007 fica para a branch do WhatsApp (sender); ela traz a própria ordem.

## Teste de isolamento
- Rode `tests/isolamento.sql` **só em projeto de teste**, depois de 001 a 006.
- Ele cria as empresas fictícias `empresa-teste-a` e `empresa-teste-b`, dois admins fictícios e dados nas 12 tabelas, e confere:
  - tabelas (admin de A): não lê, não altera, não apaga e não insere dados de B; não move linha de A para B; não liga agendamento de A a cliente de B;
  - anon: não lê nada direto; `servicos_publicos`, `galeria_publica`, `empresa_publica`, `busy_slots`, `busy_slots_range`, `day_overrides_between`, `day_slot_hours_between` e `slot_hours` só devolvem dados da empresa do slug (slug inexistente: nada);
  - cliente: o mesmo telefone entra em A e em B como cadastros diferentes; cadastro de B não entra em A; **token de A não lê B** (`client_appointments` e `client_cancel` com o slug de B dão `INVALID_SESSION`); **cliente de A não agenda em B** (serviço de B, extra de B, token de A no slug de B, dia aberto só em A, horários só de A); cliente de A não cancela agendamento de B;
  - painel: admin de A não cadastra cliente em B (`register_client` dá `FORBIDDEN`);
  - **enfileiramento grava a empresa certa**: confirmação, aviso de novo agendamento, cancelamento (cliente e empresa), boas-vindas, lembrete de 24 h, reativação de 30 dias, cancelamento pelo painel e campanha com `{empresa}` saem com o `empresa_id`, o link, a assinatura e o WhatsApp de aviso da própria empresa; nenhuma mensagem das empresas de teste fica sem `empresa_id`;
  - inventário: nenhuma função SECURITY DEFINER fora da lista revisada; anon e authenticated não executam as internas; nenhuma função que anon executa recebe `p_empresa`.
- Roda dentro de `BEGIN ... ROLLBACK`: nada fica gravado.
- Terminou sem erro = passou. Erro começando com `FALHOU` = vazamento (ou regra bloqueando o próprio dono). Outro erro = problema de preparação.
- Se o banco não tiver GRANT de UPDATE em `appointments` ou de INSERT em `message_outbox` para authenticated (migration-15), as verificações do cancelamento pelo painel e da campanha viram aviso, não erro.

## Tabelas de negócio
Encontradas 12 de 12: `clients`, `appointments`, `services`, `gallery_photos`, `message_outbox`, `app_settings`, `day_overrides`, `day_slot_hours`, `empresa_config`, `whatsapp_status`, `client_sessions`, `rate_limit_hits`.
Restrições globais trocadas por versões por empresa: telefone em `clients`, `dedup_key` em `message_outbox`, chave de `app_settings`, `day_overrides` por dia, `day_slot_hours` por dia, linha única de `empresa_config` e de `whatsapp_status`, e `no_overlap` de `appointments`. Nenhuma das citadas ficou de fora.

## Funções SECURITY DEFINER
Ignoram RLS. Eram 28 (grep em `supabase/*.sql`, versão final de cada uma): 25 precisavam de `empresa_id`, 3 estavam ok.
Depois da 005/006: **24 reescritas**, 1 apagada (`my_appointments`), `is_admin()` mantida só por causa das policies do Storage,
`rate_limit_hit` e `client_logout` sem mudança. As versões antigas (sem empresa) são apagadas: nenhuma fica executável.

Regras seguidas:
- **Pública (anon) recebe o slug, nunca `empresa_id`.** O slug vira `empresa_id` dentro da função (`empresa_id_do_slug`, 004).
  Slug inexistente: lista vazia, `null`, `INVALID_SESSION` ou `{ "error": "EMPRESA_NOT_FOUND" }` (login e cadastro).
- **Painel recebe `empresa_id` e confere `is_empresa_admin(empresa_id)`** (o JWT de quem chama).
- **Internas recebem `empresa_id` e não têm EXECUTE para anon nem authenticated** (o Supabase dá EXECUTE por padrão em função nova; a 005 revoga).
- **O token da cliente carrega a empresa**: `client_issue_token` grava `empresa_id` em `client_sessions`; `client_from_token(p_empresa, p_token)` só devolve a cliente se o token for daquela empresa. `client_appointments`, `client_book` e `client_cancel` recebem o slug e o token e só operam na empresa do token = empresa do slug.
- `on conflict (phone)` virou `on conflict (empresa_id, phone)` (`clients_empresa_phone_key`, 003).
- `app_settings` e `empresa_config` são lidos sempre com `empresa_id` (helpers `app_setting_da_empresa`, `slot_hours_da_empresa`, `empresa_nome(p_empresa)`); nenhuma função usa mais `where id = 1`.
- Toda mensagem enfileirada grava `empresa_id`.
- Linhas antigas, com `empresa_id` nulo (antes do backfill), não são vistas pelas funções e não geram mensagem.
- Limite de tentativas: por IP continua global; por telefone passa a ser por empresa (`login:phone15:<empresa_id>:<telefone>`).

| Antes | Depois | Arquivo | Acesso |
|---|---|---|---|
| `is_admin()` | sem mudança; sai de `register_client`, `notify_admin_change` e `trg_welcome`, fica só nas policies do Storage `galeria` | — | legado |
| `register_client(p_name, p_phone)` | `register_client(p_empresa, p_name, p_phone)`: confere `is_empresa_admin`; `on conflict (empresa_id, phone)` | 005 | authenticated |
| `book_appointment(p_client, p_service, p_starts, p_extras)` | `book_appointment(p_empresa, p_client, p_service, p_starts, p_extras)`: cliente, serviço, extras, dias, horários e aviso da empresa | 005 | interna |
| `cancel_my_appointment(p_client, p_appointment)` | `cancel_my_appointment(p_empresa, p_client, p_appointment)` | 005 | interna |
| `busy_slots(p_day)` | `busy_slots(p_slug, p_day)` | 005 | pública |
| `busy_slots_range(p_from, p_to)` | `busy_slots_range(p_slug, p_from, p_to)` | 005 | pública |
| `day_overrides_between(p_from, p_to)` | `day_overrides_between(p_slug, p_from, p_to)` | 005 | pública |
| `day_slot_hours_between(p_from, p_to)` | `day_slot_hours_between(p_slug, p_from, p_to)` | 005 | pública |
| `slot_hours()` | `slot_hours(p_slug)` (slug inexistente: `null`) | 005 | pública |
| `empresa_nome()` | `empresa_nome(p_empresa)`: `empresa_config.nome`, senão `empresas.nome` | 005 (antiga sai na 006) | interna |
| `empresa_whatsapp_avisos()` | `empresa_whatsapp_avisos(p_empresa)` | 005 (idem) | interna |
| `msg_assinatura()` | `msg_assinatura(p_empresa)` | 005 (idem) | interna |
| `empresa_publica()` | `empresa_publica(p_slug)`: json com `slug`, `nome`, `whatsapp`, `endereco`, `mensagem_boas_vindas`, ou `null` | 005 | pública (+ service_role) |
| `client_from_token(p_token)` | `client_from_token(p_empresa, p_token)` | 005 | interna |
| `client_issue_token(p_client)` | `client_issue_token(p_empresa, p_client)`: grava `empresa_id` na sessão | 005 | interna |
| `client_login(p_telefone)` | `client_login(p_slug, p_telefone)`: telefone procurado só na empresa | 005 | pública |
| `client_register(p_nome, p_telefone)` | `client_register(p_slug, p_nome, p_telefone)`; `on conflict (empresa_id, phone)` | 005 | pública |
| `client_appointments(p_token)` | `client_appointments(p_slug, p_token)` | 005 | pública |
| `client_book(p_token, p_service, p_starts, p_extras)` | `client_book(p_slug, p_token, p_service, p_starts, p_extras)` | 005 | pública |
| `client_cancel(p_token, p_appointment)` | `client_cancel(p_slug, p_token, p_appointment)` | 005 | pública |
| `enqueue_welcome()` (gatilho) | grava `empresa_id`; link, nome, abertura e assinatura da empresa; `trg_welcome` com `is_empresa_admin(new.empresa_id)` | 006 | gatilho |
| `enqueue_automations()` | mesma assinatura (o sender chama sem parâmetro); passa por todas as empresas e cada linha leva o `empresa_id` do agendamento | 006 | service_role |
| `enqueue_booking_confirmation()` (gatilho) | grava `empresa_id`; link e assinatura da empresa | 006 | gatilho |
| `notify_admin_change()` (gatilho) | `is_empresa_admin(new.empresa_id)` no lugar de `is_admin()`; grava `empresa_id` | 006 | gatilho |
| `outbox_fill_empresa()` (gatilho) | `{empresa}` vira o nome da empresa da linha | 006 | gatilho |
| `rate_limit_hit(text, int, interval)` | sem mudança (o balde por telefone leva a empresa) | — | interna |
| `client_logout(p_token)` | sem mudança | — | pública |
| `my_appointments(uuid)` | apagada (sem uso desde a migration-12) | 005 | — |

Novas internas, SECURITY INVOKER (só chamadas de dentro das funções acima, sem EXECUTE para anon/authenticated):
`app_setting_da_empresa(p_empresa, p_key)` e `slot_hours_da_empresa(p_empresa)`.
SECURITY DEFINER das etapas anteriores, já por empresa: `is_empresa_admin(uuid)` (001), `servicos_publicos(text)` e `galeria_publica(text)` (004).

Contrato com o front: os nomes e a ordem dos parâmetros são os que a branch `feat/front-multiempresa` envia (`src/lib/api.js`).

## Sem validação em banco
Não há Postgres onde isto foi escrito. O que foi feito:
- Sintaxe conferida com o parser real do PostgreSQL (libpg_query, versão 18, em WASM, fora do repositório): 001 a 006 e o
  teste passam sem erro, incluindo o corpo de cada função plpgsql e SQL, cada bloco `DO` e cada expressão SQL dentro do
  plpgsql. O verificador acusou erros colocados de propósito (parêntese, ponto e vírgula, palavra-chave).
- Nomes de colunas, tipos de retorno e chamadas entre funções conferidos à mão com `schema.sql`, `migration-02` a `20`, 002 e 003.

O parser não confere se tabela, coluna, tipo, permissão e comportamento existem/funcionam. **Nenhuma função abaixo foi executada.**
Pontos que só o banco confirma:

| Função | O que conferir no banco |
|---|---|
| `register_client`, `client_register` | `on conflict (empresa_id, phone)` usando a restrição `unique nulls not distinct` da 003 como árbitro (esperado: funciona no PG 15+). |
| gatilho `trg_welcome` | `WHEN (public.is_empresa_admin(new.empresa_id))`: dispara para a admin da empresa (via `register_client`) e não dispara no cadastro público. |
| `client_login`, `client_register`, `client_book`, `client_appointments`, `client_cancel` | chamada pelo PostgREST com parâmetros nomeados (`p_slug`, `p_token`...) depois de `notify pgrst, 'reload schema'`; erros `INVALID_SESSION`, `EMPRESA_NOT_FOUND`. |
| `client_from_token`, `client_issue_token` | token emitido em A recusado em B; sessão grava `empresa_id` (chave composta da 003). |
| `book_appointment`, `cancel_my_appointment` | regras de dia/horário por empresa, `no_overlap` por empresa (23P01), aviso para o WhatsApp da empresa. |
| `busy_slots`, `busy_slots_range`, `day_overrides_between`, `day_slot_hours_between`, `slot_hours`, `empresa_publica` | funções SQL: o corpo é validado na criação (tabelas e funções citadas precisam existir; a ordem dentro da 005 respeita isso). |
| `empresa_nome`, `empresa_whatsapp_avisos`, `msg_assinatura`, `app_setting_da_empresa`, `slot_hours_da_empresa` | idem; e chamadas de dentro de SECURITY DEFINER sem EXECUTE para anon. |
| `enqueue_automations`, `enqueue_welcome`, `enqueue_booking_confirmation`, `notify_admin_change`, `outbox_fill_empresa` | textos com `format()`/`E'...'` e `empresa_id` em cada linha da fila; `enqueue_automations()` chamada pelo sender com service_role. |
| conferências da 006 e seção 7 do teste | `has_function_privilege('anon', ...)` e `to_regprocedure` (papéis do Supabase). |
| `tests/isolamento.sql` | `set_config('teste.*', ..., true)` lido por `current_setting` entre blocos e entre papéis. |

## O que quebra ou muda para o app
- **Front da `main`** (sem slug): para de funcionar com a 005 (as funções sem slug deixam de existir). A branch `feat/front-multiempresa` já usa as assinaturas novas.
- **Leitura pública de `services` e `gallery_photos`**: anon perdeu o acesso direto na 004. A leitura passa a ser só por `servicos_publicos(slug)` e `galeria_publica(slug)` (004, sem mudança aqui); o front da branch `feat/front-multiempresa` já usa as duas.
- **Sender (não mexido aqui; fica para a branch do WhatsApp):**
  - lê e grava `whatsapp_status` com `.eq('id', 1)`;
  - no modo teste chama `empresa_publica()` sem slug, que deixa de existir (o sender só registra aviso e segue sem o nome);
  - lê a fila inteira e envia tudo por um número só: não rodar o sender atual num banco com mais de uma empresa;
  - `enqueue_automations()` continua sem parâmetro e agora grava `empresa_id` em cada linha: o sender por empresa pode filtrar a fila por `empresa_id`.
- **Tokens de cliente emitidos antes** (sessões sem `empresa_id`): deixam de valer; a cliente entra de novo só com o telefone.
- **Login e cadastro da cliente**: novo código `EMPRESA_NOT_FOUND` (slug inexistente).
- **Painel**: `register_client` passa a pedir `p_empresa`; as leituras de horários pelo painel (`day_overrides_between`, `day_slot_hours_between`, `slot_hours`) usam o slug da empresa.
- Linhas com `empresa_id` nulo (antes do backfill) somem para todos e não geram mensagens.

## O que ainda NÃO foi feito
- Backfill: preencher `empresa_id` nas linhas existentes (primeiro `clients` e `services`, depois as tabelas filhas, por causa das chaves compostas).
- NOT NULL em `empresa_id` e troca das unicidades por chave primária (`app_settings`, `day_overrides`, `day_slot_hours`, `empresa_config`, `whatsapp_status`); tirar a coluna `id` de `empresa_config` e `whatsapp_status` (nenhuma função usa mais `id = 1`); tirar o `coalesce` do `no_overlap`.
- ~~Reescrever as 25 funções SECURITY DEFINER~~: feito na 005/006 (24 reescritas; `is_admin()` fica só nas policies do Storage). **Não executadas em banco** (ver "Sem validação em banco").
- Troca do front: rota por slug, `empresa_id` em toda consulta e gravação do painel, login do painel sem `VITE_ADMIN_EMAIL`, leitura pública pelas funções por slug.
- Storage: pasta por empresa no bucket `galeria` e policies por empresa (hoje usam `is_admin()`); depois disso, aposentar `is_admin()`.
- Sender com uma sessão de WhatsApp por empresa (etapa D), `whatsapp_status` por empresa e leitura da fila por `empresa_id`.
- Campos de marca em `empresa_config` (slogan, logo, fundo, cores, Instagram, Pix) para `empresa_publica(slug)` devolver (etapa E); hoje o front usa os do arquivo de configuração.
- `minhas_empresas()` (empresas do usuário logado) para abrir o painel sem slug.
- Aposentar `admins` / `is_admin()`; GRANT de escrita em `services` para o painel (pendência da migration-15); bloqueio de troca de `empresa_id` por gatilho; lista de slugs reservados (admin, painel, api).
- Desempenho: `is_empresa_admin(empresa_id)` roda linha a linha; com muitas empresas, trocar por `empresa_id = any (minhas_empresas())`. `enqueue_automations()` chama `msg_assinatura` por linha (bom para dezenas de empresas; revisar se crescer).
- Consolidar tudo em `supabase/migrations/` para o Supabase CLI (decisão D8 do plano).
