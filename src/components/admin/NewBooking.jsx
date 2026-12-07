import { useEffect, useState } from 'react';
import { Check, MessageCircle } from 'lucide-react';
import { api } from '../../lib/api';
import { fmtDay, fmtTime, maskPhone, onlyDigits, priceLabel } from '../../lib/format';
import { slotAvailability, slotsOfDay } from '../../lib/slots';
import { whatsappLink } from '../../lib/whatsapp';
import { empresa } from '../../lib/empresa';

// Administradora agenda uma cliente que pediu fora do app (WhatsApp, Instagram, pessoalmente).
export default function NewBooking({ day, initialSlot = null, onClose, onSaved }) {
  const [services, setServices] = useState([]);
  const [busy, setBusy] = useState([]);
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [known, setKnown] = useState(false);
  const [service, setService] = useState(null);
  const [slot, setSlot] = useState(initialSlot);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(null);

  useEffect(() => { api.listServices({ all: true }).then((l) => setServices(l.filter((s) => s.active && s.bookable !== false))); }, []);
  useEffect(() => { api.busySlots(day).then(setBusy); }, [day]);

  // telefone completo: se a cliente ja existe, preenche o nome
  useEffect(() => {
    if (onlyDigits(phone).length < 10) return setKnown(false);
    api.adminFindClient(phone).then((c) => {
      setKnown(!!c);
      if (c) setName(c.name);
    });
  }, [phone]);

  const save = async () => {
    setErr('');
    if (onlyDigits(phone).length < 10) return setErr('Informe o WhatsApp da cliente com DDD.');
    if (name.trim().length < 2) return setErr('Informe o nome da cliente.');
    if (!service) return setErr('Escolha o serviço.');
    if (!slot) return setErr('Escolha o horário.');
    setSaving(true);
    try {
      const { end } = slotsOfDay(day).find((x) => x.iso === slot);
      setDone(await api.adminBook({ name, phone, services: [service], startsAt: slot, endsAt: end }));
      onSaved();
    } catch (e) {
      setErr(e.message === 'SLOT_TAKEN' ? 'Esse horário já está ocupado.' : e.message === 'INVALID_PHONE' ? 'WhatsApp inválido: use DDD + número.' : e.message);
      api.busySlots(day).then(setBusy);
      setSlot(null);
    } finally {
      setSaving(false);
    }
  };

  if (done) {
    const { client, appointment: a } = done;
    // saudação neutra pelo horário de Brasília + primeiro nome, assinada com o nome da empresa (mesmo padrão da migration-13)
    const hora = Number(new Intl.DateTimeFormat('pt-BR', { hour: 'numeric', hourCycle: 'h23', timeZone: 'America/Sao_Paulo' }).formatToParts(new Date()).find((p) => p.type === 'hour').value);
    const saudacao = hora < 12 ? 'Bom dia' : hora < 18 ? 'Boa tarde' : 'Boa noite';
    const primeiroNome = (client.name || '').trim().split(' ')[0];
    const text = `${saudacao}${primeiroNome ? `, ${primeiroNome}` : ''}! Seu horário está confirmado:\n\n✨ ${a.service_name}\n📅 ${fmtDay(a.starts_at)}\n⏰ ${fmtTime(a.starts_at)} às ${fmtTime(a.ends_at)}\n\nTe esperamos!\n\n— ${empresa.nome}`;
    return (
      <div className="card mt-2 text-center">
        <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-green-100 text-green-700"><Check /></div>
        <p className="mt-2 text-sm font-semibold">Agendado para {client.name}</p>
        <p className="text-xs first-letter:uppercase text-brand-700">{fmtDay(a.starts_at)} · {fmtTime(a.starts_at)} às {fmtTime(a.ends_at)}</p>
        <p className="mt-3 rounded-2xl bg-green-50 p-3 text-xs text-green-800">A cliente receberá a confirmação pelo WhatsApp automaticamente.</p>
        <a href={whatsappLink(client.phone, text)} target="_blank" rel="noreferrer" className="mt-2 flex items-center justify-center gap-1.5 text-xs text-green-700 underline"><MessageCircle size={14} /> Enviar mensagem manual (opcional)</a>
        <button className="btn-ghost mt-2 w-full" onClick={onClose}>Fechar</button>
      </div>
    );
  }

  const slots = slotAvailability(day, busy);

  return (
    <div className="card mt-2 space-y-3">
      <p className="text-sm font-semibold">Novo agendamento</p>
      <input className="input" placeholder="WhatsApp da cliente (DDD + número)" inputMode="tel" value={phone} onChange={(e) => setPhone(maskPhone(e.target.value))} />
      <div>
        <input className="input" placeholder="Nome da cliente" value={name} onChange={(e) => setName(e.target.value)} disabled={known} />
        {known && <p className="mt-1 text-[11px] text-green-700">Cliente já cadastrada.</p>}
      </div>

      <select className="input" value={service?.id || ''} onChange={(e) => setService(services.find((s) => s.id === e.target.value) || null)}>
        <option value="">Serviço…</option>
        {services.map((s) => <option key={s.id} value={s.id}>{s.name} — {priceLabel(s)}</option>)}
      </select>

      <div className="grid grid-cols-2 gap-2">
        {slots.map(({ iso, end, free }) => (
          <button key={iso} disabled={!free} onClick={() => setSlot(iso)}
            className={`rounded-2xl border py-2 text-xs font-semibold ${slot === iso ? 'border-transparent bg-brand-900 text-white' : free ? 'border-brand-200 bg-white' : 'border-transparent bg-neutral-100 text-neutral-400 line-through'}`}>
            {fmtTime(iso)} – {fmtTime(end)}
          </button>
        ))}
      </div>

      {err && <p className="text-xs text-red-600">{err}</p>}
      <div className="flex gap-2">
        <button className="btn-primary flex-1" disabled={saving} onClick={save}>{saving ? 'Salvando…' : 'Agendar'}</button>
        <button className="btn-ghost flex-1" onClick={onClose}>Cancelar</button>
      </div>
    </div>
  );
}
