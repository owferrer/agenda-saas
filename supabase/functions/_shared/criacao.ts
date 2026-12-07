// Criação da empresa e do administrador a partir da compra aprovada e da ficha.
// Usa o cliente com service_role (só dentro das Edge Functions; nunca no front).
// A decisão (criar, aguardar, ignorar) vem de decidirCriacao em validacao.ts.
// Depois de criar, envia o e-mail de boas-vindas (enviarEmail.ts). O envio nunca desfaz a criação.
import { decidirCriacao } from './validacao.ts';
import { enviarBoasVindas } from './enviarEmail.ts';
import type { DependenciasEnvio } from './enviarEmail.ts';
import type { DadosBoasVindas } from './email.ts';

// deno-lint-ignore no-explicit-any
type Db = any; // cliente do @supabase/supabase-js (service_role)

// Nas Edge Functions fica vazio (ambiente e fetch de verdade). Os testes passam fetch, ambiente e log falsos.
export type DependenciasCriacao = DependenciasEnvio & { log?: (mensagem: string) => void };

export type ResultadoCriacao =
  | 'criada'
  | 'aguardando_pagamento'
  | 'aguardando_ficha'
  | 'ja_concluida'
  | 'slug_em_uso'
  | 'erro';

export async function tentarCriarEmpresa(
  db: Db,
  transactionId: string,
  deps: DependenciasCriacao = {},
): Promise<ResultadoCriacao> {
  const { data: compra, error: eCompra } = await db
    .from('compras_hotmart').select('transaction_id, status').eq('transaction_id', transactionId).maybeSingle();
  if (eCompra) return 'erro';

  const { data: ficha, error: eFicha } = await db
    .from('fichas_pendentes').select('*').eq('transaction_id', transactionId).eq('status', 'pendente').maybeSingle();
  if (eFicha) return 'erro';

  let slugLivre = true;
  if (ficha) {
    const { data: existente, error: eSlug } = await db.from('empresas').select('id').eq('slug', ficha.slug).maybeSingle();
    if (eSlug) return 'erro';
    slugLivre = !existente;
  }

  const acao = decidirCriacao({ compra, ficha, slugLivre });

  if (acao === 'aguardar_pagamento') return 'aguardando_pagamento';
  if (acao === 'ignorar') return 'ja_concluida';
  if (acao === 'aguardar_ficha') {
    await db.from('compras_hotmart').update({ status: 'aguardando_ficha' }).eq('transaction_id', transactionId);
    return 'aguardando_ficha';
  }
  if (acao === 'slug_em_uso') {
    await db.from('compras_hotmart').update({ status: 'erro_slug' }).eq('transaction_id', transactionId);
    return 'slug_em_uso';
  }

  // acao === 'criar'. Ordem: usuário, empresa, vínculo. Se uma etapa falha, desfaz as anteriores,
  // para a Hotmart poder reenviar o aviso sem deixar empresa ou usuário pela metade.
  const marcarErro = async () => {
    await db.from('compras_hotmart').update({ status: 'erro_criacao' }).eq('transaction_id', transactionId);
  };

  const { data: usuario, error: eUsuario } = await db.auth.admin.createUser({
    email: ficha.email_admin,
    password: ficha.senha_admin,
    email_confirm: true,
  });
  if (eUsuario || !usuario?.user) {
    await marcarErro();
    return 'erro';
  }
  const userId = usuario.user.id;

  const { data: empresa, error: eEmpresa } = await db.from('empresas').insert({
    slug: ficha.slug,
    nome: ficha.nome_empresa,
    whatsapp: ficha.whatsapp,
    endereco: ficha.endereco,
    cor_principal: ficha.cor_principal,
  }).select('id').single();
  if (eEmpresa || !empresa) {
    await db.auth.admin.deleteUser(userId);
    await marcarErro();
    return eEmpresa?.code === '23505' ? 'slug_em_uso' : 'erro';
  }

  const { error: eVinculo } = await db.from('empresa_admins').insert({ empresa_id: empresa.id, user_id: userId });
  if (eVinculo) {
    await db.from('empresas').delete().eq('id', empresa.id);
    await db.auth.admin.deleteUser(userId);
    await marcarErro();
    return 'erro';
  }

  await db.from('compras_hotmart').update({ status: 'concluida', empresa_id: empresa.id }).eq('transaction_id', transactionId);
  // a senha sai do banco assim que a conta existe (ela fica só no Supabase Auth)
  await db.from('fichas_pendentes').update({ status: 'usada', senha_admin: null }).eq('transaction_id', transactionId);

  // Boas-vindas: só aqui, logo depois de criar. Aviso repetido da Hotmart cai em 'ja_concluida' antes
  // de chegar a este ponto, então não reenvia. Só nome, slug e e-mail vão para o envio (a senha não).
  await enviarBoasVindasUmaVez(
    db,
    transactionId,
    { nomeEmpresa: ficha.nome_empresa, slug: ficha.slug, email: ficha.email_admin },
    deps,
  );
  return 'criada';
}

// Envia o e-mail de boas-vindas no máximo uma vez por compra (uma compra = uma empresa). Nunca lança erro.
// Com a 009 aplicada, reserva o envio na linha da compra (email_boas_vindas_enviado_em, só se ainda for
// null: condição atômica no banco); se o envio falhar, a reserva é desfeita (null = não enviado).
// Sem a 009, envia mesmo assim e avisa no log (a criação só passa por aqui uma vez).
// compras_hotmart não tem campo de observação: falhas vão só para o log (sem chave nem senha).
export async function enviarBoasVindasUmaVez(
  db: Db,
  transactionId: string,
  dados: DadosBoasVindas,
  deps: DependenciasCriacao = {},
): Promise<void> {
  const log = deps.log ?? ((mensagem: string) => console.error(mensagem));
  try {
    const { data: reservada, error: eReserva } = await db.from('compras_hotmart')
      .update({ email_boas_vindas_enviado_em: new Date().toISOString() })
      .eq('transaction_id', transactionId)
      .is('email_boas_vindas_enviado_em', null)
      .select('transaction_id');
    if (eReserva) {
      log(`[boas-vindas] compra ${transactionId}: sem registro do envio (aplique 009_envio_email.sql): ${eReserva.message ?? eReserva.code}`);
    } else if (!reservada || reservada.length === 0) {
      return; // já enviado para esta compra: não reenvia
    }

    const r = await enviarBoasVindas(dados, deps);
    if (r.ok) return;
    log(`[boas-vindas] compra ${transactionId}: e-mail não enviado (${r.erro}: ${r.detalhe})`);
    if (!eReserva) {
      await db.from('compras_hotmart').update({ email_boas_vindas_enviado_em: null }).eq('transaction_id', transactionId);
    }
  } catch (e) {
    log(`[boas-vindas] compra ${transactionId}: erro inesperado no envio (${e instanceof Error ? e.message : String(e)})`);
  }
}
