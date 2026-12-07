import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, CalendarCheck, ChevronLeft, ChevronRight, CircleAlert, Receipt, Wallet } from 'lucide-react';
import MonthCalendar from '../MonthCalendar';
import { api } from '../../lib/api';
import { apptServices, brl, dayKeyOf, fmtKey, fmtTime } from '../../lib/format';
import {
  EMPTY_TOTALS, MONTH_NAMES, addDays, averageTicket, compactMoney, dayStatement, groupFinance, monthClosing, monthKey, monthOfKey, yearBounds,
} from '../../lib/finance';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function Stat({ icon: Icon, label, value, hint, className = '' }) {
  return (
    <div className={`card !p-3 ${className}`}>
      <p className="flex items-center gap-1.5 text-[11px] font-semibold text-texto-800/70"><Icon size={14} />{label}</p>
      <p className="mt-1 font-display text-2xl text-brand-900">{value}</p>
      {hint && <p className="text-[11px] text-texto-800/60">{hint}</p>}
    </div>
  );
}

// "Extrato" do dia: atendimentos em ordem de horário com saldo acumulado
function Statement({ dayKey, totals, loading, onBack, onMove, onOpenAgenda }) {
  const { lines, total } = dayStatement(totals);
  return (
    <div className="space-y-4">
      <button className="btn-ghost !min-h-[40px] !py-2 text-xs" onClick={onBack}><ArrowLeft size={14} /> Voltar ao calendário</button>
      <div className="flex items-center justify-between">
        <button className="rounded-full p-2" aria-label="Dia anterior" onClick={() => onMove(-1)}><ChevronLeft /></button>
        <p className="text-center text-sm font-semibold first-letter:uppercase">{fmtKey(dayKey, { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })}</p>
        <button className="rounded-full p-2" aria-label="Próximo dia" onClick={() => onMove(1)}><ChevronRight /></button>
      </div>

      <section className="card">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-lg text-brand-900">Extrato do dia</h3>
          {!loading && <span className="text-[11px] text-texto-800/60">{totals.count} com valor · {totals.missing} sem valor</span>}
        </div>

        {loading ? (
          <p className="mt-2 text-sm text-texto-800/60">Carregando…</p>
        ) : (
          <>
            <ul className="mt-2 divide-y divide-brand-100">
              {lines.length === 0 && <li className="py-2 text-sm text-texto-800/60">Nenhum atendimento neste dia.</li>}
              {lines.map(({ appt: a, kind, value, balance }) => (
                <li key={a.id} className="flex items-start justify-between gap-3 py-2.5">
                  <div className="min-w-0 text-sm">
                    <p className="text-[11px] font-semibold text-brand-700">{fmtTime(a.starts_at)}</p>
                    <p className="truncate font-medium">{a.clients?.name || 'Cliente'}</p>
                    <p className="break-words text-[11px] text-texto-800/70">{apptServices(a)}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    {kind === 'paid' && <p className="text-sm font-semibold text-emerald-700">+ {brl(value)}</p>}
                    {kind === 'missing' && <span className="chip !bg-amber-100 !text-amber-800">sem valor</span>}
                    {kind === 'upcoming' && <span className="chip !bg-neutral-100 !text-neutral-600">a realizar</span>}
                    <p className="mt-1 text-[11px] text-texto-800/60">Saldo {brl(balance)}</p>
                  </div>
                </li>
              ))}
            </ul>
            <div className="mt-2 flex items-center justify-between gap-2 border-t border-brand-200 pt-3">
              <span className="text-sm font-semibold">Total do dia</span>
              <span className="font-display text-2xl text-brand-900">{brl(total)}</span>
            </div>
            {totals.cancelled > 0 && (
              <p className="mt-2 text-[11px] text-texto-800/60">{plural(totals.cancelled, 'cancelamento', 'cancelamentos')} neste dia, fora do extrato e dos totais.</p>
            )}
          </>
        )}
      </section>

      {!loading && totals.missing > 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
          <p className="flex items-start gap-2"><CircleAlert size={16} className="shrink-0" />{plural(totals.missing, 'atendimento', 'atendimentos')} sem valor não {totals.missing === 1 ? 'soma' : 'somam'} no total. Informe o valor cobrado na Agenda.</p>
          {onOpenAgenda && <button className="btn-ghost mt-2 w-full !min-h-[40px] !py-2 text-xs" onClick={() => onOpenAgenda(dayKey)}>Abrir este dia na Agenda</button>}
        </div>
      )}
    </div>
  );
}

export default function AdminFinance({ onOpenDay }) {
  const todayKey = dayKeyOf(Date.now());
  const now = new Date();
  const thisYear = now.getFullYear();
  const minMonthsAhead = -(60 + now.getMonth()); // janeiro de 5 anos atrás
  const maxMonthsAhead = 23 - now.getMonth(); // dezembro do ano que vem

  const [month, setMonth] = useState(() => monthOfKey(todayKey));
  const [day, setDay] = useState(null); // último dia aberto no extrato (fica marcado no calendário)
  const [showDay, setShowDay] = useState(false);
  const [data, setData] = useState({ year: null, rows: null, error: '' });
  const rootRef = useRef(null);
  const calRef = useRef(null);

  // um ano inteiro por consulta: alimenta o calendário, o extrato e o fechamento mês a mês
  useEffect(() => {
    let alive = true;
    setData({ year: month.y, rows: null, error: '' });
    const [from, to] = yearBounds(month.y);
    api.adminReport(from, to)
      .then((rows) => alive && setData({ year: month.y, rows, error: '' }))
      .catch((e) => alive && setData({ year: month.y, rows: [], error: e.message || 'Não foi possível carregar.' }));
    return () => { alive = false; };
  }, [month.y]);

  useEffect(() => { rootRef.current?.closest('main')?.scrollTo({ top: 0 }); }, [showDay, day]);

  const group = useMemo(() => (data.rows ? groupFinance(data.rows) : null), [data.rows]);
  const loading = !group || data.year !== month.y;
  const totals = (!loading && group.months[monthKey(month.y, month.m)]) || EMPTY_TOTALS;
  const closing = useMemo(() => (group ? monthClosing(group.months, data.year) : []), [group, data.year]);
  const years = useMemo(() => {
    const ys = Array.from({ length: 7 }, (_, i) => thisYear - 5 + i);
    return ys.includes(month.y) ? ys : [...ys, month.y].sort((a, b) => a - b);
  }, [thisYear, month.y]);

  const openDay = (key) => {
    setDay(key);
    setMonth(monthOfKey(key));
    setShowDay(true);
  };
  const pickMonth = (r) => {
    setMonth({ y: r.y, m: r.m });
    calRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const dayNote = (key) => {
    const d = !loading && group.days[key];
    if (!d) return null;
    return {
      text: d.count ? compactMoney(d.total) : '',
      label: [d.count && `${brl(d.total)} recebido`, d.missing && `${d.missing} sem valor`].filter(Boolean).join(', '),
      alert: d.missing > 0,
    };
  };

  if (showDay && day) {
    const dayLoading = !group || data.year !== Number(day.slice(0, 4));
    return (
      <div ref={rootRef}>
        <Statement dayKey={day} loading={dayLoading} totals={(!dayLoading && group.days[day]) || EMPTY_TOTALS}
          onBack={() => setShowDay(false)} onMove={(n) => openDay(addDays(day, n))} onOpenAgenda={onOpenDay} />
      </div>
    );
  }

  const currentMonth = todayKey.slice(0, 7);
  const yearTotal = closing.at(-1)?.cumulative || 0;
  const yearCount = closing.reduce((sum, r) => sum + r.count, 0);

  return (
    <div ref={rootRef} className="space-y-4">
      <div className="flex gap-2">
        <select aria-label="Mês" className="input !min-h-[44px] flex-1 !py-2" value={month.m} onChange={(e) => setMonth({ y: month.y, m: Number(e.target.value) })}>
          {MONTH_NAMES.map((name, m) => <option key={m} value={m}>{name}</option>)}
        </select>
        <select aria-label="Ano" className="input !min-h-[44px] w-28 !py-2" value={month.y} onChange={(e) => setMonth({ y: Number(e.target.value), m: month.m })}>
          {years.map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
      </div>
      <p className="-mt-2 text-[11px] text-texto-800/60">Só o valor cobrado informado na Agenda. Cancelados não entram. Sem custos registrados, o total é o recebido (não é lucro).</p>

      {data.error && <p className="text-sm text-red-600">{data.error}</p>}

      <div className="grid grid-cols-2 gap-3">
        <Stat className="col-span-2" icon={Wallet} label={`Recebido em ${MONTH_NAMES[month.m].toLowerCase()} de ${month.y}`}
          value={loading ? '…' : brl(totals.total)} hint={loading ? null : `${totals.missing} sem valor · ${totals.upcoming} a realizar (não somam)`} />
        <Stat icon={CalendarCheck} label="Atendimentos" value={loading ? '…' : totals.count} hint="com valor informado" />
        <Stat icon={Receipt} label="Ticket médio" value={loading ? '…' : totals.count ? brl(averageTicket(totals)) : '—'} hint="recebido ÷ atendimentos" />
      </div>

      {!loading && totals.missing > 0 && (
        <p className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
          <CircleAlert size={16} className="shrink-0" />
          {plural(totals.missing, 'atendimento já realizado está', 'atendimentos já realizados estão')} sem valor neste mês e fora dos totais. Os dias têm um ponto amarelo.
        </p>
      )}

      <div ref={calRef} className="scroll-mt-2">
        <MonthCalendar month={month} onMonthChange={setMonth} selected={day} onSelect={openDay} loading={loading}
          minMonthsAhead={minMonthsAhead} maxMonthsAhead={maxMonthsAhead} dayNote={dayNote}
          legend={(
            <div className="mt-3 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-texto-800">
              <span className="flex items-center gap-1.5"><i className="h-3 w-3 rounded border border-brand-200 bg-brand-50" /> Recebido no dia (R$)</span>
              <span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-amber-500" /> Sem valor</span>
            </div>
          )} />
        <p className="mt-1 text-center text-[11px] text-texto-800/60">Toque em um dia para ver o extrato.</p>
      </div>

      <section className="card">
        <h3 className="text-lg text-brand-900">Fechamento {data.year ?? month.y}</h3>
        <p className="text-[11px] text-texto-800/60">Mês a mês, com o acumulado do ano. Toque em um mês para abrir no calendário.</p>

        {loading ? (
          <p className="mt-2 text-sm text-texto-800/60">Carregando…</p>
        ) : (
          <>
            {/* celular: cartões */}
            <ul className="mt-3 space-y-2 sm:hidden">
              {closing.map((r) => {
                const sel = r.m === month.m;
                const future = r.key > currentMonth;
                return (
                  <li key={r.key}>
                    <button onClick={() => pickMonth(r)} aria-current={sel ? 'true' : undefined}
                      className={`flex w-full items-center justify-between gap-2 rounded-2xl border px-3 py-2.5 text-left transition active:scale-[.98] ${sel ? 'border-brand-500 bg-brand-50' : 'border-brand-100 bg-white hover:bg-brand-50'} ${future && !r.count ? 'opacity-60' : ''}`}>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold">{r.name}</p>
                        <p className="text-[11px] text-texto-800/60">{plural(r.count, 'atendimento', 'atendimentos')}{r.missing ? ` · ${r.missing} sem valor` : ''}</p>
                        <p className="text-[11px] text-texto-800/60">Acumulado {future ? '—' : brl(r.cumulative)}</p>
                      </div>
                      <span className="flex shrink-0 items-center gap-1 font-display text-lg text-brand-900">
                        {r.count ? brl(r.total) : '—'}
                        <ChevronRight size={14} className="text-brand-700/50" />
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>

            {/* telas maiores: tabela */}
            <table className="mt-3 hidden w-full text-sm sm:table">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wide text-brand-700">
                  <th className="py-1.5 pr-2 font-semibold">Mês</th>
                  <th className="px-2 py-1.5 text-right font-semibold">Recebido</th>
                  <th className="px-2 py-1.5 text-right font-semibold">Atend.</th>
                  <th className="py-1.5 pl-2 text-right font-semibold">Acumulado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-100">
                {closing.map((r) => {
                  const sel = r.m === month.m;
                  const future = r.key > currentMonth;
                  return (
                    <tr key={r.key} onClick={() => pickMonth(r)}
                      className={`cursor-pointer transition hover:bg-brand-50 ${sel ? 'bg-brand-50 font-semibold' : ''} ${future && !r.count ? 'opacity-60' : ''}`}>
                      <td className="py-2 pr-2">
                        <button className="text-left" aria-current={sel ? 'true' : undefined} onClick={(e) => { e.stopPropagation(); pickMonth(r); }}>{r.name}</button>
                        {r.missing > 0 && <span className="block text-[10px] font-normal text-amber-700">{r.missing} sem valor</span>}
                      </td>
                      <td className="px-2 py-2 text-right">{r.count ? brl(r.total) : '—'}</td>
                      <td className="px-2 py-2 text-right">{r.count || '—'}</td>
                      <td className="py-2 pl-2 text-right">{future ? '—' : brl(r.cumulative)}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t border-brand-200 font-semibold text-brand-900">
                  <td className="py-2 pr-2">Total do ano</td>
                  <td className="px-2 py-2 text-right">{brl(yearTotal)}</td>
                  <td className="px-2 py-2 text-right">{yearCount}</td>
                  <td className="py-2 pl-2" />
                </tr>
              </tfoot>
            </table>

            <div className="mt-3 flex items-center justify-between gap-2 border-t border-brand-200 pt-3 sm:hidden">
              <span className="text-sm font-semibold">Total do ano</span>
              <span className="text-right">
                <span className="block font-display text-xl text-brand-900">{brl(yearTotal)}</span>
                <span className="text-[11px] text-texto-800/60">{plural(yearCount, 'atendimento', 'atendimentos')}</span>
              </span>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
