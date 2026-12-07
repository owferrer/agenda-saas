import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, QrCode, Unplug } from 'lucide-react';
import { adminEmpresaId, supabase } from '../../lib/api';
import { maskPhone, onlyDigits } from '../../lib/format';

// Conexão do WhatsApp que envia as mensagens automáticas. Lê a linha de whatsapp_status da empresa do admin
// (empresa_id; uma linha por empresa, 003), mantida pelo serviço de envio (sender), e deixa a administradora
// pedir um QR code novo ou desconectar. A tela só grava as colunas comando e comando_em; quem executa é o sender.
const INTERVALO_MS = 3000;
const PARADO_MS = 2 * 60 * 1000; // sem sinal do sender por mais que isso: avisa que parece parado
const SEM_RESPOSTA_MS = 60 * 1000; // pedido sem resposta por mais que isso: libera os botões de novo

const ESTADOS = {
  iniciando: { texto: 'Iniciando...', estilo: 'border-brand-200 bg-brand-50 text-brand-900', ponto: 'bg-brand-500 animate-pulse' },
  aguardando_qr: { texto: 'Aguardando leitura do QR code', estilo: 'border-amber-200 bg-amber-50 text-amber-800', ponto: 'bg-amber-500 animate-pulse' },
  conectado: { texto: 'Conectado', estilo: 'border-emerald-200 bg-emerald-50 text-emerald-800', ponto: 'bg-emerald-500' },
  reconectando: { texto: 'Reconectando...', estilo: 'border-amber-200 bg-amber-50 text-amber-800', ponto: 'bg-amber-500 animate-pulse' },
  sessao_encerrada: { texto: 'Desconectado. Gere um novo QR code para conectar', estilo: 'border-red-200 bg-red-50 text-red-700', ponto: 'bg-red-500' },
};
const DESCONHECIDO = { texto: 'Verificando...', estilo: 'border-brand-200 bg-brand-50 text-brand-900', ponto: 'bg-brand-500 animate-pulse' };
const PODE_GERAR_QR = ['sessao_encerrada', 'reconectando', 'aguardando_qr'];

// "5511999999999" (ou "5511999999999:3@s.whatsapp.net") -> "+55 (11) 99999-9999"
const fmtNumero = (n) => {
  const d = onlyDigits(String(n).split(/[:@]/)[0]);
  return d.startsWith('55') && d.length >= 12 ? `+55 ${maskPhone(d)}` : n;
};

const haQuanto = (iso, agora) => {
  const s = Math.max(0, Math.round((agora - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'agora há pouco';
  if (s < 3600) return `há ${Math.round(s / 60)} min`;
  return `em ${new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' })}`;
};

export default function AdminWhatsApp() {
  const [row, setRow] = useState(null);
  const [erroLeitura, setErroLeitura] = useState(''); // '' | 'vazio' (sem a linha ainda) | 'falha'
  const [agora, setAgora] = useState(() => Date.now());
  const [pedido, setPedido] = useState(null); // { comando, desde, statusAntes, qrAtAntes }
  const pedidoRef = useRef(null);
  const [enviando, setEnviando] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const [erroPedido, setErroPedido] = useState('');
  const [qrImg, setQrImg] = useState(null);

  const definirPedido = (p) => { pedidoRef.current = p; setPedido(p); };

  // lê o status ao abrir a aba e a cada 3 segundos enquanto ela estiver aberta
  useEffect(() => {
    if (!supabase) return undefined;
    let vivo = true;
    const ler = async () => {
      const inicio = Date.now();
      const { data, error } = await supabase.from('whatsapp_status').select('*').eq('empresa_id', adminEmpresaId()).single();
      if (!vivo) return;
      setAgora(Date.now());
      if (error) { setErroLeitura(error.code === 'PGRST116' ? 'vazio' : 'falha'); return; }
      setErroLeitura('');
      setRow(data);
      // o pedido termina quando o sistema responde: o status muda (ou sai um QR code novo)
      const p = pedidoRef.current;
      if (p && inicio > p.desde && (data.status !== p.statusAntes || data.qr_at !== p.qrAtAntes)) definirPedido(null);
    };
    ler();
    const t = setInterval(ler, INTERVALO_MS);
    return () => { vivo = false; clearInterval(t); };
  }, []);

  const status = row?.status ?? null;
  useEffect(() => { setConfirmando(false); }, [status]);

  // a imagem do QR só é gerada de novo quando o texto do QR muda
  const qrTexto = status === 'aguardando_qr' ? row?.qr || null : null;
  useEffect(() => {
    if (!qrTexto) { setQrImg(null); return undefined; }
    let vivo = true;
    // a biblioteca qrcode só é baixada quando há um QR para mostrar (fica fora do pacote das clientes)
    import('qrcode')
      .then(({ default: QRCode }) => QRCode.toDataURL(qrTexto, { width: 280, margin: 2 }))
      .then((u) => { if (vivo) setQrImg(u); })
      .catch(() => { if (vivo) setQrImg(null); });
    return () => { vivo = false; };
  }, [qrTexto]);

  const pedir = async (comando) => {
    setErroPedido('');
    setEnviando(true);
    const desde = Date.now();
    try {
      const { data, error } = await supabase.from('whatsapp_status')
        .update({ comando, comando_em: new Date().toISOString() }).eq('empresa_id', adminEmpresaId()).select('id');
      if (error || !data?.length) throw new Error('PEDIDO_FALHOU');
      definirPedido({ comando, desde, statusAntes: status, qrAtAntes: row?.qr_at ?? null });
      setConfirmando(false);
    } catch {
      setErroPedido('Não foi possível enviar o pedido. Confira a internet e tente de novo.');
    } finally {
      setEnviando(false);
    }
  };

  if (!supabase) {
    return (
      <div className="card">
        <p className="text-sm font-semibold text-texto-900">WhatsApp</p>
        <p className="mt-1 text-sm text-texto-800/80">Configure o banco para usar o WhatsApp.</p>
      </div>
    );
  }

  const estado = ESTADOS[status] || DESCONHECIDO;
  const parado = row && (!row.heartbeat_at || agora - new Date(row.heartbeat_at).getTime() > PARADO_MS);
  const semResposta = pedido && agora - pedido.desde > SEM_RESPOSTA_MS;
  const livre = !pedido || semResposta; // sem pedido esperando resposta: mostra os botões

  return (
    <div className="space-y-4">
      <div className="card">
        <p className="text-sm font-semibold text-texto-900">WhatsApp</p>
        <p className="mt-1 text-xs text-texto-800/80">É por este WhatsApp que saem as mensagens automáticas para as clientes (confirmações, lembretes e avisos).</p>

        {!row && !erroLeitura && <p className="mt-3 text-sm text-texto-800/70">Carregando…</p>}
        {!row && erroLeitura === 'vazio' && (
          <p className="mt-3 rounded-2xl border border-brand-200 bg-brand-50 p-3 text-sm text-brand-900">O WhatsApp ainda não foi iniciado. Quando o sistema de envio for ligado, o status aparece aqui.</p>
        )}
        {erroLeitura === 'falha' && (
          <p role="alert" className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">Não foi possível ler o status do WhatsApp agora. Tentando de novo…</p>
        )}

        {row && (
          <>
            <div role="status" aria-live="polite" className={`mt-3 flex items-center gap-2.5 rounded-2xl border px-3 py-2.5 text-sm font-semibold ${estado.estilo}`}>
              <span aria-hidden="true" className={`h-2.5 w-2.5 shrink-0 rounded-full ${estado.ponto}`} />
              {estado.texto}
            </div>
            {status === 'conectado' && row.numero && (
              <p className="mt-2 text-sm text-texto-800">Número conectado: <strong className="text-texto-900">{fmtNumero(row.numero)}</strong></p>
            )}
            <p className="mt-2 text-xs text-texto-800/70">
              Último sinal do sistema: {row.heartbeat_at ? haQuanto(row.heartbeat_at, agora) : 'nenhum ainda'}
            </p>
          </>
        )}

        {parado && (
          <p role="alert" className="mt-3 flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            O sistema de WhatsApp parece estar parado. Verifique se o sender está rodando.
          </p>
        )}

        {pedido && !semResposta && (
          <p className="mt-3 rounded-2xl border border-brand-200 bg-brand-50 p-3 text-sm text-brand-900">Pedido enviado. Aguardando o sistema...</p>
        )}
        {semResposta && (
          <p className="mt-3 text-xs text-amber-800">O sistema ainda não respondeu ao pedido. Você pode tentar de novo.</p>
        )}
        {erroPedido && <p role="alert" className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{erroPedido}</p>}

        {row && livre && PODE_GERAR_QR.includes(status) && (
          <button className="btn-primary mt-3 w-full" disabled={enviando} onClick={() => pedir('novo_qr')}>
            <QrCode size={18} aria-hidden="true" /> {enviando ? 'Enviando pedido…' : 'Gerar novo QR code'}
          </button>
        )}

        {row && livre && status === 'conectado' && !confirmando && (
          <button className="btn-danger mt-3 w-full" disabled={enviando} onClick={() => setConfirmando(true)}>
            <Unplug size={18} aria-hidden="true" /> Desconectar
          </button>
        )}
        {row && livre && status === 'conectado' && confirmando && (
          <div className="mt-3 rounded-2xl border border-red-200 bg-red-50 p-3">
            <p className="text-sm text-red-700">Desconectar este WhatsApp? As mensagens automáticas param até conectar de novo com um QR code.</p>
            <div className="mt-3 flex gap-2">
              <button className="btn-danger flex-1 !py-2 text-xs" disabled={enviando} onClick={() => pedir('desconectar')}>
                {enviando ? 'Enviando pedido…' : 'Confirmar desconexão'}
              </button>
              <button className="btn-ghost flex-1 !py-2 text-xs" disabled={enviando} onClick={() => setConfirmando(false)}>Cancelar</button>
            </div>
          </div>
        )}

        {row?.ultimo_erro && <p className="mt-3 break-words text-[11px] text-texto-800/60">Último erro informado: {row.ultimo_erro}</p>}
      </div>

      {status === 'aguardando_qr' && (
        <div className="card text-center">
          <p className="text-sm font-semibold text-texto-900">Conectar o WhatsApp</p>
          {qrImg ? (
            <img src={qrImg} width={280} height={280} alt="QR code para conectar o WhatsApp"
              className="mx-auto mt-3 h-auto w-full max-w-[280px] rounded-2xl ring-1 ring-brand-100" />
          ) : (
            <p className="mt-3 text-sm text-texto-800/70">Preparando o QR code…</p>
          )}
          <p className="mt-3 text-sm text-texto-800">No celular: WhatsApp &gt; Configurações &gt; Aparelhos conectados &gt; Conectar aparelho, e aponte para o QR.</p>
          <p className="mt-1 text-xs text-texto-800/70">O QR code muda sozinho de tempos em tempos; esta tela acompanha.</p>
        </div>
      )}
    </div>
  );
}
