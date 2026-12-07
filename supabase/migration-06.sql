-- Migração 06: galeria de trabalhos (aba Instagram). A administradora sobe fotos; as clientes só leem.
-- Rode no SQL Editor depois das outras migrações.

-- Fotos ficam num bucket público (leitura livre por URL), só a administradora grava/apaga
insert into storage.buckets (id, name, public) values ('galeria', 'galeria', true) on conflict (id) do nothing;

create policy galeria_admin_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'galeria' and is_admin());
create policy galeria_admin_delete on storage.objects for delete to authenticated
  using (bucket_id = 'galeria' and is_admin());

-- Lista de fotos (o caminho do arquivo no bucket)
create table gallery_photos (
  id         uuid primary key default gen_random_uuid(),
  path       text not null,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
alter table gallery_photos enable row level security;
create policy gallery_public_read on gallery_photos for select to anon, authenticated using (true);
create policy gallery_admin_write on gallery_photos for all to authenticated using (is_admin()) with check (is_admin());
