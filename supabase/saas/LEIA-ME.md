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
8. `007_whatsapp_por_empresa.sql` (branch `feat/sender-multiempresa`, NÃO aplicado): `whatsapp_status` com uma linha por empresa para o sender multi-empresa. Requer 001 a 003 (confere); rodar depois da 004. Não depende de 005/006 (não fazem parte desta branch). Ver a seção "Sender".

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

## O que quebra no app atual se 003 e 004 forem aplicadas
- `register_client` e `client_register` (`on conflict (phone)`): erro até serem reescritas.
- Painel: upsert em `app_settings`, `day_overrides` e `day_slot_hours` pela chave antiga; leitura de linhas com `empresa_id` nulo (somem para todos).
- App da cliente: `select` direto em `services` e `gallery_photos` (anon perdeu acesso; usar `servicos_publicos(slug)` e `galeria_publica(slug)`).
- Sender da `main`: lê e grava `whatsapp_status` com `.eq('id', 1)`; não rodar esse sender num banco com mais de uma empresa. O sender da branch `feat/sender-multiempresa` usa `empresa_id` (seção "Sender") e precisa da 007.
- Painel, aba WhatsApp (`src/components/admin/AdminWhatsApp.jsx`): lê e pede comando com `.eq('id', 1)`. Depois da 007, linhas novas não têm `id`; a aba precisa passar a usar a linha da própria empresa (`empresa_id`).

## O que ainda NÃO foi feito
- Backfill: preencher `empresa_id` nas linhas existentes (primeiro `clients` e `services`, depois as tabelas filhas, por causa das chaves compostas).
- NOT NULL em `empresa_id` e troca das unicidades por chave primária (`app_settings`, `day_overrides`, `day_slot_hours`, `empresa_config`, `whatsapp_status`); tirar a coluna `id` de `empresa_config` e `whatsapp_status` (nenhuma função usa mais `id = 1`); tirar o `coalesce` do `no_overlap`.
- ~~Reescrever as 25 funções SECURITY DEFINER~~: feito na 005/006 (24 reescritas; `is_admin()` fica só nas policies do Storage). **Não executadas em banco** (ver "Sem validação em banco").
- Troca do front: rota por slug, `empresa_id` em toda consulta e gravação do painel, login do painel sem `VITE_ADMIN_EMAIL`, leitura pública pelas funções por slug.
- Storage: pasta por empresa no bucket `galeria` e policies por empresa (hoje usam `is_admin()`); depois disso, aposentar `is_admin()`.
- Sender com uma sessão de WhatsApp por empresa (etapa D), `whatsapp_status` por empresa e leitura da fila por `empresa_id`.
- Campos de marca em `empresa_config` (slogan, logo, fundo, cores, Instagram, Pix) para `empresa_publica(slug)` devolver (etapa E); hoje o front usa os do arquivo de configuração.
- `minhas_empresas()` (empresas do usuário logado) para abrir o painel sem slug.
- NOT NULL em `empresa_id` e troca das unicidades por chave primária (`app_settings`, `day_overrides`, `day_slot_hours`, `empresa_config`, `whatsapp_status`); tirar a coluna `id` de `empresa_config` e `whatsapp_status`; tirar o `coalesce` do `no_overlap`.
- Reescrever as 25 funções SECURITY DEFINER marcadas acima (com slug ou `empresa_id`).
- ~~Troca do front~~: feita na branch `feat/front-multiempresa`, sem teste de ponta a ponta (ver seção **Front** abaixo).
- Storage: pasta por empresa no bucket `galeria` e policies por empresa (hoje usam `is_admin()`).
- Sender com uma sessão de WhatsApp por empresa (etapa D): código feito na branch `feat/sender-multiempresa`, sem teste com WhatsApp real (seção "Sender"). A tabela `whatsapp_status` por empresa (007) está desenhada mas **ainda precisa ser criada** no banco de teste: nada foi aplicado.
- Aposentar `admins` / `is_admin()`; GRANT de escrita em `services` para o painel (pendência da migration-15); bloqueio de troca de `empresa_id` por gatilho; lista de slugs reservados (admin, painel, api).
- Desempenho: `is_empresa_admin(empresa_id)` roda linha a linha; com muitas empresas, trocar por `empresa_id = any (minhas_empresas())`. `enqueue_automations()` chama `msg_assinatura` por linha (bom para dezenas de empresas; revisar se crescer).
- Consolidar tudo em `supabase/migrations/` para o Supabase CLI (decisão D8 do plano).

## Sender
Código em `sender/index.js` (branch `feat/sender-multiempresa`). Banco: precisa de 001 a 004 e da `007_whatsapp_por_empresa.sql`, **nenhuma aplicada**.

**Pendente no banco:** a tabela `whatsapp_status` por empresa ainda precisa ser criada (aplicar a 007 no projeto de teste). A 007 garante `empresa_id` com uma linha por empresa (unique), as colunas que o sender usa (`status`, `qr`, `qr_at`, `numero`, `comando`, `comando_em`, `heartbeat_at`, `ultimo_erro`, `ultimo_codigo`, `updated_at`), cria `ativo` (padrão false; linha ativa sem `empresa_id` é recusada), o status `desativado`, o índice da fila por empresa em `message_outbox` e tira o padrão `id = 1` (linhas novas ficam sem `id`, assim sender/painel antigos com `.eq('id', 1)` não alcançam a linha de nenhuma empresa).

Como funciona:
- Lista de empresas: a cada 5 s, uma leitura de `whatsapp_status` (com `empresas.slug` e `nome`) onde `empresa_id` não é nulo. `ativo = true` abre a sessão; `ativo = false` (ou linha apagada) fecha a sessão sem logout e sem apagar a pasta. A linha antiga (`id = 1`, sem `empresa_id`) é ignorada.
- Uma sessão por empresa: pasta própria `AUTH_DIR/<empresa_id>` (padrão `sender/auth_state/<empresa_id>`) e um socket Baileys próprio em memória, com geração, timers, fila, `busy` e comandos separados. Sessão só é criada com `empresa_id` em formato uuid. A pasta antiga (uma empresa só, direto em `auth_state/`) não é usada nem copiada: o sender só avisa no log. Apagar sessão só aceita uma pasta `<uuid>` direto dentro de `AUTH_DIR`.
- Fila: cada sessão lê só `message_outbox` com o `empresa_id` dela (o telefone da cliente vem pela chave composta `message_outbox_empresa_client_fkey` da 003) e envia pela conexão dela. A pausa entre envios (`MIN_GAP_MS` a `MAX_GAP_MS`) é contada por sessão: uma empresa não espera a outra. `enqueue_automations()` roda no máximo uma vez por ciclo (`POLL_SEC`) para o banco todo.
- Status: cada sessão grava só na linha dela (`.eq('empresa_id', ...)`). Heartbeat a cada 30 s nas linhas das empresas com sessão no processo.
- Comandos do painel (`novo_qr`, `desconectar`): o comando de uma linha vai só para a sessão da empresa daquela linha e só apaga a pasta dela. Empresa com `ativo = false`: `desconectar` apaga a pasta dela; `novo_qr` é recusado (fica `ultimo_erro`) e o comando é limpo.
- Teste: `npm run test-send -- <slug> [numero]`. Precisa do Supabase (a empresa e a pasta vêm da tabela `empresas`). Sem slug, só funciona se houver uma empresa cadastrada. Não grava status nem lê a fila.
- QR em arquivo: `sender/qr/<slug>.png` (no `.gitignore`).

Limites conhecidos:
- `enqueue_automations()` e os gatilhos ainda gravam a fila **sem `empresa_id`**: essas mensagens não são enviadas por nenhuma sessão até as funções serem reescritas (lista acima) e o backfill feito.
- A aba WhatsApp do painel ainda usa `.eq('id', 1)` (ver "O que quebra").
- Para aproveitar a sessão antiga de `auth_state/`, mova os arquivos à mão só para a pasta da empresa dona daquele número.
- Rodar o teste e o sender ao mesmo tempo para a mesma empresa derruba as duas conexões (igual a antes).
- Ainda não feito (plano, etapa D): limite diário por empresa, modo simulação (sem enviar).

**Sem teste:**
- Validado só com `node --check` em todos os `.js` do sender (sintaxe). O sender não foi rodado: não há banco nem QR neste ambiente.
- Nada foi testado com WhatsApp real: conexão por QR, envio, reconexão, 401, `novo_qr`, `desconectar`, ligar/desligar empresa, heartbeat, `--test` com slug.
- Não testado contra o PostgREST: o embed `clients!message_outbox_empresa_client_fkey(phone)`, o filtro `.not('empresa_id', 'is', null)` com `empresas!inner(...)` e o `update ... .in('empresa_id', ...)` do heartbeat.
- A 007 não foi aplicada em banco nenhum (nem a 001 a 004).
- Falta o teste do plano (etapa D): dois números de teste juntos, mensagem de A só pelo número de A, desconectar A sem afetar B, reiniciar o processo sem pedir QR de novo.

## Front
Branch `feat/front-multiempresa`. Só código do front (`src/`); nenhum SQL foi aplicado nem criado.
O front já chama as funções **com as assinaturas novas** abaixo. Enquanto elas não forem reescritas no banco,
o app não funciona contra banco nenhum (nem o atual, nem um com 001 a 004): o PostgREST não encontra a função
com os parâmetros novos.

### Como a empresa é escolhida (slug)
`src/lib/slug.js`, lido uma vez quando o app abre:
1. subdomínio de `VITE_DOMINIO_BASE` (produção): `minha-empresa.<VITE_DOMINIO_BASE>` -> `minha-empresa` (um nível só);
2. primeiro trecho do caminho (dev, ou hospedagem sem subdomínio): `/minha-empresa` -> `minha-empresa`;
3. `VITE_EMPRESA_SLUG` do `.env` (fallback).
Formato igual ao de `empresas.slug` (`^[a-z0-9-]{3,40}$`); `www`, `app`, `api`, `admin`, `painel`, `assets`, `static` nunca viram slug.
Sem slug, ou com `empresa_publica` devolvendo `null`, o app mostra "Empresa não encontrada" (fora do modo demo).
Nenhum slug real no código.

### Funções que o front chama (contrato para a reescrita do banco)
Já existem no pacote (001/004): `is_empresa_admin(p_empresa uuid)`, `servicos_publicos(p_slug text)`, `galeria_publica(p_slug text)`.

**Faltam** (hoje existem sem `p_slug`/`p_empresa`, ou não existem):

| Chamada do front | Observação |
|---|---|
| `empresa_publica(p_slug)` | json ou `null` (slug sem empresa). Campos lidos: `nome`, `slogan`, `logo_url`, `imagem_fundo_url`, `cor_primaria`, `cor_secundaria`, `whatsapp`, `instagram`, `pix_chave`, `pix_nome_titular`, `pix_cidade`, `endereco`, `mensagem_boas_vindas`. Campo vazio = vale `src/config/empresa.js`. Erro na chamada = vale `src/config/empresa.js` inteiro. |
| `client_login(p_slug, p_telefone)` | procura o telefone só na empresa do slug; o token emitido grava `empresa_id` na sessão. |
| `client_register(p_slug, p_nome, p_telefone)` | cria a cliente com o `empresa_id` do slug. |
| `client_book(p_slug, p_token, p_service, p_starts, p_extras)` | recusar token de outra empresa e serviço de outra empresa. |
| `client_appointments(p_slug, p_token)` / `client_cancel(p_slug, p_token, p_appointment)` | conferir token x empresa do slug. |
| `client_logout(p_token)` | sem mudança. |
| `busy_slots(p_slug, p_day)`, `busy_slots_range(p_slug, p_from, p_to)`, `day_overrides_between(p_slug, p_from, p_to)`, `day_slot_hours_between(p_slug, p_from, p_to)`, `slot_hours(p_slug)` | leituras públicas de horários, só da empresa do slug. |
| `register_client(p_empresa, p_name, p_phone)` | painel; conferir `is_empresa_admin(p_empresa)` e gravar `empresa_id`. |

**Falta a função de descoberta da empresa do usuário** (ex.: `minhas_empresas()`): não existe na 001. O painel
não depende dela enquanto for aberto pelo endereço da empresa: depois do login faz `select id, slug, nome from
empresas where slug = <slug>` (a policy `empresas_admin_select` só devolve empresas que o usuário administra) e
confirma com `rpc('is_empresa_admin', { p_empresa })`. Ela será necessária para abrir o painel sem slug
(tela "escolha a empresa").

### Painel
- Login: e-mail + senha do Supabase Auth (`signInWithPassword`). Sem vínculo com a empresa do slug: a sessão é
  encerrada e aparece "Este usuário não tem acesso ao painel desta empresa". `VITE_ADMIN_EMAIL` ficou só como
  e-mail sugerido no campo, para testes.
- Todo insert/upsert leva `empresa_id` da empresa do admin; todo update/delete e toda leitura direta filtram por
  `empresa_id` (o `empresa_id` nunca é alterado por update).
- Upserts usam as unicidades da 003: `app_settings` com `onConflict: 'empresa_id,key'`; `day_overrides` e
  `day_slot_hours` com `onConflict: 'empresa_id,day'`.
- `whatsapp_status`: lido e atualizado por `empresa_id` (antes `id = 1`). Precisa de uma linha por empresa.
- Fotos: arquivo vai para `galeria/<empresa_id>/...` no Storage; as policies do Storage ainda são `is_admin()` (sem pasta por empresa).
- Aba Fotos (galeria da empresa) e app da cliente leem a galeria por `galeria_publica(p_slug)`. A lista de serviços do
  painel (inclui inativos) lê a tabela `services` filtrada por `empresa_id`; a da cliente usa `servicos_publicos(p_slug)`.

### Cliente final
- Mesma experiência. A cliente logada fica no navegador por empresa (`agenda-cliente:<slug>`): o token de uma empresa
  não é usado em outra. Quem estava logada na chave antiga (`agenda-cliente`) entra de novo uma vez, só com o telefone.

### Sem teste de ponta a ponta (não há banco com as funções novas)
Validado só: `npm run build` passa; leitura do slug testada com hosts/caminhos fictícios no Node.
**Não testado** contra banco:
- login/cadastro da cliente, agendar, ver e cancelar horários (dependem das funções com `p_slug`);
- carga de `empresa_publica(p_slug)` (nome, cores, logo, Pix, Instagram) e a tela "Empresa não encontrada";
- login do painel com e-mail + senha, conferência em `empresas` / `is_empresa_admin` e recusa de usuário sem vínculo;
- cada gravação do painel com `empresa_id` (clientes, agendamentos, serviços, galeria, horários, dias fechados,
  mensagem em massa) contra as policies da 004 e as unicidades da 003 (`onConflict`);
- `register_client(p_empresa, ...)`; aba WhatsApp por `empresa_id`; upload e exclusão de fotos em `<empresa_id>/`;
- isolamento no navegador (admin de A no endereço de B; cliente de A no endereço de B).

### Pendências do front
- `manifest.json` ainda é um só (gerado no build, `start_url: '/'`): app instalado a partir de `/<slug>` abre em `/`
  (com subdomínio não há problema). Título e cores já são aplicados em tempo de execução.
- Links de convite/recuperação de senha do Supabase precisam voltar para o endereço da empresa (redirect com o slug).
- Escrita em `services` pelo painel continua dependendo do GRANT pendente da migration-15.
- O `sender/` não foi alterado (continua com `empresa_publica()` sem slug e `whatsapp_status` `id = 1`).

---

# Cadastro de autoatendimento com Hotmart (008) — NÃO APLICADO

A cliente compra na Hotmart, cai na ficha `https://<dominio>/cadastro?transaction=...` e preenche os dados da empresa. Quando a Hotmart avisa a compra aprovada, o sistema cria a empresa e o administrador. Antes disso, a ficha mostra "Aguardando confirmação do pagamento".

## Arquivos
- `008_cadastro_hotmart.sql`: colunas `whatsapp`, `endereco`, `cor_principal` em `empresas`; tabelas `compras_hotmart` e `fichas_pendentes`; RLS ligado sem policy (só service_role).
- `supabase/functions/hotmart-webhook/`: recebe o aviso da Hotmart.
- `supabase/functions/cadastro-ficha/`: recebe a ficha.
- `supabase/functions/_shared/`: validação (`validacao.ts`) e criação da empresa (`criacao.ts`).
- `src/pages/Cadastro.jsx`: a ficha (só em `/cadastro`).
- `tests/cadastro_validacao.mjs`: testes sem rede e sem banco. Rode `node tests/cadastro_validacao.mjs`.

## Ordem de aplicação
1. Projeto de TESTE novo (nunca o projeto da Fanny nem o `jsredqtmafdlhuasuhaa`).
2. Base atual: `supabase/schema.sql` e `migration-02.sql` a `migration-20.sql`, nessa ordem.
3. `001_empresas.sql`
4. `002_tenant_columns.sql`
5. `003_unicidade_por_empresa.sql`
6. `004_rls_por_empresa.sql`
7. `008_cadastro_hotmart.sql` (a pasta não tem `005`, `006` nem `007`; a `008` só exige a tabela `empresas` da `001`).
8. `009_envio_email.sql` (registro do e-mail de boas-vindas; exige a `compras_hotmart` da `008`). Ver "Envio de boas-vindas".

## Criar o produto na Hotmart
1. Crie o produto (curso, assinatura ou serviço) no painel da Hotmart.
2. Em "Página de obrigado" (ou redirecionamento após a compra), use a ficha: `https://<dominio>/cadastro?transaction={{transaction}}`. Confira na Hotmart o nome exato do marcador do código da compra.
3. Em Ferramentas, configure o webhook (postback) do produto:
   - URL: `https://<ID-DO-PROJETO>.supabase.co/functions/v1/hotmart-webhook`
   - Evento: compra aprovada (`PURCHASE_APPROVED`).
   - Token: a Hotmart mostra o campo de token (hottok). Copie esse valor e guarde no cofre de senhas. Não coloque no código, no chat nem no Git.

## Segredo do token (dona do projeto)
Com login no Supabase CLI (`supabase login` e `supabase link --project-ref <ID-DO-PROJETO>`), defina o segredo:

```
supabase secrets set HOTMART_HOTTOK=<token-copiado-da-hotmart>
```

Sem esse segredo, o webhook responde 500 e não cria nada. `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` já vêm no ambiente das funções; não precisam ser definidos à mão.

## Publicar as funções (a dona roda, com o login dela)
```
supabase functions deploy hotmart-webhook --no-verify-jwt
supabase functions deploy cadastro-ficha --no-verify-jwt
```
`--no-verify-jwt` é necessário: a Hotmart não envia login, e a ficha é pública (o front não leva nenhuma chave). A proteção do webhook é o token (HOTMART_HOTTOK).

## Front
- Defina `VITE_CADASTRO_URL` com a URL da função `cadastro-ficha` (`https://<ID-DO-PROJETO>.supabase.co/functions/v1/cadastro-ficha`) no `.env` local e no ambiente de build. Vazia = ficha indisponível. Não é segredo.

## Regras já no código
- Slug: minúsculas, números e hífen, 3 a 40 caracteres, sem começar nem terminar com hífen; reservados: www, painel, api, admin, app, cadastro, login.
- Criação só com compra `APPROVED` e token válido. Compra sem ficha fica `aguardando_ficha`.
- Idempotência: compra `concluida` não cria outra empresa. Aviso repetido responde 200.
- Ordem de criação: usuário, empresa, vínculo. Se uma etapa falha, desfaz as anteriores e marca `erro_criacao` (a Hotmart reenvia o aviso).
- Senha do administrador: fica em `fichas_pendentes` até a empresa ser criada e depois é apagada (null). Enquanto a compra não é aprovada, ela fica guardada em texto no banco (acessível só por service_role).

## Pendências conhecidas
- Uma ficha por compra. Se a cliente errar depois do envio, a correção precisa ser feita pelo suporte (o banco não aceita nova ficha).
- Slug que vira conflito depois da ficha (outra empresa pegou antes da aprovação) fica em `erro_slug`; hoje a correção é manual.
- A ficha não tem login: quem tiver o código da compra pode enviar a ficha antes da cliente. Avaliar um segundo fator (e-mail do comprador) antes de vender em escala.
- Testes de Deno (funções) não existem; a verificação feita foi `deno check` (tipos) e os testes de `validacao.ts`.

---

# Envio de boas-vindas (009) — NÃO APLICADO, sem chave configurada

Logo depois de criar a empresa (cadastro-ficha ou hotmart-webhook), a função envia um e-mail de boas-vindas para o e-mail do administrador informado na ficha, pela API do Resend. Nenhuma chave está no código nem no Git: enquanto a dona não configurar os segredos, nada é enviado.

## O que é enviado
- Assunto: "Seu painel da Agenda Online está pronto".
- Texto simples e HTML simples, em português: saudação com o nome da empresa; endereço do painel `https://<slug>.<DOMINIO_BASE>/admin`; lembrete de que o acesso é com o e-mail e a senha cadastrados na ficha; parágrafo de suporte com o WhatsApp de `SUPORTE_WHATSAPP`.
- A senha **nunca** vai no e-mail (o envio só recebe nome, slug e e-mail). O nome da empresa é escapado no HTML.

## Arquivos
- `supabase/functions/_shared/email.ts`: monta assunto, texto e HTML (função pura).
- `supabase/functions/_shared/enviarEmail.ts`: POST em `https://api.resend.com/emails`, com `Authorization: Bearer <RESEND_API_KEY>` e tempo limite de 10 segundos.
- `supabase/functions/_shared/criacao.ts`: chama o envio depois que a empresa, o usuário e o vínculo foram criados.
- `009_envio_email.sql`: coluna `email_boas_vindas_enviado_em` (nula) em `compras_hotmart`.
- `tests/email_boas_vindas.mjs`: testes sem rede e sem Resend. Rode `node tests/email_boas_vindas.mjs`.

## Regras
- O envio nunca desfaz a criação: sem configuração ou com falha do Resend, a empresa continua criada e a função responde sucesso. O erro (`EMAIL_NAO_CONFIGURADO`, `FALHA_ENVIO` ou `DADOS_INVALIDOS`) vai para o log da função (Supabase > Edge Functions > Logs), sem chave nem senha. `compras_hotmart` não tem campo de observação, então o erro fica só no log.
- Um e-mail por empresa: o envio só acontece no momento da criação; aviso repetido da Hotmart responde "Já processado" sem reenviar. Com a 009 aplicada, a linha da compra também guarda quando o e-mail foi enviado e impede um segundo envio; o Resend recebe ainda o cabeçalho `Idempotency-Key: boas-vindas-<slug>`.
- Sem a 009, o envio funciona igual e o log avisa que falta a migração.
- Para achar empresas criadas sem e-mail (para reenviar à mão): consulta no fim de `009_envio_email.sql`.

## Variáveis de ambiente (segredos das Edge Functions)
| Variável | Exemplo | Para quê |
|---|---|---|
| `RESEND_API_KEY` | (chave criada no Resend) | autenticação na API do Resend. Sem ela, não envia (`EMAIL_NAO_CONFIGURADO`). |
| `EMAIL_REMETENTE` | `Agenda Online <nao-responda@seudominio.com.br>` | remetente; o domínio tem de estar verificado no Resend. Sem ela, não envia. |
| `DOMINIO_BASE` | `seudominio.com.br` | monta o link `https://<slug>.<DOMINIO_BASE>/admin`. Sem ela, não envia. |
| `SUPORTE_WHATSAPP` | `5511999999999` | WhatsApp do suporte, só dígitos com DDI. Sem ela, não envia. |

## Como a dona configura
1. Crie a conta no Resend (resend.com).
2. Em Domains, adicione o domínio do remetente e crie no DNS os registros que o Resend mostrar (SPF, DKIM). Espere o domínio aparecer como verificado.
3. Em API Keys, crie uma chave só com permissão de envio ("Sending access"). Copie e guarde no cofre de senhas. **Nunca cole a chave no chat, no código nem no Git.**
4. Com login no Supabase CLI (`npx --yes supabase@2 login` e `npx --yes supabase@2 link --project-ref <ID-DO-PROJETO>`), defina os segredos no terminal (troque os valores):

```
npx --yes supabase@2 secrets set RESEND_API_KEY=...
npx --yes supabase@2 secrets set EMAIL_REMETENTE="Agenda Online <nao-responda@seudominio.com.br>"
npx --yes supabase@2 secrets set DOMINIO_BASE=seudominio.com.br
npx --yes supabase@2 secrets set SUPORTE_WHATSAPP=5511999999999
```

5. Aplique `009_envio_email.sql` no projeto de TESTE, **depois** da `008_cadastro_hotmart.sql` (ordem: ... `008_cadastro_hotmart.sql`, `009_envio_email.sql`).
6. Publique de novo as duas funções (seção "Publicar as funções" acima), porque o código compartilhado mudou.
7. Faça uma compra de teste e confira a caixa de entrada do e-mail da ficha e o log da função.
