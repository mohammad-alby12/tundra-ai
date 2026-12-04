create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  avatar_url text,
  created_at timestamptz not null default now()
);

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,
  title text not null default 'New conversation',
  model text not null default 'verno',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  role text not null check (role in ('user','assistant','system')),
  content text not null,
  model text,
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
alter table public.conversations enable row level security;
alter table public.messages enable row level security;

create policy "profile owner read" on public.profiles for select using (auth.uid() = id);
create policy "profile owner insert" on public.profiles for insert with check (auth.uid() = id);
create policy "profile owner update" on public.profiles for update using (auth.uid() = id);

create policy "conversation owner all" on public.conversations
for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "messages via owned conversation" on public.messages
for all using (
  exists (select 1 from public.conversations c where c.id = conversation_id and c.user_id = auth.uid())
)
with check (
  exists (select 1 from public.conversations c where c.id = conversation_id and c.user_id = auth.uid())
);

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles(id, display_name, avatar_url)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name'),
          new.raw_user_meta_data->>'avatar_url')
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
for each row execute procedure public.handle_new_user();

insert into storage.buckets (id, name, public, file_size_limit)
values ('tundra-files', 'tundra-files', false, 52428800)
on conflict (id) do nothing;

create policy "user upload own folder" on storage.objects for insert to authenticated
with check (bucket_id = 'tundra-files' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "user read own folder" on storage.objects for select to authenticated
using (bucket_id = 'tundra-files' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "user delete own folder" on storage.objects for delete to authenticated
using (bucket_id = 'tundra-files' and (storage.foldername(name))[1] = auth.uid()::text);
