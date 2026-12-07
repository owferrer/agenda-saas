// Slug da empresa: o "endereço" dela no SaaS (coluna empresas.slug, supabase/saas/001_empresas.sql).
// Lido uma vez, quando o app abre. Nenhum slug real fica no código.
//
// Ordem de leitura:
//   1. Subdomínio (produção): com VITE_DOMINIO_BASE=dominio.com.br, "minha-empresa.dominio.com.br"
//      -> "minha-empresa". Só um nível de subdomínio; sem VITE_DOMINIO_BASE este passo é pulado.
//   2. Primeiro trecho do caminho (dev, ou hospedagem sem subdomínio): "/minha-empresa" -> "minha-empresa".
//   3. VITE_EMPRESA_SLUG (fallback configurável no .env, ex.: dev local aberto em "/").
// Sem nenhum dos três: null. Fora do modo demo o app mostra "empresa não encontrada".
//
// Formato aceito = o da tabela empresas: minúsculas, números e hífen, de 3 a 40 caracteres.
// Subdomínios/caminhos reservados (www, painel, api...) nunca são lidos como empresa.

const FORMATO = /^[a-z0-9-]{3,40}$/;
const RESERVADOS = new Set(['www', 'app', 'api', 'admin', 'painel', 'assets', 'static']);

/** Slug válido em minúsculas, ou null. */
export const normalizarSlug = (valor) => {
  const s = String(valor ?? '').trim().toLowerCase();
  return FORMATO.test(s) && !RESERVADOS.has(s) ? s : null;
};

/** "minha-empresa.dominio.com.br" com base "dominio.com.br" -> "minha-empresa"; outro host -> null. */
export function slugDoSubdominio(hostname, dominioBase) {
  const host = String(hostname || '').trim().toLowerCase().replace(/\.$/, '');
  const base = String(dominioBase || '').trim().toLowerCase().replace(/^\.+|\.+$/g, '');
  if (!host || !base || !host.endsWith(`.${base}`)) return null;
  const sub = host.slice(0, -(base.length + 1));
  return sub.includes('.') ? null : normalizarSlug(sub);
}

/** "/minha-empresa/qualquer-coisa" -> "minha-empresa"; "/" ou "/index.html" -> null. */
export function slugDoCaminho(pathname) {
  const primeiro = String(pathname || '').split('/').filter(Boolean)[0] || '';
  try {
    return normalizarSlug(decodeURIComponent(primeiro));
  } catch {
    return null;
  }
}

/** Slug do endereço atual (ou do local/env passados, para testes). */
export function lerSlug(local = typeof window !== 'undefined' ? window.location : {}, env = import.meta.env || {}) {
  return slugDoSubdominio(local.hostname, env.VITE_DOMINIO_BASE)
    || slugDoCaminho(local.pathname)
    || normalizarSlug(env.VITE_EMPRESA_SLUG);
}

/** Slug da empresa desta visita (null = endereço sem empresa). */
export const slug = lerSlug();
