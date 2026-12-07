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
- Sender: lê e grava `whatsapp_status` com `.eq('id', 1)`; não rodar o sender atual num banco com mais de uma empresa.

## O que ainda NÃO foi feito
- Backfill: preencher `empresa_id` nas linhas existentes (primeiro `clients` e `services`, depois as tabelas filhas, por causa das chaves compostas).
- NOT NULL em `empresa_id` e troca das unicidades por chave primária (`app_settings`, `day_overrides`, `day_slot_hours`, `empresa_config`, `whatsapp_status`); tirar a coluna `id` de `empresa_config` e `whatsapp_status`; tirar o `coalesce` do `no_overlap`.
- Reescrever as 25 funções SECURITY DEFINER marcadas acima (com slug ou `empresa_id`).
- ~~Troca do front~~: feita na branch `feat/front-multiempresa`, sem teste de ponta a ponta (ver seção **Front** abaixo).
- Storage: pasta por empresa no bucket `galeria` e policies por empresa (hoje usam `is_admin()`).
- Sender com uma sessão de WhatsApp por empresa (etapa D).
- Aposentar `admins` / `is_admin()`; GRANT de escrita em `services` para o painel (pendência da migration-15); bloqueio de troca de `empresa_id` por gatilho; lista de slugs reservados (admin, painel, api).
- Desempenho: `is_empresa_admin(empresa_id)` roda linha a linha; com muitas empresas, trocar por `empresa_id = any (minhas_empresas())`.
- Consolidar tudo em `supabase/migrations/` para o Supabase CLI (decisão D8 do plano).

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
