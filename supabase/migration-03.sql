-- Migração 03: complementos do agendamento (itens a mais ou a menos decididos na hora)
-- extras = lista de { "name": "Decoração", "price": 10 }; o total = price_min + soma dos extras
alter table appointments add column extras jsonb not null default '[]'::jsonb;
alter table appointments add constraint extras_is_array check (jsonb_typeof(extras) = 'array');
