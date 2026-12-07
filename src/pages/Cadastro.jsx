import { useState } from 'react';
import { ArrowLeft, CheckCircle2, Clock } from 'lucide-react';
// Mesmas regras do servidor (funções puras, sem rede): uma só fonte da verdade.
import { validarFicha } from '../../supabase/functions/_shared/validacao.ts';
import saas from '../config/saas';

const MSG_SLUG_EM_USO = 'Esse endereço já está em uso. Escolha outro:';

// URL da Edge Function cadastro-ficha. Vem do ambiente (VITE_CADASTRO_URL); vazia por padrão.
const CADASTRO_URL = import.meta.env.VITE_CADASTRO_URL || '';

const VAZIA = { nome_empresa: '', slug: '', whatsapp: '', endereco: '', cor_principal: '#7c3aed', email_admin: '', senha_admin: '' };

const mascaraWhatsapp = (v) => {
  const d = v.replace(/\D/g, '').slice(0, 11);
  if (d.length <= 2) return d;
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
};

const MENSAGENS = {
  CAMPOS_INVALIDOS: 'Confira os campos destacados.',
  SLUG_EM_USO: 'Este endereço já está em uso. Escolha outro.',
  FICHA_JA_ENVIADA: 'Esta compra já tem uma ficha preenchida. Se precisar corrigir, fale com o suporte.',
  FALHA_INTERNA: 'Não foi possível concluir agora. Tente de novo em instantes.',
};

// Campos da ficha, na ordem da tela.
const CAMPOS = [
  { nome: 'nome_empresa', rotulo: 'Nome da empresa', tipo: 'text', ajuda: 'Como aparece para as suas clientes.' },
  { nome: 'slug', rotulo: 'Endereço (slug)', tipo: 'text', ajuda: 'Só letras minúsculas, números e hífen. De 3 a 40 caracteres. Ex.: meunome' },
  { nome: 'whatsapp', rotulo: 'WhatsApp da empresa', tipo: 'tel', ajuda: 'Com DDD.' },
  { nome: 'endereco', rotulo: 'Endereço', tipo: 'text' },
  { nome: 'cor_principal', rotulo: 'Cor principal', tipo: 'color' },
  { nome: 'email_admin', rotulo: 'E-mail do administrador', tipo: 'email', autoComplete: 'email' },
  { nome: 'senha_admin', rotulo: 'Senha do administrador', tipo: 'password', autoComplete: 'new-password', ajuda: 'Mínimo de 8 caracteres.' },
];

export default function Cadastro() {
  // código da compra vindo do redirecionamento da Hotmart: ?transaction=...
  const transaction = new URLSearchParams(window.location.search).get('transaction') || '';
  const [form, setForm] = useState(VAZIA);
  const [erros, setErros] = useState({});
  const [aviso, setAviso] = useState('');
  const [busy, setBusy] = useState(false);
  const [tela, setTela] = useState('ficha'); // ficha | aguardando | criada
  const [sugestao, setSugestao] = useState(null); // outro slug livre, quando o escolhido já está em uso

  const set = (campo) => (e) => {
    const valor = campo === 'whatsapp' ? mascaraWhatsapp(e.target.value) : e.target.value;
    setForm((f) => ({ ...f, [campo]: valor }));
    setErros((er) => ({ ...er, [campo]: undefined }));
    if (campo === 'slug') setSugestao(null);
  };

  // Confere a ficha e envia. Recebe os dados do formulário (o botão "Usar este endereço" manda com a sugestão).
  const enviarFicha = async (dadosForm) => {
    setAviso('');
    setSugestao(null);
    if (!CADASTRO_URL) return setAviso('Cadastro indisponível no momento. Tente mais tarde.');
    const valida = validarFicha({ ...dadosForm, transaction_id: transaction });
    if (!valida.ok) {
      setErros(valida.erros);
      return setAviso(valida.erros.transaction_id || MENSAGENS.CAMPOS_INVALIDOS);
    }
    setBusy(true);
    try {
      const r = await fetch(CADASTRO_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(valida.dados),
      });
      const corpo = await r.json().catch(() => ({}));
      if (r.status === 201) return setTela('criada');
      if (r.status === 202) return setTela('aguardando');
      if (corpo.erros) setErros(corpo.erros);
      if (corpo.erro === 'SLUG_EM_USO' && corpo.sugestao) {
        setForm((f) => ({ ...f, slug: corpo.sugestao }));
        setSugestao(corpo.sugestao);
        return setAviso(MSG_SLUG_EM_USO);
      }
      setAviso(MENSAGENS[corpo.erro] || corpo.mensagem || 'Não foi possível concluir agora. Tente de novo.');
    } catch {
      setAviso('Sem conexão. Verifique a internet e tente de novo.');
    } finally {
      setBusy(false);
    }
  };

  const enviar = (e) => {
    e.preventDefault();
    enviarFicha(form);
  };

  const usarSugestao = () => {
    const novo = { ...form, slug: sugestao };
    setForm(novo);
    enviarFicha(novo);
  };

  const cabecalho = (
    <div className="hero hero-photo rounded-b-[2.5rem] px-6 pb-16 pt-14 text-center">
      <span className="orb -right-10 -top-10 h-44 w-44 bg-brand-500/40" />
      <span className="orb -bottom-12 -left-12 h-40 w-40 bg-acento-400/25" />
      <div className="relative animate-fade-up">
        <h1 className="text-3xl text-white">Cadastre sua empresa</h1>
        <p className="mx-auto mt-3 max-w-[18rem] text-base text-white/80">Preencha a ficha e acesse a sua agenda.</p>
      </div>
    </div>
  );

  if (tela === 'criada') {
    return (
      <div className="flex min-h-full flex-col">
        {cabecalho}
        <div className="card relative z-10 mx-5 -mt-10 animate-fade-up !p-5 shadow-lift text-center">
          <CheckCircle2 className="mx-auto text-brand-700" size={40} aria-hidden="true" />
          <h2 className="mt-3 text-xl text-brand-900">Tudo pronto!</h2>
          <p className="mt-2 text-sm text-texto-800/80">Sua empresa foi criada. Entre na área administrativa com o e-mail e a senha que você definiu.</p>
        </div>
      </div>
    );
  }

  if (tela === 'aguardando') {
    return (
      <div className="flex min-h-full flex-col">
        {cabecalho}
        <div className="card relative z-10 mx-5 -mt-10 animate-fade-up !p-5 shadow-lift text-center">
          <Clock className="mx-auto text-brand-700" size={40} aria-hidden="true" />
          <h2 className="mt-3 text-xl text-brand-900">Aguardando confirmação do pagamento</h2>
          <p className="mt-2 text-sm text-texto-800/80">Assim que o pagamento for confirmado, a sua empresa é criada automaticamente. Você pode fechar esta página.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-full flex-col">
      {cabecalho}
      <form onSubmit={enviar} noValidate className="card relative z-10 mx-5 -mt-10 animate-fade-up !p-5 shadow-lift">
        <a href="/" className="-ml-1 mb-1 flex min-h-[44px] items-center gap-1.5 px-1 text-sm text-brand-700"><ArrowLeft size={16} aria-hidden="true" /> Voltar</a>
        <h2 className="mb-1 text-xl text-brand-900">Ficha da empresa</h2>
        {!transaction && (
          <p role="alert" className="mb-4 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
            Não encontramos o código da compra. Abra esta página pelo link enviado após o pagamento.
          </p>
        )}
        <div className="space-y-4">
          {CAMPOS.map((c) => {
            const id = `cad-${c.nome}`;
            const erro = erros[c.nome];
            return (
              <div key={c.nome}>
                <label htmlFor={id} className="label">{c.rotulo}</label>
                <input
                  id={id}
                  className={c.tipo === 'color' ? 'h-11 w-full rounded-xl' : 'input'}
                  type={c.tipo}
                  value={form[c.nome]}
                  onChange={set(c.nome)}
                  autoComplete={c.autoComplete}
                  aria-invalid={erro ? 'true' : undefined}
                  aria-describedby={erro ? `${id}-erro` : c.ajuda ? `${id}-ajuda` : undefined}
                />
                {c.ajuda && !erro && <p id={`${id}-ajuda`} className="mt-1 text-xs text-texto-800/70">{c.ajuda}</p>}
                {erro && <p id={`${id}-erro`} className="mt-1 text-xs text-red-700">{erro}</p>}
              </div>
            );
          })}
          {aviso && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{aviso}</p>}
          {sugestao && (
            <button type="button" className="btn-primary w-full" onClick={usarSugestao} disabled={busy || !transaction}>
              {busy ? 'Enviando…' : 'Usar este endereço'}
            </button>
          )}
          {!sugestao && <button className="btn-primary w-full" disabled={busy || !transaction}>{busy ? 'Enviando…' : 'Enviar ficha'}</button>}
        </div>
        <p className="mt-5 text-center text-sm text-texto-800/80">
          <a href={saas.linkCompra} target="_blank" rel="noopener noreferrer" className="font-semibold text-brand-700 underline">Ainda não assinou? Assine aqui por R$ 29,90 por mês</a>
        </p>
      </form>
    </div>
  );
}
