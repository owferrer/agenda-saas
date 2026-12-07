// =====================================================================
// E-mail de boas-vindas da empresa recém-criada (assunto, texto e HTML).
// Função pura: sem rede, sem banco, sem variável de ambiente. Quem lê o ambiente
// (DOMINIO_BASE, SUPORTE_WHATSAPP) é enviarEmail.ts, que passa os valores em `config`.
// A senha NUNCA entra aqui: o e-mail só lembra que o acesso é com o e-mail e a senha da ficha.
// Só sintaxe apagável de TypeScript, para o Node rodar direto nos testes (tests/email_boas_vindas.mjs).
// =====================================================================

export const ASSUNTO_BOAS_VINDAS = 'Seu painel da Agenda Online está pronto';

export type DadosBoasVindas = {
  nomeEmpresa: string;
  slug: string;
  email: string; // e-mail do administrador (o mesmo do login)
};

export type ConfigBoasVindas = {
  dominioBase: string; // já normalizado (normalizarDominio), ex.: agendaonline.com.br
  suporteWhatsapp: string; // só dígitos, com DDI, ex.: 5511999999999
};

export type MensagemEmail = { assunto: string; texto: string; html: string };

// Texto seguro dentro do HTML (nome da empresa, e-mail, link).
export function escaparHtml(valor: string): string {
  return String(valor)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Aceita "dominio.com.br", com ou sem https:// e barra no fim. Devolve só o host em minúsculas, ou null.
const HOST_RE = /^(?=.{3,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
export function normalizarDominio(valor: unknown): string | null {
  if (typeof valor !== 'string') return null;
  const host = valor.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  return HOST_RE.test(host) ? host : null;
}

// WhatsApp do suporte: só dígitos, de 10 a 15 (com DDI). Devolve os dígitos, ou null.
export function normalizarWhatsappSuporte(valor: unknown): string | null {
  if (typeof valor !== 'string') return null;
  const d = valor.replace(/\D/g, '');
  return d.length >= 10 && d.length <= 15 ? d : null;
}

// Número para leitura: +55 (11) 99999-9999 quando é brasileiro; senão +<dígitos>.
export function formatarWhatsapp(digitos: string): string {
  const m = /^55(\d{2})(\d{4,5})(\d{4})$/.exec(digitos);
  return m ? `+55 (${m[1]}) ${m[2]}-${m[3]}` : `+${digitos}`;
}

export function linkDoPainel(slug: string, dominioBase: string): string {
  return `https://${slug}.${dominioBase}/admin`;
}

export function montarEmailBoasVindas(dados: DadosBoasVindas, config: ConfigBoasVindas): MensagemEmail {
  const nome = String(dados.nomeEmpresa ?? '').trim();
  const email = String(dados.email ?? '').trim();
  const link = linkDoPainel(dados.slug, config.dominioBase);
  const whatsLeitura = formatarWhatsapp(config.suporteWhatsapp);
  const whatsLink = `https://wa.me/${config.suporteWhatsapp}`;

  const texto = [
    `Olá, ${nome}!`,
    '',
    'O painel da sua agenda já está pronto. Acesse pelo endereço:',
    link,
    '',
    `Para entrar, use o e-mail ${email} e a senha que você cadastrou na ficha.`,
    'Por segurança, a senha não vai neste e-mail. Guarde-a em um lugar seguro.',
    '',
    `Precisa de ajuda? Fale com o suporte pelo WhatsApp ${whatsLeitura}: ${whatsLink}`,
    '',
    'Agenda Online',
    'Este é um e-mail automático. Não é preciso responder.',
  ].join('\n');

  const h = escaparHtml;
  const html = [
    '<!doctype html>',
    '<html lang="pt-BR">',
    '<head><meta charset="utf-8"><title>' + h(ASSUNTO_BOAS_VINDAS) + '</title></head>',
    '<body style="font-family: Arial, Helvetica, sans-serif; color: #222; line-height: 1.5;">',
    `<p>Olá, <strong>${h(nome)}</strong>!</p>`,
    '<p>O painel da sua agenda já está pronto. Acesse pelo endereço:</p>',
    `<p><a href="${h(link)}">${h(link)}</a></p>`,
    `<p>Para entrar, use o e-mail <strong>${h(email)}</strong> e a senha que você cadastrou na ficha.<br>`,
    'Por segurança, a senha não vai neste e-mail. Guarde-a em um lugar seguro.</p>',
    `<p>Precisa de ajuda? Fale com o suporte pelo WhatsApp <a href="${h(whatsLink)}">${h(whatsLeitura)}</a>.</p>`,
    '<p>Agenda Online<br><small>Este é um e-mail automático. Não é preciso responder.</small></p>',
    '</body>',
    '</html>',
  ].join('\n');

  return { assunto: ASSUNTO_BOAS_VINDAS, texto, html };
}
