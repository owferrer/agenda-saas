import { useRef, useState } from 'react';
import { ArrowLeft, CalendarCheck, MapPin, MessageCircle, Sparkles, XCircle } from 'lucide-react';
import EmpresaLogo from './EmpresaLogo';
import { api } from '../lib/api';
import { boasVindas, empresa } from '../lib/empresa';
import { maskPhone, onlyDigits } from '../lib/format';

// códigos de client_login (entrada só com telefone) e client_register (cadastro com nome + telefone), migration-13.
// CLIENT_NOT_FOUND não é erro: abre o cadastro. PHONE_EXISTS é resolvido na api.js (entra pelo client_login).
const LOGIN_ERRORS = {
  INVALID_NAME: 'Digite seu nome.',
  INVALID_PHONE: 'Digite um WhatsApp válido com DDD.',
  RATE_LIMITED: 'Muitas tentativas. Aguarde alguns minutos e tente de novo.',
  TRY_AGAIN: 'Não foi possível concluir agora. Tente novamente.',
};
const errorText = (e) => LOGIN_ERRORS[e?.message] || 'Não foi possível entrar. Tente novamente.';

// Entrada da cliente:
// - já cadastrada: digita só o telefone (WhatsApp) e entra;
// - telefone não cadastrado (CLIENT_NOT_FOUND): pede nome + telefone uma única vez e cria o cadastro.
export default function Auth({ onDone }) {
  const [step, setStep] = useState('phone'); // phone | register
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [welcome, setWelcome] = useState(null);
  const nameRef = useRef(null);

  const phoneOk = () => {
    if (onlyDigits(phone).length < 10) { setErr(LOGIN_ERRORS.INVALID_PHONE); return false; }
    return true;
  };

  const enter = async (e) => {
    e.preventDefault();
    setErr('');
    if (!phoneOk()) return;
    setBusy(true);
    try {
      onDone(await api.clientLogin(phone));
    } catch (e2) {
      if (e2.message === 'CLIENT_NOT_FOUND') {
        setStep('register');
        setTimeout(() => nameRef.current?.focus(), 50);
      } else setErr(errorText(e2));
    } finally {
      setBusy(false);
    }
  };

  const register = async (e) => {
    e.preventDefault();
    setErr('');
    if (name.trim().length < 2) return setErr(LOGIN_ERRORS.INVALID_NAME);
    if (!phoneOk()) return;
    setBusy(true);
    try {
      const c = await api.registerClient(name, phone);
      if (c.isNew) setWelcome(c);
      else onDone(c);
    } catch (e2) {
      setErr(errorText(e2));
    } finally {
      setBusy(false);
    }
  };

  const back = () => { setStep('phone'); setErr(''); };

  if (welcome) {
    return (
      <div className="flex min-h-full flex-col animate-fade-up">
        <div className="hero hero-photo rounded-b-[2.5rem] px-6 pb-16 pt-14 text-center">
          <div className="relative mx-auto grid h-20 w-20 place-items-center rounded-full bg-white/15 text-acento-300 ring-1 ring-white/30"><Sparkles size={34} /></div>
          <h2 className="relative mt-4 text-3xl">Olá, {welcome.name.split(' ')[0]}!</h2>
        </div>
        <div className="relative z-10 mx-5 -mt-10 flex flex-col">
          <p className="card !p-5 text-base leading-relaxed shadow-lift">{boasVindas(welcome.name)}</p>
          <button className="btn-primary mt-6 w-full" onClick={() => onDone(welcome)}>Começar a agendar</button>
        </div>
      </div>
    );
  }

  const phoneField = (
    <div>
      <label htmlFor="zap" className="label">WhatsApp</label>
      <input id="zap" className="input" placeholder="(DDD) 00000-0000" inputMode="tel" value={phone}
        onChange={(e) => setPhone(maskPhone(e.target.value))} autoComplete="tel" />
    </div>
  );
  const alert = err && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>;

  return (
    <div className="flex min-h-full flex-col">
      <div className="hero hero-photo rounded-b-[2.5rem] px-6 pb-16 pt-14 text-center">
        <span className="orb -right-10 -top-10 h-44 w-44 bg-brand-500/40" />
        <span className="orb -bottom-12 -left-12 h-40 w-40 bg-acento-400/25" />
        <div className="relative animate-fade-up">
          <EmpresaLogo light big />
          {empresa.slogan && <p className="mx-auto mt-3 max-w-[16rem] text-base text-white/80">{empresa.slogan}</p>}
        </div>
      </div>

      {step === 'phone' ? (
        <form key="phone" onSubmit={enter} className="card relative z-10 mx-5 -mt-10 animate-fade-up !p-5 shadow-lift">
          <h2 className="mb-1 text-xl text-brand-900">Entre para agendar</h2>
          <p className="mb-4 text-sm text-texto-800/80">Digite seu WhatsApp. Se for a primeira vez, vamos pedir só o seu nome.</p>
          <div className="space-y-4">
            {phoneField}
            {alert}
            <button className="btn-primary w-full" disabled={busy}>{busy ? 'Entrando…' : 'Entrar'}</button>
          </div>
        </form>
      ) : (
        <form key="register" onSubmit={register} className="card relative z-10 mx-5 -mt-10 animate-fade-up !p-5 shadow-lift">
          <button type="button" onClick={back} className="-ml-1 mb-1 flex min-h-[44px] items-center gap-1.5 px-1 text-sm text-brand-700"><ArrowLeft size={16} aria-hidden="true" /> Voltar</button>
          <h2 className="mb-1 text-xl text-brand-900">Primeira vez por aqui?</h2>
          <p className="mb-4 text-sm text-texto-800/80">Não encontramos esse WhatsApp. Informe seu nome para criar seu cadastro. É só desta vez: depois você entra só com o telefone.</p>
          <div className="space-y-4">
            <div>
              <label htmlFor="nome" className="label">Seu nome</label>
              <input id="nome" ref={nameRef} className="input" placeholder="Como podemos te chamar?" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
            </div>
            {phoneField}
            {alert}
            <button className="btn-primary w-full" disabled={busy}>{busy ? 'Criando cadastro…' : 'Criar cadastro e entrar'}</button>
          </div>
        </form>
      )}

      <ul className="mx-5 mt-6 space-y-3">
        {[
          [CalendarCheck, 'Escolha dia e horário em segundos'],
          [MessageCircle, 'Confirmação e lembretes pelo WhatsApp'],
          [XCircle, 'Cancele quando precisar, sem complicação'],
        ].map(([Icon, text]) => (
          <li key={text} className="flex items-center gap-3 text-sm text-texto-800">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-brand-100 text-brand-700"><Icon size={18} aria-hidden="true" /></span>
            {text}
          </li>
        ))}
        {empresa.endereco && (
          <li className="flex items-center gap-3 text-sm text-texto-800">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-brand-100 text-brand-700"><MapPin size={18} aria-hidden="true" /></span>
            <a href={empresa.mapaUrl} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">{empresa.endereco}</a>
          </li>
        )}
      </ul>
      <div className="min-h-6 flex-1" />
    </div>
  );
}
