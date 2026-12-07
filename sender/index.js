// Enviador de WhatsApp da agenda (Baileys), multi-empresa.
// Uma sessao do WhatsApp por empresa: cada linha de whatsapp_status com ativo = true e empresa_id
// (supabase/saas/007_whatsapp_por_empresa.sql) ganha um socket Baileys proprio, em memoria, e uma pasta de
// sessao propria: AUTH_DIR/<empresa_id>. O numero de cada empresa e o da sessao na pasta dela (para trocar,
// peca "novo QR" no painel da empresa). Nenhuma sessao e criada sem empresa_id, e nenhuma pasta de sessao e
// copiada de outra empresa (nem a pasta antiga, de uma empresa so, direto em AUTH_DIR).
// A cada POLL_SEC, cada sessao chama enqueue_automations() (no maximo uma vez por ciclo para o banco todo) e
// envia so as mensagens pendentes de message_outbox com o empresa_id dela, pela conexao dela, com a pausa
// entre envios (MIN_GAP_MS a MAX_GAP_MS) contada por empresa: uma empresa nao atrasa a outra.
// Status e comandos do painel: a linha de whatsapp_status de cada empresa. O sender grava o status (com a
// service_role) e executa os comandos (novo_qr, desconectar) so na sessao da empresa daquela linha.
// Os textos das mensagens sao montados no banco; este servico nao tem nome de empresa fixo.
// Teste: node index.js --test [slug] [numero]  (uma empresa so; sem numero, envia para o proprio numero).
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
// Raiz das sessoes: cada empresa usa AUTH_DIR/<empresa_id>. A raiz em si nunca e usada como sessao.
const AUTH_ROOT = process.env.AUTH_DIR || './auth_state';
const POLL_MS = Number(process.env.POLL_SEC || 60) * 1000;
const GAP = [Number(process.env.MIN_GAP_MS || 4000), Number(process.env.MAX_GAP_MS || 9000)];
const SYNC_MS = 5000;       // leitura das empresas ativas e dos comandos do painel
const HEARTBEAT_MS = 30000; // heartbeat de cada sessao aberta

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ehUuid = (v) => typeof v === 'string' && UUID_RE.test(v);
const SLUG_RE = /^[a-z0-9-]{3,40}$/; // mesma regra da tabela empresas (001_empresas.sql)
const FONE_RE = /^\d{10,15}$/;

// --test [slug] [numero]: o argumento so com digitos e o numero de destino; o outro e o slug da empresa.
const testIdx = process.argv.indexOf('--test');
const testMode = testIdx > -1;
const testArgs = testMode ? process.argv.slice(testIdx + 1).filter((a) => !a.startsWith('--')) : [];
const testArg = testArgs.find((a) => FONE_RE.test(a)) || null; // sem numero: envia para o proprio numero conectado
const testSlug = testArgs.find((a) => !FONE_RE.test(a))?.toLowerCase() || null; // sem slug: so se houver 1 empresa

// O Supabase e obrigatorio tambem no modo teste: a empresa (e com ela a pasta da sessao) vem do banco.
const sb = process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY
  ? createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
  : null;
if (!sb) {
  logger.error('Defina SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY no .env (tambem para o teste: npm run test-send -- <slug> [numero]).');
  process.exit(1);
}

// ---------- Status para o painel (whatsapp_status, uma linha por empresa) ----------
// No modo --test nao grava nada. Nunca lanca excecao: so registra no log.
const statusAtivo = !testMode;
const ultimosAvisos = new Map(); // empresa|mensagem -> quando foi registrada
function avisoStatus(msg, log = logger) {
  // evita repetir o mesmo aviso a cada 5 s (ex.: 007_whatsapp_por_empresa.sql ainda nao aplicada)
  const chave = `${log.bindings?.().empresa || ''}|${msg}`;
  const agora = Date.now();
  if (agora - (ultimosAvisos.get(chave) || 0) < 5 * 60 * 1000) return;
  if (ultimosAvisos.size > 500) ultimosAvisos.clear();
  ultimosAvisos.set(chave, agora);
  log.warn(msg);
}

// Grava campos SO na linha da empresa (empresa_id). Sem empresa_id valido nao grava nada.
async function setStatus(empresaId, campos, log = logger) {
  if (!statusAtivo) return false;
  if (!ehUuid(empresaId)) {
    log.error('Status sem empresa_id valido: nada foi gravado.');
    return false;
  }
  try {
    const { error } = await sb
      .from('whatsapp_status')
      .update({ ...campos, updated_at: new Date().toISOString() })
      .eq('empresa_id', empresaId)
      .abortSignal(AbortSignal.timeout(15000));
    if (error) throw error;
    return true;
  } catch (e) {
    avisoStatus(`Nao foi possivel gravar whatsapp_status: ${e.message || e}`, log);
    return false;
  }
}

const textoErro = (e) => (e ? String(e.message || e).slice(0, 300) : null);
// "5511999999999:12@s.whatsapp.net" -> "5511999999999"
const numeroDe = (sock) => (sock?.user?.id ? sock.user.id.split(':')[0].split('@')[0] : null);

// Apaga a sessao do WhatsApp de UMA empresa (AUTH_DIR/<empresa_id>). Recusa qualquer caminho que nao seja
// uma pasta <uuid> direto dentro de AUTH_DIR, a raiz do disco ou uma pasta que contenha o proprio sender.
const SENDER_DIR = path.dirname(fileURLToPath(import.meta.url));
function apagarAuth(authDir, log = logger) {
  try {
    const norm = (p) => {
      const r = path.resolve(p);
      return process.platform === 'win32' ? r.toLowerCase() : r;
    };
    const alvo = norm(authDir);
    const contem = (dir) => dir === alvo || dir.startsWith(alvo.endsWith(path.sep) ? alvo : alvo + path.sep);
    const pastaDeEmpresa = path.dirname(alvo) === norm(AUTH_ROOT) && ehUuid(path.basename(alvo));
    if (!pastaDeEmpresa || alvo === norm(path.parse(alvo).root) || contem(norm(process.cwd())) || contem(norm(SENDER_DIR))) {
      log.error(`"${authDir}" nao parece uma pasta de sessao de empresa; nada foi apagado.`);
      return;
    }
    fs.rmSync(path.resolve(authDir), { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
    log.info(`Sessao do WhatsApp apagada ("${authDir}").`);
  } catch (e) {
    log.error(`Nao foi possivel apagar "${authDir}": ${e.message || e}`);
  }
}

// Sessao antiga (uma empresa so, direto em AUTH_DIR): nao e usada nem copiada para nenhuma empresa.
function avisarSessaoAntiga() {
  if (fs.existsSync(path.join(AUTH_ROOT, 'creds.json'))) {
    logger.warn(`Ha uma sessao antiga (de uma empresa so) direto em "${AUTH_ROOT}". Ela NAO e usada nem copiada: `
      + `cada empresa usa "${path.join(AUTH_ROOT, '<empresa_id>')}". Se for da empresa dona desse numero, mova a mao `
      + 'para a pasta dela; senao, apague e conecte por QR.');
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const gap = () => sleep(GAP[0] + Math.random() * (GAP[1] - GAP[0]));

// Resolve o JID real (trata o 9o digito de numeros antigos) e recusa numeros sem WhatsApp.
async function resolveJid(sock, phone) {
  const [r] = (await sock.onWhatsApp(`${phone}@s.whatsapp.net`)) || [];
  return r?.exists ? r.jid : null;
}

// Tira o aparelho da lista do celular (logout) e fecha o socket. Erros so vao para o log.
async function encerrarSocket(sock, log = logger) {
  if (!sock) return;
  try {
    await Promise.race([
      sock.logout(),
      sleep(10000).then(() => { throw new Error('tempo esgotado no logout'); }),
    ]);
  } catch (e) {
    log.warn(`Logout do WhatsApp falhou (seguindo assim mesmo): ${e.message || e}`);
  }
  try { sock.end(undefined); } catch { /* ja estava fechado */ }
}

// enqueue_automations() vale para o banco todo: roda no maximo uma vez por ciclo (POLL_SEC), dividida entre
// as sessoes (a primeira que chega dispara; quem chega durante a chamada espera a mesma).
let enqueueEm = 0;
let enqueuePromessa = null;
function enqueueAutomacoes() {
  if (enqueuePromessa) return enqueuePromessa;
  if (Date.now() - enqueueEm < POLL_MS * 0.9) return Promise.resolve();
  enqueueEm = Date.now();
  enqueuePromessa = sb.rpc('enqueue_automations')
    .then(({ error: qErr }) => { if (qErr) logger.error({ qErr }, 'enqueue_automations falhou'); },
      (e) => logger.error({ e: String(e) }, 'enqueue_automations falhou'))
    .finally(() => { enqueuePromessa = null; });
  return enqueuePromessa;
}

// ---------- Sessao de UMA empresa ----------
// Tudo o que antes era do processo (pasta, socket, geracao, timers, fila, comandos) fica aqui dentro, por
// empresa: erro, reconexao ou comando de uma sessao nao mexe nas outras.
function criarSessao(empresa) {
  const id = String(empresa?.id || '').toLowerCase();
  if (!ehUuid(id)) throw new Error('Sessao do WhatsApp sem empresa_id valido: recusada.');
  const authDir = path.join(AUTH_ROOT, id); // so desta empresa; nunca copiada de outra

  let slug = id;
  let nome = null;
  let log = logger.child({ empresa: id });
  function atualizar(e) { // slug e nome podem mudar no banco; a pasta (empresa_id) nao muda
    const novoSlug = typeof e?.slug === 'string' && SLUG_RE.test(e.slug) ? e.slug : id;
    nome = (typeof e?.nome === 'string' && e.nome.trim()) || null;
    if (novoSlug !== slug) {
      slug = novoSlug;
      log = logger.child({ empresa: slug });
    }
  }
  atualizar(empresa);
  const status = (campos) => setStatus(id, campos, log);

  // "geracao" identifica a conexao atual desta empresa. Um comando do painel (novo_qr, desconectar) avanca a
  // geracao, e os eventos da conexao antiga passam a ser ignorados (nao reconectam nem gravam a sessao).
  let geracao = 0;
  let sockAtual = null;
  let reconectarTimer = null;

  // ---------- Fila desta empresa ----------
  let busy = false;
  async function drainQueue(sock) {
    if (busy) return;
    busy = true;
    try {
      await enqueueAutomacoes();

      // so as mensagens desta empresa; o telefone da cliente vem pela chave (empresa_id, client_id) da 003
      const { data, error } = await sb
        .from('message_outbox').select('id, body, to_phone, clients!message_outbox_empresa_client_fkey(phone)')
        .eq('empresa_id', id)
        .is('sent_at', null).is('error', null).order('created_at').limit(30);
      if (error) return log.error({ error }, 'Falha ao ler a fila');

      for (const m of data) {
        if (sock !== sockAtual) break; // conexao trocada ou encerrada: o resto fica para o proximo ciclo
        try {
          const phone = m.to_phone || m.clients?.phone;
          if (!phone) throw new Error('sem destinatario');
          const jid = await resolveJid(sock, phone);
          if (!jid) throw new Error('numero sem WhatsApp');
          await sock.sendMessage(jid, { text: m.body });
          await sb.from('message_outbox').update({ sent_at: new Date().toISOString() }).eq('id', m.id).eq('empresa_id', id);
          log.info(`Enviada ${m.id} -> ${phone}`);
        } catch (e) {
          // marca o erro para nao repetir para sempre; limpe "error" no banco para reenviar
          await sb.from('message_outbox').update({ error: String(e.message || e) }).eq('id', m.id).eq('empresa_id', id);
          log.warn(`Falhou ${m.id}: ${e.message}`);
        }
        await gap();
      }
    } finally {
      busy = false;
    }
  }

  // ---------- Ciclo de vida da conexao ----------
  function agendarReconexao() {
    const g = geracao;
    clearTimeout(reconectarTimer);
    reconectarTimer = setTimeout(() => {
      reconectarTimer = null;
      if (g === geracao) connect().catch((e) => log.error(e));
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

  async function connect() {
    const minha = ++geracao;
    clearTimeout(reconectarTimer);
    reconectarTimer = null;
    status({ status: 'iniciando' });
    const { state, saveCreds } = await useMultiFileAuthState(authDir);
    const { version } = await fetchLatestBaileysVersion();
    if (minha !== geracao) return; // um comando do painel assumiu enquanto esta conexao era preparada
    const sock = makeWASocket({ version, auth: state, logger: pino({ level: 'warn' }), markOnlineOnConnect: false });
    sockAtual = sock;
    // conexao antiga (encerrada por comando) nao grava mais na pasta da sessao
    sock.ev.on('creds.update', () => (minha === geracao ? saveCreds() : undefined));

    sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
      if (minha !== geracao) return; // evento de uma conexao ja substituida
      if (qr) {
        log.info('Escaneie o QR (WhatsApp > Aparelhos conectados > Conectar um aparelho):');
        qrcode.generate(qr, { small: true });
        // grava qr/<slug>.png na pasta atual (nao abre nenhuma janela)
        const arquivoQr = path.join('qr', `${slug}.png`);
        fs.promises.mkdir('qr', { recursive: true })
          .then(() => QRCode.toFile(arquivoQr, qr, { width: 480, margin: 2 }))
          .catch((e) => log.warn(`${arquivoQr} nao gravado: ${e.message || e}`));
        status({ status: 'aguardando_qr', qr, qr_at: new Date().toISOString(), numero: null });
      }
      if (connection === 'open') {
        log.info(`Conectado como ${sock.user?.id}`);
        status({ status: 'conectado', qr: null, qr_at: null, numero: numeroDe(sock), ultimo_erro: null, ultimo_codigo: null });
        if (testMode) {
          const testPhone = testArg || sock.user.id.split(':')[0].split('@')[0];
          const jid = await resolveJid(sock, testPhone);
          if (!jid) log.error('Esse numero nao tem WhatsApp.');
          else {
            const titulo = nome ? `Teste de envio (${nome})` : 'Teste de envio';
            await sock.sendMessage(jid, { text: `${titulo} ✅ Se você recebeu esta mensagem, o envio automático está funcionando.` });
            log.info('Mensagem de teste enviada.');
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
            log.error(`Sessao encerrada. Apague "${authDir}" e rode de novo para novo QR.`);
            process.exit(1);
          }
          // sessao encerrada no celular: apaga a sessao antiga desta empresa e gera um QR novo (em vez de sair)
          log.error('Sessao encerrada pelo WhatsApp (401). Apagando a sessao e gerando novo QR em 5s.');
          status({ status: 'sessao_encerrada', numero: null, qr: null, qr_at: null, ultimo_codigo: 401, ultimo_erro: textoErro(lastDisconnect?.error) });
          apagarAuth(authDir, log);
          agendarReconexao();
          return;
        }
        log.warn({ code }, 'Conexao fechada; reconectando em 5s');
        status({ status: 'reconectando', ultimo_codigo: code ?? null, numero: null, qr: null, qr_at: null, ultimo_erro: textoErro(lastDisconnect?.error) });
        agendarReconexao();
      }
    });
  }

  // Empresa desligada (ativo = false): fecha o socket sem logout e sem apagar a pasta (se for ligada de novo,
  // reconecta sem QR). Nao reconecta sozinha.
  async function fechar() {
    log.info('WhatsApp desligado para esta empresa: fechando a sessao (a pasta da sessao fica).');
    const sock = pararConexaoAtual();
    try { sock?.end(undefined); } catch { /* ja estava fechado */ }
    await status({ status: 'desativado', numero: null, qr: null, qr_at: null });
  }

  // ---------- Comandos do painel (coluna comando da linha DESTA empresa) ----------
  let comandoBusy = false;
  let comandoTerminouEm = 0;

  async function comandoDesconectar() {
    log.info('Comando do painel: desconectar.');
    const sock = pararConexaoAtual(); // nao reconecta mais ate um "novo_qr" (ou reinicio do sender)
    await encerrarSocket(sock, log);
    apagarAuth(authDir, log);
    return status({ status: 'sessao_encerrada', numero: null, qr: null, qr_at: null, comando: null, comando_em: null });
  }

  async function comandoNovoQr() {
    log.info('Comando do painel: novo QR.');
    const sock = pararConexaoAtual();
    await encerrarSocket(sock, log); // se havia sessao, tira o aparelho antigo do celular
    await sleep(1000);               // deixa a conexao antiga terminar antes de apagar a pasta
    apagarAuth(authDir, log);
    const ok = await status({ status: 'iniciando', qr: null, qr_at: null, numero: null, comando: null, comando_em: null });
    connect().catch((e) => log.error(e));
    return ok;
  }

  // lidoEm: quando a linha foi lida. Uma leitura feita antes do fim do ultimo comando ainda pode mostrar o
  // comando que acabou de ser executado: e ignorada (o proximo ciclo le de novo).
  async function executarComando(comando, lidoEm) {
    // espera um envio em andamento terminar, para nao derrubar a conexao no meio da fila
    if (comandoBusy || busy || lidoEm <= comandoTerminouEm) return;
    comandoBusy = true;
    try {
      if (comando === 'desconectar') await comandoDesconectar();
      else if (comando === 'novo_qr') await comandoNovoQr();
      else {
        log.warn(`Comando desconhecido no painel: ${comando} (ignorado)`);
        await status({ comando: null, comando_em: null });
      }
    } catch (e) {
      avisoStatus(`Nao foi possivel executar o comando do painel (${comando}): ${e.message || e}`, log);
    } finally {
      comandoTerminouEm = Date.now();
      comandoBusy = false;
    }
  }

  return {
    id,
    authDir,
    get log() { return log; },
    atualizar,
    connect,
    fechar,
    executarComando,
    ocupada: () => busy || comandoBusy,
    parar: pararConexaoAtual,
  };
}

// ---------- Empresas ativas e comandos do painel (a cada 5 s) ----------
// Uma leitura so de whatsapp_status (com slug e nome da empresa) serve para: abrir a sessao da empresa que foi
// ligada (ativo = true), fechar a da empresa desligada e entregar o comando de cada linha a sessao da MESMA
// empresa. Linha sem empresa_id (a antiga, id = 1) e ignorada.
const sessoes = new Map(); // empresa_id -> sessao (no maximo uma por empresa)
let sincronizando = false;

// Empresa com WhatsApp desligado nao tem sessao aberta: "desconectar" ainda apaga a pasta dela (o aparelho
// sai da lista do celular quando o WhatsApp expirar a sessao); "novo_qr" e recusado ate ela ser ligada.
async function comandoEmpresaInativa(e) {
  const log = logger.child({ empresa: e.slug });
  if (e.comando === 'desconectar') {
    log.info('Comando do painel: desconectar (WhatsApp desligado para esta empresa).');
    apagarAuth(path.join(AUTH_ROOT, e.id), log);
    return setStatus(e.id, { status: 'desativado', numero: null, qr: null, qr_at: null, comando: null, comando_em: null }, log);
  }
  log.warn(`Comando do painel ignorado (${e.comando}): WhatsApp desligado para esta empresa.`);
  return setStatus(e.id, {
    status: 'desativado', comando: null, comando_em: null,
    ultimo_erro: 'WhatsApp desligado para esta empresa (ativo = false): comando ignorado.',
  }, log);
}

async function sincronizar() {
  if (sincronizando) return;
  sincronizando = true;
  try {
    const lidoEm = Date.now();
    const { data, error } = await sb
      .from('whatsapp_status')
      .select('empresa_id, ativo, comando, empresas!inner(slug, nome)')
      .not('empresa_id', 'is', null)
      .abortSignal(AbortSignal.timeout(15000));
    if (error) throw error;

    const linhas = new Map();
    for (const row of data || []) {
      const id = String(row.empresa_id).toLowerCase();
      if (!ehUuid(id)) continue;
      const slug = typeof row.empresas?.slug === 'string' && SLUG_RE.test(row.empresas.slug) ? row.empresas.slug : id;
      linhas.set(id, { id, slug, nome: row.empresas?.nome, ativo: row.ativo === true, comando: row.comando || null });
    }

    // 1. Empresa desligada (ou linha apagada): fecha a sessao dela. Se estiver enviando ou executando um
    //    comando, fecha na proxima leitura.
    for (const [id, s] of sessoes) {
      if (linhas.get(id)?.ativo || s.ocupada()) continue;
      sessoes.delete(id);
      await s.fechar();
    }

    for (const e of linhas.values()) {
      const s = sessoes.get(e.id);
      if (e.ativo && !s) {
        // 2. Empresa ligada: sessao nova, com a pasta dela. Comando pendente fica para a proxima leitura.
        const nova = criarSessao(e);
        sessoes.set(e.id, nova);
        nova.log.info(`Abrindo a sessao do WhatsApp (pasta "${nova.authDir}").`);
        nova.connect().catch((err) => nova.log.error(err));
      } else if (e.ativo) {
        // 3. Comando do painel: vai so para a sessao da empresa desta linha.
        s.atualizar(e);
        if (e.comando) s.executarComando(e.comando, lidoEm);
      } else if (e.comando && !s) {
        // 4. Comando para empresa com WhatsApp desligado.
        await comandoEmpresaInativa(e);
      }
    }

    if (!sessoes.size) avisoStatus('Nenhuma empresa com WhatsApp ligado (whatsapp_status.ativo = true e empresa_id preenchido).');
  } catch (err) {
    avisoStatus(`Nao foi possivel ler as empresas com WhatsApp (whatsapp_status; a 007_whatsapp_por_empresa.sql foi aplicada?): ${err.message || err}`);
  } finally {
    sincronizando = false;
  }
}

// Heartbeat (a cada 30 s) na linha de cada empresa com sessao no processo, em qualquer estado (aguardando QR,
// conectado, sessao encerrada), para o painel de cada empresa saber que o sender esta rodando.
async function batida() {
  const ids = [...sessoes.keys()];
  if (!ids.length) return;
  const agora = new Date().toISOString();
  try {
    const { error } = await sb
      .from('whatsapp_status')
      .update({ heartbeat_at: agora, updated_at: agora })
      .in('empresa_id', ids)
      .abortSignal(AbortSignal.timeout(15000));
    if (error) throw error;
  } catch (e) {
    avisoStatus(`Nao foi possivel gravar o heartbeat (whatsapp_status): ${e.message || e}`);
  }
}

// ---------- Modo teste: uma empresa, escolhida pelo slug ----------
// Sem slug: so funciona se houver exatamente uma empresa cadastrada. Nao grava status nem le a fila.
async function empresaDoTeste() {
  let q = sb.from('empresas').select('id, slug, nome').order('slug').limit(50);
  if (testSlug) q = q.eq('slug', testSlug);
  const { data, error } = await q.abortSignal(AbortSignal.timeout(15000));
  if (error) {
    logger.error(`Nao foi possivel ler a tabela empresas: ${error.message || error}`);
    return null;
  }
  if (testSlug && !data.length) {
    logger.error(`Empresa "${testSlug}" nao encontrada.`);
    return null;
  }
  if (!testSlug && data.length !== 1) {
    logger.error(`Informe o slug da empresa: npm run test-send -- <slug> [numero]. Empresas: ${data.map((e) => e.slug).join(', ') || '(nenhuma)'}`);
    return null;
  }
  return data[0];
}

async function iniciarTeste() {
  const empresa = await empresaDoTeste();
  if (!empresa) process.exit(1);
  const s = criarSessao(empresa);
  s.log.info(`Modo teste da empresa ${empresa.slug} (pasta "${s.authDir}"). Se o sender estiver rodando com esta empresa ligada, pare-o antes.`);
  await s.connect();
}

// ---------- Processo ----------
let heartbeatTimer = null;
let syncTimer = null;
function encerrarProcesso() {
  clearInterval(heartbeatTimer);
  clearInterval(syncTimer);
  for (const s of sessoes.values()) s.parar();
  process.exit(0);
}

// erros soltos da biblioteca do WhatsApp (ex.: Bad MAC) nao devem derrubar o servico (nem as outras sessoes)
process.on("unhandledRejection", (e) => logger.error({ e: String(e) }, "unhandledRejection (ignorado)"));
process.on("uncaughtException", (e) => logger.error({ e: String(e) }, "uncaughtException (ignorado)"));

avisarSessaoAntiga();
if (testMode) {
  iniciarTeste().catch((e) => {
    logger.error(e);
    process.exit(1);
  });
} else {
  sincronizar().finally(batida);
  syncTimer = setInterval(sincronizar, SYNC_MS);
  heartbeatTimer = setInterval(batida, HEARTBEAT_MS);
  process.on('SIGINT', encerrarProcesso);
  process.on('SIGTERM', encerrarProcesso);
}
