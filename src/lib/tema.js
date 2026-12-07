// Tema do app a partir de corPrimaria e corSecundaria (src/config/empresa.js).
// Gera as variações claras/escuras e grava como variáveis CSS (--brand-500: "R G B"),
// que o tailwind.config.js usa nas classes brand-*, texto-*, acento-* e fundo.
// Sem dependência do navegador no topo do módulo: o vite.config.js também importa este arquivo.

const PADRAO_PRIMARIA = '#475569';
const PADRAO_SECUNDARIA = '#a8a29e';
const BRANCO = [255, 255, 255];
const PRETO = [0, 0, 0];

export function hexParaRgb(hex) {
  let h = String(hex || '').trim().replace(/^#/, '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (!/^[0-9a-f]{6}$/i.test(h)) return null;
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export const rgbParaHex = (rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

// t = quanto da cor "para" entra na mistura (0 = só a cor original, 1 = só "para")
const mistura = (cor, para, t) => cor.map((v, i) => Math.round(v + (para[i] - v) * t));

export function paleta(corPrimaria, corSecundaria) {
  const p = hexParaRgb(corPrimaria) || hexParaRgb(PADRAO_PRIMARIA);
  const s = hexParaRgb(corSecundaria) || hexParaRgb(PADRAO_SECUNDARIA);
  return {
    'brand-50': mistura(p, BRANCO, 0.95),
    'brand-100': mistura(p, BRANCO, 0.89),
    'brand-200': mistura(p, BRANCO, 0.77),
    'brand-300': mistura(p, BRANCO, 0.58),
    'brand-500': p,
    'brand-600': mistura(p, PRETO, 0.14),
    'brand-700': mistura(p, PRETO, 0.28),
    'brand-800': mistura(p, PRETO, 0.42),
    'brand-900': mistura(p, PRETO, 0.55),
    // textos: a cor primária bem escura, para combinar com a marca e manter contraste
    'texto-700': mistura(p, PRETO, 0.62),
    'texto-800': mistura(p, PRETO, 0.72),
    'texto-900': mistura(p, PRETO, 0.8),
    'acento-300': mistura(s, BRANCO, 0.45),
    'acento-400': mistura(s, BRANCO, 0.2),
    'acento-500': s,
    fundo: mistura(p, BRANCO, 0.975),
  };
}

// cor da barra do navegador / app instalado
export const corDoTema = (corPrimaria, corSecundaria) => rgbParaHex(paleta(corPrimaria, corSecundaria)['brand-900']);
export const corDeFundo = (corPrimaria, corSecundaria) => rgbParaHex(paleta(corPrimaria, corSecundaria).fundo);

// Aplica o tema na página (chamado uma vez no main.jsx, antes de montar o app)
export function aplicarTema({ corPrimaria, corSecundaria, imagemFundoUrl } = {}) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  for (const [nome, rgb] of Object.entries(paleta(corPrimaria, corSecundaria))) root.style.setProperty(`--${nome}`, rgb.join(' '));
  if (imagemFundoUrl) {
    root.style.setProperty('--imagem-fundo', `url("${String(imagemFundoUrl).replace(/"/g, '%22')}")`);
    root.classList.add('com-imagem-fundo');
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', corDoTema(corPrimaria, corSecundaria));
}
