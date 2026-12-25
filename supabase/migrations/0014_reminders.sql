-- gng 0014: reminders for plans and exams.
-- Run after 0013. Safe to run more than once. Needs push set up (0006 and the `push` function,
-- redeployed with the version that knows about reminders); without it this quietly does nothing.
--
-- Every 5 minutes pg_cron looks for:
--   plans starting within 30 minutes  -> everyone who said "in" or "maybe"
--   exams tomorrow, from 7 pm IST     -> everyone in the gang who hasn't muted it
-- and hands each one to the `push` function once. Doing it here rather than on the phones means
-- deleted plans and changed answers are always up to date.

create extension if not exists pg_cron with schema pg_catalog;

-- What has been sent. due_at is part of the key, so a plan that's moved gets a new reminder.
create table if not exists public.reminders_sent (
  kind    text        not null check (kind in ('plan', 'exam')),
  ref_id  uuid        not null,
  due_at  timestamptz not null,
  sent_at timestamptz not null default now(),
  primary key (kind, ref_id, due_at)
);
-- No policies: only the functions below (and the service role) use it.
alter table public.reminders_sent enable row level security;

create or replace function public.send_due_reminders() returns int
language plpgsql security definer set search_path = public as $$
declare
  url text;
  secret text;
  ist timestamp := now() at time zone 'Asia/Kolkata';
  r record;
  sent int := 0;
begin
  select decrypted_secret into url from vault.decrypted_secrets where name = 'push_function_url';
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'push_webhook_secret';
  if url is null or secret is null then return 0; end if;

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
    select d.record from due d join fresh f on f.kind = d.kind and f.ref_id = d.ref_id
  loop
    -- Same shape as the other webhooks (see notify_push() in 0006).
    perform net.http_post(
      url := url,
      body := jsonb_build_object('type', 'INSERT', 'table', 'reminders', 'record', r.record, 'old_record', null),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', secret));
    sent := sent + 1;
  end loop;

  delete from reminders_sent where sent_at < now() - interval '30 days';
  return sent;
end;
$$;
revoke execute on function public.send_due_reminders() from public, anon, authenticated;

-- Scheduling under the same name again replaces the old schedule.
select cron.schedule('gng-reminders', '*/5 * * * *', 'select public.send_due_reminders()');
