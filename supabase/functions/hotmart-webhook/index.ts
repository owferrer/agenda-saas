// Edge Function hotmart-webhook: recebe o aviso de compra da Hotmart (POST).
// - Token: header x-hotmart-hottok (ou campo hottok do corpo), comparado com o segredo HOTMART_HOTTOK.
//   Sem o segredo configurado, responde 500 e não processa nada.
// - Só cria empresa se a compra estiver APPROVED. Compra aprovada sem ficha: marca aguardando_ficha.
// - Idempotente: compra já concluída responde 200 sem criar de novo.
// Nenhum valor real aqui: tudo vem do ambiente da função.
import { createClient } from 'npm:@supabase/supabase-js@2';
import {
  CABECALHO_HOTTOK,
  compraAprovada,
  emailDoComprador,
  tokenValido,
  transactionDoEvento,
} from '../_shared/validacao.ts';
import { tentarCriarEmpresa } from '../_shared/criacao.ts';

const responder = (status: number, mensagem: string) => new Response(mensagem, { status });

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return responder(405, 'Método não permitido');

  const esperado = Deno.env.get('HOTMART_HOTTOK');
  if (!esperado) return responder(500, 'Configuração ausente');

  let evento: any;
  try {
    evento = await req.json();
  } catch {
    return responder(400, 'Corpo inválido');
  }

  const recebido = req.headers.get(CABECALHO_HOTTOK) ?? (typeof evento?.hottok === 'string' ? evento.hottok : null);
  if (!tokenValido(recebido, esperado)) return responder(401, 'Token inválido');

  // Outros eventos (cancelamento, reembolso, boleto, etc.) são ignorados com 200.
  if (!compraAprovada(evento)) return responder(200, 'Evento ignorado');

  const transactionId = transactionDoEvento(evento);
  if (!transactionId) return responder(400, 'Transação ausente');

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });

  // Grava a compra sem sobrescrever uma já concluída.
  const payload = evento;
  const email = emailDoComprador(evento);
  const { error: eInsert } = await db.from('compras_hotmart').upsert(
    { transaction_id: transactionId, status: 'aprovada', email_comprador: email, payload },
    { onConflict: 'transaction_id', ignoreDuplicates: true },
  );
  if (eInsert) return responder(500, 'Falha ao gravar a compra');
  const { error: eUpdate } = await db.from('compras_hotmart')
    .update({ email_comprador: email, payload })
    .eq('transaction_id', transactionId)
    .neq('status', 'concluida');
  if (eUpdate) return responder(500, 'Falha ao atualizar a compra');

  const resultado = await tentarCriarEmpresa(db, transactionId);
  switch (resultado) {
    case 'criada':
      return responder(200, 'Empresa criada');
    case 'ja_concluida':
      return responder(200, 'Já processado');
    case 'aguardando_ficha':
      return responder(200, 'Aguardando ficha');
    case 'aguardando_pagamento':
      return responder(200, 'Aguardando pagamento');
    case 'slug_em_uso':
      // 200: o problema é do endereço escolhido; a Hotmart não deve reenviar. Fica em erro_slug.
      return responder(200, 'Endereço já em uso');
    default:
      // 500: a Hotmart reenvia o aviso depois (a criação é refeita do zero).
      return responder(500, 'Falha ao criar a empresa');
  }
});
