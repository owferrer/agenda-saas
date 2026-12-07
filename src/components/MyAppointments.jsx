import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { empresa } from '../lib/empresa';
import { CalendarX, Clock } from 'lucide-react';
import { apptTotal, brl, dayKeyOf, fmtKey, fmtTime } from '../lib/format';

function Item({ a, past, onCancel }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const cancel = async () => {
    setBusy(true);
    await onCancel(a);
    setBusy(false);
  };

  const key = dayKeyOf(a.starts_at);
  const dead = past || a.status === 'cancelled';

  return (
    <div className={`card ${dead ? 'opacity-80' : ''}`}>
      <div className="flex gap-3">
        <div className={`grid h-16 w-14 shrink-0 place-content-center rounded-2xl text-center text-white ${dead ? 'bg-neutral-400' : 'bg-gradient-to-br from-brand-900 to-brand-500 shadow-glow'}`}>
          <span className="font-display text-2xl leading-none">{fmtKey(key, { day: '2-digit' })}</span>
          <span className="mt-1 text-xs font-semibold uppercase">{fmtKey(key, { month: 'short' }).replace('.', '')}</span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="text-sm font-semibold leading-snug text-texto-900">{a.service_name}</p>
            {a.status === 'cancelled' ? <span className="chip !bg-red-100 !text-red-700">Cancelado</span> : past ? <span className="chip">Realizado</span> : <span className="chip !bg-emerald-100 !text-emerald-800">Confirmado</span>}
          </div>
          <p className="mt-1 flex items-center gap-1.5 text-xs text-brand-700"><Clock size={13} aria-hidden="true" /><span className="first-letter:uppercase">{fmtKey(key, { weekday: 'long' })}</span> · {fmtTime(a.starts_at)} às {fmtTime(a.ends_at)}</p>
          {(a.extras || []).length > 0 && <p className="mt-1 text-xs text-brand-700">{a.extras.map((e) => `+ ${e.name}`).join(' ')}</p>}
          <p className="mt-1 text-xs text-texto-800/70">{(a.extras || []).length > 0 ? `Total ${brl(apptTotal(a))}` : `a partir de ${brl(a.price_min)}`}</p>
        </div>
      </div>

      {onCancel && !confirming && (
        <button className="btn-danger mt-3 w-full text-sm" onClick={() => setConfirming(true)}>Cancelar agendamento</button>
      )}
      {onCancel && confirming && (
        <div className="mt-3 rounded-2xl bg-red-50 p-3 text-center">
          <p className="text-sm text-red-700">Tem certeza que quer cancelar este horário? Você receberá a confirmação no WhatsApp e {empresa.nome} também recebe o aviso.</p>
          <div className="mt-2 flex gap-2">
            <button className="btn-danger flex-1 text-sm" disabled={busy} onClick={cancel}>{busy ? 'Cancelando…' : 'Sim, cancelar'}</button>
            <button className="btn-ghost flex-1 text-sm" disabled={busy} onClick={() => setConfirming(false)}>Manter</button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function MyAppointments({ client, refreshKey, onExpired }) {
  const [list, setList] = useState(null);
  const [err, setErr] = useState('');
  const [expired, setExpired] = useState(false);
  // sessão vencida ou inválida: pede para entrar de novo (só com o telefone)
  const load = () => api.myAppointments(client).then(setList).catch((e) => {
    if (e.message === 'INVALID_SESSION') setExpired(true);
    else setErr('Não foi possível carregar seus horários. Tente novamente.');
    setList((l) => l || []);
  });
  useEffect(() => { load(); }, [client.id, refreshKey]);

  const cancel = async (a) => {
    setErr('');
    try {
      await api.cancelMyAppointment(client, a.id);
    } catch (e) {
      if (e.message === 'INVALID_SESSION') return setExpired(true);
      setErr('Não foi possível cancelar: esse horário já passou ou já foi cancelado.');
    }
    await load();
  };

  if (expired) {
    return (
      <div className="card text-center">
        <p className="text-sm text-texto-800">Sua sessão expirou. Entre de novo só com o seu WhatsApp para ver seus horários.</p>
        {onExpired && <button className="btn-primary mt-3 w-full" onClick={onExpired}>Entrar de novo</button>}
      </div>
    );
  }
  if (!list) return <p className="text-center text-sm text-texto-800/60">Carregando…</p>;
  const now = Date.now();
  const upcoming = list.filter((a) => a.status === 'confirmed' && new Date(a.starts_at) > now).reverse();
  const past = list.filter((a) => !upcoming.includes(a));

  return (
    <div className="space-y-6">
      {err && <p className="text-sm text-red-600">{err}</p>}
      <section>
        <h2 className="mb-3 text-xl text-brand-900">Próximos</h2>
        <div className="space-y-2">
          {upcoming.length ? upcoming.map((a) => <Item key={a.id} a={a} onCancel={cancel} />) : <div className="card flex flex-col items-center py-8 text-center"><CalendarX size={32} className="text-brand-300" aria-hidden="true" /><p className="mt-2 text-sm text-texto-800">Nenhum agendamento futuro.</p><p className="text-xs text-texto-800/70">Toque em Agendar para reservar seu horário.</p></div>}
        </div>
      </section>
      <section>
        <h2 className="mb-3 text-xl text-brand-900">Histórico</h2>
        <div className="space-y-2">
          {past.length ? past.map((a) => <Item key={a.id} a={a} past />) : <p className="text-sm text-texto-800/70">Seus atendimentos aparecerão aqui.</p>}
        </div>
      </section>
    </div>
  );
}
