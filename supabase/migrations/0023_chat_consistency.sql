-- gng 0023: serialize concurrent calls and pins, and regularly purge expired browser links.
-- Run after 0022. Safe to run more than once.

-- As in 0017, and two people calling at once get the same call.
create or replace function public.start_call(gid uuid, p_video boolean) returns public.calls
language plpgsql security definer set search_path = public as $$
declare
  c public.calls;
  who text;
begin
  if not public.is_member(gid) then raise exception 'not a member'; end if;
  -- Check for an existing call after any concurrent starter has committed.
  perform pg_advisory_xact_lock(hashtext('calls:' || gid::text));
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

-- As in 0013, and a message that's being deleted can't be pinned meanwhile.
create or replace function public.pin_message(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare
  m public.messages;
begin
  select * into m from messages where id = p_id;
  -- Same answer for a missing message and one outside your history.
  if m.id is null or not coalesce(m.id >= public.my_history_from(m.group_id), false) then
    raise exception 'Couldn''t find that message';
  end if;
  if not public.can_send_messages(m.group_id)
     or exists (select 1 from groups g where g.id = m.group_id and g.dm_status = 'pending' and g.requested_by <> auth.uid()) then
    raise exception 'You can''t pin messages here';
  end if;
  perform pg_advisory_xact_lock(hashtext('pins:' || m.group_id::text));
  -- A delete takes the same row lock before clearing pins.
  perform 1 from messages where id = p_id and kind = 'text' and deleted_at is null for no key update;
  if not found then raise exception 'That message can''t be pinned'; end if;
  if exists (select 1 from message_pins where message_id = p_id and unpinned_at is null) then return; end if;
  if (select count(*) from message_pins where group_id = m.group_id and unpinned_at is null) >= 3 then
    raise exception 'Only 3 messages can be pinned. Unpin one first.';
  end if;
  insert into message_pins (message_id, group_id, pinned_by) values (p_id, m.group_id, auth.uid())
  on conflict (message_id) do update set pinned_by = excluded.pinned_by, pinned_at = now(), unpinned_at = null;
end;
$$;

update public.message_pins p set unpinned_at = now()
from public.messages m where m.id = p.message_id and m.deleted_at is not null and p.unpinned_at is null;

create index if not exists web_links_created_at on public.web_links (created_at);
delete from public.web_links where created_at <= now() - interval '10 minutes';
select cron.schedule('gng-web-links-cleanup', '* * * * *',
  $$delete from public.web_links where created_at <= now() - interval '10 minutes'$$);
