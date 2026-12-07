// Terça a Domingo (segunda fechado). Cada horário é uma janela 'início-fim' em horas, ex.: '9-11' = 09:00 às 11:00.
// O padrão é de 09:00 às 19:00 em blocos de 2h; a administradora pode montar qualquer janela (migração 08).
export const DEFAULT_SLOT_HOURS = ['9-11', '11-13', '13-15', '15-17', '17-19'];
const pad = (n) => String(n).padStart(2, '0');

export const parseSlot = (s) => {
  const [start, end] = s.split('-').map(Number);
  return { start, end };
};
export const slotLabel = (s) => {
  const { start, end } = parseSlot(s);
  return `${start}h–${end}h`;
};

let slotHours = DEFAULT_SLOT_HOURS;
export const getSlotHours = () => slotHours;
export const setSlotHours = (hours) => { slotHours = hours; };

// Horários de dias específicos: { 'YYYY-MM-DD': ['9-10', ...] }. Dia sem entrada usa o padrão.
let dayHours = {};
export const getDayHours = (key) => dayHours[key] || slotHours;
export const hasCustomDayHours = (key) => !!dayHours[key];
// troca o mapa de um intervalo de dias (o que o banco devolveu para aquele mês)
export const setDayHoursRange = (from, to, map) => {
  dayHours = Object.fromEntries(Object.entries(dayHours).filter(([k]) => k < from || k > to));
  Object.assign(dayHours, map);
};

// Mensagem de erro para uma lista de janelas inválida, ou null se estiver ok
export function slotHoursError(hours) {
  if (!hours.length) return 'Escolha pelo menos um horário.';
  const windows = hours.map(parseSlot).sort((a, b) => a.start - b.start);
  if (windows.some((w) => !(w.start >= 0 && w.end <= 23 && w.end > w.start))) return 'Cada horário precisa terminar depois de começar, até 23h.';
  if (windows.some((w, i) => i && w.start < windows[i - 1].end)) return 'Dois horários não podem se sobrepor.';
  return null;
}

export const toKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const isOpenDay = (key) => new Date(`${key}T12:00:00`).getDay() !== 1;

// Horários de Brasília (UTC-3, sem horário de verão desde 2019): [{ iso, end }] em ISO
export const slotsOfDay = (key) => getDayHours(key).map((s) => {
  const { start, end } = parseSlot(s);
  return {
    iso: new Date(`${key}T${pad(start)}:00:00-03:00`).toISOString(),
    end: new Date(`${key}T${pad(end)}:00:00-03:00`).toISOString(),
  };
});

// overrides: { 'YYYY-MM-DD': true|false } definido pela administradora; vale sobre o padrao (terca a domingo).
export const isOpen = (key, overrides = {}) => overrides[key] ?? isOpenDay(key);

export function nextOpenDays(n = 21, overrides = {}) {
  const out = [];
  const d = new Date();
  for (let i = 0; i < 120 && out.length < n; i++, d.setDate(d.getDate() + 1)) {
    const key = toKey(d);
    // só dias abertos que ainda têm algum horário no futuro (hoje some quando os horários já passaram)
    if (isOpen(key, overrides) && slotsOfDay(key).some(({ iso }) => new Date(iso).getTime() > Date.now())) out.push(key);
  }
  return out;
}

// busy: [{ starts_at, ends_at }] já ocupados. Livre = no futuro e sem sobreposição com nenhum atendimento.
export function slotAvailability(key, busy) {
  const now = Date.now();
  return slotsOfDay(key).map(({ iso, end }) => {
    const s = new Date(iso).getTime();
    const e = new Date(end).getTime();
    const overlaps = busy.some((b) => new Date(b.starts_at) < e && new Date(b.ends_at) > s);
    return { iso, end, free: s > now && !overlaps };
  });
}

// Situacao de um dia no calendario mensal:
// past = ja passou (ou hoje sem horarios futuros) | closed = fechado pela administradora/segunda | full = lotado | free = tem vaga
export function dayStatus(key, overrides = {}, busy = []) {
  const future = slotsOfDay(key).filter(({ iso }) => new Date(iso).getTime() > Date.now());
  if (!future.length) return { status: 'past', free: 0 };
  if (!isOpen(key, overrides)) return { status: 'closed', free: 0 };
  const free = slotAvailability(key, busy).filter((s) => s.free).length;
  return { status: free ? 'free' : 'full', free };
}
