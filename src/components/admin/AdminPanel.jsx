import { useState } from 'react';
import { Banknote, BarChart3, Camera, CalendarDays, LogOut, MessageCircle, Scissors, Users } from 'lucide-react';
import AdminAgenda from './AdminAgenda';
import AdminClients from './AdminClients';
import AdminFinance from './AdminFinance';
import AdminServices from './AdminServices';
import AdminGallery from './AdminGallery';
import AdminSummary from './AdminSummary';
import AdminWhatsApp from './AdminWhatsApp';
import TabBar from '../TabBar';
import { api } from '../../lib/api';
import { empresa } from '../../lib/empresa';

export default function AdminPanel({ onExit }) {
  const [tab, setTab] = useState('agenda');
  const [agendaDay, setAgendaDay] = useState(null);
  const openDay = (key) => { setAgendaDay(key); setTab('agenda'); };
  const out = async () => { await api.adminLogout(); onExit(); };

  return (
    <div className="flex h-full flex-col">
      <header className="hero hero-photo shrink-0 rounded-b-[1.75rem] px-5 pb-5 pt-4">
        <span className="orb -right-8 -top-10 h-36 w-36 bg-brand-500/40" />
        <div className="relative flex items-center justify-between">
          <div>
            <p className="text-sm text-white/70">Painel administrativo</p>
            <h1 className="text-2xl italic leading-tight">{empresa.nome}</h1>
          </div>
          <button onClick={out} aria-label="Sair" className="grid h-11 w-11 place-items-center rounded-full bg-white/10 transition hover:bg-white/20"><LogOut size={18} /></button>
        </div>
      </header>
      <main className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 pt-5">
        <div key={tab} className="animate-fade-up">
          {tab === 'agenda' && <AdminAgenda key={agendaDay || 'hoje'} initialDay={agendaDay} />}
          {tab === 'summary' && <AdminSummary onOpenDay={openDay} />}
          {tab === 'finance' && <AdminFinance onOpenDay={openDay} />}
          {tab === 'clients' && <AdminClients />}
          {tab === 'services' && <AdminServices />}
          {tab === 'fotos' && <AdminGallery />}
          {tab === 'whatsapp' && <AdminWhatsApp />}
        </div>
      </main>
      <TabBar tab={tab} setTab={setTab} items={[['agenda', 'Agenda', CalendarDays], ['summary', 'Resumo', BarChart3], ['finance', 'Financeiro', Banknote], ['clients', 'Clientes', Users], ['services', 'Serviços', Scissors], ['fotos', 'Fotos', Camera], ['whatsapp', 'WhatsApp', MessageCircle]]} />
    </div>
  );
}
