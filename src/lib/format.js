const TZ = 'America/Sao_Paulo';

export const brl = (n) =>
  Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 0, maximumFractionDigits: 2 });

export const apptTotal = (a) => Number(a.price_min) + (a.extras || []).reduce((sum, e) => sum + Number(e.price), 0);
// serviço principal + complementos, ex.: "Serviço A + Serviço B"
export const apptServices = (a) => [a.service_name, ...(a.extras || []).map((e) => e.name)].join(' + ');

export const onlyDigits = (s) => (s || '').replace(/\D/g, '');

export function maskPhone(v) {
  let d = onlyDigits(v);
  if (d.startsWith('55') && d.length > 11) d = d.slice(2); // aceita o DDI 55 digitado/colado na frente
  d = d.slice(0, 11);
  if (d.length <= 2) return d;
  if (d.length <= 7) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

export const dayKeyOf = (iso) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: TZ }); // YYYY-MM-DD
export const fmtTime = (iso) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: TZ });
export const fmtDay = (iso) => new Date(iso).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', timeZone: TZ });
export const fmtKey = (key, opts = { weekday: 'short', day: '2-digit', month: '2-digit' }) =>
  new Date(`${key}T12:00:00`).toLocaleDateString('pt-BR', opts);

export const priceLabel = (s) =>
  `a partir de ${brl(s.price_min)}${s.price_max ? ` · faixa até ${brl(s.price_max)}` : ''}`;
