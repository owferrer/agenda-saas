import { useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound } from 'lucide-react';
import { supabase } from '../../lib/api';

// Link do Supabase para a administradora definir a senha: convite (type=invite) ou recuperação (type=recovery).
// O link chega como #access_token=...&type=invite. Quem transforma os tokens em sessão é o próprio cliente do
// Supabase (detectSessionInUrl); aqui só se guarda o TIPO do link e se há token, nunca o token em si.
const TIPOS = ['invite', 'recovery'];
const lerLink = (hash) => {
  const p = new URLSearchParams(String(hash || '').replace(/^#/, ''));
  const tipo = p.get('type');
  return TIPOS.includes(tipo) ? { tipo, temToken: p.has('access_token') } : null;
};
// Lido quando o módulo carrega: depois de validar o link, o cliente do Supabase limpa o hash da URL,
// o que pode acontecer antes de as telas aparecerem.
const LINK_INICIAL = typeof window !== 'undefined' ? lerLink(window.location.hash) : null;

/** true se a página foi aberta por um link de convite ou de recuperação de senha do Supabase. */
export const veioDeLinkDeSenha = () => !!(lerLink(window.location.hash) || LINK_INICIAL);

// tira o hash (tokens) da URL e do histórico para o link não ser reaproveitado
const limparHash = () => {
  try { window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search); } catch { /* ignora */ }
};

// mensagem segura: códigos conhecidos em português; o resto sem nada que pareça token
const mensagemDeErro = (e) => {
  const code = e?.code || '';
  if (code === 'same_password') return 'A nova senha precisa ser diferente da senha atual.';
  if (code === 'weak_password') return 'Senha fraca. Use uma senha mais forte, misturando letras, números e símbolos.';
  if (code === 'session_not_found' || code === 'session_expired' || e?.name === 'AuthSessionMissingError') return 'O link expirou. Peça um novo convite ou um novo link de recuperação de senha.';
  if (code === 'over_request_rate_limit') return 'Muitas tentativas. Aguarde um pouco e tente de novo.';
  if (e?.name === 'AuthRetryableFetchError' || e?.status === 0) return 'Sem conexão com o servidor. Verifique a internet e tente de novo.';
  const msg = String(e?.message || '')
    .replace(/[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[oculto]')
    .replace(/[A-Za-z0-9_-]{32,}/g, '[oculto]')
    .slice(0, 160);
  return msg ? `Não foi possível salvar a senha: ${msg}` : 'Não foi possível salvar a senha. Tente de novo.';
};

// forcado: aberto pelo link "Primeiro acesso? Definir senha" do login. Não lê o hash da URL:
// usa a sessão do Supabase que já existe no navegador (getSession); sem sessão, avisa e volta.
export default function DefinirSenha({ onDone, forcado = false }) {
  const [link] = useState(() => (forcado ? null : lerLink(window.location.hash) || LINK_INICIAL));
  // validando | form | ok | link-invalido | sem-sessao | demo
  const [fase, setFase] = useState(() => (supabase ? 'validando' : 'demo'));
  const [senha, setSenha] = useState('');
  const [confirma, setConfirma] = useState('');
  const [show, setShow] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!supabase) return undefined;
    let ativo = true;
    if (forcado) {
      // modo forçado: só confere se há sessão; o token nunca é lido nem exibido aqui
      supabase.auth.getSession()
        .then(({ data }) => ativo && setFase(data?.session ? 'form' : 'sem-sessao'))
        .catch(() => ativo && setFase('sem-sessao'));
      return () => { ativo = false; };
    }
    const decidir = (ok) => ativo && setFase((f) => (f === 'validando' ? (ok ? 'form' : 'link-invalido') : f));
    // evento emitido pelo Supabase logo depois de abrir a sessão do link
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (session && (event === 'PASSWORD_RECOVERY' || event === 'SIGNED_IN')) decidir(true);
    });
    // o evento pode ter saído antes de esta tela montar: confere o resultado da leitura do link
    // (initialize devolve o erro, se o link falhou) e se a sessão dele existe
    (async () => {
      try {
        const { error } = await supabase.auth.initialize();
        const { data: s } = await supabase.auth.getSession();
        decidir(!!(link?.temToken && !error && s.session));
      } catch {
        decidir(false);
      }
    })();
    return () => {
      ativo = false;
      data.subscription.unsubscribe();
    };
  }, [link, forcado]);

  const sair = () => {
    if (!forcado) limparHash();
    onDone();
  };

  const salvar = async (e) => {
    e.preventDefault();
    setErr('');
    if (senha.length < 8) return setErr('A senha precisa ter pelo menos 8 caracteres.');
    if (senha !== confirma) return setErr('As senhas não conferem. Digite a mesma senha nos dois campos.');
    setBusy(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: senha });
      if (error) throw error;
      setSenha('');
      setConfirma('');
      if (!forcado) limparHash();
      // encerra a sessão aberta pelo link: a entrada no painel passa a ser pelo login normal (e-mail + senha)
      await supabase.auth.signOut().catch(() => {});
      setFase('ok');
    } catch (e2) {
      setErr(mensagemDeErro(e2));
    } finally {
      setBusy(false);
    }
  };

  const titulo = link?.tipo === 'recovery' ? 'Nova senha' : 'Definir senha';
  const subtitulo = link?.tipo === 'recovery' ? 'Escolha uma nova senha para a área administrativa.' : 'Crie a senha de acesso à área administrativa.';

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="hero hero-photo rounded-b-[2.5rem] px-6 pb-14 pt-10 text-center">
        <span className="orb -right-10 -top-10 h-40 w-40 bg-brand-500/40" />
        <div className="relative">
          <div className="mx-auto mb-3 grid h-16 w-16 place-items-center rounded-full bg-white/15 text-acento-300"><KeyRound size={26} /></div>
          <h2 className="text-3xl">{titulo}</h2>
          <p className="mt-1 text-sm text-white/75">{subtitulo}</p>
        </div>
      </div>

      <div className="card relative z-10 mx-5 -mt-8 !p-5 shadow-lift">
        {fase === 'validando' && <p className="text-sm text-brand-800/80">{forcado ? 'Verificando a sessão…' : 'Validando o link…'}</p>}

        {fase === 'sem-sessao' && (
          <>
            <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">Não há sessão ativa. Peça um novo e-mail de recuperação ou convite.</p>
            <button type="button" onClick={sair} className="btn-primary mt-4 w-full">Voltar</button>
          </>
        )}

        {fase === 'demo' && (
          <>
            <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">Definir senha não está disponível no modo demo: configure o banco (VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY no .env).</p>
            <button type="button" onClick={sair} className="btn-primary mt-4 w-full">Voltar</button>
          </>
        )}

        {fase === 'link-invalido' && (
          <>
            <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">Este link é inválido ou expirou. Peça um novo convite ou um novo link de recuperação de senha.</p>
            <button type="button" onClick={sair} className="btn-primary mt-4 w-full">Ir para o login</button>
          </>
        )}

        {fase === 'ok' && (
          <>
            <p role="status" className="rounded-xl bg-green-50 px-3 py-2 text-sm text-green-800">Senha definida. Agora entre no painel.</p>
            <button type="button" onClick={onDone} className="btn-primary mt-4 w-full" autoFocus>Entrar no painel</button>
          </>
        )}

        {fase === 'form' && (
          <form onSubmit={salvar} noValidate>
            <label htmlFor="nova-senha" className="label">Nova senha</label>
            <div className="relative">
              <input id="nova-senha" type={show ? 'text' : 'password'} className="input !pr-12" placeholder="Mínimo de 8 caracteres" value={senha} onChange={(e) => setSenha(e.target.value)} autoFocus autoComplete="new-password" />
              <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? 'Ocultar senha' : 'Mostrar senha'} aria-pressed={show}
                className="absolute right-1 top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full text-brand-700 transition hover:bg-brand-50">
                {show ? <EyeOff size={20} /> : <Eye size={20} />}
              </button>
            </div>
            <label htmlFor="confirma-senha" className="label mt-3">Confirme a senha</label>
            <input id="confirma-senha" type={show ? 'text' : 'password'} className="input" placeholder="Digite a senha de novo" value={confirma} onChange={(e) => setConfirma(e.target.value)} autoComplete="new-password" />
            <p className="mt-2 text-xs text-brand-800/70">Use pelo menos 8 caracteres.</p>
            {err && <p role="alert" className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>}
            <button className="btn-primary mt-4 w-full" disabled={busy || !senha || !confirma}>{busy ? 'Salvando…' : 'Salvar senha'}</button>
            {forcado && (
              <button type="button" onClick={sair} disabled={busy} className="mx-auto mt-2 flex min-h-[44px] items-center bg-transparent px-2 text-sm font-semibold text-brand-700 underline underline-offset-2">Voltar ao login</button>
            )}
          </form>
        )}
      </div>
    </div>
  );
}
