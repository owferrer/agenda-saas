// =====================================================================
// Envio de e-mail pela API do Resend (HTTP POST em https://api.resend.com/emails).
// Variáveis do ambiente da função (segredos do Supabase; nenhum valor no código):
//   RESEND_API_KEY   chave da API do Resend (Authorization: Bearer ...)
//   EMAIL_REMETENTE  ex.: "Agenda Online <nao-responda@seudominio.com.br>" (domínio verificado no Resend)
//   DOMINIO_BASE     ex.: seudominio.com.br  (o painel fica em https://<slug>.<DOMINIO_BASE>/admin)
//   SUPORTE_WHATSAPP ex.: 5511999999999      (só dígitos, com DDI)
// Sem configuração: NÃO envia e devolve { ok: false, erro: 'EMAIL_NAO_CONFIGURADO' }. Nunca lança erro:
// quem chama (criacao.ts) só registra no log, e a criação da empresa continua valendo.
// `deps` existe para os testes (fetch e ambiente falsos); nas Edge Functions fica vazio.
// =====================================================================
import { erroSlug } from './validacao.ts';
import {
  montarEmailBoasVindas,
  normalizarDominio,
  normalizarWhatsappSuporte,
} from './email.ts';
import type { DadosBoasVindas } from './email.ts';

export const URL_RESEND = 'https://api.resend.com/emails';
export const TEMPO_LIMITE_ENVIO_MS = 10_000;

export type ErroEnvio = 'EMAIL_NAO_CONFIGURADO' | 'DADOS_INVALIDOS' | 'FALHA_ENVIO';
export type ResultadoEnvio =
  | { ok: true; id: string | null }
  | { ok: false; erro: ErroEnvio; detalhe: string };

export type DependenciasEnvio = {
  fetch?: typeof fetch;
  env?: (nome: string) => string | undefined;
  tempoLimiteMs?: number;
};

export type EmailParaEnviar = {
  para: string;
  assunto: string;
  texto: string;
  html: string;
  chaveIdempotencia?: string; // o Resend descarta um segundo envio com a mesma chave (24 h)
};

// Ambiente da Edge Function (Deno). Fora do Deno (testes no Node) não há ambiente: nada é enviado.
function ambienteDaFuncao(nome: string): string | undefined {
  // deno-lint-ignore no-explicit-any
  const deno = (globalThis as any).Deno;
  return deno?.env?.get ? deno.env.get(nome) : undefined;
}

const lerVariavel = (deps: DependenciasEnvio, nome: string): string => {
  const valor = (deps.env ?? ambienteDaFuncao)(nome);
  return typeof valor === 'string' ? valor.trim() : '';
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function faltando(deps: DependenciasEnvio, nomes: string[]): ResultadoEnvio | null {
  const vazias = nomes.filter((n) => lerVariavel(deps, n) === '');
  if (vazias.length === 0) return null;
  return { ok: false, erro: 'EMAIL_NAO_CONFIGURADO', detalhe: `variável ausente: ${vazias.join(', ')}` };
}

// Envio genérico. Só o nome das variáveis aparece em `detalhe`, nunca o valor.
export async function enviarEmail(mensagem: EmailParaEnviar, deps: DependenciasEnvio = {}): Promise<ResultadoEnvio> {
  const semConfig = faltando(deps, ['RESEND_API_KEY', 'EMAIL_REMETENTE']);
  if (semConfig) return semConfig;
  const chave = lerVariavel(deps, 'RESEND_API_KEY');
  const remetente = lerVariavel(deps, 'EMAIL_REMETENTE');
  if (!remetente.includes('@')) {
    return { ok: false, erro: 'EMAIL_NAO_CONFIGURADO', detalhe: 'EMAIL_REMETENTE inválido' };
  }
  if (!EMAIL_RE.test(mensagem.para)) return { ok: false, erro: 'DADOS_INVALIDOS', detalhe: 'destinatário inválido' };

  const fazerFetch = deps.fetch ?? globalThis.fetch;
  const controle = new AbortController();
  const tempoLimite = deps.tempoLimiteMs ?? TEMPO_LIMITE_ENVIO_MS;
  const relogio = setTimeout(() => controle.abort(), tempoLimite);
  try {
    const cabecalhos: Record<string, string> = {
      'Authorization': `Bearer ${chave}`,
      'Content-Type': 'application/json',
    };
    if (mensagem.chaveIdempotencia) cabecalhos['Idempotency-Key'] = mensagem.chaveIdempotencia;
    const resposta = await fazerFetch(URL_RESEND, {
      method: 'POST',
      headers: cabecalhos,
      body: JSON.stringify({
        from: remetente,
        to: [mensagem.para],
        subject: mensagem.assunto,
        text: mensagem.texto,
        html: mensagem.html,
      }),
      signal: controle.signal,
    });
    if (!resposta.ok) {
      let corpo = '';
      try {
        corpo = (await resposta.text()).slice(0, 300);
      } catch { /* sem corpo */ }
      return { ok: false, erro: 'FALHA_ENVIO', detalhe: `Resend respondeu HTTP ${resposta.status}${corpo ? `: ${corpo}` : ''}` };
    }
    let id: string | null = null;
    try {
      const r = await resposta.json();
      id = typeof r?.id === 'string' ? r.id : null;
    } catch { /* resposta sem JSON: o envio foi aceito mesmo assim */ }
    return { ok: true, id };
  } catch (e) {
    const detalhe = controle.signal.aborted
      ? `tempo esgotado (${tempoLimite} ms)`
      : (e instanceof Error ? e.message : String(e));
    return { ok: false, erro: 'FALHA_ENVIO', detalhe };
  } finally {
    clearTimeout(relogio);
  }
}

// Boas-vindas da empresa recém-criada. Confere as 4 variáveis antes de montar o e-mail.
export async function enviarBoasVindas(dados: DadosBoasVindas, deps: DependenciasEnvio = {}): Promise<ResultadoEnvio> {
  const semConfig = faltando(deps, ['RESEND_API_KEY', 'EMAIL_REMETENTE', 'DOMINIO_BASE', 'SUPORTE_WHATSAPP']);
  if (semConfig) return semConfig;
  const dominioBase = normalizarDominio(lerVariavel(deps, 'DOMINIO_BASE'));
  if (!dominioBase) return { ok: false, erro: 'EMAIL_NAO_CONFIGURADO', detalhe: 'DOMINIO_BASE inválido' };
  const suporteWhatsapp = normalizarWhatsappSuporte(lerVariavel(deps, 'SUPORTE_WHATSAPP'));
  if (!suporteWhatsapp) return { ok: false, erro: 'EMAIL_NAO_CONFIGURADO', detalhe: 'SUPORTE_WHATSAPP inválido' };

  if (erroSlug(dados?.slug) !== null) return { ok: false, erro: 'DADOS_INVALIDOS', detalhe: 'slug inválido' };
  if (typeof dados?.nomeEmpresa !== 'string' || dados.nomeEmpresa.trim() === '') {
    return { ok: false, erro: 'DADOS_INVALIDOS', detalhe: 'nome da empresa ausente' };
  }
  const para = typeof dados?.email === 'string' ? dados.email.trim() : '';
  if (!EMAIL_RE.test(para)) return { ok: false, erro: 'DADOS_INVALIDOS', detalhe: 'e-mail inválido' };

  // Só os três campos vão para o montador: nenhum outro dado da ficha (como a senha) chega ao e-mail.
  const mensagem = montarEmailBoasVindas(
    { nomeEmpresa: dados.nomeEmpresa, slug: dados.slug, email: para },
    { dominioBase, suporteWhatsapp },
  );
  return await enviarEmail({ para, ...mensagem, chaveIdempotencia: `boas-vindas-${dados.slug}` }, deps);
}
