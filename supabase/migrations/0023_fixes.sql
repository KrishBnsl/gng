-- gng 0023: fixes for debts, blocking, calls and reminders.
-- Run after 0022. Safe to run more than once. No data is changed.
-- Deploy the `push` function again too: it now says when a reminder didn't get through.

------------------------------------------------------------------------------
-- Settling up with someone who left or was removed
------------------------------------------------------------------------------

-- As in 0018, but a payment can be to or from someone who isn't here any more. New expenses can't.
create or replace function public.add_expense(
  p_group uuid, p_title text, p_amount int, p_paid_by uuid, p_shares jsonb, p_kind text default 'expense'
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  new_id uuid;
  payer text;
  body text;
begin
  if not public.is_member(p_group) then raise exception 'not a member'; end if;
  if (select kind from groups where id = p_group) = 'channel' then raise exception 'Expenses belong to the gang'; end if;
  if jsonb_typeof(p_shares) is distinct from 'object' or p_shares = '{}'::jsonb then raise exception 'Pick who it''s for'; end if;
  if (select coalesce(sum(value::int), 0) from jsonb_each_text(p_shares)) <> p_amount then raise exception 'The shares don''t add up'; end if;
  if exists (select 1 from (select key::uuid as who from jsonb_object_keys(p_shares) key union select p_paid_by) x
             where not exists (select 1 from group_members m where m.group_id = p_group and m.user_id = x.who)
               -- Paying back also works with someone who left, if they had expenses here.
               and not (p_kind = 'payment' and (exists (select 1 from expenses e where e.group_id = p_group and e.paid_by = x.who)
                                                or exists (select 1 from expense_shares s where s.group_id = p_group and s.user_id = x.who)))) then
    raise exception 'Someone in this isn''t in the gang any more';
  end if;
  if p_kind = 'payment' and ((select count(*) from jsonb_object_keys(p_shares)) <> 1 or p_shares ? p_paid_by::text) then
    raise exception 'A payment goes to one other person';
  end if;

  insert into expenses (group_id, created_by, paid_by, kind, title, amount)
  values (p_group, auth.uid(), p_paid_by, p_kind, trim(p_title), p_amount) returning id into new_id;
  insert into expense_shares (expense_id, user_id, group_id, amount)
  select new_id, key::uuid, p_group, value::int from jsonb_each_text(p_shares);

  select display_name into payer from profiles where id = p_paid_by;
  if p_kind = 'payment' then
    body := payer || ' paid ' || (select display_name from profiles where id = (select key::uuid from jsonb_object_keys(p_shares) key))
            || ' back ' || rupees(p_amount);
  else
    body := payer || ' paid ' || rupees(p_amount) || ' for ' || trim(p_title);
  end if;
  insert into messages (group_id, user_id, body, kind) values (p_group, auth.uid(), body, 'system');
  return new_id;
end;
$$;

-- Who that was: their card, for people in this chat's expenses who aren't members any more.
create or replace function public.past_expense_people(p_group uuid)
returns table (id uuid, display_name text, username text, avatar_url text)
language sql stable security definer set search_path = public as $$
  select p.id, p.display_name, p.username, p.avatar_url from profiles p
  where public.is_member(p_group)
    and (exists (select 1 from expenses e where e.group_id = p_group and e.paid_by = p.id)
         or exists (select 1 from expense_shares s where s.group_id = p_group and s.user_id = p.id))
    and not exists (select 1 from group_members m where m.group_id = p_group and m.user_id = p.id);
$$;

-- As in 0018, but only about what was owed for two days, not whenever the chat's first expense is that old.
create or replace function public.send_settle_reminders() returns int
language plpgsql security definer set search_path = public as $$
declare
  url text;
  secret text;
  r record;
  sent int := 0;
begin
  select decrypted_secret into url from vault.decrypted_secrets where name = 'push_function_url';
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'push_webhook_secret';
  if url is null or secret is null then return 0; end if;
  for r in
    select x.group_id, x.user_id, sum(x.paise) as balance
    from (select group_id, paid_by as user_id, amount as paise, created_at from expenses
          union all
          select s.group_id, s.user_id, -s.amount, e.created_at from expense_shares s join expenses e on e.id = s.expense_id) x
    join group_members m on m.group_id = x.group_id and m.user_id = x.user_id
    group by x.group_id, x.user_id
    -- Not over a cup of chai, and not about something from yesterday: what they owed two days ago, less everything
    -- they've paid since.
    having sum(x.paise) <= -2000
       and coalesce(sum(x.paise) filter (where x.created_at < now() - interval '2 days' or x.paise > 0), 0) <= -2000
  loop
    perform net.http_post(
      url := url,
      body := jsonb_build_object('type', 'INSERT', 'table', 'reminders', 'old_record', null, 'record',
        jsonb_build_object('kind', 'settle', 'ref_id', r.group_id, 'group_id', r.group_id, 'user_id', r.user_id,
                           'title', rupees((-r.balance)::int), 'at', now())),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', secret));
    sent := sent + 1;
  end loop;
  return sent;
end;
$$;

------------------------------------------------------------------------------
-- Blocking someone who asked to chat again
------------------------------------------------------------------------------

-- As in 0022, but the other person's copy of an earlier chat stays.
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
    -- Their message request goes. If you two had talked before (you left, and they asked again), they keep their chat.
    if exists (select 1 from messages where group_id = dm.id and user_id = me) then
      update groups set dm_status = 'accepted', requested_by = null where id = dm.id;
      delete from group_members where group_id = dm.id and user_id = me;
    else
      delete from groups where id = dm.id;
    end if;
  elsif dm.id is not null then
    for c in select id from calls where group_id = dm.id and ended_at is null loop perform public.end_call(c); end loop;
    delete from dm_spots where group_id = dm.id;
  end if;
  insert into blocks (blocker, blocked) values (me, p_user) on conflict do nothing;
end;
$$;

------------------------------------------------------------------------------
-- One call at a time
------------------------------------------------------------------------------

-- As in 0017.
create or replace function public.start_call(gid uuid, p_video boolean) returns public.calls
language plpgsql security definer set search_path = public as $$
declare
  c public.calls;
  who text;
begin
  if not public.is_member(gid) then raise exception 'not a member'; end if;
  -- Two people calling at the same moment: the second waits here, and then finds the first one's call.
  perform pg_advisory_xact_lock(hashtext('call:' || gid::text));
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
-- Reminders that didn't get through are sent again
------------------------------------------------------------------------------

alter table public.reminders_sent add column if not exists request_id bigint;

-- As in 0014.
create or replace function public.send_due_reminders() returns int
language plpgsql security definer set search_path = public as $$
declare
  url text;
  secret text;
  ist timestamp := now() at time zone 'Asia/Kolkata';
  r record;
  request bigint;
  sent int := 0;
begin
  select decrypted_secret into url from vault.decrypted_secrets where name = 'push_function_url';
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'push_webhook_secret';
  if url is null or secret is null then return 0; end if;

  -- What never got through is due again, for as long as it's of any use. If nobody answered in time it may well have
  -- got through, so that isn't tried twice.
  begin
    delete from reminders_sent s using net._http_response x
    where x.id = s.request_id and not coalesce(x.timed_out, false) and (x.status_code is null or x.status_code >= 400);
  exception when others then raise warning 'reminders: %', sqlerrm; -- never at the cost of the ones below
  end;

  for r in
    with due as (
      -- Plans made less than half an hour ahead were only just announced: no reminder.
      select 'plan'::text as kind, p.id as ref_id, p.starts_at as due_at,
             jsonb_build_object('kind', 'plan', 'ref_id', p.id, 'group_id', p.group_id, 'type', p.kind,
                                'title', p.title, 'place', p.place, 'at', p.starts_at) as record
      from plans p
      where p.starts_at > now() and p.starts_at <= now() + interval '30 minutes'
        and p.created_at <= p.starts_at - interval '30 minutes'
      union all
      -- Between 7 and 10 pm the evening before (a window, in case a run is missed), unless it was
      -- added that same evening.
      select 'exam', e.id, e.exam_date::timestamp at time zone 'Asia/Kolkata',
             jsonb_build_object('kind', 'exam', 'ref_id', e.id, 'group_id', e.group_id, 'type', e.kind,
                                'title', e.subject, 'place', null, 'at', e.exam_date)
      from exams e
      where e.exam_date = ist::date + 1 and ist::time >= time '19:00' and ist::time < time '22:00'
        and e.created_at < (ist::date + time '19:00') at time zone 'Asia/Kolkata'
    ), fresh as (
      insert into reminders_sent (kind, ref_id, due_at)
      select d.kind, d.ref_id, d.due_at from due d
      on conflict do nothing
      returning kind, ref_id
    )
    select d.* from due d join fresh f on f.kind = d.kind and f.ref_id = d.ref_id
  loop
    -- Same shape as the other webhooks (see notify_push() in 0006).
    request := net.http_post(
      url := url,
      body := jsonb_build_object('type', 'INSERT', 'table', 'reminders', 'record', r.record, 'old_record', null),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', secret),
      timeout_milliseconds := 20000);
    update reminders_sent set request_id = request where kind = r.kind and ref_id = r.ref_id and due_at = r.due_at;
    sent := sent + 1;
  end loop;

  delete from reminders_sent where sent_at < now() - interval '30 days';
  return sent;
end;
$$;
