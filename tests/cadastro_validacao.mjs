// Testes do cadastro de autoatendimento e do aviso da Hotmart.
// Rodam sem rede e sem banco: só as funções puras de supabase/functions/_shared/validacao.ts.
// Uso: node tests/cadastro_validacao.mjs   (Node 23.6 ou mais novo: lê .ts direto)
import assert from 'node:assert/strict';
import {
  validarFicha,
  erroSlug,
  candidatosSlug,
  normalizarWhatsapp,
  tokenValido,
  compraAprovada,
  transactionDoEvento,
  decidirCriacao,
} from '../supabase/functions/_shared/validacao.ts';

const casos = [];
const caso = (nome, fn) => casos.push({ nome, fn });

const FICHA_OK = {
  transaction_id: 'HP12345678901234',
  nome_empresa: 'Studio Ana',
  slug: 'studio-ana',
  whatsapp: '(11) 99999-9999',
  endereco: 'Rua das Flores, 100',
  cor_principal: '#7C3AED',
  email_admin: 'ana@exemplo.com',
  senha_admin: 'senha-forte-123',
};

// ---------- slug ----------
caso('slug válido é aceito (3 e 40 caracteres, números, hífen)', () => {
  for (const s of ['abc', 'meunome', 'studio-ana-2', 'a'.repeat(40), '123']) {
    assert.equal(erroSlug(s), null, `devia aceitar "${s}"`);
  }
});
caso('slug inválido é recusado (tamanho, maiúscula, símbolo, hífen na borda)', () => {
  for (const s of ['ab', 'a'.repeat(41), 'Meu-Nome', 'meu_nome', 'meu nome', 'meu.nome', '-abc', 'abc-', '', 'ação']) {
    assert.notEqual(erroSlug(s), null, `devia recusar "${s}"`);
  }
});
caso('slug reservado é recusado (www, painel, api, admin, app, cadastro, login)', () => {
  for (const s of ['www', 'painel', 'api', 'admin', 'app', 'cadastro', 'login']) {
    assert.notEqual(erroSlug(s), null, `devia recusar "${s}"`);
  }
});

// ---------- sugestão de outro slug (slug em uso) ----------
caso('sugestão: sufixo crescente a partir de -2, até 10 tentativas (-2 a -11)', () => {
  const c = candidatosSlug('meunome');
  assert.deepEqual(c, ['meunome-2', 'meunome-3', 'meunome-4', 'meunome-5', 'meunome-6',
    'meunome-7', 'meunome-8', 'meunome-9', 'meunome-10', 'meunome-11']);
});
caso('sugestão: o limite de tentativas pode ser menor', () => {
  assert.deepEqual(candidatosSlug('meunome', 2), ['meunome-2', 'meunome-3']);
  assert.deepEqual(candidatosSlug('meunome', 0), []);
});
caso('sugestão: respeita o limite de 40 caracteres (corta o miolo, não o sufixo)', () => {
  const c = candidatosSlug('a'.repeat(40));
  assert.equal(c.length, 10);
  for (const s of c) assert.ok(s.length <= 40, `passou de 40: "${s}"`);
  assert.equal(c[0], 'a'.repeat(38) + '-2');
  assert.equal(c[9], 'a'.repeat(37) + '-11');
});
caso('sugestão: cada candidato passa na regra de caracteres e não é reservado', () => {
  for (const base of ['studio-ana', 'loja-bia-2', 'abc', 'a'.repeat(40), 'a'.repeat(36) + '-' + 'bcd']) {
    for (const s of candidatosSlug(base)) {
      assert.equal(erroSlug(s), null, `candidato inválido "${s}" para "${base}"`);
    }
  }
});
caso('sugestão: não deixa hífen sobrando na borda ao cortar', () => {
  // com -10 o corte (37 caracteres) cai logo no hífen: ele é tirado antes do sufixo
  const c = candidatosSlug('a'.repeat(36) + '-' + 'bcd');
  assert.equal(c[8], 'a'.repeat(36) + '-10');
  assert.equal(c[9], 'a'.repeat(36) + '-11');
  assert.equal(c[0], 'a'.repeat(36) + '-b-2');
});
caso('sugestão: slug já com sufixo ganha outro sufixo (não troca o número)', () => {
  assert.equal(candidatosSlug('meu-nome-2')[0], 'meu-nome-2-2');
});
caso('sugestão: base inválida (reservada, curta, com maiúscula) não gera nada', () => {
  for (const s of ['painel', 'ab', 'Meu', '', 'x y', null, 42]) {
    assert.deepEqual(candidatosSlug(s), [], `devia devolver lista vazia para ${JSON.stringify(s)}`);
  }
});

// ---------- campos obrigatórios ----------
caso('ficha completa e correta é aceita (WhatsApp vira 55 + DDD + número; e-mail e cor em minúsculas)', () => {
  const r = validarFicha(FICHA_OK);
  assert.equal(r.ok, true, JSON.stringify(r.erros));
  assert.equal(r.dados.whatsapp, '5511999999999');
  assert.equal(r.dados.cor_principal, '#7c3aed');
  assert.equal(r.dados.slug, 'studio-ana');
});
caso('ficha vazia recusa todos os campos obrigatórios', () => {
  const r = validarFicha({});
  assert.equal(r.ok, false);
  for (const c of ['transaction_id', 'nome_empresa', 'slug', 'whatsapp', 'endereco', 'cor_principal', 'email_admin', 'senha_admin']) {
    assert.ok(r.erros[c], `devia apontar o campo ${c}`);
  }
});
caso('cada campo errado é apontado sozinho', () => {
  const casos2 = {
    slug: { slug: 'painel' },
    whatsapp: { whatsapp: '119999' },
    email_admin: { email_admin: 'ana@' },
    senha_admin: { senha_admin: 'curta' },
    cor_principal: { cor_principal: 'roxo' },
    transaction_id: { transaction_id: 'x y' },
  };
  for (const [campo, mudanca] of Object.entries(casos2)) {
    const r = validarFicha({ ...FICHA_OK, ...mudanca });
    assert.equal(r.ok, false, `devia recusar ${campo}`);
    assert.deepEqual(Object.keys(r.erros), [campo]);
  }
});
caso('WhatsApp: aceita 10 e 11 dígitos e recusa DDD zero ou tamanho errado', () => {
  assert.equal(normalizarWhatsapp('1133334444'), '551133334444');
  assert.equal(normalizarWhatsapp('(11) 99999-9999'), '5511999999999');
  assert.equal(normalizarWhatsapp('5511999999999'), '5511999999999');
  assert.equal(normalizarWhatsapp('(01) 99999-9999'), null);
  assert.equal(normalizarWhatsapp('9999'), null);
});

// ---------- token do aviso da Hotmart ----------
caso('token: aceita o correto', () => {
  assert.equal(tokenValido('segredo-de-teste-42', 'segredo-de-teste-42'), true);
});
caso('token: recusa o errado (mesmo tamanho ou não)', () => {
  assert.equal(tokenValido('segredo-de-teste-43', 'segredo-de-teste-42'), false);
  assert.equal(tokenValido('curto', 'segredo-de-teste-42'), false);
});
caso('token: recusa quando a variável não existe (esperado vazio ou ausente)', () => {
  assert.equal(tokenValido('qualquer', undefined), false);
  assert.equal(tokenValido('qualquer', null), false);
  assert.equal(tokenValido('', ''), false);
  assert.equal(tokenValido(undefined, 'segredo-de-teste-42'), false);
});

// ---------- evento da Hotmart ----------
caso('compra só conta como aprovada com status APPROVED', () => {
  assert.equal(compraAprovada({ data: { purchase: { status: 'APPROVED', transaction: 'HP1' } } }), true);
  assert.equal(compraAprovada({ data: { purchase: { status: 'WAITING_PAYMENT' } } }), false);
  assert.equal(compraAprovada({ data: { purchase: { status: 'CANCELLED' } } }), false);
  assert.equal(compraAprovada({}), false);
});
caso('transaction_id é lido do evento e validado', () => {
  assert.equal(transactionDoEvento({ data: { purchase: { transaction: 'HP12345678901234' } } }), 'HP12345678901234');
  assert.equal(transactionDoEvento({ data: { purchase: { transaction: 'x y' } } }), null);
});

// ---------- idempotência ----------
// Armazém de faz de conta (só na memória): aplica a ação que decidirCriacao devolve,
// do mesmo jeito que criacao.ts faz no banco. Testa a decisão, não o banco.
function novoArmazem() {
  return { compras: new Map(), fichas: new Map(), empresas: [] };
}
function receberAviso(armazem, transactionId) {
  if (!armazem.compras.has(transactionId)) armazem.compras.set(transactionId, { status: 'aprovada' });
  const compra = armazem.compras.get(transactionId);
  const ficha = armazem.fichas.get(transactionId) ?? null;
  const slugLivre = !ficha || !armazem.empresas.some((e) => e.slug === ficha.slug);
  const acao = decidirCriacao({ compra, ficha, slugLivre });
  if (acao === 'criar') {
    armazem.empresas.push({ slug: ficha.slug, transaction_id: transactionId });
    compra.status = 'concluida';
  } else if (acao === 'aguardar_ficha') {
    compra.status = 'aguardando_ficha';
  } else if (acao === 'slug_em_uso') {
    compra.status = 'erro_slug';
  }
  return acao;
}
function receberFicha(armazem, ficha) {
  armazem.fichas.set(ficha.transaction_id, ficha);
  const compra = armazem.compras.get(ficha.transaction_id) ?? null;
  if (!compra) return 'aguardando_pagamento';
  const slugLivre = !armazem.empresas.some((e) => e.slug === ficha.slug);
  const acao = decidirCriacao({ compra, ficha, slugLivre });
  if (acao === 'criar') {
    armazem.empresas.push({ slug: ficha.slug, transaction_id: ficha.transaction_id });
    compra.status = 'concluida';
  }
  return acao;
}

caso('idempotência: o mesmo aviso duas vezes não cria duas empresas', () => {
  const a = novoArmazem();
  receberFicha(a, { transaction_id: 'HP1', slug: 'studio-ana' });
  assert.equal(receberAviso(a, 'HP1'), 'criar');
  assert.equal(receberAviso(a, 'HP1'), 'ignorar');
  assert.equal(a.empresas.length, 1);
});
caso('idempotência: ficha e depois aviso (ou o contrário) criam uma empresa só', () => {
  const a = novoArmazem();
  assert.equal(receberAviso(a, 'HP2'), 'aguardar_ficha');
  assert.equal(a.compras.get('HP2').status, 'aguardando_ficha');
  assert.equal(receberFicha(a, { transaction_id: 'HP2', slug: 'loja-bia' }), 'criar');
  assert.equal(receberFicha(a, { transaction_id: 'HP2', slug: 'loja-bia' }), 'ignorar');
  assert.equal(receberAviso(a, 'HP2'), 'ignorar');
  assert.equal(a.empresas.length, 1);
});
caso('ficha chega antes do pagamento: espera, sem criar empresa', () => {
  const a = novoArmazem();
  assert.equal(receberFicha(a, { transaction_id: 'HP3', slug: 'casa-cy' }), 'aguardando_pagamento');
  assert.equal(a.empresas.length, 0);
});
caso('slug já usado por outra empresa: não cria e marca o conflito', () => {
  const a = novoArmazem();
  a.empresas.push({ slug: 'studio-ana', transaction_id: 'HP0' });
  receberFicha(a, { transaction_id: 'HP4', slug: 'studio-ana' });
  assert.equal(receberAviso(a, 'HP4'), 'slug_em_uso');
  assert.equal(a.empresas.length, 1);
});

// ---------- execução ----------
let falhas = 0;
for (const { nome, fn } of casos) {
  try {
    fn();
    console.log(`PASSOU  ${nome}`);
  } catch (e) {
    falhas++;
    console.log(`FALHOU  ${nome}\n        ${e.message.split('\n').slice(0, 3).join('\n        ')}`);
  }
}
console.log(`\n${casos.length - falhas} de ${casos.length} casos passaram.`);
process.exit(falhas ? 1 : 0);
