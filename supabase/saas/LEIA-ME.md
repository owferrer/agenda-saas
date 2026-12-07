# Etapa A: desenho multi-empresa (SQL NÃO aplicado)

Estes arquivos são um desenho para revisão. Nenhum foi rodado em banco nenhum.
Base: `PLANO-SAAS.md` (decisões D1 e D5) e o estado atual de `supabase/schema.sql` + `migration-02` a `migration-20`.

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
5. `tests/isolamento.sql`: teste de isolamento (só em projeto de teste; ver abaixo).
6. `007_whatsapp_por_empresa.sql` (branch `feat/sender-multiempresa`, NÃO aplicado): `whatsapp_status` com uma linha por empresa para o sender multi-empresa. Requer 001 a 003 (confere); rodar depois da 004. Não depende de 005/006 (não fazem parte desta branch). Ver a seção "Sender".

Cada arquivo confere se o anterior foi aplicado e pode ser rodado de novo.

## Teste de isolamento
- Rode `tests/isolamento.sql` **só em projeto de teste**, depois de 001 a 004.
- Ele cria as empresas fictícias `empresa-teste-a` e `empresa-teste-b`, dois admins fictícios e dados nas 12 tabelas, e confere: admin de A não lê, não altera, não apaga e não insere dados de B; não move linha de A para B; não liga agendamento de A a cliente de B; anon não lê nada direto; as funções por slug só devolvem dados da empresa do slug e nunca fotos de clientes.
- Roda dentro de `BEGIN ... ROLLBACK`: nada fica gravado.
- Terminou sem erro = passou. Erro começando com `FALHOU` = vazamento (ou policy bloqueando o próprio dono). Outro erro = problema de preparação.

## Tabelas de negócio
Encontradas 12 de 12: `clients`, `appointments`, `services`, `gallery_photos`, `message_outbox`, `app_settings`, `day_overrides`, `day_slot_hours`, `empresa_config`, `whatsapp_status`, `client_sessions`, `rate_limit_hits`.
Restrições globais trocadas por versões por empresa: telefone em `clients`, `dedup_key` em `message_outbox`, chave de `app_settings`, `day_overrides` por dia, `day_slot_hours` por dia, linha única de `empresa_config` e de `whatsapp_status`, e `no_overlap` de `appointments`. Nenhuma das citadas ficou de fora.

## Funções SECURITY DEFINER que precisam de revisão
Ignoram RLS. 28 existentes (grep em `supabase/*.sql`, versão final de cada uma): 25 precisam de `empresa_id`, 3 estão ok.

| Função | Última versão | Situação |
|---|---|---|
| `is_admin()` | schema.sql | precisa de empresa_id (trocar por `is_empresa_admin`; ainda usada em `register_client`, `notify_admin_change`, gatilho `trg_welcome` e policies do Storage `galeria`) |
| `register_client(text, text)` | migration-12 | precisa de empresa_id (`on conflict (phone)` quebra com a 003) |
| `book_appointment(uuid, uuid, timestamptz, uuid[])` | migration-13 | precisa de empresa_id (lê services, day_overrides, day_slot_hours e app_settings sem filtro) |
| `cancel_my_appointment(uuid, uuid)` | migration-13 | precisa de empresa_id |
| `busy_slots(date)` | migration-08 | precisa de empresa_id (anon vê horários de todas) |
| `busy_slots_range(date, date)` | migration-08 | precisa de empresa_id |
| `day_overrides_between(date, date)` | schema.sql | precisa de empresa_id |
| `day_slot_hours_between(date, date)` | migration-08 | precisa de empresa_id |
| `slot_hours()` | migration-08 | precisa de empresa_id |
| `enqueue_welcome()` (gatilho) | migration-13 | precisa de empresa_id |
| `enqueue_automations()` | migration-13 | precisa de empresa_id (grava a fila sem empresa_id) |
| `enqueue_booking_confirmation()` (gatilho) | migration-13 | precisa de empresa_id |
| `notify_admin_change()` (gatilho) | migration-13 | precisa de empresa_id (usa `is_admin()`) |
| `outbox_fill_empresa()` (gatilho) | migration-13 | precisa de empresa_id |
| `empresa_nome()` | migration-13 | precisa de empresa_id (`where id = 1`) |
| `empresa_whatsapp_avisos()` | migration-13 | precisa de empresa_id (`where id = 1`) |
| `msg_assinatura()` | migration-13 | precisa de empresa_id |
| `empresa_publica()` | migration-13 | precisa de empresa_id (virar `empresa_publica(p_slug)`) |
| `client_from_token(text)` | migration-12 | precisa de empresa_id (conferir token x empresa do slug) |
| `client_issue_token(uuid)` | migration-13 | precisa de empresa_id |
| `client_login(text)` | migration-13 | precisa de empresa_id (procura o telefone em todas as empresas) |
| `client_register(text, text)` | migration-13 | precisa de empresa_id (`on conflict (phone)` quebra com a 003) |
| `client_appointments(text)` | migration-12 | precisa de empresa_id |
| `client_book(text, uuid, timestamptz, uuid[])` | migration-12 | precisa de empresa_id (aceita serviço de outra empresa) |
| `client_cancel(text, uuid)` | migration-12 | precisa de empresa_id |
| `rate_limit_hit(text, int, interval)` | migration-12 | ok (quem chama deve pôr a empresa no balde por telefone) |
| `client_logout(text)` | migration-12 | ok |
| `my_appointments(uuid)` | schema.sql | ok (sem EXECUTE para anon/authenticated desde a 12; pode ser apagada) |

Novas neste pacote, também SECURITY DEFINER, para revisar antes de aplicar: `is_empresa_admin(uuid)` (001), `servicos_publicos(text)` e `galeria_publica(text)` (004).

**Atenção:** várias funções leem `(select value from app_settings where key = ...)` ou `empresa_config where id = 1`. Com duas empresas cadastradas, essas consultas devolvem mais de uma linha e dão erro: agendar e confirmar param para todas. Reescrever essas funções antes de cadastrar a segunda empresa de verdade.

## O que quebra no app atual se 003 e 004 forem aplicadas
- `register_client` e `client_register` (`on conflict (phone)`): erro até serem reescritas.
- Painel: upsert em `app_settings`, `day_overrides` e `day_slot_hours` pela chave antiga; leitura de linhas com `empresa_id` nulo (somem para todos).
- App da cliente: `select` direto em `services` e `gallery_photos` (anon perdeu acesso; usar `servicos_publicos(slug)` e `galeria_publica(slug)`).
- Sender da `main`: lê e grava `whatsapp_status` com `.eq('id', 1)`; não rodar esse sender num banco com mais de uma empresa. O sender da branch `feat/sender-multiempresa` usa `empresa_id` (seção "Sender") e precisa da 007.
- Painel, aba WhatsApp (`src/components/admin/AdminWhatsApp.jsx`): lê e pede comando com `.eq('id', 1)`. Depois da 007, linhas novas não têm `id`; a aba precisa passar a usar a linha da própria empresa (`empresa_id`).

## O que ainda NÃO foi feito
- Backfill: preencher `empresa_id` nas linhas existentes (primeiro `clients` e `services`, depois as tabelas filhas, por causa das chaves compostas).
- NOT NULL em `empresa_id` e troca das unicidades por chave primária (`app_settings`, `day_overrides`, `day_slot_hours`, `empresa_config`, `whatsapp_status`); tirar a coluna `id` de `empresa_config` e `whatsapp_status`; tirar o `coalesce` do `no_overlap`.
- Reescrever as 25 funções SECURITY DEFINER marcadas acima (com slug ou `empresa_id`).
- Troca do front: rota por slug, `empresa_id` em toda consulta e gravação do painel, login do painel sem `VITE_ADMIN_EMAIL`, leitura pública pelas funções por slug.
- Storage: pasta por empresa no bucket `galeria` e policies por empresa (hoje usam `is_admin()`).
- Sender com uma sessão de WhatsApp por empresa (etapa D): código feito na branch `feat/sender-multiempresa`, sem teste com WhatsApp real (seção "Sender"). A tabela `whatsapp_status` por empresa (007) está desenhada mas **ainda precisa ser criada** no banco de teste: nada foi aplicado.
- Aposentar `admins` / `is_admin()`; GRANT de escrita em `services` para o painel (pendência da migration-15); bloqueio de troca de `empresa_id` por gatilho; lista de slugs reservados (admin, painel, api).
- Desempenho: `is_empresa_admin(empresa_id)` roda linha a linha; com muitas empresas, trocar por `empresa_id = any (minhas_empresas())`.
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
