# Plano: agenda-empresa como SaaS multi-empresa

> Documento de planejamento. Nada foi executado: nenhum SQL rodado, nenhum código alterado, nenhum deploy.
> Base analisada (dez/2026): `supabase/schema.sql`, migrations 12, 13, 15, 16, 18, 19, 20,
> `sender/index.js`, `src/config/empresa.js`, `src/lib/api.js`.

## Decisões confirmadas pela dona (07/12/2026)

- **Número inicial de empresas:** cerca de 10 no primeiro período.
- **Supabase:** plano Pro desde o início (o projeto não pode pausar com clientes pagando).
- **Cobrança:** cada empresa paga mensalidade ao SaaS.
- **Endereço por empresa:** pode ser um subdomínio do domínio principal do SaaS (ex.: `nome-da-empresa.dominio.com.br`). O domínio principal ainda precisa ser escolhido e registrado.

## 1. Objetivo e premissas

**Objetivo:** uma base de código, um banco (um projeto Supabase de produção) e várias empresas. Cada empresa
tem nome, logo, cores, WhatsApp próprio, serviços, clientes, agenda, financeiro, fotos e configurações,
e uma empresa nova entra no ar sem editar código nem fazer build.

**Como é hoje (uma empresa por instalação):**
- Marca em `src/config/empresa.js` (exige build por empresa) e em `empresa_config` (uma linha, `id = 1`, migration-13).
- Um único "admin de tudo": tabela `admins` + `is_admin()`; o login do painel usa um e-mail fixo do `.env` (`VITE_ADMIN_EMAIL`).
- WhatsApp: um sender = uma sessão (`AUTH_DIR`) = um número; status em `whatsapp_status` (uma linha, `id = 1`,
  migration-18). O sender usa a service_role (ignora RLS) e lê a fila inteira de `message_outbox`.
- Unicidades globais que quebram com várias empresas: `clients.phone`, `message_outbox.dedup_key`, chave
  primária de `app_settings` (key), `day_overrides` (day), `day_slot_hours` (day) e a restrição `no_overlap`
  de `appointments` (hoje impediria duas empresas de terem o mesmo horário).
- O financeiro não tem tabela própria: sai de `appointments` (`price_min`, `final_price`, `extras`).

**Premissas desta fase:**
- Uma agenda por empresa (um atendimento por horário) e fuso de Brasília para todas.
- Mesmo produto para todas; as diferenças entre empresas são só configuração no banco.
- A cliente final que usa duas empresas tem dois cadastros independentes (um em cada).
- Desenvolvimento e testes em projeto Supabase de teste, só com dados fictícios.

## 2. Decisões padrão (e motivo)

| # | Decisão | Motivo |
|---|---------|--------|
| D1 | Isolamento por coluna `empresa_id` em todas as tabelas de dados, com RLS, num único projeto Supabase. | Um ponto de manutenção (uma migration vale para todas), custo fixo, um sender só. Projeto por empresa multiplica custo, chaves, migrations e senders. |
| D2 | Tabela `empresa_admins (empresa_id, user_id, papel)` substitui `admins`. RLS usa `minhas_empresas()` (lista de empresas do usuário logado). Login do painel com e-mail + senha de cada pessoa; `VITE_ADMIN_EMAIL` deixa de existir. | Cada empresa tem seus próprios logins; a mesma pessoa pode administrar mais de uma empresa sem gambiarra. |
| D3 | Cadastro aberto (signup) desligado no Supabase Auth; admins entram só por convite. Dono do SaaS em `saas_admins`. | Ninguém cria conta sozinho e se associa a empresa alheia. |
| D4 | A cliente final escolhe a empresa pelo endereço: `https://<dominio>/<slug>` (ex.: `/studio-ana`). O app resolve o slug no banco e passa o `empresa_id` para tudo. | Funciona com o Firebase Hosting atual (rewrite `**` -> `index.html`), sem DNS curinga nem certificado por empresa. Subdomínio ou domínio próprio fica para depois. |
| D5 | Leitura pública só por RPC com slug (`empresa_publica(p_slug)`, `servicos_publicos(p_slug)`, `galeria_publica(p_slug)`). anon sem SELECT direto em nenhuma tabela. | RLS não sabe "qual empresa o visitante está vendo"; com RPC por slug não dá para listar dados de todas as empresas pela API. |
| D6 | Um número de WhatsApp por empresa, pareado por QR na aba WhatsApp do painel dela. Status em `whatsapp_sessoes` (uma linha por empresa). | Cada empresa fala com as clientes pelo próprio número; o risco de bloqueio fica separado por número. |
| D7 | Um processo sender gerencia várias sessões (uma por empresa ativa), cada uma com pasta própria `auth/<empresa_id>/`. | Um servidor só; uma sessão com erro não derruba as outras. Se crescer, divide em processos por faixa de empresas. |
| D8 | Migrations versionadas com o Supabase CLI em `supabase/migrations/AAAAMMDDHHMM_nome.sql`, aplicadas com `supabase db push` (o CLI registra o que já foi aplicado). A primeira é uma base consolidada multi-empresa (estado final de schema.sql + 02 a 20, já com `empresa_id`). | Acaba com o "rodar na mão no SQL Editor e torcer". Os arquivos `migration-02..20.sql` ficam intactos como histórico da versão de uma empresa. |
| D9 | O projeto atual da Fanny NÃO será migrado nesta fase; o site fanny-unhas continua como está. | Produção real não corre risco. Migrar a Fanny vira decisão separada depois da etapa G. |

## 3. Modelo de dados

### 3.1 Tabelas atuais que ganham `empresa_id uuid not null references empresas(id)`

| Tabela | Mudanças além da coluna |
|--------|-------------------------|
| `clients` | `unique (empresa_id, phone)` no lugar de `unique (phone)`; `unique (empresa_id, id)` para chave estrangeira composta. |
| `services` | `unique (empresa_id, id)`. Os 6 serviços iniciais de schema.sql não entram na base nova. |
| `appointments` | FK composta `(empresa_id, client_id)` -> clients e `(empresa_id, service_id)` -> services; `no_overlap` vira `exclude using gist (empresa_id with =, tstzrange(starts_at, ends_at) with &&) where (status = 'confirmed')` (btree_gist já existe). |
| `message_outbox` | `unique (empresa_id, dedup_key)`; FK composta para clients; índice `(empresa_id, created_at) where sent_at is null`. |
| `app_settings` | chave primária `(empresa_id, key)` (`app_url`, `slot_hours`; `salon_phone` não volta). |
| `day_overrides` | chave primária `(empresa_id, day)`. |
| `day_slot_hours` | chave primária `(empresa_id, day)`. |
| `gallery_photos` | FK composta para clients; caminho no Storage passa a começar com `<empresa_id>/`. |
| `client_sessions` | o token vale só na empresa em que foi emitido. |
| `rate_limit_hits` | pode continuar global (limite por IP); o balde por telefone passa a incluir a empresa. |

Toda tabela com `empresa_id` ganha índice começando por `empresa_id` e policy no formato
`using (empresa_id = any (minhas_empresas())) with check (empresa_id = any (minhas_empresas()))`.

### 3.2 Tabelas que substituem as de linha única

| Hoje | Passa a ser |
|------|-------------|
| `admins (user_id)` | `empresa_admins (empresa_id, user_id, papel, created_at)`, chave `(empresa_id, user_id)` |
| `empresa_config` (`id = 1`) | `empresa_config` com chave `empresa_id` |
| `whatsapp_status` (`id = 1`) | `whatsapp_sessoes` com chave `empresa_id` |

### 3.3 Tabelas novas

- `empresas`: `id`, `slug` (único, minúsculas, letras/números/hífen, lista de reservados: admin, painel, api...),
  `status` (teste | ativa | suspensa), `created_at`.
- `empresa_config`: `empresa_id`, `nome`, `slogan`, `logo_url`, `imagem_fundo_url`, `cor_primaria`, `cor_secundaria`,
  `whatsapp_publico`, `instagram`, `endereco`, `pix_chave`, `pix_titular`, `pix_cidade`, `mensagem_boas_vindas`
  (tudo o que hoje está em `src/config/empresa.js`).
- `empresa_admins`: ver 3.2. Papel `dona` ou `equipe` (permissões finas ficam para depois).
- `whatsapp_sessoes`: colunas de `whatsapp_status` + `ativo` (sender deve abrir sessão), `limite_diario`, `enviadas_hoje`.
  Painel lê só a linha da própria empresa e grava só `comando`/`comando_em` (como na migration-18).
- `saas_admins (user_id)`: dono do SaaS (criar empresa, suspender, ver status de todas).
- Storage: bucket `galeria` (público) com pasta por empresa; bucket privado `fotos-clientes` (URL assinada) para as
  fotos vinculadas a clientes, resolvendo a pendência de privacidade da migration-20; bucket `marcas` para logo e fundo.

### 3.4 Funções SECURITY DEFINER a reescrever (todas recebem e conferem a empresa)

`is_admin` (vira `minhas_empresas` / `is_admin_empresa(p_empresa)`), `register_client`, `client_login`,
`client_register`, `client_issue_token`, `client_from_token`, `client_book`, `client_appointments`, `client_cancel`,
`client_logout`, `busy_slots`, `busy_slots_range`, `day_overrides_between`, `day_slot_hours_between`, `slot_hours`,
`empresa_publica`, `empresa_nome`, `empresa_whatsapp_avisos`, `msg_assinatura`, `enqueue_welcome`,
`enqueue_automations`, `enqueue_booking_confirmation`, `notify_admin_change`, `outbox_fill_empresa`, `rate_limit_hit`.
As antigas `book_appointment`, `cancel_my_appointment` e `my_appointments` (já fechadas na migration-12) não são recriadas.

## 4. Riscos principais e mitigação

| Risco | Mitigação |
|-------|-----------|
| Vazamento de dados entre empresas (tela, API ou relatório mostrando dado de outra). | RLS em todas as tabelas; FK composta `(empresa_id, id)` impede ligar agendamento de A a cliente de B; anon sem SELECT direto; testes automatizados de isolamento (seção 6) rodando a cada migration; teste que falha se surgir tabela em `public` sem RLS ou sem `empresa_id`. |
| Funções SECURITY DEFINER ignoram RLS (hoje são 25+). | Cada função recebe a empresa (slug ou id) e filtra explicitamente; as do painel conferem `is_admin_empresa(p_empresa)`; o token da cliente é conferido contra a empresa do slug. Teste lista todas as funções `security definer` do banco e falha se aparecer uma fora da lista revisada. `revoke execute ... from public` por padrão e `grant` só no que precisa. |
| Sender com service_role e várias sessões: mandar mensagem de A pelo número de B, ou um erro derrubar todos. | Toda leitura da fila passa por uma função que exige `empresa_id`; cada sessão é um objeto isolado (geração, timers, `busy`, pasta); erro numa sessão só afeta ela; apagar sessão só dentro de `auth/<empresa_id>/`; modo simulação (sem enviar) para os testes. |
| Custo do Supabase: muitos projetos x um projeto. | Um projeto de produção para todas (D1). Projeto por empresa cobraria computação e manutenção por empresa. Plano Free pausa após 1 semana sem uso: produção em plano pago; conferir a tabela de preços atual antes da etapa G. |
| Limite de envio de e-mail (SMTP padrão do Supabase é só para teste, poucos e-mails por hora). | SMTP próprio (ex.: Resend, Brevo, Amazon SES) com domínio verificado antes da etapa F; convites e "esqueci a senha" dependem disso; modelos de e-mail em português. |
| Bloqueio do WhatsApp (Baileys não é oficial; mensagem em massa derruba número). | Intervalo entre envios (já existe, 4 a 9 s); limite diário por empresa; campanha em massa só para clientes cadastradas, com opção de sair; número novo aquece antes de campanhas; contrato deixa claro que o número e o uso são da empresa. Plano B documentado: API oficial do WhatsApp (Meta), paga por conversa e com modelos aprovados. |
| Pasta da sessão do WhatsApp vazar (equivale a acesso à conta). | Servidor sempre ligado com disco persistente e acesso restrito; nunca no git; backup criptografado; "desconectar" no painel apaga a pasta. |
| Marca/PWA: título e manifest hoje são gerados no build (`vite.config.js`). | Título e cores aplicados em tempo de execução; manifest por slug servido por função (ou nome genérico no ícone na primeira versão). |
| LGPD: o SaaS guarda dados de clientes de terceiros. | Termos de uso e política de privacidade antes de vender (etapa H); exportar e apagar dados de uma empresa por script. |

## 5. Etapas

### A. Modelo de dados e RLS por empresa (projeto de teste)
- Entregável: projeto Supabase de teste novo (não é o da Fanny; o projeto agenda-empresa atual fica intocado como
  referência); migration base consolidada em `supabase/migrations/`; seed com duas empresas fictícias (A e B) com
  dados em todas as tabelas, inclusive a mesma cliente (mesmo telefone) nas duas e agendamentos no mesmo horário;
  script `npm run test:isolamento` (Node + supabase-js, com anon, admin de A, admin de B, cliente de A e de B).
- Pronto quando: `supabase db push` aplica do zero sem erro; todos os testes da seção 6 que valem para banco passam;
  o teste de "tabela sem RLS / função definer fora da lista" passa.

### B. Painel de cadastro de empresa e login por empresa
- Entregável: login do painel com e-mail + senha (sem `VITE_ADMIN_EMAIL`); depois do login o app lê
  `empresa_admins`: uma empresa -> entra direto; várias -> tela de escolha; `src/lib/api.js` envia `empresa_id`
  em toda consulta e gravação do painel e o Storage usa a pasta da empresa; tela simples do dono do SaaS para
  cadastrar empresa (nome, slug) e vincular admin.
- Pronto quando: admin de A e admin de B, no mesmo navegador em sequência, só veem os próprios dados em todas as
  abas (agenda, clientes, serviços, financeiro, galeria, WhatsApp, horários); usuário sem vínculo não vê nada.

### C. Área pública por empresa (slug)
- Entregável: rota `/<slug>` (cliente) e `/painel` (admin); slug inexistente mostra "empresa não encontrada";
  login/cadastro da cliente, serviços, horários, agendar, cancelar e galeria por RPC com slug; token da cliente
  guardado por empresa no navegador.
- Pronto quando: a mesma pessoa se cadastra em A e em B com o mesmo telefone e vê históricos separados; token de A
  usado com o slug de B é recusado; agendar no mesmo horário em A e B funciona; em A, horário duplicado continua bloqueado.

### D. WhatsApp por empresa no sender (multi-sessão) e QR por empresa
- Entregável: `sender/index.js` com uma sessão por linha ativa de `whatsapp_sessoes` (abre e fecha sessões
  sozinho), `enqueue_automations()` uma vez por ciclo para todas, fila lida por empresa, comandos `novo_qr` e
  `desconectar` por empresa, heartbeat por sessão, limite diário, modo `--test <slug>`; aba WhatsApp do painel
  mostra só o QR/status da própria empresa; servidor sempre ligado definido.
- Pronto quando: duas sessões (dois números de teste) rodando juntas; cada mensagem sai pelo número da empresa
  dela (conferido no aparelho); desconectar A não afeta B; reiniciar o processo reconecta as duas sem novo QR;
  derrubar uma sessão com erro não derruba a outra.

### E. Marca por empresa vinda do banco (sem editar código)
- Entregável: `empresa_publica(p_slug)` devolve nome, slogan, logo, fundo, cores, WhatsApp, Instagram, endereço,
  Pix e mensagem; o front aplica tema e textos na hora (`src/lib/tema.js`); aba "Minha empresa" no painel com
  upload de logo/fundo no bucket `marcas`; `src/config/empresa.js` vira só padrão do modo demo; título da página e
  manifest por empresa.
- Pronto quando: trocar nome, logo e cores pelo painel muda o site da empresa sem build nem deploy; as mensagens do
  WhatsApp assinam com o nome da empresa certa; A e B abertas lado a lado mostram marcas diferentes.

### F. Onboarding (criar empresa, criar admin, conectar WhatsApp)
- Entregável: Edge Function (só `saas_admins`) que cria empresa + config + linha de WhatsApp + convite por e-mail;
  a dona recebe o link e define a senha (tela `DefinirSenha` já existe); checklist no painel: 1) marca,
  2) serviços, 3) horários, 4) conectar WhatsApp por QR, 5) mensagem de teste, 6) copiar o link público;
  SMTP próprio configurado; guia de uma página para a dona do SaaS.
- Pronto quando: uma empresa nova sai do zero até o primeiro agendamento com WhatsApp de confirmação em menos de
  30 minutos, sem tocar em código, SQL ou servidor.

### G. Teste com 2 empresas de verdade antes de vender
- Entregável: projeto de produção do SaaS (plano pago, separado do teste) com backup ativo; duas empresas piloto
  usando por 2 a 4 semanas; registro de problemas; testes de isolamento rodados também em produção com empresas
  de teste dedicadas.
- Pronto quando: zero incidente de vazamento; nenhum número bloqueado; nenhuma mensagem perdida ou duplicada;
  as duas donas operam sozinhas (agenda, clientes, financeiro, fotos, WhatsApp).

### H. Cobrança e painel do dono do SaaS (fora do escopo de código inicial)
- Listar e decidir depois: gateway de cobrança recorrente (Pix/cartão); `status` da empresa (teste, ativa,
  suspensa) bloqueando painel e envios quando inadimplente; painel do dono com empresas, status do WhatsApp de
  cada uma, volume de mensagens e uso; termos de uso, política de privacidade e contrato (LGPD); suporte;
  exportar/apagar dados de uma empresa que sair.

## 6. Critérios de aceite de isolamento

Todos rodam com duas empresas de teste (A e B) e precisam passar 100% em toda migration nova e antes de cada deploy.

1. **Visitante (anon):** SELECT direto em qualquer tabela é negado ou volta vazio; as RPCs públicas com o slug de A
   só devolvem dados de A; slug inexistente devolve erro neutro (sem revelar que outras empresas existem).
2. **Admin de A, leitura:** em cada tabela (clients, services, appointments, message_outbox, app_settings,
   day_overrides, day_slot_hours, gallery_photos, empresa_config, whatsapp_sessoes) vê só linhas de A.
3. **Admin de A, escrita:** inserir com `empresa_id` de B é recusado; trocar o `empresa_id` de uma linha é
   recusado; update/delete em linha de B afeta 0 linhas; agendamento de A apontando para cliente ou serviço de
   B é recusado.
4. **Cliente final:** o mesmo telefone em A e B gera cadastros e tokens separados; token de A não lê, não agenda e
   não cancela em B; `busy_slots` de A não mostra horários de B.
5. **Fotos e arquivos:** admin de A não envia nem apaga na pasta de B; fotos vinculadas a clientes não são listáveis
   pelo público; a galeria pública de A não mostra fotos de B.
6. **WhatsApp:** mensagem de A só sai pela sessão de A; com A desconectada a fila de A espera e B segue; admin de
   A não lê status nem QR de B; comando de A não mexe na sessão de B.
7. **Automações e textos:** boas-vindas, lembretes, reativação e avisos de A usam nome, link e número de A.
8. **Financeiro e relatórios:** totais do painel de A batem com a soma só dos agendamentos de A.
9. **Proteções do banco:** toda tabela de `public` tem RLS ligado; toda tabela de dados tem `empresa_id`; toda
   função `security definer` está na lista revisada; anon e authenticated sem TRUNCATE.

## 7. O que NÃO fazer agora

- Não tocar no projeto Supabase da Fanny (produção) nem no site/pasta `fanny-unhas`: nada de SQL, sender ou deploy.
- Não migrar dados reais de nenhuma empresa; só dados fictícios até a etapa G.
- Não editar as migrations existentes (`schema.sql`, `migration-02` a `migration-20`).
- Não reaproveitar o projeto agenda-empresa atual para a base multi-empresa (fica como referência).
- Não fazer campanha em massa com números reais durante os testes.
- Não implementar cobrança nem vender antes de a etapa G terminar.

## 8. Perguntas para a dona (responder antes da etapa B)

1. Qual domínio e nome do produto? O endereço por empresa pode ser `dominio/nome-da-empresa` ou precisa ser subdomínio?
2. Quem cria a empresa: só você (dona do SaaS) ou a própria empresa se cadastra sozinha no site?
3. Cada empresa terá um único login no painel ou dona + funcionárias (com acesso diferente ao financeiro)?
4. O login da cliente final continua só pelo telefone ou passa a ter código de confirmação pelo WhatsApp?
5. Uma agenda por empresa basta (um atendimento por horário) ou já precisa de vários profissionais em paralelo?
