import { useState } from 'react';
import { ArrowLeft, Eye, EyeOff, Lock } from 'lucide-react';
import { api } from '../../lib/api';
import DefinirSenha from './DefinirSenha';

export default function AdminLogin({ onBack, onOk }) {
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  // "Primeiro acesso? Definir senha": abre a tela de senha usando a sessão que já existe no navegador (sem hash na URL)
  const [definirSenha, setDefinirSenha] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      await api.adminLogin(pw);
      onOk();
    } catch (e2) {
      setErr(e2.code === 'DEMO_ADMIN_DESABILITADO' ? e2.message : e2.message === 'ADMIN_EMAIL_MISSING' ? 'Login da administradora não configurado (defina VITE_ADMIN_EMAIL no .env).' : 'Senha incorreta.');
    } finally {
      setBusy(false);
    }
  };

  if (definirSenha) return <DefinirSenha forcado onDone={() => setDefinirSenha(false)} />;

  return (
    <div className="flex h-full flex-col">
      <div className="hero hero-photo rounded-b-[2.5rem] px-6 pb-14 pt-6 text-center">
        <span className="orb -right-10 -top-10 h-40 w-40 bg-brand-500/40" />
        <button type="button" onClick={onBack} className="relative flex min-h-[44px] items-center gap-1.5 text-sm text-white/80"><ArrowLeft size={16} /> Voltar</button>
        <div className="relative mt-2">
          <div className="mx-auto mb-3 grid h-16 w-16 place-items-center rounded-full bg-white/15 text-acento-300"><Lock size={26} /></div>
          <h2 className="text-3xl">Área administrativa</h2>
        </div>
      </div>
      <form onSubmit={submit} className="card relative z-10 mx-5 -mt-8 !p-5 shadow-lift">
        <label htmlFor="senha" className="label">Senha</label>
        <div className="relative">
          <input id="senha" type={show ? 'text' : 'password'} className="input !pr-12" placeholder="Digite sua senha" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus autoComplete="current-password" />
          <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? 'Ocultar senha' : 'Mostrar senha'} aria-pressed={show}
            className="absolute right-1 top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full text-brand-700 transition hover:bg-brand-50">
            {show ? <EyeOff size={20} /> : <Eye size={20} />}
          </button>
        </div>
        {err && <p role="alert" className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>}
        <button className="btn-primary mt-4 w-full" disabled={busy || !pw}>{busy ? 'Entrando…' : 'Entrar'}</button>
        <button type="button" onClick={() => setDefinirSenha(true)}
          className="mx-auto mt-2 flex min-h-[44px] items-center bg-transparent px-2 text-sm font-semibold text-brand-700 underline underline-offset-2">
          Primeiro acesso? Definir senha
        </button>
      </form>
    </div>
  );
}
