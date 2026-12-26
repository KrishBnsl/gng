-- gng 0016: your stickers on every device.
-- Run after 0015. Safe to run more than once.
--
-- The stickers you make or save follow your account, between your phone and any linked browser. They're
-- encrypted with a key only your own devices can open, and named by a keyed hash, so the server can't
-- see them or tell that two people have the same one.

-- One key per account, wrapped for the account's current encryption key (user_keys).
create table if not exists public.sticker_keys (
  user_id     uuid primary key default auth.uid() references public.profiles (id) on delete cascade,
  key_id      text not null,
  wrapped_key text not null check (char_length(wrapped_key) <= 1000)
);
alter table public.sticker_keys enable row level security;
drop policy if exists "read own sticker key" on public.sticker_keys;
create policy "read own sticker key" on public.sticker_keys for select using (user_id = auth.uid());
drop policy if exists "first sticker key" on public.sticker_keys;
create policy "first sticker key" on public.sticker_keys for insert with check (user_id = auth.uid());

-- Removed ones stay as a row with deleted_at, so your other devices remove them too.
create table if not exists public.stickers (
  user_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  id         text not null check (id ~ '^[0-9a-f]{32}$'),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (user_id, id)
);
alter table public.stickers enable row level security;
drop policy if exists "own stickers" on public.stickers;
create policy "own stickers" on public.stickers for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create or replace function public.stamp_sticker() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- The server's clock, whatever the device's says.
  new.updated_at := now();
  if new.deleted_at is not null then
    new.deleted_at := now();
  elsif (select count(*) from stickers where user_id = new.user_id and deleted_at is null and id <> new.id) >= 500 then
    raise exception 'You can sync up to 500 stickers';
  end if;
  return new;
end;
$$;
drop trigger if exists stickers_stamp on public.stickers;
create trigger stickers_stamp before insert or update on public.stickers for each row execute function public.stamp_sticker();

-- A new phone has a new encryption key and can't open the old sticker key, so it starts a new one. What was
-- there can't be read any more and goes; a device that still has its stickers uploads them again.
-- False if another device got there first: read the key again.
create or replace function public.replace_sticker_key(p_old_key_id text, p_key_id text, p_wrapped_key text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from user_keys where user_id = auth.uid() and key_id = p_key_id) then
    raise exception 'not the account''s current key';
  end if;
  update sticker_keys set key_id = p_key_id, wrapped_key = p_wrapped_key
  where user_id = auth.uid() and key_id = p_old_key_id and key_id <> p_key_id;
  if not found then return false; end if;
  delete from stickers where user_id = auth.uid();
  return true;
end;
$$;
revoke execute on function public.replace_sticker_key(text, text, text) from anon;

insert into storage.buckets (id, name, public, file_size_limit)
values ('stickers', 'stickers', false, 1600000)
on conflict (id) do nothing;

-- Files live at <user id>/<sticker id>.
drop policy if exists "read own stickers" on storage.objects;
create policy "read own stickers" on storage.objects for select
  using (bucket_id = 'stickers' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "upload own stickers" on storage.objects;
create policy "upload own stickers" on storage.objects for insert
  with check (bucket_id = 'stickers' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "replace own stickers" on storage.objects;
create policy "replace own stickers" on storage.objects for update
  using (bucket_id = 'stickers' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "delete own stickers" on storage.objects;
create policy "delete own stickers" on storage.objects for delete
  using (bucket_id = 'stickers' and (storage.foldername(name))[1] = auth.uid()::text);
