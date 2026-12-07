import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, MessageCircle, Plus } from 'lucide-react';
import NewBooking from './NewBooking';
import Complements from './Complements';
import SlotHoursEditor from './SlotHoursEditor';
import MonthCalendar from '../MonthCalendar';
import { api } from '../../lib/api';
import { apptTotal, brl, dayKeyOf, fmtKey, fmtTime, onlyDigits } from '../../lib/format';
import { getDayHours, getSlotHours, hasCustomDayHours, isOpen, setDayHoursRange, setSlotHours, slotAvailability, toKey } from '../../lib/slots';
import { whatsappLink } from '../../lib/whatsapp';

const addDays = (key, n) => {
  const d = new Date(`${key}T12:00:00`);
  d.setDate(d.getDate() + n);
  return toKey(d);
};
const startIso = (key) => new Date(`${key}T00:00:00-03:00`).toISOString();

// Valor efetivamente cobrado de um atendimento que já aconteceu (alimenta a receita efetiva do resumo)
function FinalPrice({ appt, onSaved }) {
  const [value, setValue] = useState(appt.final_price ?? '');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const save = async () => {
    const n = Number(String(value).replace(',', '.'));
    if (value === '' || !(n >= 0)) return setErr('Informe o valor cobrado.');
    setErr('');
    setSaving(true);
    try { await api.adminUpdateAppointment(appt.id, { final_price: n }); onSaved(); }
    catch (e) { setErr(e.message); }
    finally { setSaving(false); }
  };
  return (
    <div className="mt-2 flex items-center gap-2">
      <input className="input !py-1.5 !min-h-[36px] w-32 text-xs" inputMode="decimal" placeholder="Valor cobrado" value={value} onChange={(e) => setValue(e.target.value)} />
      <button className="btn-ghost !py-1.5 !min-h-[36px] text-xs" disabled={saving} onClick={save}>{saving ? 'Salvando…' : appt.final_price != null ? 'Atualizar' : 'Salvar valor'}</button>
      {err && <span className="text-[11px] text-red-600">{err}</span>}
    </div>
  );
}

// Grade do dia: horarios livres (verde, toque para agendar) e ocupados (vermelho, com o nome da cliente)
function SlotGrid({ day, list, onPick }) {
  const slots = slotAvailability(day, list);
  return (
    <div className="mb-3 grid grid-cols-2 gap-2">
      {slots.map(({ iso, end, free }) => {
        const appt = list.find((a) => new Date(a.starts_at).getTime() === new Date(iso).getTime());
        return free ? (
          <button key={iso} onClick={() => onPick(iso)} className="rounded-2xl border border-emerald-200 bg-emerald-50 py-3 text-sm font-semibold text-emerald-800 transition hover:-translate-y-0.5 hover:shadow-soft">
            {fmtTime(iso)} – {fmtTime(end)}
            <span className="block text-[11px] font-normal">Livre · agendar</span>
          </button>
        ) : (
          <div key={iso} className="rounded-2xl border border-red-100 bg-red-50 px-2 py-2 text-xs text-red-700">
            <span className="block font-semibold">{fmtTime(iso)} – {fmtTime(end)}</span>
            <span className="block truncate">{appt ? appt.clients?.name || 'Ocupado' : 'Passou / ocupado'}</span>
          </div>
        );
      })}
    </div>
  );
}

function DayToggle({ open, onChange }) {
  return (
    <button
      role="switch"
      aria-checked={open}
      onClick={() => onChange(!open)}
      className={`flex items-center gap-2 min-h-[36px] rounded-full py-1 pl-1 pr-3 text-xs font-semibold transition ${open ? 'bg-emerald-100 text-emerald-800' : 'bg-neutral-200 text-neutral-600'}`}
    >
      <span className={`h-5 w-5 rounded-full bg-white shadow transition ${open ? 'translate-x-0' : ''}`} />
      {open ? 'Dia ativo' : 'Dia inativo'}
    </button>
  );
}

function MovePanel({ appt, overrides, onDone }) {
  const [day, setDay] = useState(dayKeyOf(appt.starts_at));
  const [busy, setBusy] = useState([]);
  const [err, setErr] = useState('');
  useEffect(() => { api.busySlots(day).then(setBusy); }, [day]);
  // o próprio horário atual não conta como ocupado
  const slots = slotAvailability(day, busy.filter((b) => new Date(b.starts_at).getTime() !== new Date(appt.starts_at).getTime()));

  const move = async (iso, end) => {
    try { await api.moveAppointment(appt.id, iso, end); onDone(); }
    catch (e) { setErr(e.message === 'SLOT_TAKEN' ? 'Horário ocupado.' : e.message); }
  };

  return (
    <div className="mt-3 rounded-2xl bg-brand-50 p-3">
      <input type="date" className="input !py-2" value={day} min={toKey(new Date())} onChange={(e) => e.target.value && setDay(e.target.value)} />
      {!isOpen(day, overrides) ? <p className="mt-2 text-xs text-red-600">Esse dia está inativo. Ative-o na agenda para usar.</p> : (
        <div className="mt-2 grid grid-cols-2 gap-2">
          {slots.map(({ iso, end, free }) => (
            <button key={iso} disabled={!free} onClick={() => move(iso, end)} className="btn-ghost !py-2 text-xs">{fmtTime(iso)} – {fmtTime(end)}</button>
          ))}
        </div>
      )}
      {err && <p className="mt-2 text-xs text-red-600">{err}</p>}
      <button className="mt-2 text-xs text-brand-700 underline" onClick={onDone}>Fechar</button>
    </div>
  );
}

export default function AdminAgenda({ initialDay = null }) {
  const [anchor, setAnchor] = useState(initialDay || toKey(new Date()));
  const [list, setList] = useState([]);
  const [overrides, setOverrides] = useState({});
  const [moving, setMoving] = useState(null);
  const [adding, setAdding] = useState(null); // dia (YYYY-MM-DD) com o formulario de novo agendamento aberto
  const [picked, setPicked] = useState(null); // horario (ISO) escolhido na grade de horarios do dia
  const [monthOv, setMonthOv] = useState({});
  const [monthBusy, setMonthBusy] = useState({});
  const [, setMonthHours] = useState({}); // só para redesenhar quando os horários de um dia mudam
  const monthOf = (key) => ({ y: Number(key.slice(0, 4)), m: Number(key.slice(5, 7)) - 1 });
  const [month, setMonth] = useState(() => monthOf(initialDay || toKey(new Date())));
  const [hours, setHours] = useState(getSlotHours);

  const days = useMemo(() => [anchor], [anchor]);

  useEffect(() => { api.slotHours().then((h) => { setSlotHours(h); setHours(h); }).catch(() => {}); }, []);
  const saveDefaultHours = async (h) => { await api.saveSlotHours(h); setSlotHours(h); setHours(h); load(); loadMonth(); };

  const load = () => {
    api.adminAppointments(startIso(days[0]), startIso(addDays(days.at(-1), 1))).then(setList);
    api.dayOverrides(days[0], days.at(-1)).then(setOverrides);
  };
  // calendario do mes (verde = com vaga, vermelho = lotado/fechado)
  const loadMonth = () => {
    const from = toKey(new Date(month.y, month.m, 1));
    const to = toKey(new Date(month.y, month.m + 1, 0));
    Promise.all([api.dayOverrides(from, to), api.busyRange(from, to), api.dayHours(from, to)]).then(([ov, busy, dh]) => {
      setMonthOv(ov);
      setMonthBusy(busy);
      setDayHoursRange(from, to, dh);
      setMonthHours(dh);
    });
  };
  useEffect(() => { load(); loadMonth(); setMoving(null); setAdding(null); }, [days]);
  useEffect(() => { loadMonth(); }, [month.y, month.m]);
  // navegar pelas setas do dia/semana para outro mes leva o calendario junto
  useEffect(() => { const mo = monthOf(anchor); setMonth((cur) => (cur.y === mo.y && cur.m === mo.m ? cur : mo)); }, [anchor]);

  const toggleDay = async (key, open) => {
    const count = list.filter((a) => dayKeyOf(a.starts_at) === key).length;
    if (!open && count && !window.confirm(`Este dia tem ${count} agendamento(s). Eles continuam marcados; só novos agendamentos serão bloqueados. Desativar mesmo assim?`)) return;
    await api.setDayOpen(key, open);
    load();
    loadMonth();
  };

  const cancel = async (a) => {
    if (!window.confirm(`Cancelar ${a.clients?.name} às ${fmtTime(a.starts_at)}?`)) return;
    await api.cancelAppointment(a.id);
    load();
    loadMonth();
  };

  return (
    <div className="space-y-4">
      <SlotHoursEditor
        key={hours.join()}
        title="Padrão de todos os dias"
        help="Usado em todo dia que não tem horários próprios. Cada atendimento dura 1 hora."
        hours={hours}
        onSave={saveDefaultHours}
      />
      <MonthCalendar admin month={month} onMonthChange={setMonth} selected={anchor}
        onSelect={setAnchor}
        overrides={monthOv} busyByDay={monthBusy} minMonthsAhead={-24} maxMonthsAhead={12} />
      <div className="flex items-center justify-between">
        <button className="rounded-full p-2" onClick={() => setAnchor(addDays(anchor, -1))}><ChevronLeft /></button>
        <button className="text-sm font-semibold first-letter:uppercase" onClick={() => setAnchor(toKey(new Date()))}>
          {fmtKey(anchor, { weekday: 'long', day: '2-digit', month: 'long' })}
        </button>
        <button className="rounded-full p-2" onClick={() => setAnchor(addDays(anchor, 1))}><ChevronRight /></button>
      </div>

      {days.map((k) => {
        const items = list.filter((a) => dayKeyOf(a.starts_at) === k);
        const open = isOpen(k, overrides);
        return (
          <section key={k} className={open ? '' : 'opacity-80'}>
            <div className="mb-1 flex items-center justify-between gap-2">
              <span />
              <DayToggle open={open} onChange={(v) => toggleDay(k, v)} />
            </div>
            {open && (
              <SlotHoursEditor
                key={`${k}-${getDayHours(k).join()}`}
                title="Horários deste dia"
                help="Só para esta data. Sem mudança, vale o padrão de todos os dias."
                hours={getDayHours(k)}
                custom={hasCustomDayHours(k)}
                onSave={(h) => api.saveDayHours(k, h).then(loadMonth)}
                onReset={() => api.clearDayHours(k).then(loadMonth)}
              />
            )}
            {!items.length && <p className="text-sm text-texto-800/75">{open ? 'Sem agendamentos.' : 'Dia inativo: clientes não conseguem agendar.'}</p>}
            {open && <SlotGrid day={k} list={items} onPick={(iso) => { setPicked(iso); setAdding(k); }} />}
            {adding === k ? (
              <NewBooking key={`${k}-${picked}`} day={k} initialSlot={picked} onClose={() => setAdding(null)} onSaved={load} />
            ) : (
              k >= toKey(new Date()) && (
                <button className="btn-ghost mb-2 w-full !py-2 text-xs" onClick={() => { setPicked(null); setAdding(k); }}><Plus size={14} /> Agendar neste dia</button>
              )
            )}
            <div className="space-y-2">
              {items.map((a) => (
                <div key={a.id} className="card">
                  <div className="flex items-center justify-between">
                    <span className="chip">{fmtTime(a.starts_at)} – {fmtTime(a.ends_at)}</span>
                    {a.clients && (
                      <a href={whatsappLink(onlyDigits(a.clients.phone), '')} target="_blank" rel="noreferrer" className="text-green-600"><MessageCircle size={18} /></a>
                    )}
                  </div>
                  <p className="mt-2 text-sm font-semibold">{a.clients?.name}</p>
                  <p className="text-xs text-brand-700">{a.service_name}</p>
                  {new Date(a.starts_at) <= new Date() && <FinalPrice key={a.id} appt={a} onSaved={load} />}
                  {(a.extras || []).length > 0 && (
                    <p className="text-xs text-brand-700">{a.extras.map((e) => `+ ${e.name}`).join(' ')} · <span className="font-semibold">Total {brl(apptTotal(a))}</span></p>
                  )}
                  <div className="mt-3 flex gap-2">
                    <button className="btn-ghost !py-2 flex-1 text-xs" onClick={() => setMoving(moving === a.id ? null : a.id)}>Realocar / complemento</button>
                    <button className="btn-danger !py-2 flex-1 text-xs" onClick={() => cancel(a)}>Cancelar</button>
                  </div>
                  {moving === a.id && (
                    <>
                      <Complements appt={a} onChanged={load} />
                      <MovePanel appt={a} overrides={overrides} onDone={() => { setMoving(null); load(); }} />
                    </>
                  )}
                </div>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
