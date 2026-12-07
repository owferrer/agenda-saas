import { useEffect, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { api } from '../../lib/api';
import { apptTotal, brl } from '../../lib/format';

// Administradora ajusta o agendamento na hora: troca o serviço, acrescenta ou tira complementos.
// Cada alteração é salva na hora e o total acompanha.
export default function Complements({ appt, onChanged }) {
  const [services, setServices] = useState([]);
  const [pick, setPick] = useState('');
  const [custom, setCustom] = useState({ name: '', price: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const extras = appt.extras || [];

  useEffect(() => { api.listServices().then(setServices); }, []);

  const save = async (patch) => {
    setBusy(true);
    setErr('');
    try {
      await api.adminUpdateAppointment(appt.id, patch);
      await onChanged();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const addFromList = () => {
    const s = services.find((x) => x.id === pick);
    if (!s) return;
    setPick('');
    save({ extras: [...extras, { name: s.name, price: Number(s.price_min) }] });
  };

  const addCustom = () => {
    const price = Number(custom.price);
    if (!custom.name.trim() || !(price >= 0) || custom.price === '') return setErr('Informe o nome e o valor.');
    setCustom({ name: '', price: '' });
    save({ extras: [...extras, { name: custom.name.trim(), price }] });
  };

  const changeMain = (id) => {
    const s = services.find((x) => x.id === id);
    if (s) save({ service_id: s.id, service_name: s.name, price_min: Number(s.price_min) });
  };

  const bookable = services.filter((s) => s.bookable !== false);
  const hasCurrent = bookable.some((s) => s.id === appt.service_id);

  return (
    <div className="mt-3 space-y-3 rounded-2xl bg-brand-50 p-3" onClick={(e) => e.stopPropagation()}>
      <p className="text-xs font-semibold text-brand-900">Serviço e complementos</p>

      <select className="input !py-2 text-xs" value={appt.service_id || ''} disabled={busy} onChange={(e) => changeMain(e.target.value)}>
        {!hasCurrent && <option value={appt.service_id || ''}>{appt.service_name}</option>}
        {bookable.map((s) => <option key={s.id} value={s.id}>{s.name} — {brl(s.price_min)}</option>)}
      </select>

      <ul className="space-y-1">
        <li className="flex justify-between text-xs"><span>{appt.service_name}</span><span>{brl(appt.price_min)}</span></li>
        {extras.map((e, i) => (
          <li key={i} className="flex items-center justify-between gap-2 text-xs">
            <span>+ {e.name}</span>
            <span className="flex items-center gap-1">
              {brl(e.price)}
              <button disabled={busy} aria-label={`Remover ${e.name}`} className="rounded-full p-1 text-red-600" onClick={() => save({ extras: extras.filter((_, j) => j !== i) })}><X size={14} /></button>
            </span>
          </li>
        ))}
        <li className="flex justify-between border-t border-brand-200 pt-1 text-sm font-semibold text-brand-900"><span>Total estimado</span><span>{brl(apptTotal(appt))}</span></li>
      </ul>

      <div className="flex gap-2">
        <select className="input !py-2 text-xs" value={pick} disabled={busy} onChange={(e) => setPick(e.target.value)}>
          <option value="">Acrescentar da tabela…</option>
          {services.map((s) => <option key={s.id} value={s.id}>{s.name} — {brl(s.price_min)}</option>)}
        </select>
        <button className="btn-ghost !px-3 !py-2" disabled={!pick || busy} onClick={addFromList} aria-label="Acrescentar"><Plus size={16} /></button>
      </div>

      <div className="flex gap-2">
        <input className="input !py-2 text-xs" placeholder="Outro item" value={custom.name} onChange={(e) => setCustom({ ...custom, name: e.target.value })} />
        <input className="input !w-24 !py-2 text-xs" type="number" min="0" step="0.01" inputMode="decimal" placeholder="R$" value={custom.price} onChange={(e) => setCustom({ ...custom, price: e.target.value })} />
        <button className="btn-ghost !px-3 !py-2" disabled={busy} onClick={addCustom} aria-label="Acrescentar item"><Plus size={16} /></button>
      </div>
      {err && <p className="text-xs text-red-600">{err}</p>}
    </div>
  );
}
