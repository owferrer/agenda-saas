import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import Cadastro from './pages/Cadastro';
import PhoneSimulator from './components/PhoneSimulator';
import InstallPrompt from './components/InstallPrompt';
import empresa from './config/empresa';
import { aplicarTema } from './lib/tema';
import './index.css';

// cores (corPrimaria/corSecundaria) e imagem de fundo PADRÃO (src/config/empresa.js), antes da primeira tela.
// As da empresa do endereço vêm do banco (empresa_publica) e são reaplicadas no App, antes de montar as telas.
aplicarTema(empresa);

// ficha de cadastro de autoatendimento: só em /cadastro (sem o app da cliente nem o simulador)
const ehCadastro = /^\/cadastro\/?$/.test(window.location.pathname);

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    {ehCadastro ? (
      <Cadastro />
    ) : (
      <PhoneSimulator>
        <App />
        <InstallPrompt />
      </PhoneSimulator>
    )}
  </React.StrictMode>,
);
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
