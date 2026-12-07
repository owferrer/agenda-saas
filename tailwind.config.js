/** @type {import('tailwindcss').Config} */
// As cores vêm de variáveis CSS calculadas a partir de corPrimaria/corSecundaria
// (src/config/empresa.js -> src/lib/tema.js). Valores padrão em src/index.css (:root).
// brand = cor primária e suas variações; texto = primária bem escura (textos);
// acento = cor secundária (detalhes); fundo = fundo da página.
const cor = (nome) => `rgb(var(--${nome}) / <alpha-value>)`;

export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          50: cor('brand-50'),
          100: cor('brand-100'),
          200: cor('brand-200'),
          300: cor('brand-300'),
          500: cor('brand-500'),
          600: cor('brand-600'),
          700: cor('brand-700'),
          800: cor('brand-800'),
          900: cor('brand-900'),
        },
        texto: { 700: cor('texto-700'), 800: cor('texto-800'), 900: cor('texto-900') },
        acento: { 300: cor('acento-300'), 400: cor('acento-400'), 500: cor('acento-500') },
        fundo: cor('fundo'),
      },
      fontFamily: {
        display: ['"Playfair Display"', 'serif'],
        sans: ['Inter', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        soft: '0 8px 30px -12px rgb(var(--brand-900) / .35)',
        lift: '0 18px 40px -18px rgb(var(--brand-900) / .5)',
        glow: '0 10px 28px -8px rgb(var(--brand-500) / .55)',
      },
      keyframes: {
        'fade-up': { '0%': { opacity: 0, transform: 'translateY(10px)' }, '100%': { opacity: 1, transform: 'none' } },
      },
      animation: { 'fade-up': 'fade-up .35s ease-out both' },
    },
  },
  plugins: [],
};
