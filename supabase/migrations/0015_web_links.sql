-- gng 0015: using gng in a browser.
-- Run after 0014. Safe to run more than once.
--
-- Each account has one encryption key, made by its phone. To read chats in a browser too, the phone
-- hands that key over: the browser shows a QR code with a throwaway public key, the phone scans it
-- and leaves its own key here, encrypted so that only that browser can open it. The browser picks it
-- up and deletes the row within seconds; anything left behind is cleared after 10 minutes.
-- The server never sees the key itself.

create table if not exists public.web_links (
  user_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  id         text not null check (id ~ '^[0-9a-f]{16}$'), -- first 16 hex chars of sha256(the browser's public key)
  sealed     text not null check (char_length(sealed) <= 4000),
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);
alter table public.web_links enable row level security;

-- Only ever between your own devices.
drop policy if exists "leave a link" on public.web_links;
create policy "leave a link" on public.web_links for insert with check (user_id = auth.uid());
drop policy if exists "pick up a link" on public.web_links;
create policy "pick up a link" on public.web_links for select
  using (user_id = auth.uid() and created_at > now() - interval '10 minutes');
drop policy if exists "clear a link" on public.web_links;
create policy "clear a link" on public.web_links for delete using (user_id = auth.uid());

create or replace function public.clear_old_web_links() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- The time is the server's, whatever the phone sent.
  new.created_at := now();
  delete from web_links where created_at < now() - interval '10 minutes';
  return new;
end;
$$;
drop trigger if exists web_links_clear on public.web_links;
create trigger web_links_clear before insert on public.web_links
  for each row execute function public.clear_old_web_links();
