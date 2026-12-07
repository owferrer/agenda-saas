import { useEffect, useMemo, useState } from 'react';
import { Ban, CalendarCheck, ChevronRight, Users, Wallet, X } from 'lucide-react';
import { api } from '../../lib/api';
import { apptTotal, brl, dayKeyOf, fmtDay, fmtTime, maskPhone } from '../../lib/format';
import { toKey } from '../../lib/slots';

const startIso = (key) => new Date(`${key}T00:00:00-03:00`).toISOString();
const addDays = (key, n) => {
  const d = new Date(`${key}T12:00:00`);
  d.setDate(d.getDate() + n);
  return toKey(d);
};

// período -> [início, fim) pela data do atendimento
function range(period) {
  const today = toKey(new Date());
  if (period === 'today') return [today, addDays(today, 1)];
  if (period === 'week') {
    const dow = new Date(`${today}T12:00:00`).getDay();
    const monday = addDays(today, -((dow + 6) % 7));
    return [monday, addDays(monday, 7)];
  }
  if (period === 'month') {
    const [y, m] = today.split('-').map(Number);
    const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
    return [`${y}-${String(m).padStart(2, '0')}-01`, next];
  }
  return ['2000-01-01', '2100-01-01'];
}

const PERIODS = [['today', 'Hoje'], ['week', 'Semana'], ['month', 'Mês'], ['all', 'Tudo']];

function Tile({ icon: Icon, label, value, hint, active, onClick }) {
  return (
    <button onClick={onClick} aria-pressed={active}
      className={`card !p-3 text-left transition active:scale-[.98] ${active ? 'ring-2 ring-brand-500' : ''}`}>
      <div className="flex items-center justify-between text-[11px] font-semibold text-texto-800/70">
        <span className="flex items-center gap-1.5"><Icon size={14} />{label}</span>
        <ChevronRight size={14} className="text-brand-700/50" />
      </div>
      <p className="mt-1 font-display text-3xl text-brand-900">{value}</p>
      {hint && <p className="text-[11px] text-texto-800/60">{hint}</p>}
    </button>
  );
}

export default function AdminSummary({ onOpenDay }) {
  const [period, setPeriod] = useState('month');
  const [rows, setRows] = useState(null);
  const [detail, setDetail] = useState(null); // { type: 'confirmed' | 'cancelled' | 'clients' | 'revenue' | 'service', service? }

  useEffect(() => {
    const [from, to] = range(period);
    setRows(null);
    setDetail(null);
    api.adminReport(startIso(from), startIso(to)).then(setRows);
  }, [period]);

  const stats = useMemo(() => {
    if (!rows) return null;
    const now = Date.now();
    const confirmed = rows.filter((a) => a.status === 'confirmed').sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    const cancelled = rows.filter((a) => a.status === 'cancelled').sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    const done = confirmed.filter((a) => new Date(a.starts_at) <= now).length;
    const byService = Object.values(
      confirmed.reduce((acc, a) => {
        const s = (acc[a.service_name] ||= { name: a.service_name, count: 0, revenue: 0 });
        s.count += 1;
        s.revenue += apptTotal(a);
        return acc;
      }, {}),
    ).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    const clients = Object.values(
      confirmed.reduce((acc, a) => {
        const c = (acc[a.client_id] ||= { id: a.client_id, name: a.clients?.name || 'Cliente', phone: a.clients?.phone || '', count: 0, total: 0 });
        c.count += 1;
        c.total += apptTotal(a);
        return acc;
      }, {}),
    ).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'pt-BR'));
    return {
      confirmed, cancelled, clients, byService,
      cancelRate: rows.length ? Math.round((cancelled.length / rows.length) * 100) : 0,
      done,
      upcoming: confirmed.length - done,
      revenue: confirmed.reduce((sum, a) => sum + apptTotal(a), 0),
    };
  }, [rows]);

  const max = stats?.byService[0]?.count || 1;
  const pick = (d) => setDetail((cur) => (cur && cur.type === d.type && cur.service === d.service ? null : d));

  // lista exibida ao tocar num indicador
  const detailInfo = (() => {
    if (!stats || !detail) return null;
    if (detail.type === 'confirmed') return { title: 'Agendamentos', items: stats.confirmed };
    if (detail.type === 'revenue') return { title: 'Receita estimada por agendamento', items: stats.confirmed, showValue: true };
    if (detail.type === 'cancelled') return { title: 'Cancelados', items: stats.cancelled, cancelled: true };
    if (detail.type === 'service') return { title: detail.service, items: stats.confirmed.filter((a) => a.service_name === detail.service) };
    return { title: 'Clientes no período', clients: stats.clients };
  })();

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        {PERIODS.map(([id, label]) => (
          <button key={id} onClick={() => setPeriod(id)}
            className={`flex-1 rounded-2xl py-2 text-sm font-semibold ${period === id ? 'bg-brand-900 text-white' : 'bg-white text-brand-900'}`}>{label}</button>
        ))}
      </div>
      <p className="-mt-2 text-[11px] text-texto-800/60">Pela data do atendimento. Toque em um indicador para ver a lista.</p>

      {!stats ? (
        <p className="text-center text-sm text-texto-800/60">Carregando…</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Tile icon={CalendarCheck} label="Agendamentos" value={stats.confirmed.length} hint={`${stats.done} realizados · ${stats.upcoming} a realizar`}
              active={detail?.type === 'confirmed'} onClick={() => pick({ type: 'confirmed' })} />
            <Tile icon={Ban} label="Cancelados" value={stats.cancelled.length} hint={`${stats.cancelRate}% do total`}
              active={detail?.type === 'cancelled'} onClick={() => pick({ type: 'cancelled' })} />
            <Tile icon={Users} label="Clientes" value={stats.clients.length} hint="com agendamento no período"
              active={detail?.type === 'clients'} onClick={() => pick({ type: 'clients' })} />
            <Tile icon={Wallet} label="Receita estimada" value={brl(stats.revenue)} hint="valores mínimos + complementos"
              active={detail?.type === 'revenue'} onClick={() => pick({ type: 'revenue' })} />
          </div>

          {detailInfo && (
            <section className="card">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-lg text-brand-900">{detailInfo.title} ({detailInfo.clients ? detailInfo.clients.length : detailInfo.items.length})</h3>
                <button className="rounded-full p-1.5 text-brand-700" onClick={() => setDetail(null)} aria-label="Fechar lista"><X size={18} /></button>
              </div>

              {detailInfo.clients ? (
                <ul className="mt-2 divide-y divide-brand-100">
                  {detailInfo.clients.length === 0 && <li className="py-2 text-sm text-texto-800/60">Nenhuma cliente neste período.</li>}
                  {detailInfo.clients.map((c) => (
                    <li key={c.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                      <div className="min-w-0">
                        <p className="truncate font-medium">{c.name}</p>
                        {c.phone && <p className="text-[11px] text-brand-700">{maskPhone(c.phone)}</p>}
                      </div>
                      <span className="shrink-0 text-xs text-texto-800/70">{c.count} agend. · {brl(c.total)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <ul className="mt-2 divide-y divide-brand-100">
                  {detailInfo.items.length === 0 && <li className="py-2 text-sm text-texto-800/60">Nada neste período.</li>}
                  {detailInfo.items.map((a) => (
                    <li key={a.id}>
                      <button className="flex w-full items-center justify-between gap-2 py-2 text-left" onClick={() => onOpenDay?.(dayKeyOf(a.starts_at))}>
                        <div className="min-w-0 text-sm">
                          <p className="truncate font-medium">{a.clients?.name || 'Cliente'}</p>
                          <p className="truncate text-[11px] text-brand-700">{a.service_name}</p>
                          <p className="text-[11px] text-texto-800/60 first-letter:uppercase">{fmtDay(a.starts_at)} · {fmtTime(a.starts_at)}</p>
                        </div>
                        <span className="flex shrink-0 items-center gap-1 text-xs text-texto-800/70">
                          {detailInfo.showValue ? brl(apptTotal(a)) : detailInfo.cancelled ? 'Cancelado' : 'Ver na agenda'}
                          <ChevronRight size={14} />
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          <section className="card">
            <h3 className="text-lg text-brand-900">Serviços mais agendados</h3>
            {stats.byService.length === 0 ? (
              <p className="mt-2 text-sm text-texto-800/60">Nenhum agendamento neste período.</p>
            ) : (
              <ul className="mt-3 space-y-3">
                {stats.byService.map((s) => (
                  <li key={s.name} title={`${s.name}: ${s.count} agendamento(s), ${brl(s.revenue)}`}>
                    <button className="w-full text-left" onClick={() => pick({ type: 'service', service: s.name })}>
                      <div className="flex items-baseline justify-between gap-2 text-sm">
                        <span className="font-medium">{s.name}</span>
                        <span className="shrink-0 font-semibold text-brand-900">{s.count}</span>
                      </div>
                      <div className="mt-1 h-2 rounded-r bg-brand-100/60">
                        <div className="h-2 rounded-r bg-brand-700" style={{ width: `${(s.count / max) * 100}%` }} />
                      </div>
                      <p className="mt-0.5 text-[11px] text-texto-800/60">{brl(s.revenue)} estimado</p>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
