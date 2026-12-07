-- =====================================================================
-- 009_envio_email.sql — registro do e-mail de boas-vindas
--
-- NÃO APLICADO. Rode só em projeto Supabase de TESTE, depois da 008_cadastro_hotmart.sql
-- (ver supabase/saas/LEIA-ME.md, seção "Envio de boas-vindas").
-- Pode rodar de novo: IF NOT EXISTS.
--
-- O que faz:
--   1. Coluna email_boas_vindas_enviado_em (nula) em public.compras_hotmart: quando o e-mail de
--      boas-vindas foi enviado. Null = não enviado (Resend não configurado ou falha: ver o log da função).
--      A Edge Function só envia se ela ainda for null (no máximo um e-mail por compra/empresa).
--
-- O que NÃO faz: não muda RLS nem permissões (a tabela continua só para service_role, como na 008).
-- Sem esta migração as funções continuam funcionando: o e-mail é enviado e o log avisa que falta a 009.
-- =====================================================================
begin;

do $$
begin
  if to_regclass('public.compras_hotmart') is null then
    raise exception 'Falta a tabela public.compras_hotmart: aplique 008_cadastro_hotmart.sql antes da 009.';
  end if;
end $$;

alter table public.compras_hotmart add column if not exists email_boas_vindas_enviado_em timestamptz null;

comment on column public.compras_hotmart.email_boas_vindas_enviado_em is
  'Quando o e-mail de boas-vindas foi enviado (Resend). Null = não enviado.';

commit;

notify pgrst, 'reload schema';

-- ---------- Conferência (opcional; não altera nada) ----------------------------------
-- Empresas criadas sem e-mail de boas-vindas (para reenviar à mão):
-- select transaction_id, empresa_id, recebido_em from public.compras_hotmart
--  where status = 'concluida' and email_boas_vindas_enviado_em is null;
