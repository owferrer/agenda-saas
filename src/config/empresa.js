// =============================================================================
// VALORES PADRÃO DA EMPRESA (multi-empresa: os dados de cada empresa vêm do banco).
// =============================================================================
// Nome, logo, cores, WhatsApp, Instagram, Pix, endereço e textos de cada empresa
// vêm da função empresa_publica(p_slug) (empresa do endereço, src/lib/slug.js),
// aplicada por src/lib/empresa.js. Este arquivo só vale quando o banco não
// responde, para campo vazio no banco e no modo demo. Não coloque aqui dados
// de uma empresa real.
// O título inicial da página e o manifest do PWA continuam gerados a partir
// deste arquivo no build (veja vite.config.js).
//
// Regras:
// - Campos com null ficam desligados: a seção correspondente some do app
//   (ex.: sem pixChave não aparece a aba Pagamento; sem instagram não aparece
//   o link do Instagram; sem logoUrl o app mostra o nome em texto).
// - Este arquivo vai para o navegador da cliente: não coloque senhas, tokens
//   nem chaves secretas aqui. A chave Pix é pública por natureza.
// - Os serviços e preços NÃO ficam aqui: são cadastrados no painel
//   administrativo (aba Serviços) e vêm do banco.
// =============================================================================

const empresa = {
  // Nome exibido no topo do app, na tela de entrada, nas mensagens e no título da página.
  nome: 'Sua Empresa',

  // Frase curta exibida embaixo do nome na tela de entrada.
  slogan: 'Agende seu horário de forma rápida.',

  // Logo da empresa. Caminho de uma imagem em public/ (ex.: '/logo.png') ou URL completa.
  // null = mostra o nome da empresa em texto no lugar do logo.
  logoUrl: null,

  // Imagem de fundo opcional do topo das telas (ex.: '/fundo.jpg', em public/).
  // null = topo só com o degradê das cores abaixo.
  imagemFundoUrl: null,

  // Cores em hexadecimal (#rrggbb). As variações claras/escuras são calculadas sozinhas.
  // corPrimaria: botões, topo, títulos e destaques. corSecundaria: detalhes e enfeites.
  corPrimaria: '#475569', // cinza-azulado neutro
  corSecundaria: '#a8a29e', // cinza quente neutro

  // WhatsApp de atendimento com DDI + DDD, só números (ex.: '5511912345678').
  // null = usa VITE_WHATSAPP_NUMBER do .env, se existir; sem nenhum dos dois, os links "falar no WhatsApp" somem.
  whatsapp: null,

  // Usuário do Instagram, sem @ (ex.: 'minhaempresa'). Aceita também o link do perfil.
  // null = sem link de Instagram no app.
  instagram: null,

  // Pix para pagamento. Sem pixChave, a aba Pagamento não aparece.
  pixChave: null, // CPF/CNPJ, e-mail, telefone (+55...) ou chave aleatória
  pixNomeTitular: null, // nome do recebedor, como aparece no banco
  pixCidade: null, // cidade do recebedor (usada no "Pix copia e cola"); null = 'BRASIL'

  // Endereço do atendimento (ex.: 'Rua Exemplo, 123 - Centro, São Paulo/SP').
  // null = endereço não aparece no app.
  endereco: null,

  // Mensagem exibida para a cliente na primeira vez que ela se cadastra.
  // {empresa} é trocado pelo nome acima.
  mensagemBoasVindas:
    'Seja bem-vindo(a)! É um prazer ter você como cliente de {empresa}. Acesse o app sempre que quiser para agendar seu horário de forma rápida.',
};

export default empresa;
