-- Migração 09: receita efetiva. Valor cobrado de cada atendimento (preenchido pela administradora depois do atendimento).
-- Rode no SQL Editor depois das outras migrações. Pode rodar de novo sem problema.

alter table appointments add column if not exists final_price numeric(10,2) check (final_price is null or final_price >= 0);
