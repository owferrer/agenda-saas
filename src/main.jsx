import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import PhoneSimulator from './components/PhoneSimulator';
import InstallPrompt from './components/InstallPrompt';
import empresa from './config/empresa';
import { aplicarTema } from './lib/tema';
import './index.css';

// cores (corPrimaria/corSecundaria) e imagem de fundo da empresa, antes de desenhar a primeira tela
aplicarTema(empresa);

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <PhoneSimulator>
      <App />
      <InstallPrompt />
    </PhoneSimulator>
  </React.StrictMode>,
);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
