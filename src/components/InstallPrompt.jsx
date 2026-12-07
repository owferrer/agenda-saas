import { useEffect, useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { empresa } from '../lib/empresa';
import { CHAVES } from '../lib/storage';

// fechar vale só para esta visita: na próxima vez que a pessoa entrar no site, o convite volta
const DISMISS_KEY = CHAVES.instalarFechado;

const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent);

// Convite para instalar o app na tela inicial. Android e computador: botão que dispara a instalação.
// iPhone: o sistema não permite instalar por botão, então mostramos o passo a passo do Safari.
export default function InstallPrompt() {
  const [deferred, setDeferred] = useState(null);
  const [show, setShow] = useState(false);
  const [ios, setIos] = useState(false);

  useEffect(() => {
    if (isStandalone()) return;
    try { if (sessionStorage.getItem(DISMISS_KEY) === '1') return; } catch { /* navegador sem armazenamento */ }

    if (isIOS()) {
      setIos(true);
      setShow(true);
      return;
    }

    const onPrompt = (e) => { e.preventDefault(); setDeferred(e); setShow(true); };
    const onInstalled = () => setShow(false);
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const dismiss = () => {
    setShow(false);
    try { sessionStorage.setItem(DISMISS_KEY, '1'); } catch { /* ignora */ }
  };

  const install = async () => {
    if (!deferred) return;
    deferred.prompt();
    const { outcome } = await deferred.userChoice;
    setDeferred(null);
    if (outcome === 'accepted') setShow(false);
  };

  if (!show) return null;

  return (
    <div role="dialog" aria-label="Instalar o app" className="absolute inset-x-4 bottom-24 z-50 animate-fade-up rounded-3xl border border-brand-100 bg-white p-4 shadow-lift">
      <button onClick={dismiss} aria-label="Fechar" className="absolute right-2 top-2 grid h-9 w-9 place-items-center rounded-full text-brand-800/70 hover:bg-brand-50">
        <X size={18} aria-hidden="true" />
      </button>
      <div className="flex items-start gap-3 pr-8">
        <img src="/icon-192.png" alt="" className="h-12 w-12 shrink-0 rounded-2xl shadow-soft" />
        <div>
          <p className="text-sm font-semibold text-texto-900">Instale o app {empresa.nome}</p>
          <p className="mt-0.5 text-xs text-texto-800/80">Acesse seus horários com um toque, direto da tela inicial.</p>
        </div>
      </div>

      {ios ? (
        <p className="mt-3 flex flex-wrap items-center gap-1 rounded-2xl bg-brand-50 p-3 text-xs text-texto-900">
          Toque em <Share size={14} aria-hidden="true" className="inline" /> <strong>Compartilhar</strong> e depois em <strong>“Adicionar à Tela de Início”</strong>.
        </p>
      ) : (
        <button onClick={install} className="btn-primary mt-3 w-full !min-h-[44px] !py-2.5 text-sm">
          <Download size={16} aria-hidden="true" /> Instalar agora
        </button>
      )}
    </div>
  );
}
