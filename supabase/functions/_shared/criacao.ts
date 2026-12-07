// Criação da empresa e do administrador a partir da compra aprovada e da ficha.
// Usa o cliente com service_role (só dentro das Edge Functions; nunca no front).
// A decisão (criar, aguardar, ignorar) vem de decidirCriacao em validacao.ts.
import { decidirCriacao } from './validacao.ts';

// deno-lint-ignore no-explicit-any
type Db = any; // cliente do @supabase/supabase-js (service_role)

export type ResultadoCriacao =
  | 'criada'
  | 'aguardando_pagamento'
  | 'aguardando_ficha'
  | 'ja_concluida'
  | 'slug_em_uso'
  | 'erro';

export async function tentarCriarEmpresa(db: Db, transactionId: string): Promise<ResultadoCriacao> {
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
  return 'criada';
}
