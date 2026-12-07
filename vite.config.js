import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import empresa from './src/config/empresa.js';
import { corDeFundo, corDoTema } from './src/lib/tema.js';

// Gera, a partir de src/config/empresa.js, o título/descrição/cor do index.html e o manifest.json do PWA
// (nome e cores do app instalado). Assim a configuração da empresa fica num lugar só.
function configEmpresa() {
  const nome = String(empresa.nome || '').trim() || 'Sua Empresa';
  const descricao = String(empresa.slogan || '').trim() || 'Agende seu horário de forma rápida.';
  const tema = corDoTema(empresa.corPrimaria, empresa.corSecundaria);
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const manifest = JSON.stringify({
    name: nome,
    short_name: nome.length <= 12 ? nome : nome.split(' ')[0].slice(0, 12),
    description: descricao,
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: corDeFundo(empresa.corPrimaria, empresa.corSecundaria),
    theme_color: tema,
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
    ],
  }, null, 2);

  return {
    name: 'config-empresa',
    // order 'pre': roda antes da troca de %VITE_...% do próprio Vite (que avisaria sobre %EMPRESA_...%)
    transformIndexHtml: {
      order: 'pre',
      handler: (html) => html
        .replaceAll('%EMPRESA_NOME%', esc(nome))
        .replaceAll('%EMPRESA_DESCRICAO%', esc(descricao))
        .replaceAll('%EMPRESA_COR%', tema),
    },
    // npm run dev: serve o manifest gerado
    configureServer(server) {
      server.middlewares.use('/manifest.json', (req, res) => {
        res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
        res.end(manifest);
      });
    },
    // npm run build: grava dist/manifest.json
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'manifest.json', source: manifest });
    },
  };
}

export default defineConfig({ plugins: [react(), configEmpresa()] });
