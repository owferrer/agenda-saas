import { useEffect, useRef, useState } from 'react';
import { CalendarCheck, CalendarX, Check, Clock, MapPin, MessageCircle, ShoppingBag, Sparkles } from 'lucide-react';
import MonthCalendar from './MonthCalendar';
import { api } from '../lib/api';
import { empresa } from '../lib/empresa';
import { apptServices, brl, fmtKey, fmtTime, priceLabel } from '../lib/format';
import { setDayHoursRange, slotAvailability, toKey } from '../lib/slots';
import { bookingMessage, whatsappLink } from '../lib/whatsapp';

function Step({ n, title }) {
  return (
    <h2 className="mb-3 flex items-center gap-2.5 text-xl text-brand-900">
      <span className="grid h-8 w-8 place-items-center rounded-full bg-gradient-to-br from-brand-900 to-brand-500 font-sans text-sm font-bold text-white shadow-glow">{n}</span>
      {title}
    </h2>
  );
}

export default function Booking({ client, onBooked, onSeeAppointments, onExpired }) {
  const [services, setServices] = useState([]);
  const [cart, setCart] = useState([]); // serviços escolhidos, na ordem do toque; o primeiro é o principal
  const now = new Date();
  const [month, setMonth] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const [overrides, setOverrides] = useState({});
  const [busyByDay, setBusyByDay] = useState({});
  const [loadingMonth, setLoadingMonth] = useState(true);
  const [day, setDay] = useState(null);
  const [slot, setSlot] = useState(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const [expired, setExpired] = useState(false);
  const dateRef = useRef(null);
  const confirmRef = useRef(null);
  const timeRef = useRef(null);
  const [done, setDone] = useState(null);

  const [loadingServices, setLoadingServices] = useState(true);

  // serviços e preços vêm sempre do banco (cadastrados no painel, aba Serviços)
  useEffect(() => { api.listServices().then(setServices).catch(() => setServices([])).finally(() => setLoadingServices(false)); }, []);

  // calendario do mes: carrega dias fechados e horarios ocupados do mes inteiro de uma vez
  const loadMonth = () => {
    const from = toKey(new Date(month.y, month.m, 1));
    const to = toKey(new Date(month.y, month.m + 1, 0));
    setLoadingMonth(true);
    return Promise.all([api.dayOverrides(from, to), api.busyRange(from, to), api.dayHours(from, to)])
      .then(([ov, busy, dh]) => { setOverrides(ov); setBusyByDay(busy); setDayHoursRange(from, to, dh); })
      .finally(() => setLoadingMonth(false));
  };
  useEffect(() => { loadMonth(); }, [month.y, month.m]);
  // a cliente pode escolher mais de um serviço; o botão da barra do carrinho leva para a data
  const toggle = (s) => setCart((c) => (c.some((x) => x.id === s.id) ? c.filter((x) => x.id !== s.id) : [...c, s]));
  const inCart = (s) => cart.some((x) => x.id === s.id);
  const cartTotal = cart.reduce((sum, s) => sum + Number(s.price_min), 0);
  const goToDate = () => dateRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  // ao escolher o horario, mostra o botao de confirmar
  useEffect(() => { if (day) timeRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [day]);
  useEffect(() => { if (slot) confirmRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [slot]);
  useEffect(() => { setSlot(null); }, [day]);

  const confirm = async () => {
    setErr('');
    setSaving(true);
    try {
      const a = await api.book({ client, serviceIds: cart.map((s) => s.id), startsAt: slot });
      setDone(a);
      onBooked();
    } catch (e) {
      if (e.message === 'CLIENT_GONE' || e.message === 'INVALID_SESSION') { setExpired(true); setErr('Sua sessão expirou. É rápido: entre de novo só com o seu WhatsApp.'); return; }
      setErr(e.message === 'SLOT_TAKEN' ? 'Esse horário acabou de ser ocupado. Escolha outro.' : e.message === 'CLOSED_DAY' ? 'Esse dia não está mais disponível. Escolha outro.' : e.message === 'RATE_LIMITED' ? 'Muitos agendamentos seguidos. Aguarde um pouco e tente de novo.' : 'Não foi possível agendar. Tente novamente.');
      setSlot(null);
      loadMonth();
    } finally {
      setSaving(false);
    }
  };

  if (done) {
    const wa = empresa.whatsapp && whatsappLink(empresa.whatsapp, bookingMessage({ client, appointment: done }));
    return (
      <div className="flex flex-col items-center pt-4 text-center">
        <div className="grid h-20 w-20 place-items-center rounded-full bg-gradient-to-br from-emerald-600 to-emerald-400 text-white shadow-glow"><Check size={38} /></div>
        <h2 className="mt-4 text-3xl text-brand-900">Horário reservado!</h2>
        <div className="card mt-4 w-full text-left">
          <p className="flex items-center gap-2 text-sm font-semibold text-texto-900"><Sparkles size={16} className="text-brand-500" />{apptServices(done)}</p>
          <p className="mt-2 flex items-center gap-2 text-sm first-letter:uppercase text-brand-800"><CalendarCheck size={16} />{fmtKey(day, { weekday: 'long', day: '2-digit', month: 'long' })}</p>
          <p className="mt-1 flex items-center gap-2 text-sm text-brand-800"><Clock size={16} />{fmtTime(done.starts_at)} às {fmtTime(done.ends_at)}</p>
          {empresa.endereco && <a href={empresa.mapaUrl} target="_blank" rel="noopener noreferrer" className="mt-1 flex items-center gap-2 text-sm text-brand-800 underline underline-offset-2"><MapPin size={16} className="shrink-0" />{empresa.endereco}</a>}
        </div>
        <p className="mt-4 rounded-2xl bg-emerald-50 p-3 text-sm text-emerald-900">Pronto! {empresa.nome} já recebeu seu agendamento automaticamente. Você receberá a confirmação e os lembretes <strong>pelo WhatsApp</strong>, não pelo app. Não precisa enviar nada.</p>
        {wa && <a href={wa} target="_blank" rel="noreferrer" className="mt-3 flex min-h-[44px] items-center gap-1.5 text-sm text-emerald-800 underline"><MessageCircle size={14} /> Falar com {empresa.nome} no WhatsApp (opcional)</a>}
        <button className="btn-ghost mt-3 w-full" onClick={onSeeAppointments}>Ver meus agendamentos</button>
      </div>
    );
  }

  const slots = day ? slotAvailability(day, busyByDay[day] || []) : [];
  const group = (list) => Object.entries(list.reduce((acc, s) => { (acc[s.category || 'Serviços'] ||= []).push(s); return acc; }, {}));
  const byCategory = group(services.filter((s) => s.bookable !== false));
  const infoGroups = group(services.filter((s) => s.bookable === false));

  return (
    <div className="space-y-6">
      <section>
        <Step n={1} title="Escolha os serviços" />
        {loadingServices ? (
          <p className="text-sm text-texto-800/60">Carregando serviços…</p>
        ) : byCategory.length === 0 ? (
          <div className="card flex flex-col items-center py-8 text-center">
            <CalendarX size={32} className="text-brand-300" aria-hidden="true" />
            <p className="mt-2 text-sm text-texto-800">Nenhum serviço disponível para agendamento no momento.</p>
            <p className="text-xs text-texto-800/70">Volte em breve.</p>
          </div>
        ) : (
          <p className="-mt-1 mb-3 text-sm text-texto-800/80">Pode escolher mais de um. Toque de novo para tirar.</p>
        )}
        {byCategory.map(([cat, items]) => (
          <div key={cat} className="mb-3">
            {byCategory.length > 1 && <p className="mb-2 mt-1 flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-brand-700"><span className="h-px w-5 bg-acento-500" />{cat}</p>}
            <div className="space-y-2">
              {items.map((s) => (
                <button key={s.id} onClick={() => toggle(s)}
                  aria-pressed={inCart(s)}
                  className={`flex min-h-[64px] w-full items-center gap-3 rounded-2xl border p-3 text-left transition duration-200 ${inCart(s) ? 'border-brand-500 bg-gradient-to-br from-brand-50 to-white shadow-lift ring-2 ring-brand-300' : 'border-brand-100 bg-white hover:-translate-y-0.5 hover:border-brand-300 hover:shadow-soft'}`}>
                  <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-full transition ${inCart(s) ? 'bg-gradient-to-br from-brand-900 to-brand-500 text-white' : 'bg-brand-100 text-brand-700'}`}>
                    {inCart(s) ? <Check size={20} /> : <Sparkles size={18} />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold leading-snug text-texto-900">{s.name}</span>
                    <span className="mt-0.5 block text-xs text-brand-700">{priceLabel(s)}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        ))}

        {infoGroups.length > 0 && (
          <details className="rounded-2xl border border-brand-100 bg-white p-3">
            <summary className="cursor-pointer text-sm font-semibold text-brand-900">Pacotes e informações adicionais</summary>
            {infoGroups.map(([cat, items]) => (
              <div key={cat} className="mt-3">
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-brand-700/70">{cat}</p>
                {items.map((s) => (
                  <div key={s.id} className="flex items-start justify-between gap-2 border-t border-brand-100 py-2 text-sm">
                    <div>
                      <p className="font-medium">{s.name}</p>
                      {s.description && <p className="text-[11px] text-texto-800/60">{s.description}</p>}
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-semibold text-brand-700">{brl(s.price_min)}</p>
                      {empresa.whatsapp && (
                        <a className="text-[11px] text-green-700 underline" target="_blank" rel="noreferrer"
                          href={whatsappLink(empresa.whatsapp,`Olá! Tenho interesse em: ${s.name} (${brl(s.price_min)}). Meu nome é ${client.name}.`)}>Tenho interesse</a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </details>
        )}
      </section>

      {cart.length > 0 && (
        <section ref={dateRef} className="scroll-mt-2">
          <Step n={2} title="Escolha o dia" />
          <MonthCalendar month={month} onMonthChange={setMonth} selected={day} onSelect={setDay}
            overrides={overrides} busyByDay={busyByDay} loading={loadingMonth} />

          {day && (
            <div ref={timeRef} className="mt-6 scroll-mt-4">
              <Step n={3} title="Escolha o horário" />
              <p className="-mt-1 mb-3 text-sm first-letter:uppercase text-texto-800/80">{fmtKey(day, { weekday: 'long', day: '2-digit', month: 'long' })}</p>
              <div className="grid grid-cols-2 gap-2">
                {slots.map(({ iso, end, free }) => (
                  <button key={iso} disabled={!free} onClick={() => setSlot(iso)}
                    className={`flex min-h-[52px] items-center justify-center gap-1.5 rounded-2xl border py-3 text-sm font-semibold transition duration-150 ${slot === iso ? 'border-transparent bg-gradient-to-br from-brand-900 to-brand-500 text-white shadow-glow' : free ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:-translate-y-0.5 hover:bg-emerald-100 hover:shadow-soft' : 'border-red-100 bg-red-50 text-red-300 line-through'}`}>
                    <Clock size={14} />{fmtTime(iso)} – {fmtTime(end)}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {err && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>}
      {expired && <button className="btn-primary w-full" onClick={onExpired}>Entrar de novo</button>}
      {cart.length > 0 && !slot && (
        <div className="sticky bottom-0 z-10 -mx-4 -mb-6 bg-gradient-to-t from-fundo via-fundo to-transparent px-4 pb-4 pt-8">
          <div className="flex items-center gap-3 rounded-3xl border border-brand-100 bg-white p-3 shadow-lift">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-gradient-to-br from-brand-900 to-brand-500 text-white"><ShoppingBag size={18} /></span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-texto-900">{cart.map((s) => s.name).join(' + ')}</p>
              <p className="text-xs text-brand-700">{cart.length} serviço{cart.length > 1 ? 's' : ''} · a partir de {brl(cartTotal)}</p>
            </div>
            <button className="btn-primary !min-h-[44px] shrink-0 !px-4 !py-2 text-sm" onClick={goToDate}>Escolher dia</button>
          </div>
        </div>
      )}
      {cart.length > 0 && slot && (
        <div ref={confirmRef} className="sticky bottom-0 z-10 -mx-4 -mb-6 animate-fade-up bg-gradient-to-t from-fundo via-fundo to-transparent px-4 pb-4 pt-8">
          <div className="rounded-3xl border border-brand-100 bg-white p-3 shadow-lift">
            <p className="truncate text-sm font-semibold text-texto-900">{cart.map((s) => s.name).join(' + ')}</p>
            <p className="text-xs text-brand-700">a partir de {brl(cartTotal)}</p>
            <p className="mb-3 text-xs first-letter:uppercase text-brand-700">{fmtKey(day, { weekday: 'short', day: '2-digit', month: 'short' })} · {fmtTime(slot)} às {fmtTime(slots.find((x) => x.iso === slot)?.end)}</p>
            <button className="btn-primary w-full" disabled={saving} onClick={confirm}>{saving ? 'Reservando…' : 'Confirmar agendamento'}</button>
          </div>
        </div>
      )}
      {/* espaco para a tela conseguir rolar ate a data e os horarios */}
      {(cart.length > 0 || day) && <div aria-hidden="true" className="h-[60vh]" />}
    </div>
  );
}
