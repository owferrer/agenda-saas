// =====================================================================
// Funções puras de validação do cadastro de autoatendimento e do aviso da Hotmart.
// Sem rede, sem banco, sem variável de ambiente: usadas pelas Edge Functions
// (hotmart-webhook, cadastro-ficha), pela ficha (src/pages/Cadastro.jsx) e pelos testes
// (tests/cadastro_validacao.mjs).
// Só sintaxe apagável de TypeScript (sem enum, sem namespace), para o Node rodar direto.
// =====================================================================

export const SLUGS_RESERVADOS = ['www', 'painel', 'api', 'admin', 'app', 'cadastro', 'login'];

export type Erros = Record<string, string>;
export type Resultado<T> = { ok: true; dados: T } | { ok: false; erros: Erros };

export type Ficha = {
  transaction_id: string;
  nome_empresa: string;
  slug: string;
  whatsapp: string; // só dígitos, com DDI 55 (ex.: 5511999999999)
  endereco: string;
  cor_principal: string; // #rrggbb, minúsculas
  email_admin: string;
  senha_admin: string;
};

// ---------- slug ---------------------------------------------------------------
// Minúsculas, números e hífen; 3 a 40 caracteres; não começa nem termina com hífen.
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;

// Devolve a mensagem de erro do slug, ou null se estiver válido.
export function erroSlug(slug: unknown): string | null {
  if (typeof slug !== 'string' || slug.length === 0) return 'Informe o endereço da empresa.';
  if (slug.length < 3 || slug.length > 40) return 'O endereço deve ter de 3 a 40 caracteres.';
  if (!SLUG_RE.test(slug)) return 'Use só letras minúsculas, números e hífen (sem começar ou terminar com hífen).';
  if (SLUGS_RESERVADOS.includes(slug)) return 'Este endereço é reservado. Escolha outro.';
  return null;
}

// ---------- sugestão de outro slug ---------------------------------------------
// Quando o slug já está em uso: candidatos com sufixo crescente (meunome-2, meunome-3, ...).
// Respeita o limite de 40 caracteres cortando o miolo do slug, e o hífen antes do sufixo
// nunca fica na borda. Só sugere: quem confere se está livre é o banco (service_role).
export const TENTATIVAS_SLUG = 10;

export function candidatosSlug(base: unknown, tentativas: number = TENTATIVAS_SLUG): string[] {
  if (typeof base !== 'string' || erroSlug(base) !== null) return [];
  const lista: string[] = [];
  for (let k = 2; k < 2 + tentativas; k++) {
    const sufixo = `-${k}`;
    const miolo = base.slice(0, 40 - sufixo.length).replace(/-+$/, '');
    const candidato = `${miolo}${sufixo}`;
    if (erroSlug(candidato) === null) lista.push(candidato);
  }
  return lista;
}

// ---------- ficha --------------------------------------------------------------
const TRANSACTION_RE = /^[A-Za-z0-9_-]{3,64}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const COR_RE = /^#[0-9a-fA-F]{6}$/;

const texto = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

// Telefone brasileiro: 10 ou 11 dígitos (DDD + número). Aceita também já com DDI 55 (12 ou 13 dígitos).
// Devolve com DDI 55, ou null.
export function normalizarWhatsapp(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  let d = v.replace(/\D/g, '');
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  if (d.length !== 10 && d.length !== 11) return null;
  if (d[0] === '0') return null; // DDD não começa com zero
  return `55${d}`;
}

// Confere a ficha inteira. Devolve os dados normalizados ou o erro de cada campo.
export function validarFicha(entrada: unknown): Resultado<Ficha> {
  const e: Record<string, unknown> = (entrada && typeof entrada === 'object') ? (entrada as Record<string, unknown>) : {};
  const erros: Erros = {};

  const transaction_id = texto(e.transaction_id);
  if (!TRANSACTION_RE.test(transaction_id)) erros.transaction_id = 'Código da compra inválido. Abra a ficha pelo link enviado após o pagamento.';

  const nome_empresa = texto(e.nome_empresa);
  if (nome_empresa.length < 2 || nome_empresa.length > 80) erros.nome_empresa = 'Informe o nome da empresa (de 2 a 80 caracteres).';

  const slug = texto(e.slug).toLowerCase();
  const msgSlug = erroSlug(slug);
  if (msgSlug) erros.slug = msgSlug;

  const whatsapp = normalizarWhatsapp(e.whatsapp);
  if (!whatsapp) erros.whatsapp = 'Informe o WhatsApp da empresa com DDD (10 ou 11 números).';

  const endereco = texto(e.endereco);
  if (endereco.length < 5 || endereco.length > 200) erros.endereco = 'Informe o endereço (de 5 a 200 caracteres).';

  const cor_principal = texto(e.cor_principal).toLowerCase();
  if (!COR_RE.test(cor_principal)) erros.cor_principal = 'Escolha a cor principal.';

  const email_admin = texto(e.email_admin).toLowerCase();
  if (email_admin.length > 254 || !EMAIL_RE.test(email_admin)) erros.email_admin = 'Informe um e-mail válido para o administrador.';

  // a senha não é trimada: espaços fazem parte dela
  const senha_admin = typeof e.senha_admin === 'string' ? e.senha_admin : '';
  if (senha_admin.length < 8 || senha_admin.length > 72) erros.senha_admin = 'A senha deve ter de 8 a 72 caracteres.';

  if (Object.keys(erros).length > 0) return { ok: false, erros };
  return {
    ok: true,
    dados: { transaction_id, nome_empresa, slug, whatsapp: whatsapp as string, endereco, cor_principal, email_admin, senha_admin },
  };
}

// ---------- token do aviso da Hotmart -----------------------------------------
// Nome do cabeçalho que a Hotmart envia no webhook (versão 2). Na versão 1 o token vem no campo
// "hottok" do corpo; o webhook aceita os dois.
export const CABECALHO_HOTTOK = 'x-hotmart-hottok';

// Comparação em tempo constante. Sem token esperado (variável não existe) ou sem token recebido: recusa.
export function tokenValido(recebido: string | null | undefined, esperado: string | null | undefined): boolean {
  if (typeof esperado !== 'string' || esperado.length === 0) return false;
  if (typeof recebido !== 'string' || recebido.length === 0) return false;
  if (recebido.length !== esperado.length) return false;
  let diferenca = 0;
  for (let i = 0; i < esperado.length; i++) diferenca |= recebido.charCodeAt(i) ^ esperado.charCodeAt(i);
  return diferenca === 0;
}

// ---------- evento da Hotmart ----------------------------------------------------
// Campos conferidos no payload (webhook v2): data.purchase.status, data.purchase.transaction,
// data.buyer.email. A compra só conta como aprovada com status "APPROVED".
export function compraAprovada(evento: any): boolean {
  return evento?.data?.purchase?.status === 'APPROVED';
}

export function transactionDoEvento(evento: any): string | null {
  const t = evento?.data?.purchase?.transaction;
  return typeof t === 'string' && TRANSACTION_RE.test(t) ? t : null;
}

export function emailDoComprador(evento: any): string | null {
  const e = evento?.data?.buyer?.email;
  return typeof e === 'string' && e.length > 0 ? e.toLowerCase() : null;
}

// ---------- decisão de criação (idempotência) --------------------------------------
// compra: linha de compras_hotmart (ou null); ficha: ficha pendente da compra (ou null);
// slugLivre: o slug da ficha ainda não existe em empresas.
export type Acao = 'ignorar' | 'aguardar_pagamento' | 'aguardar_ficha' | 'criar' | 'slug_em_uso';

export function decidirCriacao(entrada: {
  compra: { status: string } | null;
  ficha: unknown | null;
  slugLivre: boolean;
}): Acao {
  if (!entrada.compra) return 'aguardar_pagamento';          // sem aviso de compra aprovada ainda
  if (entrada.compra.status === 'concluida') return 'ignorar'; // já criou: não cria de novo
  if (!entrada.ficha) return 'aguardar_ficha';
  if (!entrada.slugLivre) return 'slug_em_uso';
  return 'criar';
}
