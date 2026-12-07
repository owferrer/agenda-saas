-- migration-19: permissões do sender (service_role)
-- Aplicar depois da migration-18.
-- Concede ao service_role o que o sender precisa: ler e atualizar a fila
-- message_outbox, ler clients e executar enqueue_automations().
-- Nada é concedido para anon nem authenticated.

GRANT SELECT, UPDATE ON public.message_outbox TO service_role;
GRANT SELECT ON public.clients TO service_role;
GRANT EXECUTE ON FUNCTION public.enqueue_automations() TO service_role;
