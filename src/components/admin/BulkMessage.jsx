import { useState } from 'react';
import { Megaphone } from 'lucide-react';
import { api } from '../../lib/api';

// Mensagem para todas as clientes pelo WhatsApp (ex.: promoção). Entra na fila e o envio segue no ritmo do serviço sender.
export default function BulkMessage({ total, onSent }) {
  const [body, setBody] = useState('');
  const [err, setErr] = useState('');
  const [sent, setSent] = useState(null);
  const [sending, setSending] = useState(false);

  const send = async () => {
    setErr('');
    const text = body.trim();
    if (text.length < 10) return setErr('Escreva a mensagem.');
    if (!total) return setErr('Nenhuma cliente cadastrada.');
    if (!window.confirm(`Enviar esta mensagem para ${total} cliente(s) pelo WhatsApp? Depois de colocada na fila, não dá para cancelar.`)) return;
    setSending(true);
    try {
      const n = await api.adminBulkMessage(text);
      setSent(n);
      setBody('');
      onSent?.();
    } catch (e) {
      setErr(e.message);
    } finally {
      setSending(false);
    }
  };

  return (
    <details className="card">
      <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-2 text-sm font-semibold text-brand-900">
        <Megaphone size={16} /> Enviar mensagem para todas
        <span className="ml-auto text-xs font-normal text-brand-800/70">{total} cliente{total === 1 ? '' : 's'}</span>
      </summary>
      <p className="mb-2 mt-2 text-xs text-brand-800/75">
        Use <strong>{'{nome}'}</strong> para o primeiro nome de cada cliente e <strong>{'{empresa}'}</strong> para o nome da empresa. Ex.: “Oi, {'{nome}'}! Esta semana a {'{empresa}'} está com 20% de desconto em todos os serviços.”
      </p>
      <textarea
        className="input min-h-[120px] !py-2"
        placeholder="Escreva a mensagem"
        value={body}
        onChange={(e) => { setBody(e.target.value); setSent(null); }}
      />
      {err && <p className="mt-2 text-xs text-red-600">{err}</p>}
      {sent !== null && <p className="mt-2 text-xs text-emerald-700">{sent} mensagem(ns) na fila. Elas saem aos poucos, pelo WhatsApp conectado ao serviço de envio.</p>}
      <button className="btn-primary mt-3 w-full" disabled={sending || !body.trim()} onClick={send}>
        {sending ? 'Colocando na fila…' : 'Enviar para todas'}
      </button>
    </details>
  );
}
