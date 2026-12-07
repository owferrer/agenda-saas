// Financeiro da administradora: agrupa atendimentos por dia e por mês (fuso de São Paulo).
// Só o valor cobrado (final_price, digitado na Agenda) entra nos totais; não há custo registrado, então não há lucro.
// Funções puras (sem React nem API) para facilitar testes.
import { dayKeyOf } from './format';

const pad = (n) => String(n).padStart(2, '0');
const cents = (n) => Math.round(Number(n) * 100); // soma em centavos para não acumular erro de ponto flutuante

export const MONTH_NAMES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

// m 0-11 -> 'YYYY-MM'
export const monthKey = (y, m) => `${y}-${pad(m + 1)}`;
// 'YYYY-MM-DD' -> { y, m } (m 0-11)
export const monthOfKey = (key) => ({ y: Number(key.slice(0, 4)), m: Number(key.slice(5, 7)) - 1 });

// [início, fim) do ano em ISO, no horário de Brasília (UTC-3, sem horário de verão desde 2019)
export const yearBounds = (y) => [
  new Date(`${y}-01-01T00:00:00-03:00`).toISOString(),
  new Date(`${y + 1}-01-01T00:00:00-03:00`).toISOString(),
];

// soma dias a uma chave 'YYYY-MM-DD' (não depende do fuso do aparelho)
export function addDays(key, n) {
  const d = new Date(`${key}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// valor recebido = final_price; null quando a administradora ainda não informou
export function receivedOf(a) {
  if (a.final_price == null || a.final_price === '') return null;
  const n = Number(a.final_price);
  return Number.isFinite(n) ? n : null;
}

// paid = tem valor (soma) | missing = já aconteceu e está sem valor | upcoming = ainda vai acontecer | cancelled = fora dos totais
export function entryKind(a, now = Date.now()) {
  if (a.status === 'cancelled') return 'cancelled';
  if (receivedOf(a) != null) return 'paid';
  return new Date(a.starts_at).getTime() <= now ? 'missing' : 'upcoming';
}

// total em reais; count = atendimentos com valor; missing/upcoming/cancelled = quantidades que não somam
export const EMPTY_TOTALS = Object.freeze({ total: 0, count: 0, missing: 0, upcoming: 0, cancelled: 0 });

const newBucket = (key) => ({ key, cents: 0, count: 0, missing: 0, upcoming: 0, cancelled: 0 });
const finish = ({ cents: c, ...rest }) => ({ ...rest, total: c / 100 });
const mapValues = (obj, fn) => Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, fn(v)]));

// rows: appointments (como o adminReport devolve). Retorna { days: { 'YYYY-MM-DD': totais + entries }, months: { 'YYYY-MM': totais } }.
// entries do dia: atendimentos não cancelados em ordem de horário, cada um { appt, kind, value }.
export function groupFinance(rows, now = Date.now()) {
  const days = {};
  const months = {};
  const sorted = [...(rows || [])].sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
  for (const a of sorted) {
    const dayKey = dayKeyOf(a.starts_at);
    const kind = entryKind(a, now);
    const value = kind === 'paid' ? receivedOf(a) : null;
    const day = (days[dayKey] ||= { ...newBucket(dayKey), entries: [] });
    const month = (months[dayKey.slice(0, 7)] ||= newBucket(dayKey.slice(0, 7)));
    for (const b of [day, month]) {
      if (kind === 'paid') {
        b.cents += cents(value);
        b.count += 1;
      } else b[kind] += 1;
    }
    if (kind !== 'cancelled') day.entries.push({ appt: a, kind, value });
  }
  return { days: mapValues(days, finish), months: mapValues(months, finish) };
}

// ticket médio: recebido / atendimentos com valor
export const averageTicket = (t) => (t.count ? t.total / t.count : 0);

// Extrato do dia: linhas em ordem de horário com o saldo acumulado; só quem tem valor muda o saldo.
export function dayStatement(day) {
  let acc = 0;
  const lines = (day?.entries || []).map((e) => {
    if (e.kind === 'paid') acc += cents(e.value);
    return { ...e, balance: acc / 100 };
  });
  return { lines, total: acc / 100 };
}

// Fechamento do ano: uma linha por mês (jan-dez) com o acumulado do ano até aquele mês.
export function monthClosing(months, year) {
  let acc = 0;
  return MONTH_NAMES.map((name, m) => {
    const t = months[monthKey(year, m)] || EMPTY_TOTALS;
    acc += cents(t.total);
    return { y: year, m, key: monthKey(year, m), name, total: t.total, count: t.count, missing: t.missing, cumulative: acc / 100 };
  });
}

// valor curto para o quadradinho do calendário, sem "R$": 250 · 72,5 · 1,2 mil
export const compactMoney = (n) => Number(n).toLocaleString('pt-BR', { notation: 'compact', maximumFractionDigits: 1 });
