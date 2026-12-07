import { useEffect, useState } from 'react';
import { CalendarPlus, Images, ListChecks, LogOut, ShieldCheck, Wallet } from 'lucide-react';
import Auth from './components/Auth';
import Booking from './components/Booking';
import MyAppointments from './components/MyAppointments';
import Pix from './components/Pix';
import Galeria from './components/Galeria';
import AdminLogin from './components/admin/AdminLogin';
import AdminPanel from './components/admin/AdminPanel';
import DefinirSenha, { veioDeLinkDeSenha } from './components/admin/DefinirSenha';
import EmpresaLogo from './components/EmpresaLogo';
import TabBar from './components/TabBar';
import { api, isDemo } from './lib/api';
import { aplicarDadosDoBanco, empresa } from './lib/empresa';
import { CHAVES } from './lib/storage';
import { setSlotHours } from './lib/slots';
import { slug } from './lib/slug';
import { aplicarTema } from './lib/tema';

const TITLES = { book: 'Agende seu horário', mine: 'Seus horários', pix: 'Pagamento', galeria: 'Nossos trabalhos' };
// cliente logada guardada por empresa: o token de uma empresa nunca é usado no endereço de outra
const CHAVE_CLIENTE = slug ? `${CHAVES.cliente}:${slug}` : CHAVES.cliente;
const readClient = () => {
  try {
    const c = JSON.parse(localStorage.getItem(CHAVE_CLIENTE));
    // no Supabase a cliente precisa do token de sessão; cadastro salvo sem token pede login de novo
    return c && (isDemo || c.token) ? c : null;
  } catch { return null; }
};

export default function App() {
  const [client, setClient] = useState(readClient);
  const [mode, setMode] = useState('client'); // client | admin-login | admin
  const [tab, setTab] = useState('book');
  const [justBooked, setJustBooked] = useState(0);
  const [ready, setReady] = useState(false);
  const [photos, setPhotos] = useState([]); // fotos da galeria (banco)
  // aberto pelo link de convite/recuperação do Supabase (#...type=invite|recovery): tela de definir senha
  const [definirSenha, setDefinirSenha] = useState(veioDeLinkDeSenha);
  // endereço sem empresa (sem slug, ou slug que o banco não conhece). No modo demo não há empresa no banco.
  const [semEmpresa, setSemEmpresa] = useState(!isDemo && !slug);

  useEffect(() => {
    if (!isDemo && !slug) return;
    api.adminSession().then((ok) => ok && setMode((m) => (m === 'client' && !readClient() ? 'admin' : m)));
  }, []);
  // Antes de montar as telas: horários de atendimento e dados públicos da empresa do slug (empresa_publica)
  // vêm do banco. Se o banco não responder, valem o padrão de horários e o src/config/empresa.js.
  useEffect(() => {
    if (!isDemo && !slug) { setReady(true); return; }
    Promise.all([
      api.slotHours().then(setSlotHours).catch(() => {}),
      api.empresaPublica().then((d) => {
        // banco respondeu sem empresa para este slug
        if (!isDemo && !d) { setSemEmpresa(true); return; }
        if (aplicarDadosDoBanco(d)) aplicarTema(empresa);
        if (d?.nome) document.title = empresa.nome;
      }).catch(() => {}),
    ]).finally(() => setReady(true));
  }, []);
  // galeria da cliente: só fotos enviadas pela administradora (sem fotos fixas no código)
  useEffect(() => {
    if (client) api.listGallery().then((list) => setPhotos(list.map((p) => p.url))).catch(() => {});
  }, [client?.id]);

  const login = (c) => {
    try { localStorage.setItem(CHAVE_CLIENTE, JSON.stringify(c)); } catch { /* navegador sem armazenamento: vale só nesta visita */ }
    setClient(c);
  };
  const logout = () => {
    api.clientLogout(client).catch(() => {});
    try { localStorage.removeItem(CHAVE_CLIENTE); } catch { /* ignora */ }
    setClient(null);
    setTab('book');
  };

  if (!ready) return null;
  // depois de salvar a senha (a sessão do link é encerrada com signOut) ou com link inválido, segue para o login normal
  if (definirSenha) return <DefinirSenha onDone={() => { setDefinirSenha(false); setMode('admin-login'); }} />;
  if (semEmpresa) {
    return (
      <div className="flex h-full flex-col">
        <div className="hero hero-photo rounded-b-[2.5rem] px-6 pb-14 pt-14 text-center">
          <span className="orb -right-10 -top-10 h-40 w-40 bg-brand-500/40" />
          <h1 className="relative text-3xl">Empresa não encontrada</h1>
        </div>
        <p role="alert" className="card relative z-10 mx-5 -mt-8 !p-5 text-center text-sm text-texto-800 shadow-lift">
          Confira o endereço que você recebeu. Ele precisa ter o nome da empresa (ex.: /nome-da-empresa).
        </p>
      </div>
    );
  }
  if (mode === 'admin') return <AdminPanel onExit={() => setMode('client')} />;
  if (mode === 'admin-login') return <AdminLogin onBack={() => setMode('client')} onOk={() => setMode('admin')} />;

  if (!client) {
    return (
      <div className="h-full overflow-y-auto">
        <Auth onDone={login} />
        <button onClick={() => setMode('admin-login')} className="mx-auto mb-4 mt-2 flex min-h-[44px] items-center gap-1.5 px-4 text-sm text-brand-800/70">
          <ShieldCheck size={13} /> Área administrativa
        </button>
        {isDemo && <p className="pb-6 text-center text-xs text-brand-800/60">Modo demo · dados locais</p>}
      </div>
    );
  }

  // abas opcionais: Galeria (com fotos ou Instagram configurado) e Pagamento (com chave Pix configurada)
  const showGaleria = photos.length > 0 || !!empresa.instagramUrl;
  const items = [
    ['book', 'Agendar', CalendarPlus],
    ['mine', 'Meus horários', ListChecks],
    ...(showGaleria ? [['galeria', 'Galeria', Images]] : []),
    ...(empresa.temPix ? [['pix', 'Pagamento', Wallet]] : []),
  ];
  const current = items.some(([id]) => id === tab) ? tab : 'book';

  return (
    <div className="flex h-full flex-col">
      <header className="hero hero-photo shrink-0 rounded-b-[1.75rem] px-5 pb-6 pt-4">
        <span className="orb -right-8 -top-10 h-36 w-36 bg-brand-500/40" />
        <span className="orb -bottom-10 left-10 h-28 w-28 bg-acento-400/20" />
        <div className="relative flex items-center justify-between gap-3">
          <EmpresaLogo light />
          <button onClick={logout} aria-label="Sair" className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/10 transition hover:bg-white/20"><LogOut size={18} /></button>
        </div>
        <div className="relative mt-4">
          <p className="text-sm text-white/70">Olá, {client.name.split(' ')[0]}</p>
          <h1 className="text-2xl leading-tight">{TITLES[current]}</h1>
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 pt-5">
        <div key={current} className="animate-fade-up">
          {current === 'book' && <Booking client={client} onBooked={() => setJustBooked((n) => n + 1)} onSeeAppointments={() => setTab('mine')} onExpired={logout} />}
          {current === 'mine' && <MyAppointments client={client} refreshKey={justBooked} onExpired={logout} />}
          {current === 'pix' && <Pix />}
          {current === 'galeria' && <Galeria photos={photos} onBook={() => setTab('book')} />}
        </div>
      </main>

      <TabBar tab={current} setTab={setTab} items={items} />
    </div>
  );
}
