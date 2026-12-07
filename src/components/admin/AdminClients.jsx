import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, MessageCircle, Search, Trash2 } from 'lucide-react';
import { api, MAX_FOTOS_CLIENTE } from '../../lib/api';
import { fmtDay, fmtTime, maskPhone, onlyDigits } from '../../lib/format';
import { whatsappLink } from '../../lib/whatsapp';
import Lightbox from '../Lightbox';
import BulkMessage from './BulkMessage';
import NewClient from './NewClient';
import ClientBooking from './ClientBooking';

const fmtDate = (iso) => new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });

// Fotos vinculadas à cliente (até 10, migration-20): miniaturas com excluir. O envio é pela aba Galeria.
function ClientPhotos({ clientId }) {
  const [photos, setPhotos] = useState(null);
  const [viewer, setViewer] = useState(null);
  const [err, setErr] = useState('');

  const load = () => api.listClientPhotos(clientId).then(setPhotos).catch((e) => { setPhotos([]); setErr(e.message); });
  useEffect(() => { load(); }, [clientId]);

  const remove = async (p) => {
    if (!window.confirm('Remover esta foto da cliente?')) return;
    setErr('');
    try {
      await api.deleteGalleryPhoto(p.id, p.path);
      load();
    } catch (e) {
      setErr(e.message);
    }
  };

  return (
    <div className="pt-1">
      <p className="text-xs font-semibold text-brand-900">Fotos ({photos ? photos.length : '…'} de {MAX_FOTOS_CLIENTE})</p>
      {photos !== null && photos.length === 0 && <p className="text-[11px] text-texto-800/60">Nenhuma foto. Para enviar, use a aba Galeria e escolha esta cliente.</p>}
      {err && <p className="text-[11px] text-red-600">{err}</p>}
      {photos && photos.length > 0 && (
        <div className="mt-1 grid grid-cols-5 gap-1">
          {photos.map((p, i) => (
            <div key={p.id} className="relative aspect-square overflow-hidden rounded-xl bg-white ring-1 ring-brand-100">
              <button type="button" onClick={() => setViewer(i)} aria-label={`Ampliar foto ${i + 1}`} className="block h-full w-full cursor-zoom-in">
                <img src={p.url} alt="" loading="lazy" className="h-full w-full object-cover" />
              </button>
              <button type="button" onClick={() => remove(p)} aria-label="Remover foto"
                className="absolute right-0.5 top-0.5 grid h-7 w-7 place-items-center rounded-full bg-white/90 text-red-600 shadow-soft transition hover:bg-white">
                <Trash2 size={13} aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      )}
      {viewer !== null && photos && photos.length > 0 && (
        <Lightbox photos={photos} index={viewer} onClose={() => setViewer(null)} />
      )}
    </div>
  );
}

function EditPanel({ client, onClose, onSaved }) {
  const [name, setName] = useState(client.name);
  const [deleting, setDeleting] = useState(false);
  const [booking, setBooking] = useState(false);
  const [phone, setPhone] = useState(maskPhone(client.phone));
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const history = [...(client.appointments || [])].sort((a, b) => b.starts_at.localeCompare(a.starts_at));

  const remove = async () => {
    const n = (client.appointments || []).length;
    const msg = `Excluir ${client.name}? ${n ? `Os ${n} agendamento(s) dela também serão apagados. ` : ''}As fotos dela também serão apagadas. Não dá para desfazer.`;
    if (!window.confirm(msg)) return;
    setDeleting(true);
    try {
      await api.adminDeleteClient(client.id);
      onSaved();
    } catch (e2) {
      setErr(e2.message);
      setDeleting(false);
    }
  };

  const save = async (e) => {
    e.preventDefault();
    setErr('');
    if (name.trim().length < 2) return setErr('Informe o nome.');
    if (onlyDigits(phone).length < 10) return setErr('Informe o WhatsApp com DDD.');
    setSaving(true);
    try {
      await api.adminUpdateClient(client.id, { name, phone });
      onSaved();
    } catch (e2) {
      setErr(e2.message === 'PHONE_EXISTS' ? 'Já existe outra cliente com esse telefone.' : e2.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="mt-3 space-y-2 rounded-2xl bg-brand-50 p-3" onClick={(e) => e.stopPropagation()}>
      <input className="input !py-2" placeholder="Nome" value={name} onChange={(e) => setName(e.target.value)} />
      <input className="input !py-2" placeholder="WhatsApp (DDD + número)" inputMode="tel" value={phone} onChange={(e) => setPhone(maskPhone(e.target.value))} />
      {err && <p className="text-xs text-red-600">{err}</p>}
      <div className="flex gap-2">
        <button className="btn-primary flex-1 !py-2 text-xs" disabled={saving}>{saving ? 'Salvando…' : 'Salvar'}</button>
        <button type="button" className="btn-ghost flex-1 !py-2 text-xs" onClick={onClose}>Fechar</button>
      </div>

      <div className="pt-1">
        <button type="button" className="btn-primary w-full !py-2 text-xs" onClick={() => setBooking(!booking)}>{booking ? 'Fechar agendamento' : 'Agendar para esta cliente'}</button>
        {booking && <ClientBooking client={client} onBooked={onSaved} />}
      </div>

      <div className="pt-1">
        <p className="text-xs font-semibold text-brand-900">Agendamentos ({history.length})</p>
        {history.length === 0 && <p className="text-[11px] text-texto-800/60">Ainda não tem agendamentos.</p>}
        <ul className="mt-1 space-y-1">
          {history.map((a, i) => (
            <li key={i} className="flex items-center justify-between gap-2 text-[11px]">
              <span className="first-letter:uppercase">{fmtDay(a.starts_at)} · {fmtTime(a.starts_at)} · {a.service_name}</span>
              <span className={a.status === 'cancelled' ? 'text-red-600' : 'text-green-700'}>{a.status === 'cancelled' ? 'Cancelado' : 'Confirmado'}</span>
            </li>
          ))}
        </ul>
      </div>

      <ClientPhotos clientId={client.id} />

      <div className="border-t border-brand-200 pt-3">
        <button type="button" disabled={deleting} onClick={remove} className="btn-danger w-full !py-2 text-xs">
          {deleting ? 'Excluindo…' : 'Excluir cliente'}
        </button>
        <p className="mt-1 text-center text-[11px] text-texto-800/70">Apaga o cadastro e todo o histórico. Não dá para desfazer.</p>
      </div>
    </form>
  );
}

export default function AdminClients() {
  const [clients, setClients] = useState(null);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(null);

  const load = () => api.adminClients().then(setClients);
  useEffect(() => { load(); }, []);

  const list = useMemo(() => {
    if (!clients) return [];
    const now = Date.now();
    const term = q.trim().toLowerCase();
    const digits = onlyDigits(q);
    return clients
      .map((c) => {
        const confirmed = (c.appointments || []).filter((a) => a.status === 'confirmed');
        const upcoming = confirmed.filter((a) => new Date(a.starts_at) > now).sort((a, b) => a.starts_at.localeCompare(b.starts_at))[0];
        const last = confirmed.filter((a) => new Date(a.starts_at) <= now).sort((a, b) => b.starts_at.localeCompare(a.starts_at))[0];
        return { ...c, total: confirmed.length, upcoming, last };
      })
      .filter((c) => !term || c.name.toLowerCase().includes(term) || (digits && c.phone.includes(digits)))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }, [clients, q]);

  if (!clients) return <p className="text-center text-sm text-texto-800/60">Carregando…</p>;
  const n = q ? list.length : clients.length;

  return (
    <div className="space-y-3">
      <NewClient onSaved={load} />
      <BulkMessage total={clients.length} />
      <div className="relative">
        <Search size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-brand-700/60" />
        <input className="input !pl-10" placeholder="Buscar por nome ou telefone" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <p className="text-xs text-texto-800/60">
        {q ? `${n} de ${clients.length}` : n} cliente{n === 1 ? '' : 's'} cadastrada{n === 1 ? '' : 's'} · toque para editar
      </p>

      {list.length === 0 && <p className="text-sm text-texto-800/60">{clients.length ? 'Nenhuma cliente encontrada.' : 'Nenhuma cliente cadastrada ainda.'}</p>}

      {list.map((c) => (
        <div key={c.id} className={`card !p-3 ${open === c.id ? 'ring-2 ring-brand-200' : ''}`}>
          <div role="button" tabIndex={0} className="cursor-pointer" onClick={() => setOpen(open === c.id ? null : c.id)}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && setOpen(open === c.id ? null : c.id)}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{c.name}</p>
                <p className="text-xs text-brand-700">{maskPhone(c.phone)}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <a href={whatsappLink(c.phone, '')} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} aria-label={`WhatsApp de ${c.name}`} className="text-green-600"><MessageCircle size={20} /></a>
                <ChevronDown size={18} className={`text-brand-700/60 transition ${open === c.id ? 'rotate-180' : ''}`} />
              </div>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <span className="chip">{c.total} agendamento{c.total === 1 ? '' : 's'}</span>
              {c.upcoming && <span className="chip !bg-green-100 !text-green-700 first-letter:uppercase">Próximo: {fmtDay(c.upcoming.starts_at)} {fmtTime(c.upcoming.starts_at)}</span>}
              {!c.upcoming && c.last && <span className="chip">Última visita: {fmtDate(c.last.starts_at)}</span>}
            </div>
            <p className="mt-1.5 text-[11px] text-texto-800/50">Cadastrada em {fmtDate(c.created_at)}</p>
          </div>
          {open === c.id && <EditPanel client={c} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); load(); }} />}
        </div>
      ))}
    </div>
  );
}
