import { useEffect, useState } from 'react';
import { CalendarPlus } from 'lucide-react';
import { api } from '../../lib/api';
import { brl, fmtTime, priceLabel } from '../../lib/format';
import { isOpen, slotAvailability, slotsOfDay, toKey } from '../../lib/slots';

// Agendamento feito pelo cadastro da cliente: a administradora escolhe dia, horário e serviço sem sair da aba Clientes.
export default function ClientBooking({ client, onBooked }) {
  const [day, setDay] = useState(toKey(new Date()));
  const [services, setServices] = useState([]);
  const [cart, setCart] = useState([]); // serviços do agendamento; o primeiro é o principal
  const [busy, setBusy] = useState([]);
  const [overrides, setOverrides] = useState({});
  const [slot, setSlot] = useState(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState('');

  useEffect(() => {
    api.listServices({ all: true }).then((l) => setServices(l.filter((s) => s.active && s.bookable !== false)));
  }, []);

  useEffect(() => {
    setSlot(null);
    setErr('');
    setDone('');
    Promise.all([api.busySlots(day), api.dayOverrides(day, day)]).then(([b, ov]) => { setBusy(b); setOverrides(ov); });
  }, [day]);

  const toggle = (s) => setCart((c) => (c.some((x) => x.id === s.id) ? c.filter((x) => x.id !== s.id) : [...c, s]));
  const total = cart.reduce((sum, s) => sum + Number(s.price_min), 0);
  const slots = slotAvailability(day, busy);
  const open = isOpen(day, overrides);

  const save = async () => {
    setErr('');
    if (!cart.length) return setErr('Escolha pelo menos um serviço.');
    if (!slot) return setErr('Escolha o horário.');
    const { end } = slotsOfDay(day).find((x) => x.iso === slot);
    setSaving(true);
    try {
      await api.adminBook({ name: client.name, phone: client.phone, services: cart, startsAt: slot, endsAt: end });
      setDone(`Agendado: ${cart.map((x) => x.name).join(' + ')}.`);
      setCart([]);
      setSlot(null);
      onBooked();
    } catch (e) {
      setErr(e.message === 'SLOT_TAKEN' ? 'Esse horário já está ocupado.' : e.message);
      api.busySlots(day).then(setBusy);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-3 space-y-3 rounded-2xl bg-brand-50 p-3" onClick={(e) => e.stopPropagation()}>
      <p className="flex items-center gap-1.5 text-xs font-semibold text-brand-900"><CalendarPlus size={14} /> Agendar para {client.name.split(' ')[0]}</p>

      <input type="date" className="input !py-2" value={day} min={toKey(new Date())} onChange={(e) => e.target.value && setDay(e.target.value)} />
      {!open && <p className="text-xs text-red-600">Esse dia está fechado. Escolha outro ou ative o dia na agenda.</p>}

      {open && (
        <>
          <div>
            <p className="mb-1 text-xs text-brand-800/75">Serviços (pode escolher mais de um)</p>
            <div className="space-y-1.5">
              {services.map((s) => (
                <button key={s.id} type="button" aria-pressed={cart.some((x) => x.id === s.id)} onClick={() => toggle(s)}
                  className={`flex w-full items-center justify-between rounded-2xl border px-3 py-2 text-left text-xs ${cart.some((x) => x.id === s.id) ? 'border-brand-500 bg-white ring-2 ring-brand-300' : 'border-brand-100 bg-white'}`}>
                  <span className="font-semibold">{s.name}</span>
                  <span className="text-brand-700">{priceLabel(s)}</span>
                </button>
              ))}
            </div>
            {cart.length > 0 && <p className="mt-1 text-xs text-brand-900">{cart.length} serviço{cart.length > 1 ? 's' : ''} · a partir de {brl(total)}</p>}
          </div>

          <div className="grid grid-cols-2 gap-2">
            {slots.map(({ iso, end, free }) => (
              <button key={iso} type="button" disabled={!free} onClick={() => setSlot(iso)}
                className={`rounded-2xl border py-2 text-xs font-semibold ${slot === iso ? 'border-transparent bg-brand-900 text-white' : free ? 'border-brand-200 bg-white' : 'border-transparent bg-neutral-100 text-neutral-400 line-through'}`}>
                {fmtTime(iso)} – {fmtTime(end)}
              </button>
            ))}
          </div>
        </>
      )}

      {err && <p className="text-xs text-red-600">{err}</p>}
      {done && <p className="text-xs text-emerald-700">{done}</p>}
      {open && <button type="button" className="btn-primary w-full !py-2 text-xs" disabled={saving} onClick={save}>{saving ? 'Agendando…' : 'Confirmar agendamento'}</button>}
    </div>
  );
}
