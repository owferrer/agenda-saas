// Dados da empresa prontos para o front usar.
// Base: src/config/empresa.js (ponto único de configuração de cada empresa).
// Por cima: o que a administradora preencher no banco (tabela empresa_config, lida pela função pública
// empresa_publica(), migration-13): nome, WhatsApp, endereço e mensagem de boas-vindas. Assim o app
// mostra o mesmo nome que assina as mensagens do WhatsApp. Campo vazio no banco = vale o do arquivo.
// Não edite aqui para trocar de empresa: edite src/config/empresa.js (e, no Supabase, empresa_config).
import config from '../config/empresa';

const NOME_PADRAO = 'Sua Empresa'; // valor de fábrica do arquivo e do banco
const texto = (v) => (typeof v === 'string' ? v.trim() : '');
const digitos = (v) => texto(v).replace(/\D/g, '');

// Instagram: aceita 'usuario', '@usuario' ou o link do perfil
const instagram = texto(config.instagram).replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/^@/, '').split(/[/?#]/)[0] || null;

// Lido na hora de desenhar a tela (empresa.nome etc.); o App só monta as telas depois de carregar o banco.
export const empresa = {
  nome: texto(config.nome) || NOME_PADRAO,
  slogan: texto(config.slogan),
  logoUrl: texto(config.logoUrl) || null,
  imagemFundoUrl: texto(config.imagemFundoUrl) || null,
  // WhatsApp: o da configuração; sem ele, o VITE_WHATSAPP_NUMBER do .env; sem nenhum, null (links somem)
  whatsapp: digitos(config.whatsapp) || digitos(import.meta.env.VITE_WHATSAPP_NUMBER) || null,
  endereco: texto(config.endereco) || null,
  mensagemBoasVindas: texto(config.mensagemBoasVindas) || 'Seja bem-vindo(a)! Acesse o app sempre que quiser para agendar seu horário.',
  instagramUsuario: instagram,
  instagramUrl: instagram ? `https://instagram.com/${instagram}` : null,
  pixChave: texto(config.pixChave) || null,
  pixCidade: texto(config.pixCidade) || 'BRASIL',
  get pixTitular() { return texto(config.pixNomeTitular) || this.nome; },
  get temPix() { return !!this.pixChave; },
  get mapaUrl() { return this.endereco ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(this.endereco)}` : null; },
};

// Mensagem de boas-vindas com {empresa} (nome da empresa) e {nome} (primeiro nome da cliente) trocados
export const boasVindas = (nomeCliente = '') =>
  empresa.mensagemBoasVindas.replaceAll('{empresa}', empresa.nome).replaceAll('{nome}', texto(nomeCliente).split(' ')[0]);

// Resposta de empresa_publica(): { nome, whatsapp, endereco, mensagem_boas_vindas }.
// Só sobrescreve o que estiver preenchido no banco; o nome de fábrica ('Sua Empresa') não apaga o do arquivo.
export function aplicarDadosDoBanco(d) {
  if (!d || typeof d !== 'object') return;
  const nome = texto(d.nome);
  if (nome && nome !== NOME_PADRAO) empresa.nome = nome;
  if (digitos(d.whatsapp)) empresa.whatsapp = digitos(d.whatsapp);
  if (texto(d.endereco)) empresa.endereco = texto(d.endereco);
  if (texto(d.mensagem_boas_vindas)) empresa.mensagemBoasVindas = texto(d.mensagem_boas_vindas);
}

export default empresa;
