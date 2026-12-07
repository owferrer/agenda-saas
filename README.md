# agenda-empresa — app de agendamentos (PWA) para qualquer empresa

React + Vite + Tailwind + Supabase. Roda em **modo demo** (localStorage) sem configurar nada.

```bash
npm install
npm run dev        # abre dentro do simulador de celular (desktop); em celular real ocupa a tela toda
```
Modo demo: senha da administradora = `<SENHA-DO-ADMIN>`. No demo não há serviços prontos: cadastre-os no painel (aba Serviços).

## Configurar a empresa (ponto único: `src/config/empresa.js`)
Para colocar o app no ar para uma empresa nova, edite só `src/config/empresa.js` (e o `.env`, abaixo).
Todo o front lê desse arquivo; o título da página e o `manifest.json` do PWA são gerados a partir dele no build (`vite.config.js`).

| Campo | O que é | Padrão / quando fica `null` |
|---|---|---|
| `nome` | Nome no topo, na tela de entrada, nas mensagens e no título da página | `'Sua Empresa'` |
| `slogan` | Frase curta embaixo do nome na tela de entrada (e descrição do PWA) | texto genérico |
| `logoUrl` | Imagem do logo: arquivo em `public/` (ex.: `'/logo.png'`) ou URL | `null` = mostra o nome em texto |
| `imagemFundoUrl` | Foto opcional no fundo do topo das telas (ex.: `'/fundo.jpg'`) | `null` = só o degradê das cores |
| `corPrimaria` | Cor principal (#rrggbb): botões, topo, títulos. Use uma cor média/forte, não muito clara | `'#475569'` (cinza-azulado) |
| `corSecundaria` | Cor de detalhes e enfeites (#rrggbb) | `'#a8a29e'` (cinza quente) |
| `whatsapp` | WhatsApp de atendimento, DDI + DDD + número, só dígitos (ex.: `'5511912345678'`) | `null` = usa `VITE_WHATSAPP_NUMBER`; sem nenhum, os links "falar no WhatsApp" somem |
| `instagram` | Usuário do Instagram (sem @) ou link do perfil | `null` = sem link/bloco do Instagram |
| `pixChave` | Chave Pix (CPF/CNPJ, e-mail, telefone `+55...` ou aleatória) | `null` = a aba **Pagamento** não aparece |
| `pixNomeTitular` | Nome do recebedor, como aparece no banco | `null` = usa `nome` |
| `pixCidade` | Cidade do recebedor (vai no "Pix copia e cola") | `null` = `'BRASIL'` |
| `endereco` | Endereço do atendimento (aparece com link para o mapa) | `null` = não aparece |
| `mensagemBoasVindas` | Texto mostrado na primeira vez que a cliente se cadastra. Aceita `{empresa}` e `{nome}` | texto genérico |

Observações:
- As variações claras/escuras das cores são calculadas sozinhas (`src/lib/tema.js`).
- **Serviços e preços não ficam no código**: são cadastrados no painel (aba Serviços) e vêm do banco.
- **Galeria**: as fotos vêm do banco (painel, aba Fotos). A aba Galeria da cliente só aparece se houver foto ou Instagram configurado.
- **Ícones do app instalado**: `public/icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `apple-touch-icon.png`, `icon.svg` e `icon-maskable.svg` são genéricos (calendário). Para usar o ícone da empresa, substitua esses arquivos mantendo os nomes e tamanhos.
- Não coloque senhas nem chaves secretas em `src/config/empresa.js`: o arquivo vai para o navegador.
- No Supabase, a tabela `empresa_config` (migration-13, preenchida pela administradora) tem `nome`, `whatsapp`, `endereco` e `mensagem_boas_vindas`. O app lê esses campos por `empresa_publica()` e, **quando preenchidos no banco, eles valem por cima do arquivo** (assim o app mostra o mesmo nome que assina as mensagens do WhatsApp). Recomendação: preencha os dois iguais.
- Chaves do navegador usam o prefixo `agenda-` (`src/lib/storage.js`); o cache do service worker é `agenda-sw-v2`.

## Ativar o backend (Supabase)
1. Crie um projeto em supabase.com e rode `supabase/schema.sql` e as migrations em ordem no SQL Editor (a `migration-13.sql` por último).
2. Authentication → Users → crie o usuário admin (e-mail + senha). Depois:
   `insert into admins (user_id) select id from auth.users where email = '<EMAIL-DO-ADMIN>';`
3. Copie `.env.example` para `.env` e preencha `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_ADMIN_EMAIL` e, se quiser, `VITE_WHATSAPP_NUMBER`.
4. Preencha a empresa no banco (`empresa_config`, veja o cabeçalho da `migration-13.sql`) e ajuste `app_settings.app_url` (link usado na mensagem de 60 dias).

## Entrada da cliente
- **Cliente já cadastrada**: digita só o WhatsApp. O front chama `client_login` com `{ p_telefone }` e recebe `{ token, cliente, is_new: false }`.
- **Telefone sem cadastro**: `client_login` devolve `{ error: 'CLIENT_NOT_FOUND' }`; a tela pede o nome (uma única vez) e chama `client_register` com `{ p_nome, p_telefone }`, que devolve `{ token, cliente, is_new: true }`. Se vier `PHONE_EXISTS`, o front entra pelo `client_login`.
- Erros tratados: `INVALID_PHONE`, `INVALID_NAME` (no JSON) e `RATE_LIMITED` (exceção).
- O agendamento continua usando só o token: `client_book`, `client_appointments`, `client_cancel`, `client_logout`.

## Automações (WhatsApp)
- `enqueue_automations()` (SQL) enfileira lembretes 24h/1h e reengajamento 30/60/90+ em `message_outbox`, sem duplicar (`dedup_key`).
- O serviço `sender/` (Node + Baileys) roda `enqueue_automations()` e envia a fila pelo WhatsApp, com **uma sessão por empresa** (empresas com `whatsapp_status.ativo = true`, ver `supabase/saas/007_whatsapp_por_empresa.sql` e a seção "Sender" de `supabase/saas/LEIA-ME.md`). Cada empresa usa a pasta `sender/auth_state/<empresa_id>` e só envia a fila dela.
- Teste (precisa do Supabase): `cd sender && npm run test-send -- <slug> <DDI+DDD+NÚMERO>` (escaneie o QR; o número que escanear é o que envia por essa empresa). O slug pode ser omitido se houver uma empresa só.
- Produção: copie `sender/.env.example` para `sender/.env`, preencha e rode `npm start`.
- Trocar o número de uma empresa: comando `novo_qr` na linha dela em `whatsapp_status` (apaga só `sender/auth_state/<empresa_id>`). A aba WhatsApp do painel ainda lê a linha antiga (`id = 1`) e precisa passar a usar `empresa_id`.
- Mensagem em massa (painel → Clientes): `{nome}` vira o primeiro nome da cliente e `{empresa}` o nome da empresa.

## Deploy (Firebase Hosting)
Nunca rode firebase deploy sem --only. Use npm run deploy.

`npm run deploy` faz o build e publica só o site `agenda-empresa-app` (projeto Firebase `fanny-unhas-app`, que também hospeda o site da Fanny). Um `firebase deploy` sem `--only` publica tudo o que estiver configurado na pasta; com um `firebase.json` errado, sobrescreve outro site do mesmo projeto.

## PWA
`manifest.json` é gerado no build a partir de `src/config/empresa.js`; `public/sw.js` é registrado só em produção (`npm run build && npm run preview`).

## Observações de segurança
- A cliente entra **só com o telefone**: quem souber o WhatsApp de uma cliente consegue entrar como ela (ver e cancelar os horários dela). Os limites de tentativas por telefone e por IP continuam no banco. A correção completa é um código por WhatsApp (OTP) ou o login por telefone do Supabase Auth.
- `register_client`, `my_appointments`, `cancel_my_appointment` e `book_appointment` não são executáveis por `anon`; `register_client` exige admin.
- Clientes nunca acessam as tabelas direto (RLS). Overbooking é impedido no banco (exclusion constraint).
- `VITE_ADMIN_EMAIL` é obrigatório no modo Supabase e fica visível no bundle; o acesso de admin é garantido pela tabela `admins` + `is_admin()` nas policies. Ative MFA para a conta admin no painel do Supabase.

> **Branch `feat/front-multiempresa`:** o front passou a ser multi-empresa (slug no endereço, dados da empresa por `empresa_publica(p_slug)`, login do painel com e-mail + senha sem `VITE_ADMIN_EMAIL`, `empresa_id` em toda gravação do painel). Ele depende das funções SQL ainda não reescritas; o que mudou e o que falta está em `supabase/saas/LEIA-ME.md`, seção **Front**. As instruções acima valem para a versão de uma empresa só (`main`).
