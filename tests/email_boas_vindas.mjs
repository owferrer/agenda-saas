// Testes do e-mail de boas-vindas (montagem, envio pelo Resend e ligação com a criação da empresa).
// Sem rede, sem Resend e sem banco: fetch, ambiente e banco são falsos (só na memória).
// Uso: node tests/email_boas_vindas.mjs   (Node 23.6 ou mais novo: lê .ts direto)
import assert from 'node:assert/strict';
import { montarEmailBoasVindas, ASSUNTO_BOAS_VINDAS } from '../supabase/functions/_shared/email.ts';
import { enviarBoasVindas, enviarEmail, URL_RESEND } from '../supabase/functions/_shared/enviarEmail.ts';
import { tentarCriarEmpresa, enviarBoasVindasUmaVez } from '../supabase/functions/_shared/criacao.ts';

// Trava de segurança: nenhum teste pode usar a rede de verdade.
let chamadasRedeReal = 0;
globalThis.fetch = async () => {
  chamadasRedeReal++;
  throw new Error('rede proibida nos testes');
};

const SENHA = 'SenhaDeTeste#9137';
const CHAVE_FALSA = 'chave-falsa-de-teste-123';
const DADOS = { nomeEmpresa: 'Studio Ana', slug: 'studio-ana', email: 'ana@exemplo.com' };
const CONFIG = { dominioBase: 'agenda.exemplo.com.br', suporteWhatsapp: '5511988887777' };
const LINK = 'https://studio-ana.agenda.exemplo.com.br/admin';
const AMBIENTE_COMPLETO = {
  RESEND_API_KEY: CHAVE_FALSA,
  EMAIL_REMETENTE: 'Agenda Online <nao-responda@exemplo.com.br>',
  DOMINIO_BASE: 'agenda.exemplo.com.br',
  SUPORTE_WHATSAPP: '5511988887777',
};
const ambiente = (vars) => (nome) => vars[nome];

// fetch falso que registra as chamadas
function fetchFalso(responder) {
  const chamadas = [];
  const fn = async (url, init) => {
    chamadas.push({ url, init, corpo: init?.body ? JSON.parse(init.body) : null });
    return responder(url, init);
  };
  fn.chamadas = chamadas;
  return fn;
}
const responde200 = () => new Response(JSON.stringify({ id: 'email-falso-1' }), { status: 200 });
const lancaErro = () => { throw new Error('falha de rede simulada'); };

// Banco falso: imita só as chamadas do @supabase/supabase-js que criacao.ts usa.
// semColuna009: a coluna email_boas_vindas_enviado_em não existe (migração 009 não aplicada).
function bancoFalso({ semColuna009 = false } = {}) {
  const tabelas = { compras_hotmart: [], fichas_pendentes: [], empresas: [], empresa_admins: [] };
  const usuarios = new Map();
  const COLUNA = 'email_boas_vindas_enviado_em';

  function consulta(nome) {
    const q = { op: 'select', filtros: [], valores: null };
    const casa = (l) => q.filtros.every(([col, v]) => (l[col] ?? null) === v);
    const executar = () => {
      const usaColuna = (q.valores && COLUNA in q.valores) || q.filtros.some(([col]) => col === COLUNA);
      if (semColuna009 && nome === 'compras_hotmart' && usaColuna) {
        return { data: null, error: { code: 'PGRST204', message: `Could not find the '${COLUNA}' column` } };
      }
      const linhas = tabelas[nome];
      if (q.op === 'select') return { data: linhas.filter(casa).map((l) => ({ ...l })), error: null };
      if (q.op === 'insert') {
        if (nome === 'empresas' && linhas.some((l) => l.slug === q.valores.slug)) {
          return { data: null, error: { code: '23505', message: 'slug duplicado' } };
        }
        const nova = { id: crypto.randomUUID(), ...q.valores };
        linhas.push(nova);
        return { data: [{ ...nova }], error: null };
      }
      if (q.op === 'update') {
        const alvo = linhas.filter(casa);
        for (const l of alvo) Object.assign(l, q.valores);
        return { data: alvo.map((l) => ({ ...l })), error: null };
      }
      if (q.op === 'delete') {
        tabelas[nome] = linhas.filter((l) => !casa(l));
        return { data: null, error: null };
      }
      throw new Error(`operação não suportada: ${q.op}`);
    };
    const b = {
      select() { return b; },
      insert(v) { q.op = 'insert'; q.valores = v; return b; },
      update(v) { q.op = 'update'; q.valores = v; return b; },
      delete() { q.op = 'delete'; return b; },
      eq(col, v) { q.filtros.push([col, v]); return b; },
      is(col, v) { q.filtros.push([col, v]); return b; },
      maybeSingle() { const r = executar(); return Promise.resolve({ data: r.data?.[0] ?? null, error: r.error }); },
      single() { const r = executar(); return Promise.resolve(r.error ? r : { data: r.data[0], error: null }); },
      then(ok, falha) { return Promise.resolve().then(executar).then(ok, falha); },
    };
    return b;
  }

  return {
    tabelas,
    usuarios,
    from: (nome) => consulta(nome),
    auth: {
      admin: {
        async createUser({ email, password }) {
          if ([...usuarios.values()].some((u) => u.email === email)) return { data: null, error: { message: 'e-mail já existe' } };
          const id = crypto.randomUUID();
          usuarios.set(id, { email, password });
          return { data: { user: { id } }, error: null };
        },
        async deleteUser(id) { usuarios.delete(id); return { error: null }; },
      },
    },
  };
}

// Compra aprovada + ficha pendente (com senha), prontas para criar a empresa.
function bancoComCompraEFicha(opcoes) {
  const db = bancoFalso(opcoes);
  db.tabelas.compras_hotmart.push({ id: 'c1', transaction_id: 'HP1', status: 'aprovada', email_boas_vindas_enviado_em: null });
  db.tabelas.fichas_pendentes.push({
    id: 'f1', transaction_id: 'HP1', nome_empresa: 'Studio Ana', slug: 'studio-ana', whatsapp: '5511999999999',
    endereco: 'Rua das Flores, 100', cor_principal: '#7c3aed', email_admin: 'ana@exemplo.com',
    senha_admin: SENHA, status: 'pendente',
  });
  if (opcoes?.semColuna009) delete db.tabelas.compras_hotmart[0].email_boas_vindas_enviado_em;
  return db;
}

const casos = [];
const caso = (nome, fn) => casos.push({ nome, fn });

// ---------- (a) conteúdo: link do painel com o slug, sem senha ----------
caso('(a) e-mail tem o link do painel com o slug e não tem a senha', () => {
  // a senha vai junto de propósito: o montador deve ignorá-la
  const m = montarEmailBoasVindas({ ...DADOS, senha: SENHA, senha_admin: SENHA }, CONFIG);
  assert.equal(m.assunto, 'Seu painel da Agenda Online está pronto');
  assert.equal(m.assunto, ASSUNTO_BOAS_VINDAS);
  assert.ok(m.texto.includes(LINK), 'texto sem o link do painel');
  assert.ok(m.html.includes(`href="${LINK}"`), 'HTML sem o link do painel');
  assert.ok(m.texto.includes('Studio Ana') && m.html.includes('Studio Ana'), 'sem o nome da empresa');
  assert.ok(m.texto.includes('ana@exemplo.com'), 'sem o e-mail de acesso');
  assert.ok(/senha que você cadastrou na ficha/.test(m.texto), 'sem o lembrete do acesso');
  assert.ok(m.texto.includes('+55 (11) 98888-7777') && m.html.includes('https://wa.me/5511988887777'), 'sem o WhatsApp do suporte');
  for (const parte of [m.assunto, m.texto, m.html]) assert.ok(!parte.includes(SENHA), 'a senha apareceu no e-mail');
});

// ---------- (b) escape de HTML no nome da empresa ----------
caso('(b) nome com <script> vira texto seguro no HTML', () => {
  const nome = '<script>alert("x")</script> & Cia \'Ana\'';
  const m = montarEmailBoasVindas({ ...DADOS, nomeEmpresa: nome }, CONFIG);
  assert.ok(!m.html.includes('<script'), 'tag <script> chegou crua no HTML');
  assert.ok(m.html.includes('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; Cia &#39;Ana&#39;'), 'nome não foi escapado');
  assert.ok(m.texto.includes(nome), 'o texto simples deve trazer o nome como está');
});

// ---------- (c) sem RESEND_API_KEY: não envia, não chama fetch ----------
caso('(c) sem RESEND_API_KEY devolve EMAIL_NAO_CONFIGURADO e não chama fetch', async () => {
  const f = fetchFalso(responde200);
  const { RESEND_API_KEY, ...semChave } = AMBIENTE_COMPLETO;
  const r = await enviarBoasVindas(DADOS, { fetch: f, env: ambiente(semChave) });
  assert.equal(r.ok, false);
  assert.equal(r.erro, 'EMAIL_NAO_CONFIGURADO');
  assert.match(r.detalhe, /RESEND_API_KEY/);
  assert.equal(f.chamadas.length, 0, 'fetch foi chamado sem a chave');

  // chave vazia, remetente ausente e ambiente vazio (Node, sem Deno.env): o mesmo
  for (const vars of [{ ...AMBIENTE_COMPLETO, RESEND_API_KEY: '  ' }, { ...AMBIENTE_COMPLETO, EMAIL_REMETENTE: undefined }, {}]) {
    const r2 = await enviarBoasVindas(DADOS, { fetch: f, env: ambiente(vars) });
    assert.equal(r2.erro, 'EMAIL_NAO_CONFIGURADO');
  }
  const r3 = await enviarBoasVindas(DADOS, { fetch: f }); // sem env: ambiente da função (não existe no Node)
  assert.equal(r3.erro, 'EMAIL_NAO_CONFIGURADO');
  const r4 = await enviarEmail({ para: 'ana@exemplo.com', assunto: 'x', texto: 'x', html: 'x' }, { fetch: f, env: ambiente({}) });
  assert.equal(r4.erro, 'EMAIL_NAO_CONFIGURADO');
  assert.equal(f.chamadas.length, 0, 'fetch foi chamado sem configuração');
  // a chave nunca aparece no detalhe
  assert.ok(!JSON.stringify([r, r3, r4]).includes(CHAVE_FALSA));
});

// ---------- (d) com a chave e fetch 200: um envio, destinatário certo ----------
caso('(d) com a chave configurada envia uma vez, para o destinatário certo', async () => {
  const f = fetchFalso(responde200);
  const r = await enviarBoasVindas({ ...DADOS, senha: SENHA }, { fetch: f, env: ambiente(AMBIENTE_COMPLETO) });
  assert.deepEqual(r, { ok: true, id: 'email-falso-1' });
  assert.equal(f.chamadas.length, 1, 'devia chamar fetch uma vez');
  const [c] = f.chamadas;
  assert.equal(c.url, URL_RESEND);
  assert.equal(c.url, 'https://api.resend.com/emails');
  assert.equal(c.init.method, 'POST');
  assert.equal(c.init.headers.Authorization, `Bearer ${CHAVE_FALSA}`);
  assert.equal(c.init.headers['Content-Type'], 'application/json');
  assert.ok(c.init.signal instanceof AbortSignal, 'sem sinal de tempo limite');
  assert.deepEqual(c.corpo.to, ['ana@exemplo.com']);
  assert.equal(c.corpo.from, AMBIENTE_COMPLETO.EMAIL_REMETENTE);
  assert.equal(c.corpo.subject, ASSUNTO_BOAS_VINDAS);
  assert.ok(c.corpo.text.includes(LINK) && c.corpo.html.includes(LINK));
  assert.ok(!c.init.body.includes(SENHA), 'a senha foi enviada ao Resend');
});

// ---------- (e) falha no envio não impede a criação ----------
caso('(e) fetch que lança erro: a criação devolve "criada" e o erro vai para o log', async () => {
  for (const responder of [lancaErro, () => new Response('erro interno', { status: 500 })]) {
    const db = bancoComCompraEFicha();
    const f = fetchFalso(responder);
    const logs = [];
    const r = await tentarCriarEmpresa(db, 'HP1', { fetch: f, env: ambiente(AMBIENTE_COMPLETO), log: (m) => logs.push(m) });
    assert.equal(r, 'criada');
    assert.equal(f.chamadas.length, 1);
    assert.equal(db.tabelas.empresas.length, 1, 'a empresa devia continuar criada');
    assert.equal(db.tabelas.empresa_admins.length, 1);
    assert.equal(db.tabelas.compras_hotmart[0].status, 'concluida');
    assert.equal(db.tabelas.compras_hotmart[0].email_boas_vindas_enviado_em, null, 'falha não pode marcar como enviado');
    assert.equal(db.tabelas.fichas_pendentes[0].senha_admin, null, 'a senha devia sair do banco');
    assert.equal(logs.length, 1);
    assert.match(logs[0], /HP1.*FALHA_ENVIO/);
    assert.ok(!logs[0].includes(SENHA) && !logs[0].includes(CHAVE_FALSA), 'log com senha ou chave');
  }
});

// ---------- extras ----------
caso('(f) idempotência: aviso repetido da Hotmart não reenvia o e-mail', async () => {
  const db = bancoComCompraEFicha();
  const f = fetchFalso(responde200);
  const deps = { fetch: f, env: ambiente(AMBIENTE_COMPLETO), log: () => {} };
  assert.equal(await tentarCriarEmpresa(db, 'HP1', deps), 'criada');
  assert.equal(f.chamadas.length, 1);
  assert.ok(db.tabelas.compras_hotmart[0].email_boas_vindas_enviado_em, 'devia registrar o envio');
  assert.equal(await tentarCriarEmpresa(db, 'HP1', deps), 'ja_concluida');
  assert.equal(await tentarCriarEmpresa(db, 'HP1', deps), 'ja_concluida');
  // mesmo chamando o envio direto de novo, a reserva na linha da compra impede o segundo e-mail
  await enviarBoasVindasUmaVez(db, 'HP1', DADOS, deps);
  assert.equal(f.chamadas.length, 1, 'e-mail reenviado');
  assert.equal(db.tabelas.empresas.length, 1);
  assert.equal(f.chamadas[0].init.headers['Idempotency-Key'], 'boas-vindas-studio-ana');
});

caso('(g) sem a migração 009: cria a empresa, envia uma vez e avisa no log', async () => {
  const db = bancoComCompraEFicha({ semColuna009: true });
  const f = fetchFalso(responde200);
  const logs = [];
  const deps = { fetch: f, env: ambiente(AMBIENTE_COMPLETO), log: (m) => logs.push(m) };
  assert.equal(await tentarCriarEmpresa(db, 'HP1', deps), 'criada');
  assert.equal(await tentarCriarEmpresa(db, 'HP1', deps), 'ja_concluida');
  assert.equal(f.chamadas.length, 1);
  assert.match(logs.join('\n'), /009_envio_email\.sql/);
});

caso('(h) sem RESEND_API_KEY na criação: empresa criada, fetch não chamado, log EMAIL_NAO_CONFIGURADO', async () => {
  const db = bancoComCompraEFicha();
  const f = fetchFalso(responde200);
  const logs = [];
  const { RESEND_API_KEY, ...semChave } = AMBIENTE_COMPLETO;
  const r = await tentarCriarEmpresa(db, 'HP1', { fetch: f, env: ambiente(semChave), log: (m) => logs.push(m) });
  assert.equal(r, 'criada');
  assert.equal(f.chamadas.length, 0);
  assert.equal(db.tabelas.empresas.length, 1);
  assert.match(logs.join('\n'), /EMAIL_NAO_CONFIGURADO/);
});

caso('(i) tempo limite: fetch que não responde é cancelado e vira FALHA_ENVIO', async () => {
  const f = fetchFalso((_url, init) => new Promise((_ok, falha) => {
    init.signal.addEventListener('abort', () => falha(new Error('abortado')));
  }));
  const r = await enviarBoasVindas(DADOS, { fetch: f, env: ambiente(AMBIENTE_COMPLETO), tempoLimiteMs: 30 });
  assert.equal(r.erro, 'FALHA_ENVIO');
  assert.match(r.detalhe, /tempo esgotado/);
});

caso('(j) configuração inválida (DOMINIO_BASE, SUPORTE_WHATSAPP) não envia', async () => {
  const f = fetchFalso(responde200);
  for (const vars of [{ ...AMBIENTE_COMPLETO, DOMINIO_BASE: 'sem ponto' }, { ...AMBIENTE_COMPLETO, SUPORTE_WHATSAPP: '123' }]) {
    const r = await enviarBoasVindas(DADOS, { fetch: f, env: ambiente(vars) });
    assert.equal(r.erro, 'EMAIL_NAO_CONFIGURADO');
  }
  // https:// e barra no fim são aceitos e removidos
  const r = await enviarBoasVindas(DADOS, { fetch: f, env: ambiente({ ...AMBIENTE_COMPLETO, DOMINIO_BASE: 'https://Agenda.Exemplo.com.br/' }) });
  assert.equal(r.ok, true);
  assert.ok(f.chamadas[0].corpo.text.includes(LINK));
});

// ---------- execução ----------
let falhas = 0;
for (const { nome, fn } of casos) {
  try {
    await fn();
    console.log(`PASSOU  ${nome}`);
  } catch (e) {
    falhas++;
    console.log(`FALHOU  ${nome}\n        ${e.message.split('\n').slice(0, 3).join('\n        ')}`);
  }
}
if (chamadasRedeReal > 0) {
  falhas++;
  console.log(`FALHOU  algum teste tentou usar a rede de verdade (${chamadasRedeReal} vez(es))`);
}
console.log(`\n${casos.length - falhas} de ${casos.length} casos passaram. Rede real usada: ${chamadasRedeReal} vez(es).`);
process.exit(falhas ? 1 : 0);
