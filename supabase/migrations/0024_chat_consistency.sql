-- gng 0024: a message can't be pinned while it's being deleted, and expired browser links are cleared regularly.
-- Run after 0023. Safe to run more than once.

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
