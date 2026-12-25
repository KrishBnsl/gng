-- gng 0013: pinned messages and polls.
-- Run after 0012. Safe to run more than once.

------------------------------------------------------------------------------
-- Pinned messages: up to 3 per chat, by anyone who can send messages there.
-- Only message ids are stored; the messages themselves stay encrypted.
-- Unpinning sets unpinned_at (an UPDATE), because realtime can't filter DELETEs.
------------------------------------------------------------------------------

create table if not exists public.message_pins (
  message_id  bigint primary key references public.messages (id) on delete cascade,
  group_id    uuid not null references public.groups (id) on delete cascade,
  pinned_by   uuid references public.profiles (id) on delete set null,
  pinned_at   timestamptz not null default now(),
  unpinned_at timestamptz
);
create index if not exists message_pins_active on public.message_pins (group_id) where unpinned_at is null;
alter table public.message_pins enable row level security;

-- Same reach as the messages themselves: nothing from before the history you can read.
-- Pins are only written through the functions below.
drop policy if exists "members read pins" on public.message_pins;
create policy "members read pins" on public.message_pins for select
  using (message_id >= public.my_history_from(group_id));

create or replace function public.pin_message(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare
  m public.messages;
begin
  select * into m from messages where id = p_id;
  -- Same answer for "doesn't exist" and "not yours to see".
  if m.id is null or not coalesce(m.id >= public.my_history_from(m.group_id), false) then
    raise exception 'Couldn''t find that message';
  end if;
  if not public.can_send_messages(m.group_id)
     or exists (select 1 from groups g where g.id = m.group_id and g.dm_status = 'pending' and g.requested_by <> auth.uid()) then
    raise exception 'You can''t pin messages here';
  end if;
  if m.kind <> 'text' or m.deleted_at is not null then raise exception 'That message can''t be pinned'; end if;
  -- One at a time per chat, so two people pinning at once can't go over the limit.
  perform pg_advisory_xact_lock(hashtext('pins:' || m.group_id::text));
  if exists (select 1 from message_pins where message_id = p_id and unpinned_at is null) then return; end if;
  if (select count(*) from message_pins where group_id = m.group_id and unpinned_at is null) >= 3 then
    raise exception 'Only 3 messages can be pinned. Unpin one first.';
  end if;
  insert into message_pins (message_id, group_id, pinned_by) values (p_id, m.group_id, auth.uid())
  on conflict (message_id) do update set pinned_by = excluded.pinned_by, pinned_at = now(), unpinned_at = null;
end;
$$;

create or replace function public.unpin_message(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare
  gid uuid;
begin
  select group_id into gid from message_pins where message_id = p_id;
  if gid is null then return; end if;
  if not public.can_send_messages(gid)
     or exists (select 1 from groups g where g.id = gid and g.dm_status = 'pending' and g.requested_by <> auth.uid()) then
    raise exception 'You can''t unpin messages here';
  end if;
  update message_pins set unpinned_at = now() where message_id = p_id and unpinned_at is null;
end;
$$;

------------------------------------------------------------------------------
-- Poll votes. A poll is an ordinary encrypted message (the question and options are inside it);
-- a vote is one encrypted row per person, like a reaction. The server sees who voted and when,
-- not what for. Taking a vote back sets ciphertext to null (an UPDATE), as with reactions.
------------------------------------------------------------------------------

create table if not exists public.poll_votes (
  message_id bigint not null references public.messages (id) on delete cascade,
  user_id    uuid   not null default auth.uid() references public.profiles (id) on delete cascade,
  group_id   uuid   not null references public.groups (id) on delete cascade,
  epoch      int,
  ciphertext text check (char_length(ciphertext) <= 512),
  updated_at timestamptz not null default now(),
  primary key (message_id, user_id)
);
create index if not exists poll_votes_group on public.poll_votes (group_id, message_id);
create index if not exists poll_votes_epoch on public.poll_votes (group_id, epoch);
alter table public.poll_votes enable row level security;

drop policy if exists "members read votes" on public.poll_votes;
create policy "members read votes" on public.poll_votes for select
  using (message_id >= public.my_history_from(group_id));
drop policy if exists "vote in poll" on public.poll_votes;
create policy "vote in poll" on public.poll_votes for insert with check (
  user_id = auth.uid() and public.is_member(group_id)
  and exists (select 1 from public.messages m
              where m.id = message_id and m.group_id = poll_votes.group_id and m.kind = 'text' and m.deleted_at is null));
drop policy if exists "change vote" on public.poll_votes;
create policy "change vote" on public.poll_votes for update
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid() and public.is_member(group_id)
    and exists (select 1 from public.messages m
                where m.id = message_id and m.group_id = poll_votes.group_id and m.kind = 'text' and m.deleted_at is null));

-- From 0008, now also counting votes: a vote can be the only thing written with an epoch's key,
-- and people who join later (or get a new phone) need that key to read it.
create or replace function public.key_shares_needed()
returns table (group_id uuid, epoch int, recipient_id uuid, recipient_key_id text, public_key text)
language sql stable security definer set search_path = public as $$
  select mine.group_id, mine.epoch, gm.user_id, uk.key_id, uk.public_key
  from conversation_keys mine
  join user_keys me on me.user_id = auth.uid() and me.key_id = mine.recipient_key_id
  join group_members gm on gm.group_id = mine.group_id and gm.user_id <> auth.uid()
  join user_keys uk on uk.user_id = gm.user_id
  where mine.recipient_id = auth.uid()
    and exists (select 1 from group_members self where self.group_id = mine.group_id and self.user_id = auth.uid())
    and (exists (select 1 from messages x where x.group_id = mine.group_id and x.epoch = mine.epoch and x.id >= gm.history_from)
         or exists (select 1 from reactions r where r.group_id = mine.group_id and r.epoch = mine.epoch and r.message_id >= gm.history_from)
         or exists (select 1 from poll_votes v where v.group_id = mine.group_id and v.epoch = mine.epoch and v.message_id >= gm.history_from))
    and not exists (
      select 1 from conversation_keys theirs
      where theirs.group_id = mine.group_id and theirs.epoch = mine.epoch
        and theirs.recipient_id = gm.user_id and theirs.recipient_key_id = uk.key_id)
  order by mine.epoch desc
  limit 1000;
$$;

------------------------------------------------------------------------------
-- Delete for everyone: from 0011, now also unpinning the message and clearing its votes.
------------------------------------------------------------------------------

create or replace function public.delete_message_for_everyone(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare
  m public.messages;
begin
  select * into m from messages where id = p_id;
  if m.id is null or m.user_id is distinct from auth.uid() or m.kind <> 'text' then
    raise exception 'You can only delete your own messages';
  end if;
  if m.deleted_at is not null then return; end if;
  if m.created_at < now() - interval '2 days' then raise exception 'Messages can only be deleted for everyone for 2 days'; end if;
  update messages set ciphertext = null, epoch = null, mentions = null, deleted_at = now() where id = p_id;
  delete from reactions where message_id = p_id;
  delete from poll_votes where message_id = p_id;
  update message_pins set unpinned_at = now() where message_id = p_id and unpinned_at is null;
end;
$$;

------------------------------------------------------------------------------
-- Realtime
------------------------------------------------------------------------------

do $$
declare
  tbl text;
begin
  foreach tbl in array array['message_pins', 'poll_votes'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = tbl) then
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    end if;
  end loop;
end $$;
