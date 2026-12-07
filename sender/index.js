// Enviador de WhatsApp da agenda (Baileys).
// A cada POLL_SEC: chama enqueue_automations() e envia o que estiver pendente em message_outbox.
// Os textos das mensagens sao montados no banco; o nome da empresa vem da tabela empresa_config
// (funcao empresa_publica, supabase/migration-13.sql). Este servico nao tem nome de empresa fixo.
// O numero e o da sessao em AUTH_DIR: para trocar de numero, apague a pasta e escaneie outro QR
// (ou peca "novo QR" no painel).
// Status e comandos do painel: tabela whatsapp_status (supabase/migration-18.sql). O sender grava o
// status (com a service_role) e executa os comandos que o painel pede (novo_qr, desconectar).
import 'dotenv/config';
import makeWASocket, { DisconnectReason, useMultiFileAuthState, fetchLatestBaileysVersion } from '@whiskeysockets/baileys';
import { createClient } from '@supabase/supabase-js';
import qrcode from 'qrcode-terminal';
import pino from 'pino';
import QRCode from 'qrcode';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const logger = pino({ level: 'info' });
const AUTH_DIR = process.env.AUTH_DIR || './auth_state';
const POLL_MS = Number(process.env.POLL_SEC || 60) * 1000;
const GAP = [Number(process.env.MIN_GAP_MS || 4000), Number(process.env.MAX_GAP_MS || 9000)];
const testIdx = process.argv.indexOf('--test');
const testMode = testIdx > -1;
const testArg = testMode ? process.argv[testIdx + 1] : null; // sem numero: envia para o proprio numero conectado

// No modo teste o Supabase e opcional: se estiver configurado, so e usado para ler o nome da empresa.
const sb = process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY
  ? createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
  : null;
if (!testMode && !sb) {
  logger.error('Defina SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY no .env (ou use: npm run test-send -- 5511999999999).');
  process.exit(1);
}

// Nome da empresa lido de empresa_config (migration-13). Sem Supabase ou sem a migracao: null.
async function empresaNome() {
  if (!sb) return null;
  try {
    const { data, error } = await sb.rpc('empresa_publica');
    if (error) throw error;
    return (typeof data?.nome === 'string' && data.nome.trim()) || null;
  } catch (e) {
    logger.warn(`Nao foi possivel ler o nome da empresa (empresa_publica): ${e.message || e}`);
    return null;
  }
}

// ---------- Status para o painel (whatsapp_status, migration-18) ----------
// Sem Supabase ou no modo --test nao grava nada. Nunca lanca excecao: so registra no log.
const statusAtivo = Boolean(sb) && !testMode;
let ultimoAviso = { msg: '', em: 0 };
function avisoStatus(msg) {
  // evita repetir o mesmo aviso a cada 5 s (ex.: migration-18 ainda nao aplicada)
  const agora = Date.now();
  if (msg === ultimoAviso.msg && agora - ultimoAviso.em < 5 * 60 * 1000) return;
  ultimoAviso = { msg, em: agora };
  logger.warn(msg);
}

async function setStatus(campos) {
  if (!statusAtivo) return false;
  try {
    const { error } = await sb
      .from('whatsapp_status')
      .update({ ...campos, updated_at: new Date().toISOString() })
      .eq('id', 1)
      .abortSignal(AbortSignal.timeout(15000));
    if (error) throw error;
    return true;
  } catch (e) {
    avisoStatus(`Nao foi possivel gravar whatsapp_status: ${e.message || e}`);
    return false;
  }
}

const textoErro = (e) => (e ? String(e.message || e).slice(0, 300) : null);
// "5511999999999:12@s.whatsapp.net" -> "5511999999999"
const numeroDe = (sock) => (sock?.user?.id ? sock.user.id.split(':')[0].split('@')[0] : null);

// Apaga a sessao do WhatsApp (pasta AUTH_DIR). Recusa caminhos perigosos (raiz do disco ou uma pasta
// que contenha o proprio sender), para um AUTH_DIR mal configurado nao apagar o projeto.
const SENDER_DIR = path.dirname(fileURLToPath(import.meta.url));
function apagarAuth() {
  try {
    const norm = (p) => {
      const r = path.resolve(p);
      return process.platform === 'win32' ? r.toLowerCase() : r;
    };
    const alvo = norm(AUTH_DIR);
    const contem = (dir) => dir === alvo || dir.startsWith(alvo.endsWith(path.sep) ? alvo : alvo + path.sep);
    if (alvo === norm(path.parse(alvo).root) || contem(norm(process.cwd())) || contem(norm(SENDER_DIR))) {
      logger.error(`AUTH_DIR "${AUTH_DIR}" nao parece uma pasta de sessao; nada foi apagado.`);
      return;
    }
    fs.rmSync(path.resolve(AUTH_DIR), { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
    logger.info(`Sessao do WhatsApp apagada ("${AUTH_DIR}").`);
  } catch (e) {
    logger.error(`Nao foi possivel apagar "${AUTH_DIR}": ${e.message || e}`);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const gap = () => sleep(GAP[0] + Math.random() * (GAP[1] - GAP[0]));
let busy = false;

// Resolve o JID real (trata o 9o digito de numeros antigos) e recusa numeros sem WhatsApp.
async function resolveJid(sock, phone) {
  const [r] = (await sock.onWhatsApp(`${phone}@s.whatsapp.net`)) || [];
  return r?.exists ? r.jid : null;
}

async function drainQueue(sock) {
  if (busy) return;
  busy = true;
  try {
    const { error: qErr } = await sb.rpc('enqueue_automations');
    if (qErr) logger.error({ qErr }, 'enqueue_automations falhou');

    const { data, error } = await sb
      .from('message_outbox').select('id, body, to_phone, clients(phone)')
      .is('sent_at', null).is('error', null).order('created_at').limit(30);
    if (error) return logger.error({ error }, 'Falha ao ler a fila');

    for (const m of data) {
      try {
        const phone = m.to_phone || m.clients?.phone;
        if (!phone) throw new Error('sem destinatario');
        const jid = await resolveJid(sock, phone);
        if (!jid) throw new Error('numero sem WhatsApp');
        await sock.sendMessage(jid, { text: m.body });
        await sb.from('message_outbox').update({ sent_at: new Date().toISOString() }).eq('id', m.id);
        logger.info(`Enviada ${m.id} -> ${phone}`);
      } catch (e) {
        // marca o erro para nao repetir para sempre; limpe "error" no banco para reenviar
        await sb.from('message_outbox').update({ error: String(e.message || e) }).eq('id', m.id);
        logger.warn(`Falhou ${m.id}: ${e.message}`);
      }
      await gap();
    }
  } finally {
    busy = false;
  }
}

// ---------- Ciclo de vida da conexao ----------
// "geracao" identifica a conexao atual. Um comando do painel (novo_qr, desconectar) avanca a geracao,
// e os eventos da conexao antiga passam a ser ignorados (nao reconectam nem gravam a sessao).
let geracao = 0;
let sockAtual = null;
let reconectarTimer = null;

function agendarReconexao() {
  const g = geracao;
  clearTimeout(reconectarTimer);
  reconectarTimer = setTimeout(() => {
    reconectarTimer = null;
    if (g === geracao) connect().catch((e) => logger.error(e));
  }, 5000);
}

// Para a conexao atual sem reconectar (sincrono: nenhum envio novo comeca depois disto).
function pararConexaoAtual() {
  geracao++;
  clearTimeout(reconectarTimer);
  reconectarTimer = null;
  const sock = sockAtual;
  sockAtual = null;
  if (sock) clearInterval(sock._timer);
  return sock;
}

// Tira o aparelho da lista do celular (logout) e fecha o socket. Erros so vao para o log.
async function encerrarSocket(sock) {
  if (!sock) return;
  try {
    await Promise.race([
      sock.logout(),
      sleep(10000).then(() => { throw new Error('tempo esgotado no logout'); }),
    ]);
  } catch (e) {
    logger.warn(`Logout do WhatsApp falhou (seguindo assim mesmo): ${e.message || e}`);
  }
  try { sock.end(undefined); } catch { /* ja estava fechado */ }
}

async function connect() {
  const minha = ++geracao;
  clearTimeout(reconectarTimer);
  reconectarTimer = null;
  setStatus({ status: 'iniciando' });
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const { version } = await fetchLatestBaileysVersion();
  if (minha !== geracao) return; // um comando do painel assumiu enquanto esta conexao era preparada
  const sock = makeWASocket({ version, auth: state, logger: pino({ level: 'warn' }), markOnlineOnConnect: false });
  sockAtual = sock;
  // conexao antiga (encerrada por comando) nao grava mais na pasta da sessao
  sock.ev.on('creds.update', () => (minha === geracao ? saveCreds() : undefined));

  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (minha !== geracao) return; // evento de uma conexao ja substituida
    if (qr) {
      logger.info('Escaneie o QR (WhatsApp > Aparelhos conectados > Conectar um aparelho):');
      qrcode.generate(qr, { small: true });
      // grava qr.png na pasta atual (nao abre nenhuma janela)
      QRCode.toFile('qr.png', qr, { width: 480, margin: 2 }).catch((e) => logger.warn(`qr.png nao gravado: ${e.message || e}`));
      setStatus({ status: 'aguardando_qr', qr, qr_at: new Date().toISOString(), numero: null });
    }
    if (connection === 'open') {
      logger.info(`Conectado como ${sock.user?.id}`);
      setStatus({ status: 'conectado', qr: null, qr_at: null, numero: numeroDe(sock), ultimo_erro: null, ultimo_codigo: null });
      if (testMode) {
        const testPhone = testArg || sock.user.id.split(':')[0].split('@')[0];
        const jid = await resolveJid(sock, testPhone);
        if (!jid) logger.error('Esse numero nao tem WhatsApp.');
        else {
          const nome = await empresaNome();
          const titulo = nome ? `Teste de envio (${nome})` : 'Teste de envio';
          await sock.sendMessage(jid, { text: `${titulo} ✅ Se você recebeu esta mensagem, o envio automático está funcionando.` });
          logger.info('Mensagem de teste enviada.');
        }
        await sleep(2000);
        process.exit(0);
      }
      drainQueue(sock);
      sock._timer = setInterval(() => drainQueue(sock), POLL_MS);
    }
    if (connection === 'close') {
      clearInterval(sock._timer);
      if (sockAtual === sock) sockAtual = null;
      const code = lastDisconnect?.error?.output?.statusCode;
      if (code === DisconnectReason.loggedOut) {
        if (testMode) {
          logger.error(`Sessao encerrada. Apague "${AUTH_DIR}" e rode de novo para novo QR.`);
          process.exit(1);
        }
        // sessao encerrada no celular: apaga a sessao antiga e gera um QR novo (em vez de sair)
        logger.error('Sessao encerrada pelo WhatsApp (401). Apagando a sessao e gerando novo QR em 5s.');
        setStatus({ status: 'sessao_encerrada', numero: null, qr: null, qr_at: null, ultimo_codigo: 401, ultimo_erro: textoErro(lastDisconnect?.error) });
        apagarAuth();
        agendarReconexao();
        return;
      }
      logger.warn({ code }, 'Conexao fechada; reconectando em 5s');
      setStatus({ status: 'reconectando', ultimo_codigo: code ?? null, numero: null, qr: null, qr_at: null, ultimo_erro: textoErro(lastDisconnect?.error) });
      agendarReconexao();
    }
  });
}

// ---------- Comandos do painel (whatsapp_status.comando) ----------
let comandoBusy = false;

async function comandoDesconectar() {
  logger.info('Comando do painel: desconectar.');
  const sock = pararConexaoAtual(); // nao reconecta mais ate um "novo_qr" (ou reinicio do sender)
  await encerrarSocket(sock);
  apagarAuth();
  return setStatus({ status: 'sessao_encerrada', numero: null, qr: null, qr_at: null, comando: null, comando_em: null });
}

async function comandoNovoQr() {
  logger.info('Comando do painel: novo QR.');
  const sock = pararConexaoAtual();
  await encerrarSocket(sock); // se havia sessao, tira o aparelho antigo do celular
  await sleep(1000);          // deixa a conexao antiga terminar antes de apagar a pasta
  apagarAuth();
  const ok = await setStatus({ status: 'iniciando', qr: null, qr_at: null, numero: null, comando: null, comando_em: null });
  connect().catch((e) => logger.error(e));
  return ok;
}

async function verificarComando() {
  // espera um envio em andamento terminar, para nao derrubar a conexao no meio da fila
  if (comandoBusy || busy) return;
  comandoBusy = true;
  try {
    const { data, error } = await sb
      .from('whatsapp_status')
      .select('comando, comando_em')
      .eq('id', 1)
      .abortSignal(AbortSignal.timeout(15000))
      .maybeSingle();
    if (error) throw error;
    const comando = data?.comando;
    if (!comando) return;
    if (busy) return; // um envio comecou enquanto lia: executa no proximo ciclo
    if (comando === 'desconectar') await comandoDesconectar();
    else if (comando === 'novo_qr') await comandoNovoQr();
    else {
      logger.warn(`Comando desconhecido no painel: ${comando} (ignorado)`);
      await setStatus({ comando: null, comando_em: null });
    }
  } catch (e) {
    avisoStatus(`Nao foi possivel ler o comando do painel (whatsapp_status): ${e.message || e}`);
  } finally {
    comandoBusy = false;
  }
}

// Heartbeat (a cada 30 s) e leitura de comandos (a cada 5 s) valem para o processo inteiro, em
// qualquer estado (aguardando QR, conectado, sessao encerrada), para o painel saber que o sender
// esta rodando e poder pedir um QR novo mesmo depois de "desconectar". Nao rodam no modo --test.
let heartbeatTimer = null;
let comandoTimer = null;
function encerrarProcesso() {
  clearInterval(heartbeatTimer);
  clearInterval(comandoTimer);
  clearTimeout(reconectarTimer);
  if (sockAtual) clearInterval(sockAtual._timer);
  process.exit(0);
}
if (statusAtivo) {
  const batida = () => setStatus({ heartbeat_at: new Date().toISOString() });
  batida();
  heartbeatTimer = setInterval(batida, 30000);
  comandoTimer = setInterval(verificarComando, 5000);
  process.on('SIGINT', encerrarProcesso);
  process.on('SIGTERM', encerrarProcesso);
}

// erros soltos da biblioteca do WhatsApp (ex.: Bad MAC) nao devem derrubar o servico
process.on("unhandledRejection", (e) => logger.error({ e: String(e) }, "unhandledRejection (ignorado)"));
process.on("uncaughtException", (e) => logger.error({ e: String(e) }, "uncaughtException (ignorado)"));

connect();
