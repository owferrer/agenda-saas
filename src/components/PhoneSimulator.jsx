import { useEffect, useState } from 'react';
import { Signal, Wifi, BatteryFull } from 'lucide-react';
import { empresa } from '../lib/empresa';

const useDesktop = () => {
  const mq = window.matchMedia('(min-width: 768px) and (hover: hover)');
  const [v, setV] = useState(mq.matches);
  useEffect(() => {
    const h = (e) => setV(e.matches);
    mq.addEventListener('change', h);
    return () => mq.removeEventListener('change', h);
  }, []);
  return v;
};

function StatusBar() {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="flex h-7 shrink-0 items-center justify-between bg-brand-900 px-6 text-[11px] font-semibold text-white">
      <span>{now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
      <span className="flex items-center gap-1.5"><Signal size={12} /><Wifi size={12} /><BatteryFull size={14} /></span>
    </div>
  );
}

// No desktop: moldura de smartphone 9:16. No celular real / PWA instalado: tela cheia.
export default function PhoneSimulator({ children }) {
  const desktop = useDesktop();
  if (!desktop) return <div className="h-full">{children}</div>;

  return (
    <div className="flex min-h-full items-center justify-center bg-gradient-to-br from-brand-100 via-white to-texto-700/10 p-6">
      <div className="mr-10 hidden max-w-xs lg:block">
        <p className="font-display text-3xl italic text-brand-900">{empresa.nome}</p>
        <p className="mt-2 text-sm text-texto-800/70">Simulador de celular — teste a experiência mobile em tempo real.</p>
      </div>
      <div
        className="relative overflow-hidden rounded-[2.75rem] border-[10px] border-neutral-900 bg-fundo shadow-2xl"
        style={{ height: 'min(92vh, 780px)', aspectRatio: '9 / 16' }}
      >
        <div className="absolute left-1/2 top-1.5 z-20 h-4 w-4 -translate-x-1/2 rounded-full bg-neutral-900" />
        <div className="flex h-full flex-col">
          <StatusBar />
          <div className="relative min-h-0 flex-1">{children}</div>
          <div className="flex h-5 shrink-0 items-center justify-center bg-fundo"><span className="h-1 w-24 rounded-full bg-neutral-800/70" /></div>
        </div>
      </div>
    </div>
  );
}
