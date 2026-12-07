import { useEffect, useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { api } from '../../lib/api';
import { priceLabel } from '../../lib/format';

const EMPTY = { name: '', price_min: '', price_max: '', category: '', description: '', bookable: true };

export default function AdminServices() {
  const [list, setList] = useState([]);
  const [form, setForm] = useState(null);
  const [err, setErr] = useState('');

  const load = () => api.listServices({ all: true }).then(setList);
  useEffect(() => { load(); }, []);

  const save = async (e) => {
    e.preventDefault();
    setErr('');
    const min = Number(form.price_min);
    const max = form.price_max === '' || form.price_max == null ? null : Number(form.price_max);
    if (!form.name.trim() || !(min >= 0) || form.price_min === '') return setErr('Informe nome e valor mínimo.');
    if (max != null && max < min) return setErr('O valor máximo deve ser maior que o mínimo.');
    try {
      await api.saveService({ ...form, name: form.name.trim(), price_min: min, price_max: max });
      setForm(null);
      load();
    } catch (e2) { setErr(e2.message); }
  };

  const remove = async (s) => {
    if (!window.confirm(`Excluir "${s.name}"? Agendamentos antigos continuam no histórico.`)) return;
    await api.deleteService(s.id);
    load();
  };

  return (
    <div className="space-y-3">
      <button className="btn-primary w-full" onClick={() => setForm(EMPTY)}><Plus size={16} /> Novo serviço</button>

      {form && (
        <form onSubmit={save} className="card space-y-2">
          <input className="input" placeholder="Nome do serviço" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <input className="input" list="cats" placeholder="Categoria (ex.: Atendimentos, Pacotes)" value={form.category ?? ''} onChange={(e) => setForm({ ...form, category: e.target.value })} />
          <datalist id="cats">{[...new Set(list.map((s) => s.category).filter(Boolean))].map((c) => <option key={c} value={c} />)}</datalist>
          <input className="input" placeholder="Observação (opcional)" value={form.description ?? ''} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          <div className="grid grid-cols-2 gap-2">
            <input className="input" type="number" min="0" step="0.01" inputMode="decimal" placeholder="Valor mínimo (R$)" value={form.price_min} onChange={(e) => setForm({ ...form, price_min: e.target.value })} />
            <input className="input" type="number" min="0" step="0.01" inputMode="decimal" placeholder="Até R$ (opcional)" value={form.price_max ?? ''} onChange={(e) => setForm({ ...form, price_max: e.target.value })} />
          </div>
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={form.bookable ?? true} onChange={(e) => setForm({ ...form, bookable: e.target.checked })} /> Permite agendar online (desmarque para pacotes e adicionais: aparecem só como informação)
          </label>
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={form.active ?? true} onChange={(e) => setForm({ ...form, active: e.target.checked })} /> Visível para clientes
          </label>
          {err && <p className="text-xs text-red-600">{err}</p>}
          <div className="flex gap-2">
            <button className="btn-primary flex-1">Salvar</button>
            <button type="button" className="btn-ghost flex-1" onClick={() => setForm(null)}>Cancelar</button>
          </div>
        </form>
      )}

      {list.map((s) => (
        <div key={s.id} className={`card flex items-center justify-between gap-2 ${s.active ? '' : 'opacity-50'}`}>
          <div>
            <p className="text-sm font-semibold">{s.name}{!s.active && ' (oculto)'}</p>
            {s.category && <p className="text-[11px] text-texto-800/50">{s.category}{s.bookable === false && ' · só informativo'}</p>}
            <p className="text-xs text-brand-700">{priceLabel(s)}</p>
          </div>
          <div className="flex shrink-0 gap-1">
            <button className="rounded-full p-2 text-brand-700" onClick={() => setForm({ ...s })} aria-label="Editar"><Pencil size={16} /></button>
            <button className="rounded-full p-2 text-red-600" onClick={() => remove(s)} aria-label="Excluir"><Trash2 size={16} /></button>
          </div>
        </div>
      ))}
    </div>
  );
}
