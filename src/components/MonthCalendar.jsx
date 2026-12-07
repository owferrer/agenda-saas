import { ChevronLeft, ChevronRight } from 'lucide-react';
import { dayStatus, toKey } from '../lib/slots';

const WEEK = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];

const STYLE = {
  free: 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:-translate-y-0.5 hover:bg-emerald-100 hover:shadow-soft cursor-pointer',
  full: 'border-red-200 bg-red-50 text-red-700 cursor-not-allowed',
  closed: 'border-red-200 bg-red-50 text-red-700 line-through decoration-red-300 cursor-not-allowed',
  past: 'border-transparent bg-transparent text-neutral-300 cursor-default',
  pastAdmin: 'border-transparent bg-neutral-50 text-neutral-400 hover:bg-neutral-100 cursor-pointer',
};

// Calendario do mes inteiro. month = { y, m } (m 0-11). busyByDay: { 'YYYY-MM-DD': ISO[] }.
// dayNote (opcional): (key) => null | { text, label, alert }. Com ele o calendario ignora vagas/lotacao:
// todo dia e clicavel e mostra o texto curto sob o numero (ex.: total recebido no Financeiro); legend substitui a legenda.
export default function MonthCalendar({ month, onMonthChange, selected, onSelect, overrides, busyByDay, maxMonthsAhead = 3, minMonthsAhead = 0, admin = false, loading, dayNote, legend }) {
  const { y, m } = month;
  const first = new Date(y, m, 1);
  const daysInMonth = new Date(y, m + 1, 0).getDate();
  const lead = first.getDay();
  const today = new Date();
  const monthsAhead = (y - today.getFullYear()) * 12 + (m - today.getMonth());
  const monthName = first.toLocaleDateString('pt-BR', { month: 'long' });
  const label = `${monthName[0].toUpperCase()}${monthName.slice(1)} ${y}`;

  const go = (delta) => {
    const d = new Date(y, m + delta, 1);
    onMonthChange({ y: d.getFullYear(), m: d.getMonth() });
  };

  const cells = [];
  for (let i = 0; i < lead; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(toKey(new Date(y, m, d)));

  return (
    <div className="card !p-4">
      <div className="mb-2 flex items-center justify-between">
        <button type="button" onClick={() => go(-1)} disabled={monthsAhead <= minMonthsAhead} aria-label="Mês anterior"
          className="grid h-11 w-11 place-items-center rounded-full bg-brand-50 text-brand-900 transition hover:bg-brand-100 disabled:opacity-25">
          <ChevronLeft size={20} />
        </button>
        <p className="font-display text-xl text-brand-900">{label}</p>
        <button type="button" onClick={() => go(1)} disabled={monthsAhead >= maxMonthsAhead} aria-label="Próximo mês"
          className="grid h-11 w-11 place-items-center rounded-full bg-brand-50 text-brand-900 transition hover:bg-brand-100 disabled:opacity-25">
          <ChevronRight size={20} />
        </button>
      </div>

      <div className="mb-1 grid grid-cols-7 gap-1 text-center text-xs font-semibold uppercase text-brand-700">
        {WEEK.map((w, i) => <span key={i}>{w}</span>)}
      </div>

      <div className={`grid grid-cols-7 gap-1 transition-opacity ${loading ? 'opacity-50' : ''}`}>
        {cells.map((key, i) => {
          if (!key) return <span key={`e${i}`} />;
          if (dayNote) {
            const note = dayNote(key);
            const sel = selected === key;
            const day = Number(key.slice(8));
            return (
              <button key={key} type="button" onClick={() => onSelect(key)} aria-pressed={sel}
                aria-label={`${day} de ${label}${note?.label ? `: ${note.label}` : ''}`}
                className={`relative flex aspect-square min-w-0 flex-col items-center justify-center rounded-2xl border px-0.5 transition duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${note?.text ? 'border-brand-200 bg-brand-50 text-brand-900 hover:bg-brand-100' : 'border-transparent bg-neutral-50 text-neutral-400 hover:bg-neutral-100'} ${sel ? '!border-brand-700 !bg-brand-700 !text-white shadow-soft ring-2 ring-brand-200' : ''}`}>
                <span className="text-sm font-semibold leading-none">{day}</span>
                {note?.text && <span className="mt-1 max-w-full truncate text-[9px] font-semibold leading-none tracking-tight">{note.text}</span>}
                {note?.alert && <span className="absolute left-1 top-1 h-1.5 w-1.5 rounded-full bg-amber-500" />}
                {key === toKey(today) && <span className={`absolute right-1 top-1 h-1 w-1 rounded-full ${sel ? 'bg-white' : 'bg-brand-500'}`} />}
              </button>
            );
          }
          const { status } = dayStatus(key, overrides, busyByDay[key] || []);
          const sel = selected === key;
          const clickable = admin || status === 'free'; // admin enxerga qualquer dia (inclusive lotado, fechado e passado)
          const isToday = key === toKey(today);
          return (
            <button key={key} type="button" disabled={!clickable} onClick={() => onSelect(key)}
              aria-label={`${Number(key.slice(8))} de ${label}: ${{ free: 'disponível', full: 'lotado', closed: 'fechado', past: 'indisponível' }[status]}`}
              aria-pressed={sel}
              className={`relative grid aspect-square place-items-center rounded-2xl border text-base font-semibold transition duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${STYLE[admin && status === 'past' ? 'pastAdmin' : status]} ${admin ? '!cursor-pointer' : ''} ${sel ? (status === 'free' ? '!border-emerald-600 !bg-emerald-600' : status === 'past' ? '!border-brand-700 !bg-brand-700' : '!border-red-600 !bg-red-600') + ' !text-white shadow-soft ring-2 ring-brand-200' : ''}`}>
              {Number(key.slice(8))}
              {isToday && <span className={`absolute bottom-1 h-1 w-1 rounded-full ${sel ? 'bg-white' : 'bg-brand-500'}`} />}
            </button>
          );
        })}
      </div>

      {dayNote ? legend : (
        <div className="mt-3 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-texto-800">
          <span className="flex items-center gap-1.5"><i className="h-3 w-3 rounded border border-emerald-300 bg-emerald-100" /> Disponível</span>
          <span className="flex items-center gap-1.5"><i className="h-3 w-3 rounded border border-red-300 bg-red-100" /> Lotado ou fechado</span>
        </div>
      )}
    </div>
  );
}
