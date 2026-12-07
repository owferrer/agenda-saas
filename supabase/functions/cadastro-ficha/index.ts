// Edge Function cadastro-ficha: recebe a ficha preenchida pela cliente (POST JSON).
// - Valida os campos (validarFicha). Slug reservado, em uso ou já pedido por outra ficha: erro claro (SLUG_EM_USO traz uma sugestão de outro slug).
// - Grava em fichas_pendentes ligada ao transaction_id. Uma ficha por compra.
// - Se a compra já foi aprovada pela Hotmart, cria a empresa na hora; senão responde
//   "aguardando_pagamento" e a criação acontece quando o aviso chegar (hotmart-webhook).
// Pública (sem login): o front chama com a URL de VITE_CADASTRO_URL. Usa service_role só no servidor.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { validarFicha, candidatosSlug } from '../_shared/validacao.ts';
import { tentarCriarEmpresa } from '../_shared/criacao.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type, apikey, authorization',
};
const json = (status: number, corpo: unknown) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

// Primeiro candidato (meunome-2, meunome-3, ...) livre em empresas e em fichas pendentes.
// Até 10 tentativas, numa consulta só por tabela. Se a consulta falhar ou nada estiver livre, devolve null
// (a resposta SLUG_EM_USO continua valendo, só sem sugestão).
async function sugerirSlugLivre(db: any, base: string): Promise<string | null> {
  const candidatos = candidatosSlug(base);
  if (candidatos.length === 0) return null;
  const { data: empresas, error: eEmpresas } = await db.from('empresas').select('slug').in('slug', candidatos);
  const { data: fichas, error: eFichas } = await db.from('fichas_pendentes')
    .select('slug').in('slug', candidatos).eq('status', 'pendente');
  if (eEmpresas || eFichas) return null;
  const ocupados = new Set([...(empresas ?? []), ...(fichas ?? [])].map((r: { slug: string }) => r.slug));
  return candidatos.find((c) => !ocupados.has(c)) ?? null;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return json(405, { erro: 'METODO_NAO_PERMITIDO' });

  let corpo: unknown;
  try {
    corpo = await req.json();
  } catch {
    return json(400, { erro: 'CORPO_INVALIDO', mensagem: 'Não foi possível ler a ficha.' });
  }

  const valida = validarFicha(corpo);
  if (!valida.ok) return json(422, { erro: 'CAMPOS_INVALIDOS', erros: valida.erros });
  const f = valida.dados;

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });

  // slug já usado por empresa ou por outra ficha pendente
  const { data: empresaComSlug, error: eEmpresa } = await db.from('empresas').select('id').eq('slug', f.slug).maybeSingle();
  if (eEmpresa) return json(500, { erro: 'FALHA_INTERNA', mensagem: 'Não foi possível concluir agora. Tente de novo.' });
  const { data: fichaComSlug, error: eSlugFicha } = await db.from('fichas_pendentes')
    .select('id').eq('slug', f.slug).eq('status', 'pendente').maybeSingle();
  if (eSlugFicha) return json(500, { erro: 'FALHA_INTERNA', mensagem: 'Não foi possível concluir agora. Tente de novo.' });
  if (empresaComSlug || fichaComSlug) {
    const sugestao = await sugerirSlugLivre(db, f.slug);
    return json(409, { erro: 'SLUG_EM_USO', mensagem: 'Este endereço já está em uso. Escolha outro.', sugestao });
  }

  // uma ficha por compra
  const { data: fichaDaCompra, error: eFichaDaCompra } = await db.from('fichas_pendentes')
    .select('id').eq('transaction_id', f.transaction_id).maybeSingle();
  if (eFichaDaCompra) return json(500, { erro: 'FALHA_INTERNA', mensagem: 'Não foi possível concluir agora. Tente de novo.' });
  if (fichaDaCompra) {
    return json(409, { erro: 'FICHA_JA_ENVIADA', mensagem: 'Esta compra já tem uma ficha preenchida. Se precisar corrigir, fale com o suporte.' });
  }

  const { error: eGravar } = await db.from('fichas_pendentes').insert({
    transaction_id: f.transaction_id,
    nome_empresa: f.nome_empresa,
    slug: f.slug,
    whatsapp: f.whatsapp,
    endereco: f.endereco,
    cor_principal: f.cor_principal,
    email_admin: f.email_admin,
    senha_admin: f.senha_admin, // some do banco assim que a empresa for criada (criacao.ts)
    status: 'pendente',
  });
  if (eGravar) {
    if (eGravar.code === '23505') return json(409, { erro: 'FICHA_JA_ENVIADA', mensagem: 'Esta compra já tem uma ficha preenchida.' });
    return json(500, { erro: 'FALHA_INTERNA', mensagem: 'Não foi possível salvar a ficha. Tente de novo.' });
  }

  const resultado = await tentarCriarEmpresa(db, f.transaction_id);
  switch (resultado) {
    case 'criada':
      return json(201, { status: 'empresa_criada', slug: f.slug });
    case 'slug_em_uso':
      return json(409, { erro: 'SLUG_EM_USO', mensagem: 'Este endereço já está em uso. Escolha outro.' });
    case 'erro':
      return json(500, { erro: 'FALHA_INTERNA', mensagem: 'Não foi possível criar a empresa agora. Tente de novo em instantes.' });
    default:
      return json(202, { status: 'aguardando_pagamento', mensagem: 'Aguardando confirmação do pagamento' });
  }
});
