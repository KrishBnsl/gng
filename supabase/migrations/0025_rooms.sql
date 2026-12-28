-- gng 0025: rooms, for browsing together.
-- Run after 0024. Safe to run more than once.
--
-- People in a chat open the same sites, each in their own browser, and gng keeps them in step: the page, the video,
-- pointers and scrolling. Nothing about it is stored. It passes over two private Realtime channels per chat:
-- "room:<group id>" says who's in the room, and "room:<group id>:live" carries what they do, encrypted like the chat.

-- The same people who can call each other there: members, but not in a request that isn't accepted, after a block,
-- or in a channel where only admins write.
create or replace function public.can_use_room(topic text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from groups g join group_members m on m.group_id = g.id and m.user_id = auth.uid()
    where topic in ('room:' || g.id, 'room:' || g.id || ':live')
      and g.id::text = split_part(topic, ':', 2)
      and (g.kind <> 'channel' or m.role = 'admin' or g.message_permission = 'everyone')
      and (g.kind <> 'dm' or (g.dm_status = 'accepted' and not public.dm_is_blocked(g.id))));
$$;

drop policy if exists "members follow the room" on realtime.messages;
create policy "members follow the room" on realtime.messages for select to authenticated using (
  realtime.topic() like 'room:%' and public.can_use_room(realtime.topic()));
drop policy if exists "members act in the room" on realtime.messages;
create policy "members act in the room" on realtime.messages for insert to authenticated with check (
  realtime.topic() like 'room:%' and public.can_use_room(realtime.topic()));

-- In milliseconds. Computers' own clocks can be seconds apart, which would put a video seconds apart too.
create or replace function public.server_time() returns double precision
language sql volatile set search_path = public as $$
  select extract(epoch from clock_timestamp())::double precision * 1000;
$$;
