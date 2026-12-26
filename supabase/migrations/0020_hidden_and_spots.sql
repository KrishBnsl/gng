-- Hidden chats, and sharing your spot with one person.
--
-- hidden_chats: which chats you've hidden, so they're hidden on your other devices and the website too. Only you
-- can read it. The code that opens them never leaves the phone.
--
-- dm_spots: "share my spot" in a DM. Until now an accepted DM showed both people's location, also when they share no
-- gang. From here on that takes a gang you're both in, or the switch in that DM. locations.dm_only is for people who
-- share with someone that way and with no gang: the gangs don't see it.
--
-- Safe to run more than once. No data is changed.

create table if not exists public.hidden_chats (
  user_id  uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  group_id uuid not null references public.groups (id) on delete cascade,
  primary key (user_id, group_id)
);
alter table public.hidden_chats enable row level security;
drop policy if exists "own hidden chats" on public.hidden_chats;
create policy "own hidden chats" on public.hidden_chats for all
  using (user_id = auth.uid()) with check (user_id = auth.uid() and public.is_member(group_id));
grant select, insert, delete on public.hidden_chats to authenticated;

create table if not exists public.dm_spots (
  group_id uuid not null references public.groups (id) on delete cascade,
  user_id  uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  primary key (group_id, user_id)
);
alter table public.dm_spots enable row level security;
drop policy if exists "both see who shares" on public.dm_spots;
create policy "both see who shares" on public.dm_spots for select using (public.is_member(group_id));
drop policy if exists "share your own spot" on public.dm_spots;
create policy "share your own spot" on public.dm_spots for insert with check (
  user_id = auth.uid() and public.is_member(group_id)
  and exists (select 1 from public.groups g where g.id = group_id and g.kind = 'dm' and g.dm_status = 'accepted'));
drop policy if exists "stop sharing your spot" on public.dm_spots;
create policy "stop sharing your spot" on public.dm_spots for delete using (user_id = auth.uid());
grant select, insert, delete on public.dm_spots to authenticated;

alter table public.locations add column if not exists dm_only boolean not null default false;

create or replace function public.group_presence(gid uuid)
returns table (
  user_id uuid, mode text, zone_name text, zone_emoji text,
  zone_lat double precision, zone_lng double precision,
  lat double precision, lng double precision, live_until timestamptz, updated_at timestamptz
)
language sql stable security definer set search_path = public as $$
  select l.user_id,
         case when l.mode = 'live' and l.live_until <= now() then 'zone' else l.mode end,
         z.name, z.emoji, z.lat, z.lng,
         case when l.mode = 'live' and l.live_until > now() then l.lat end,
         case when l.mode = 'live' and l.live_until > now() then l.lng end,
         case when l.mode = 'live' and l.live_until > now() then l.live_until end,
         l.updated_at
  from locations l
  join group_members m on m.user_id = l.user_id and m.group_id = gid
  join groups g on g.id = gid
  left join zones z on z.id = l.zone_id
  where public.is_member(gid) and l.mode <> 'off'
    and (l.user_id = auth.uid()
      or case when g.kind = 'dm' then
           g.dm_status = 'accepted' and (
             exists (select 1 from dm_spots s where s.group_id = gid and s.user_id = l.user_id)
             or (not l.dm_only and exists (
               select 1 from group_members a join group_members b on b.group_id = a.group_id
               join groups x on x.id = a.group_id and x.kind = 'gang'
               where a.user_id = auth.uid() and b.user_id = l.user_id)))
         else not l.dm_only end);
$$;
