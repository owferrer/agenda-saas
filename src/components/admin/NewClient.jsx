import { useState } from 'react';
import { UserPlus } from 'lucide-react';
import { api } from '../../lib/api';
import { maskPhone, onlyDigits } from '../../lib/format';

// Cadastro de cliente sem agendamento (ex.: cliente que pediu para ficar na lista)
export default function NewClient({ onSaved }) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [err, setErr] = useState('');
  const [done, setDone] = useState('');
  const [saving, setSaving] = useState(false);

  const save = async (e) => {
    e.preventDefault();
    setErr('');
    setDone('');
    if (name.trim().length < 2) return setErr('Informe o nome.');
    if (onlyDigits(phone).length < 10) return setErr('Informe o WhatsApp com DDD.');
    setSaving(true);
    try {
      await api.adminRegisterClient({ name, phone });
      setDone(`${name.trim()} cadastrada.`);
      setName('');
      setPhone('');
      onSaved();
    } catch (e2) {
      setErr(e2.message === 'PHONE_EXISTS' ? 'Já existe uma cliente com esse telefone.' : e2.message === 'INVALID_PHONE' ? 'WhatsApp inválido: use DDD + número.' : e2.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <details className="card">
      <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-2 text-sm font-semibold text-brand-900">
        <UserPlus size={16} /> Cadastrar cliente
      </summary>
      <form onSubmit={save} className="mt-3 space-y-2">
        <input className="input !py-2" placeholder="Nome" value={name} onChange={(e) => setName(e.target.value)} />
        <input className="input !py-2" placeholder="WhatsApp (DDD + número)" inputMode="tel" value={phone} onChange={(e) => setPhone(maskPhone(e.target.value))} />
        {err && <p className="text-xs text-red-600">{err}</p>}
        {done && <p className="text-xs text-emerald-700">{done}</p>}
        <button className="btn-primary w-full" disabled={saving}>{saving ? 'Salvando…' : 'Cadastrar'}</button>
      </form>
    </details>
  );
}
