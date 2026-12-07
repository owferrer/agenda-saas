import { useState } from 'react';
import { Clock, Plus, X } from 'lucide-react';
import { parseSlot, slotHoursError, slotLabel } from '../../lib/slots';

const hourOf = (h) => `${String(h).padStart(2, '0')}:00`;
const STARTS = Array.from({ length: 17 }, (_, i) => i + 7); // 07:00 a 23:00
const sortSlots = (list) => [...list].sort((a, b) => parseSlot(a).start - parseSlot(b).start);

// Horários de atendimento: cada um tem início e fim escolhidos. onSave recebe a lista ordenada; onReset (opcional) volta ao padrão.
export default function SlotHoursEditor({ title, help, hours, custom = false, onSave, onReset }) {
  const [picked, setPicked] = useState(hours);
  const [start, setStart] = useState(9);
  const [end, setEnd] = useState(11);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);
  const changed = sortSlots(picked).join() !== sortSlots(hours).join();

  const add = () => {
    const next = `${start}-${end}`;
    const msg = slotHoursError([...picked, next]);
    if (msg) return setErr(msg);
    setErr('');
    setPicked(sortSlots([...picked, next]));
  };

  const remove = (s) => {
    setErr('');
    setPicked(picked.filter((x) => x !== s));
  };

  const run = async (fn) => {
    setErr('');
    setSaving(true);
    try {
      await fn();
    } catch (e) {
      setErr(e.message);
    } finally {
      setSaving(false);
    }
  };

  const save = () => {
    const msg = slotHoursError(picked);
    if (msg) return setErr(msg);
    return run(() => onSave(sortSlots(picked)));
  };

  return (
    <details className="card">
      <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-2 text-sm font-semibold text-brand-900">
        <Clock size={16} /> {title}
        <span className="ml-auto text-right text-xs font-normal text-brand-800/70">
          {hours.map(slotLabel).join(' · ')}{custom ? ' · próprio' : ''}
        </span>
      </summary>
      <p className="mb-3 mt-2 text-xs text-brand-800/75">{help}</p>

      <ul className="mb-3 space-y-1.5">
        {picked.map((s) => (
          <li key={s} className="flex items-center justify-between rounded-2xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800">
            {slotLabel(s)}
            <button type="button" aria-label={`Remover ${slotLabel(s)}`} onClick={() => remove(s)} className="grid h-8 w-8 place-items-center rounded-full text-emerald-800 hover:bg-emerald-100">
              <X size={16} />
            </button>
          </li>
        ))}
        {!picked.length && <li className="text-xs text-red-600">Nenhum horário. Adicione pelo menos um.</li>}
      </ul>

      <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
        <label className="text-xs text-brand-800/75">Início
          <select className="input !py-2" value={start} onChange={(e) => { const v = Number(e.target.value); setStart(v); if (end <= v) setEnd(v + 1); }}>
            {STARTS.map((h) => <option key={h} value={h}>{hourOf(h)}</option>)}
          </select>
        </label>
        <label className="text-xs text-brand-800/75">Fim
          <select className="input !py-2" value={end} onChange={(e) => setEnd(Number(e.target.value))}>
            {STARTS.filter((h) => h > start && h <= 23).map((h) => <option key={h} value={h}>{hourOf(h)}</option>)}
          </select>
        </label>
        <button type="button" onClick={add} aria-label="Adicionar horário" className="btn-ghost min-h-[44px] !px-3"><Plus size={16} /></button>
      </div>

      {err && <p className="mt-2 text-xs text-red-600">{err}</p>}
      <button className="btn-primary mt-3 w-full" disabled={!changed || saving} onClick={save}>
        {saving ? 'Salvando…' : 'Salvar horários'}
      </button>
      {onReset && custom && (
        <button className="btn-ghost mt-2 w-full" disabled={saving} onClick={() => run(onReset)}>Voltar ao padrão</button>
      )}
    </details>
  );
}
