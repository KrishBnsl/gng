-- gng 0017: channels inside a gang.
-- Run after 0016. Safe to run more than once.
--
-- A channel is a conversation that belongs to a gang (groups.parent_id). Its members and their roles are
-- always the gang's: triggers copy every join, leave and role change. Everything else about a chat
-- (encryption, receipts, pins, polls, calls, muting) works in it as it does anywhere.
--
-- Every gang has one announcements channel, where only admins post. Anyone who may edit the gang can add
-- topic channels. Versions of the app from before channels don't list them (see my_conversations).

alter table public.groups
  add column if not exists parent_id     uuid references public.groups (id) on delete cascade,
  add column if not exists announcements boolean not null default false;
alter table public.groups drop constraint if exists groups_kind_check;
alter table public.groups add constraint groups_kind_check check (kind in ('gang', 'dm', 'channel'));
alter table public.groups drop constraint if exists groups_channel_check;
alter table public.groups add constraint groups_channel_check check (
  (kind = 'channel') = (parent_id is not null) and (kind = 'channel' or not announcements));
create index if not exists groups_parent on public.groups (parent_id) where parent_id is not null;
create unique index if not exists groups_one_announcements on public.groups (parent_id) where announcements;
create unique index if not exists groups_channel_names on public.groups (parent_id, lower(name)) where parent_id is not null;

create or replace function public.is_channel(gid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from groups where id = gid and kind = 'channel');
$$;

------------------------------------------------------------------------------
-- Members: always the gang's
------------------------------------------------------------------------------

create or replace function public.sync_channel_members() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- For a channel's own rows this finds nothing: channels have no channels.
  if tg_op = 'DELETE' then
    delete from group_members m using groups c
    where c.parent_id = old.group_id and m.group_id = c.id and m.user_id = old.user_id;
  elsif tg_op = 'UPDATE' then
    -- Muting or unmuting the gang does the same to its channels; after that each can be changed on its own.
    update group_members m set role = new.role,
      muted_until = case when new.muted_until is distinct from old.muted_until then new.muted_until else m.muted_until end
    from groups c
    where c.parent_id = new.group_id and m.group_id = c.id and m.user_id = new.user_id;
  else
    insert into group_members (group_id, user_id, role)
    select c.id, new.user_id, new.role from groups c where c.parent_id = new.group_id
    on conflict (group_id, user_id) do update set role = excluded.role;
  end if;
  return null;
end;
$$;
drop trigger if exists group_members_channels on public.group_members;
create trigger group_members_channels after insert or delete or update of role, muted_until on public.group_members
  for each row execute function public.sync_channel_members();

-- You leave a gang, not one of its channels (mute those instead).
drop policy if exists "leave group" on public.group_members;
create policy "leave group" on public.group_members for delete
  using (user_id = auth.uid() and not public.is_channel(group_id));

-- As in 0003, but a channel's roles come from its gang.
create or replace function public.ensure_admin_remains() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.role = 'admin' and not public.is_channel(old.group_id)
     and not exists (select 1 from group_members where group_id = old.group_id and role = 'admin') then
    update group_members set role = 'admin'
    where group_id = old.group_id
      and user_id = (select user_id from group_members where group_id = old.group_id order by joined_at limit 1);
  end if;
  return null;
end;
$$;

create or replace function public.set_member_role(p_group uuid, p_user uuid, p_role text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.is_channel(p_group) then raise exception 'roles are set in the gang'; end if;
  if not public.is_group_admin(p_group) then
    raise exception 'only admins can change roles';
  end if;
  if p_role not in ('admin', 'member') then
    raise exception 'unknown role';
  end if;
  if not exists (select 1 from group_members where group_id = p_group and user_id = p_user) then
    raise exception 'that person is not in this gang';
  end if;
  if p_role = 'member' and not exists (
    select 1 from group_members where group_id = p_group and role = 'admin' and user_id <> p_user) then
    raise exception 'a gang needs at least one admin';
  end if;
  update group_members set role = p_role where group_id = p_group and user_id = p_user;
end;
$$;

-- As in 0008, and the same for channels: the last 100 messages from before you joined.
create or replace function public.set_history_from() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select kind from groups where id = new.group_id) in ('gang', 'channel') then
    new.history_from := coalesce(
      (select id from messages where group_id = new.group_id order by id desc offset 99 limit 1), 0);
    insert into read_states (group_id, user_id, delivered_id, read_id)
    select new.group_id, new.user_id, coalesce(max(id), 0), coalesce(max(id), 0) from messages where group_id = new.group_id
    on conflict (group_id, user_id) do nothing;
  else
    new.history_from := 0;
  end if;
  return new;
end;
$$;

-- Someone joining a gang wakes the others' phones once, not once more per channel.
drop trigger if exists push_members on public.group_members;
create trigger push_members after insert on public.group_members
  for each row when (not public.is_channel(new.group_id)) execute function public.notify_push();

------------------------------------------------------------------------------
-- Permissions
------------------------------------------------------------------------------

-- A channel's name and icon: whoever may edit the gang.
create or replace function public.can_edit_group(gid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from groups g
    join groups owner on owner.id = coalesce(g.parent_id, g.id)
    join group_members m on m.group_id = owner.id
    where g.id = gid and m.user_id = auth.uid()
      and (m.role = 'admin' or owner.edit_permission = 'members'));
$$;

create or replace function public.update_group_permissions(
  p_group uuid,
  p_edit text default null,
  p_message text default null
) returns public.groups
language plpgsql security definer set search_path = public as $$
declare
  g public.groups;
begin
  if not public.is_group_admin(p_group) then
    raise exception 'only admins can change permissions';
  end if;
  if p_message = 'everyone' and exists (select 1 from groups where id = p_group and announcements) then
    raise exception 'only admins post in announcements';
  end if;
  update groups set
    edit_permission = coalesce(p_edit, edit_permission),
    message_permission = coalesce(p_message, message_permission)
  where id = p_group
  returning * into g;
  return g;
end;
$$;

-- As in 0005, except that in a channel where only admins post, only they can start a call (it posts a message).
create or replace function public.start_call(gid uuid, p_video boolean) returns public.calls
language plpgsql security definer set search_path = public as $$
declare
  c public.calls;
  who text;
begin
  if not public.is_member(gid) then raise exception 'not a member'; end if;
  select * into c from calls where group_id = gid and ended_at is null and started_at > now() - interval '3 hours'
  order by started_at desc limit 1;
  if c.id is not null then return c; end if;
  if public.is_channel(gid) and not public.can_send_messages(gid) then raise exception 'only admins can start a call here'; end if;
  insert into calls (group_id, started_by, video) values (gid, auth.uid(), p_video) returning * into c;
  select display_name into who from profiles where id = auth.uid();
  insert into messages (group_id, user_id, body, kind, ref_id)
  values (gid, auth.uid(), coalesce(who, 'Someone') || ' started a ' ||
          case when p_video then 'video' else 'voice' end || ' call', 'call', c.id);
  return c;
end;
$$;

------------------------------------------------------------------------------
-- Making and deleting channels
------------------------------------------------------------------------------

-- The row and its members, for the functions below only.
create or replace function public.add_channel(p_gang uuid, p_name text, p_icon text, p_admins_only boolean, p_announcements boolean)
returns public.groups
language plpgsql security definer set search_path = public as $$
declare
  g public.groups;
begin
  insert into groups (name, emoji, invite_code, created_by, kind, parent_id, message_permission, announcements)
  select p_name, p_icon, 'CH' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
         coalesce(auth.uid(), gang.created_by), 'channel', p_gang,
         case when p_admins_only then 'admins' else 'everyone' end, p_announcements
  from groups gang where gang.id = p_gang
  returning * into g;
  -- Whoever muted the gang doesn't want to hear from a new channel in it either.
  insert into group_members (group_id, user_id, role, muted_until)
  select g.id, m.user_id, m.role, m.muted_until from group_members m where m.group_id = p_gang;
  return g;
end;
$$;
revoke execute on function public.add_channel(uuid, text, text, boolean, boolean) from public, anon, authenticated;

create or replace function public.create_channel(p_gang uuid, p_name text, p_icon text default 'forum', p_admins_only boolean default false)
returns public.groups
language plpgsql security definer set search_path = public as $$
declare
  g public.groups;
  clean text := trim(regexp_replace(ltrim(trim(p_name), '#'), '\s+', ' ', 'g'));
  who text;
begin
  if not public.can_edit_group(p_gang) or not exists (select 1 from groups where id = p_gang and kind = 'gang') then
    raise exception 'You can''t add channels here';
  end if;
  if char_length(clean) not between 1 and 30 then raise exception 'Channel names have 1 to 30 characters'; end if;
  -- Only an admin can make one that others can't write in.
  if p_admins_only and not public.is_group_admin(p_gang) then raise exception 'Only admins can do that'; end if;
  perform pg_advisory_xact_lock(hashtext('channels:' || p_gang::text));
  if exists (select 1 from groups where parent_id = p_gang and lower(name) = lower(clean)) then
    raise exception 'There''s already a channel called that';
  end if;
  if (select count(*) from groups where parent_id = p_gang) >= 21 then raise exception 'A gang can have up to 20 channels'; end if;
  g := public.add_channel(p_gang, clean, coalesce(nullif(trim(p_icon), ''), 'forum'), p_admins_only, false);
  select display_name into who from profiles where id = auth.uid();
  insert into messages (group_id, user_id, body, kind) values (g.id, auth.uid(), coalesce(who, 'Someone') || ' made this channel', 'system');
  return g;
end;
$$;

create or replace function public.delete_channel(p_channel uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  c public.groups;
  who text;
begin
  select * into c from groups where id = p_channel and kind = 'channel';
  if c.id is null or not public.is_group_admin(c.parent_id) then raise exception 'Only admins can delete channels'; end if;
  if c.announcements then raise exception 'Every gang keeps its announcements'; end if;
  delete from groups where id = c.id;
  select display_name into who from profiles where id = auth.uid();
  -- Also how everyone's open screen finds out.
  insert into messages (group_id, user_id, body, kind) values (c.parent_id, auth.uid(), coalesce(who, 'Someone') || ' deleted the channel #' || c.name, 'system');
end;
$$;

-- Every gang has announcements: new ones from the start, and the ones that already exist from now.
create or replace function public.add_announcements() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.add_channel(new.id, 'Announcements', 'campaign', true, true);
  return null;
end;
$$;
drop trigger if exists groups_announcements on public.groups;
create trigger groups_announcements after insert on public.groups
  for each row when (new.kind = 'gang') execute function public.add_announcements();

do $$
declare
  gang uuid;
begin
  for gang in select g.id from public.groups g
              where g.kind = 'gang' and not exists (select 1 from public.groups c where c.parent_id = g.id and c.announcements) loop
    perform public.add_channel(gang, 'Announcements', 'campaign', true, true);
  end loop;
end $$;

------------------------------------------------------------------------------
-- The home list. my_conversations() keeps its shape and leaves channels out, so versions from before
-- channels aren't suddenly full of them; newer ones ask for my_channels() too.
------------------------------------------------------------------------------

create or replace function public.conversation_list(p_channels boolean)
returns table (
  id uuid, name text, emoji text, photo_url text, kind text, invite_code text, created_by uuid,
  other_user_id uuid, muted_until timestamptz,
  last_message_id bigint, last_message_at timestamptz, last_message_kind text,
  last_message_user_id uuid, last_message_body text, unread_count bigint, unread_mentions bigint,
  dm_status text, requested_by uuid, parent_id uuid, announcements boolean, message_permission text
)
language sql stable security definer set search_path = public as $$
  select g.id, g.name, g.emoji, g.photo_url, g.kind, g.invite_code, g.created_by,
         case when g.kind = 'dm' then (select o.user_id from group_members o where o.group_id = g.id and o.user_id <> auth.uid() limit 1) end,
         m.muted_until,
         last.id, coalesce(last.created_at, g.created_at), last.kind, last.user_id, last.body,
         (select count(*) from messages u
            where u.group_id = g.id and u.id > greatest(coalesce(rs.read_id, 0), m.history_from - 1)
              and u.user_id is distinct from auth.uid()),
         (select count(*) from messages u
            where u.group_id = g.id and u.id > greatest(coalesce(rs.read_id, 0), m.history_from - 1)
              and u.user_id is distinct from auth.uid() and auth.uid() = any (u.mentions)),
         g.dm_status, g.requested_by, g.parent_id, g.announcements, g.message_permission
  from group_members m
  join groups g on g.id = m.group_id and (g.kind = 'channel') = p_channels
  left join read_states rs on rs.group_id = g.id and rs.user_id = auth.uid()
  left join lateral (
    select x.id, x.created_at, x.kind, x.user_id, x.body from messages x
    where x.group_id = g.id and x.id >= m.history_from order by x.id desc limit 1
  ) last on true
  where m.user_id = auth.uid()
  order by coalesce(last.created_at, g.created_at) desc;
$$;

create or replace function public.my_conversations()
returns table (
  id uuid, name text, emoji text, photo_url text, kind text, invite_code text, created_by uuid,
  other_user_id uuid, muted_until timestamptz,
  last_message_id bigint, last_message_at timestamptz, last_message_kind text,
  last_message_user_id uuid, last_message_body text, unread_count bigint, unread_mentions bigint,
  dm_status text, requested_by uuid
)
language sql stable security definer set search_path = public as $$
  select c.id, c.name, c.emoji, c.photo_url, c.kind, c.invite_code, c.created_by, c.other_user_id, c.muted_until,
         c.last_message_id, c.last_message_at, c.last_message_kind, c.last_message_user_id, c.last_message_body,
         c.unread_count, c.unread_mentions, c.dm_status, c.requested_by
  from public.conversation_list(false) c;
$$;

-- The channels of all my gangs: announcements first, then the oldest first.
create or replace function public.my_channels()
returns table (
  id uuid, name text, emoji text, photo_url text, kind text, invite_code text, created_by uuid,
  other_user_id uuid, muted_until timestamptz,
  last_message_id bigint, last_message_at timestamptz, last_message_kind text,
  last_message_user_id uuid, last_message_body text, unread_count bigint, unread_mentions bigint,
  dm_status text, requested_by uuid, parent_id uuid, announcements boolean, message_permission text
)
language sql stable security definer set search_path = public as $$
  select c.* from public.conversation_list(true) c join groups g on g.id = c.id
  order by c.announcements desc, g.created_at, c.name;
$$;
revoke execute on function public.conversation_list(boolean) from public, anon, authenticated;
