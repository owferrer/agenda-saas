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
- Troca do front: rota por slug, `empresa_id` em toda consulta e gravação do painel, login do painel sem `VITE_ADMIN_EMAIL`, leitura pública pelas funções por slug.
- Storage: pasta por empresa no bucket `galeria` e policies por empresa (hoje usam `is_admin()`).
- Sender com uma sessão de WhatsApp por empresa (etapa D).
- Aposentar `admins` / `is_admin()`; GRANT de escrita em `services` para o painel (pendência da migration-15); bloqueio de troca de `empresa_id` por gatilho; lista de slugs reservados (admin, painel, api).
- Desempenho: `is_empresa_admin(empresa_id)` roda linha a linha; com muitas empresas, trocar por `empresa_id = any (minhas_empresas())`.
- Consolidar tudo em `supabase/migrations/` para o Supabase CLI (decisão D8 do plano).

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
