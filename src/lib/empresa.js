// Dados da empresa prontos para o front usar.
// Fonte principal: o banco, pela função pública empresa_publica(p_slug) (empresa do endereço, src/lib/slug.js):
// nome, slogan, logo, fundo, cores, WhatsApp, Instagram, Pix, endereço e mensagem de boas-vindas.
// src/config/empresa.js vale só como PADRÃO: quando o banco não responde (ou no modo demo) e para campo
// vazio no banco. Não edite aqui para trocar de empresa: os dados de cada empresa ficam no banco.
import config from '../config/empresa';

const NOME_PADRAO = 'Sua Empresa'; // valor de fábrica do arquivo e do banco
const texto = (v) => (typeof v === 'string' ? v.trim() : '');
const digitos = (v) => texto(v).replace(/\D/g, '');

// Instagram: aceita 'usuario', '@usuario' ou o link do perfil
const usuarioInstagram = (v) => texto(v).replace(/^https?:\/\/(www\.)?instagram\.com\//i, '').replace(/^@/, '').split(/[/?#]/)[0] || null;

// Lido na hora de desenhar a tela (empresa.nome etc.); o App só monta as telas depois de carregar o banco.
export const empresa = {
  nome: texto(config.nome) || NOME_PADRAO,
  slogan: texto(config.slogan),
  logoUrl: texto(config.logoUrl) || null,
  imagemFundoUrl: texto(config.imagemFundoUrl) || null,
  // cores (#rrggbb) usadas por src/lib/tema.js (aplicarTema)
  corPrimaria: texto(config.corPrimaria) || null,
  corSecundaria: texto(config.corSecundaria) || null,
  // WhatsApp: o da configuração; sem ele, o VITE_WHATSAPP_NUMBER do .env; sem nenhum, null (links somem)
  whatsapp: digitos(config.whatsapp) || digitos(import.meta.env.VITE_WHATSAPP_NUMBER) || null,
  endereco: texto(config.endereco) || null,
  mensagemBoasVindas: texto(config.mensagemBoasVindas) || 'Seja bem-vindo(a)! Acesse o app sempre que quiser para agendar seu horário.',
  instagramUsuario: usuarioInstagram(config.instagram),
  get instagramUrl() { return this.instagramUsuario ? `https://instagram.com/${this.instagramUsuario}` : null; },
  pixChave: texto(config.pixChave) || null,
  pixNomeTitular: texto(config.pixNomeTitular) || null,
  pixCidade: texto(config.pixCidade) || 'BRASIL',
  get pixTitular() { return this.pixNomeTitular || this.nome; },
  get temPix() { return !!this.pixChave; },
  get mapaUrl() { return this.endereco ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(this.endereco)}` : null; },
};

// Mensagem de boas-vindas com {empresa} (nome da empresa) e {nome} (primeiro nome da cliente) trocados
export const boasVindas = (nomeCliente = '') =>
  empresa.mensagemBoasVindas.replaceAll('{empresa}', empresa.nome).replaceAll('{nome}', texto(nomeCliente).split(' ')[0]);

// Resposta de empresa_publica(p_slug) (campos em supabase/saas/LEIA-ME.md, seção Front):
// { nome, slogan, logo_url, imagem_fundo_url, cor_primaria, cor_secundaria, whatsapp, instagram,
//   pix_chave, pix_nome_titular, pix_cidade, endereco, mensagem_boas_vindas }.
// Só sobrescreve o que estiver preenchido no banco; o nome de fábrica ('Sua Empresa') não apaga o do arquivo.
// Devolve true se mudou cor ou imagem de fundo (o App reaplica o tema).
export function aplicarDadosDoBanco(d) {
  if (!d || typeof d !== 'object') return false;
  const nome = texto(d.nome);
  if (nome && nome !== NOME_PADRAO) empresa.nome = nome;
  if (texto(d.slogan)) empresa.slogan = texto(d.slogan);
  if (texto(d.logo_url)) empresa.logoUrl = texto(d.logo_url);
  if (digitos(d.whatsapp)) empresa.whatsapp = digitos(d.whatsapp);
  if (usuarioInstagram(d.instagram)) empresa.instagramUsuario = usuarioInstagram(d.instagram);
  if (texto(d.pix_chave)) empresa.pixChave = texto(d.pix_chave);
  if (texto(d.pix_nome_titular)) empresa.pixNomeTitular = texto(d.pix_nome_titular);
  if (texto(d.pix_cidade)) empresa.pixCidade = texto(d.pix_cidade);
  if (texto(d.endereco)) empresa.endereco = texto(d.endereco);
  if (texto(d.mensagem_boas_vindas)) empresa.mensagemBoasVindas = texto(d.mensagem_boas_vindas);
  let tema = false;
  if (texto(d.cor_primaria)) { empresa.corPrimaria = texto(d.cor_primaria); tema = true; }
  if (texto(d.cor_secundaria)) { empresa.corSecundaria = texto(d.cor_secundaria); tema = true; }
  if (texto(d.imagem_fundo_url)) { empresa.imagemFundoUrl = texto(d.imagem_fundo_url); tema = true; }
  return tema;
}

export default empresa;
