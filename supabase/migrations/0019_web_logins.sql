-- gng 0019: logging in to a browser by scanning its QR code, without a password.
-- Run after 0018. Safe to run more than once. The phone also needs the web-login function.
--
-- Like web_links (0015), but the browser isn't logged in yet, so it can't be asked who it is. The phone leaves its key
-- and a one-time login token here, encrypted so that only the browser showing the code can open them. The browser
-- picks them up by the code's id, once, within 10 minutes.

create table if not exists public.web_logins (
  id         text primary key check (id ~ '^[0-9a-f]{16}$'), -- first 16 hex chars of sha256(the browser's public key)
  user_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  sealed     text not null check (char_length(sealed) <= 4000),
  created_at timestamptz not null default now()
);
alter table public.web_logins enable row level security;

-- Leaving one is all anyone can do here directly: nobody can list or read them.
drop policy if exists "leave a login" on public.web_logins;
create policy "leave a login" on public.web_logins for insert with check (user_id = auth.uid());

create or replace function public.clear_old_web_logins() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.created_at := now(); -- the server's time, whatever the phone sent
  delete from web_logins where created_at < now() - interval '10 minutes';
  return new;
end;
$$;
drop trigger if exists web_logins_clear on public.web_logins;
create trigger web_logins_clear before insert on public.web_logins
  for each row execute function public.clear_old_web_logins();

-- What a phone left for the browser showing this code, or null. It's gone afterwards.
create or replace function public.take_web_login(p_id text) returns text
language sql security definer set search_path = public as $$
  delete from web_logins where id = p_id and created_at > now() - interval '10 minutes' returning sealed;
$$;
revoke all on function public.take_web_login(text) from public;
grant execute on function public.take_web_login(text) to anon, authenticated;
