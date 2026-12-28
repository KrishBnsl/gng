-- gng 0022: removing someone from a gang, and blocking someone.
-- Run after 0021 (or after 0020: it doesn't need 0021). Safe to run more than once. No data is changed.
--
-- Removing: any admin can remove anyone else, other admins too. The invite code stays the same, but it doesn't let a
-- removed person straight back in: after 24 hours they can ask, and an admin has to say yes.
--
-- Blocking: you two can't message or call each other in a DM. In gangs you're both in, nothing changes. Nobody is told
-- that they're blocked; their message just isn't sent.

------------------------------------------------------------------------------
-- Removed from a gang
------------------------------------------------------------------------------

create table if not exists public.group_removals (
  group_id   uuid not null references public.groups (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  removed_at timestamptz not null default now(),
  asked_at   timestamptz, -- they'd like to come back
  primary key (group_id, user_id)
);
alter table public.group_removals enable row level security;
-- Written only by the functions below. The person sees their own (that's also how their phone hears about it), and the
-- admins see who's asking.
drop policy if exists "see your own removals" on public.group_removals;
create policy "see your own removals" on public.group_removals for select
  using (user_id = auth.uid() or public.is_group_admin(group_id));

create or replace function public.remove_member(p_group uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  who text;
  gone text;
begin
  if (select kind from groups where id = p_group) is distinct from 'gang' then raise exception 'You can only remove people from a gang'; end if;
  if not public.is_group_admin(p_group) then raise exception 'Only admins can remove people'; end if;
  if p_user = auth.uid() then raise exception 'To go yourself, leave the gang'; end if;
  -- Leaves the gang's channels too (0017).
  delete from group_members where group_id = p_group and user_id = p_user;
  if not found then return; end if; -- another admin was faster
  delete from bored where group_id = p_group and user_id = p_user;
  insert into group_removals (group_id, user_id) values (p_group, p_user)
  on conflict (group_id, user_id) do update set removed_at = now(), asked_at = null;
  select display_name into who from profiles where id = auth.uid();
  select display_name into gone from profiles where id = p_user;
  insert into messages (group_id, user_id, body, kind)
  values (p_group, auth.uid(), coalesce(who, 'Someone') || ' removed ' || coalesce(gone, 'someone'), 'system');
end;
$$;

-- As in 0005, except for someone who was removed: they have to ask.
create or replace function public.join_group(p_code text)
returns public.groups
language plpgsql security definer set search_path = public as $$
declare
  g public.groups;
  who text;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select * into g from groups where invite_code = upper(trim(p_code)) and kind = 'gang';
  if g.id is null then raise exception 'no group with that code'; end if;
  if exists (select 1 from group_removals where group_id = g.id and user_id = auth.uid()) then
    raise exception 'You were removed from this gang. An admin has to let you back in.';
  end if;
  insert into group_members (group_id, user_id) values (g.id, auth.uid())
  on conflict do nothing;
  if found then
    select display_name into who from profiles where id = auth.uid();
    insert into messages (group_id, user_id, body, kind)
    values (g.id, null, coalesce(who, 'Someone') || ' joined the gang', 'system');
  end if;
  return g;
end;
$$;

-- Asks to come back, a day after being removed (or after the last no). The gang's chat says so once.
create or replace function public.ask_to_rejoin(p_code text) returns void
language plpgsql security definer set search_path = public as $$
declare
  r public.group_removals;
  who text;
begin
  select x.* into r from group_removals x join groups g on g.id = x.group_id
  where g.invite_code = upper(trim(p_code)) and g.kind = 'gang' and x.user_id = auth.uid() for update of x;
  if r.group_id is null then raise exception 'You can just join this gang'; end if;
  if r.removed_at > now() - interval '24 hours' then raise exception 'You can''t ask yet. Try again later.'; end if;
  if r.asked_at is not null then return; end if;
  update group_removals set asked_at = now() where group_id = r.group_id and user_id = r.user_id;
  select display_name into who from profiles where id = auth.uid();
  insert into messages (group_id, user_id, body, kind)
  values (r.group_id, null, coalesce(who, 'Someone') || ' wants to come back. Admins can answer in the gang''s settings.', 'system');
end;
$$;

-- Who's asking, for admins. Their name comes along, because they share no gang with you any more.
create or replace function public.rejoin_requests(p_group uuid)
returns table (user_id uuid, display_name text, username text, avatar_url text, asked_at timestamptz)
language sql stable security definer set search_path = public as $$
  select p.id, p.display_name, p.username, p.avatar_url, r.asked_at
  from group_removals r join profiles p on p.id = r.user_id
  where r.group_id = p_group and r.asked_at is not null and public.is_group_admin(p_group)
  order by r.asked_at;
$$;

-- No means they can ask again a day later.
create or replace function public.answer_rejoin(p_group uuid, p_user uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  who text;
  back text;
begin
  if not public.is_group_admin(p_group) then raise exception 'Only admins can do that'; end if;
  perform 1 from group_removals where group_id = p_group and user_id = p_user and asked_at is not null for update;
  if not found then return; end if; -- another admin was faster
  if not p_accept then
    update group_removals set removed_at = now(), asked_at = null where group_id = p_group and user_id = p_user;
    return;
  end if;
  delete from group_removals where group_id = p_group and user_id = p_user;
  insert into group_members (group_id, user_id) values (p_group, p_user) on conflict do nothing;
  select display_name into who from profiles where id = auth.uid();
  select display_name into back from profiles where id = p_user;
  insert into messages (group_id, user_id, body, kind)
  values (p_group, auth.uid(), coalesce(who, 'Someone') || ' let ' || coalesce(back, 'someone') || ' back in', 'system');
end;
$$;

------------------------------------------------------------------------------
-- Blocked
------------------------------------------------------------------------------

create table if not exists public.blocks (
  blocker    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  blocked    uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker, blocked),
  check (blocker <> blocked)
);
create index if not exists blocks_blocked on public.blocks (blocked);
alter table public.blocks enable row level security;
-- Only you see who you've blocked. Changed through set_blocked().
drop policy if exists "own blocks" on public.blocks;
create policy "own blocks" on public.blocks for select using (blocker = auth.uid());

-- Whether one of the two people in this DM blocked the other. Not for phones to ask: it would tell them.
create or replace function public.dm_is_blocked(gid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from groups g
    join blocks b on g.dm_key = least(b.blocker::text, b.blocked::text) || ':' || greatest(b.blocker::text, b.blocked::text)
    where g.id = gid and g.kind = 'dm');
$$;
revoke execute on function public.dm_is_blocked(uuid) from public, anon, authenticated;

-- Everything that reaches the other person in a DM goes through one of these tables: messages (also for calls, plans,
-- exams, notes and expenses, which all post one), edits, reactions, and votes.
create or replace function public.stop_blocked() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.dm_is_blocked(new.group_id) then raise exception 'This can''t be sent'; end if;
  return new;
end;
$$;
drop trigger if exists messages_blocked on public.messages;
create trigger messages_blocked before insert on public.messages
  for each row execute function public.stop_blocked();
drop trigger if exists messages_edit_blocked on public.messages;
create trigger messages_edit_blocked before update of ciphertext on public.messages
  for each row when (new.ciphertext is not null and new.ciphertext is distinct from old.ciphertext) execute function public.stop_blocked();
drop trigger if exists reactions_blocked on public.reactions;
create trigger reactions_blocked before insert or update on public.reactions
  for each row when (new.ciphertext is not null) execute function public.stop_blocked();
drop trigger if exists poll_votes_blocked on public.poll_votes;
create trigger poll_votes_blocked before insert or update on public.poll_votes
  for each row when (new.ciphertext is not null) execute function public.stop_blocked();
drop trigger if exists calls_blocked on public.calls;
create trigger calls_blocked before insert on public.calls
  for each row execute function public.stop_blocked();
drop trigger if exists dm_spots_blocked on public.dm_spots;
create trigger dm_spots_blocked before insert on public.dm_spots
  for each row execute function public.stop_blocked();

create or replace function public.set_blocked(p_user uuid, p_blocked boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  dm public.groups;
  c uuid;
begin
  if me is null then raise exception 'not signed in'; end if;
  if p_user = me then raise exception 'You can''t block yourself'; end if;
  if not p_blocked then
    delete from blocks where blocker = me and blocked = p_user;
    return;
  end if;
  select * into dm from groups where dm_key = least(me::text, p_user::text) || ':' || greatest(me::text, p_user::text);
  if dm.dm_status = 'pending' and dm.requested_by = p_user then
    delete from groups where id = dm.id; -- their message request
  elsif dm.id is not null then
    for c in select id from calls where group_id = dm.id and ended_at is null loop perform public.end_call(c); end loop;
    delete from dm_spots where group_id = dm.id;
  end if;
  insert into blocks (blocker, blocked) values (me, p_user) on conflict do nothing;
end;
$$;

-- The people I've blocked, with their public card (we may share no gang).
create or replace function public.my_blocks()
returns table (id uuid, display_name text, username text, avatar_url text)
language sql stable security definer set search_path = public as $$
  select p.id, p.display_name, p.username, p.avatar_url
  from blocks b join profiles p on p.id = b.blocked
  where b.blocker = auth.uid()
  order by b.created_at desc;
$$;

-- As in 0009, but a DM with someone who's blocked doesn't count: the full profile, classes and lunch take a gang then.
create or replace function public.shares_group_accepted(other uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from group_members a
    join group_members b on a.group_id = b.group_id
    join groups g on g.id = a.group_id and not (g.kind = 'dm' and (g.dm_status = 'pending' or public.dm_is_blocked(g.id)))
    where a.user_id = auth.uid() and b.user_id = other);
$$;

-- As in 0009, but you don't find people who blocked you. You do find those you blocked, to unblock them.
create or replace function public.search_people(q text)
returns table (id uuid, display_name text, username text, avatar_url text, college text, shares_gang boolean)
language sql stable security definer set search_path = public as $$
  with needle as (select lower(trim(both from ltrim(trim(q), '@'))) as n)
  select p.id, p.display_name, p.username, p.avatar_url, p.college,
         exists (select 1 from group_members a join group_members b on a.group_id = b.group_id
                 join groups g on g.id = a.group_id and g.kind = 'gang'
                 where a.user_id = auth.uid() and b.user_id = p.id)
  from profiles p, needle
  where auth.uid() is not null and p.id <> auth.uid() and char_length(needle.n) >= 2
    and (p.username like needle.n || '%' or lower(p.display_name) like '%' || needle.n || '%')
    and not exists (select 1 from blocks b where b.blocker = p.id and b.blocked = auth.uid())
  order by (p.username = needle.n) desc, (p.username like needle.n || '%') desc, p.display_name
  limit 25;
$$;

------------------------------------------------------------------------------
-- Message requests: a no is remembered, and leaving a DM isn't undone by the other person
------------------------------------------------------------------------------

create table if not exists public.dm_declines (
  user_id     uuid not null references public.profiles (id) on delete cascade, -- who said no
  asker       uuid not null references public.profiles (id) on delete cascade,
  declined_at timestamptz not null default now(),
  primary key (user_id, asker)
);
alter table public.dm_declines enable row level security; -- only for the functions here

-- As in 0009, and: not to someone who's blocked or said no this week, and someone who left the DM gets a request
-- instead of being put back in it.
create or replace function public.request_direct_chat(p_other uuid) returns public.groups
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  k text;
  g public.groups;
  gang_mates boolean;
  there boolean;
begin
  if me is null then raise exception 'not signed in'; end if;
  if p_other = me then raise exception 'you can''t message yourself'; end if;
  if not exists (select 1 from profiles where id = p_other) then raise exception 'no such person'; end if;
  k := least(me::text, p_other::text) || ':' || greatest(me::text, p_other::text);
  select * into g from groups where dm_key = k;
  there := g.id is not null and exists (select 1 from group_members where group_id = g.id and user_id = p_other);

  if exists (select 1 from blocks where (blocker = me and blocked = p_other) or (blocker = p_other and blocked = me)) then
    -- What was said before can still be read.
    if public.is_member(g.id) then return g; end if;
    if exists (select 1 from blocks where blocker = me and blocked = p_other) then raise exception 'You blocked them. Unblock them first.'; end if;
    raise exception 'You can''t message this person right now';
  end if;
  if not there and exists (select 1 from dm_declines where user_id = p_other and asker = me and declined_at > now() - interval '7 days') then
    raise exception 'You can''t message this person right now';
  end if;
  delete from dm_declines where user_id = me and asker = p_other;

  gang_mates := exists (select 1 from group_members a join group_members b on a.group_id = b.group_id
                        join groups x on x.id = a.group_id and x.kind = 'gang'
                        where a.user_id = me and b.user_id = p_other);
  if g.id is null then
    insert into groups (name, emoji, invite_code, created_by, kind, dm_key, dm_status, requested_by)
    values ('Direct message', 'chat_bubble', 'DM' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)), me, 'dm', k,
            case when gang_mates then 'accepted' else 'pending' end, case when gang_mates then null else me end)
    returning * into g;
  elsif not there then
    update groups set dm_status = 'pending', requested_by = me where id = g.id returning * into g;
  elsif g.dm_status = 'pending' and (g.requested_by = p_other
        -- Asked before you two shared a gang. Not when they had left: that takes their yes.
        or (gang_mates and not exists (select 1 from messages where group_id = g.id and user_id = p_other))) then
    update groups set dm_status = 'accepted' where id = g.id returning * into g;
  end if;
  insert into group_members (group_id, user_id) values (g.id, me), (g.id, p_other) on conflict do nothing;
  return g;
end;
$$;

-- The one older versions of the app call.
create or replace function public.open_direct_chat(p_other uuid) returns public.groups
language sql security definer set search_path = public as $$
  select public.request_direct_chat(p_other);
$$;

-- As in 0009, but a no is remembered. If you two had talked before, only you go: the other person keeps their chat.
create or replace function public.respond_dm_request(gid uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  g public.groups;
begin
  select * into g from groups where id = gid and kind = 'dm' and dm_status = 'pending';
  if g.id is null then return; end if;
  if not public.is_member(gid) or g.requested_by = auth.uid() then raise exception 'not your request'; end if;
  if p_accept then
    update groups set dm_status = 'accepted' where id = gid;
    return;
  end if;
  insert into dm_declines (user_id, asker) values (auth.uid(), g.requested_by)
  on conflict (user_id, asker) do update set declined_at = now();
  if exists (select 1 from messages where group_id = gid and user_id = auth.uid()) then
    update groups set dm_status = 'accepted', requested_by = null where id = gid;
    delete from group_members where group_id = gid and user_id = auth.uid();
  else
    delete from groups where id = gid;
  end if;
end;
$$;

------------------------------------------------------------------------------
-- Realtime: a removed person's phone closes the gang, and admins see who's asking
------------------------------------------------------------------------------

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'group_removals') then
    alter publication supabase_realtime add table public.group_removals;
  end if;
end $$;
