-- MODELMADPESET-GH: ספריית קבצי הדפסה. קריאה פתוחה, כתיבה רק דרך פונקציית Edge madpeset-api. מחיקה רכה.
create table if not exists public.madpeset_folders (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  sort int not null default 0,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);
comment on table public.madpeset_folders is 'MODELMADPESET-GH: library folders for 3D print files. Public read, writes via madpeset-api edge function only. Soft delete.';

create table if not exists public.madpeset_files (
  id uuid primary key default gen_random_uuid(),
  folder_id uuid references public.madpeset_folders(id),
  name text not null check (char_length(name) between 1 and 160),
  path text not null unique,
  format text not null check (format in ('stl','3mf','obj','ply')),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 104857600),
  status text not null default 'pending' check (status in ('pending','ready')),
  meta jsonb not null default '{}'::jsonb,
  note text,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);
comment on table public.madpeset_files is 'MODELMADPESET-GH: 3D print files (bucket madpeset-files). Public read of ready rows, writes via madpeset-api only. Soft delete.';
create index if not exists madpeset_files_folder on public.madpeset_files(folder_id) where deleted_at is null;

alter table public.madpeset_folders enable row level security;
alter table public.madpeset_files enable row level security;
drop policy if exists madpeset_folders_read on public.madpeset_folders;
create policy madpeset_folders_read on public.madpeset_folders for select to anon, authenticated using (deleted_at is null);
drop policy if exists madpeset_files_read on public.madpeset_files;
create policy madpeset_files_read on public.madpeset_files for select to anon, authenticated using (deleted_at is null and status = 'ready');

insert into storage.buckets (id, name, public, file_size_limit)
values ('madpeset-files', 'madpeset-files', true, 104857600)
on conflict (id) do update set public = true, file_size_limit = 104857600;

insert into public.madpeset_folders (name, sort)
select 'ארץ ישראל', 0 where not exists (select 1 from public.madpeset_folders where name = 'ארץ ישראל' and deleted_at is null);
insert into public.madpeset_folders (name, sort)
select 'כללי', 1 where not exists (select 1 from public.madpeset_folders where name = 'כללי' and deleted_at is null);
