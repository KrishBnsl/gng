-- A message request shows nobody's location or classes until it's accepted.
--
-- A pending request already has both people as members (that's how the request itself gets through), so
-- rules that only asked "do you share a conversation?" let someone you never answered read where you are
-- (while you were sharing it live), your timetable and your lunch log. Gangs and accepted DMs work as before.
--
-- Safe to run more than once. No data is changed.

drop policy if exists "read own and group-mates classes" on public.timetable_slots;
create policy "read own and group-mates classes" on public.timetable_slots for select
  using (user_id = auth.uid() or public.shares_group_accepted(user_id));

drop policy if exists "read own and group-mates lunch" on public.lunch_logs;
create policy "read own and group-mates lunch" on public.lunch_logs for select
  using (user_id = auth.uid() or public.shares_group_accepted(user_id));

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
  join groups g on g.id = gid and not (g.kind = 'dm' and g.dm_status = 'pending')
  left join zones z on z.id = l.zone_id
  where public.is_member(gid) and l.mode <> 'off';
$$;
