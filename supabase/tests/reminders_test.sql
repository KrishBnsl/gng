-- Reminders for plans and exams (migration 0014). net.sent holds what went to the push function.

-- Runs send_due_reminders() as if it were [at], and returns the reminders it sent.
create schema test_clock;
create function test_clock.now() returns timestamptz language sql stable as $$
  select current_setting('test.now')::timestamptz;
$$;
create function test.reminders_at(at timestamptz) returns setof jsonb language plpgsql as $$
begin
  -- The function says now(), which finds ours first. Undone by the rollback.
  alter function public.send_due_reminders() set search_path = test_clock, pg_catalog, public;
  perform set_config('test.now', at::text, true);
  truncate net.sent;
  perform send_due_reminders();
  return query select body -> 'record' from net.sent where body ->> 'table' = 'reminders' order by id;
end;
$$;
-- A time today in India.
create function test.ist(at time) returns timestamptz language sql stable as $$
  select ((now() at time zone 'Asia/Kolkata')::date + at) at time zone 'Asia/Kolkata';
$$;
create function test.push_is_set_up() returns void language sql as $$
  insert into vault.decrypted_secrets values ('push_function_url', 'https://push.test'), ('push_webhook_secret', 's3cret');
$$;

begin; -- a plan gets one reminder, in the shape the push function expects
do $$
declare
  aman uuid := test.person('Aman');
  gid uuid := test.gang(aman);
  starts timestamptz := now() + interval '20 minutes';
  plan uuid;
  sent net.sent;
begin
  insert into plans (group_id, created_by, kind, title, place, starts_at, created_at)
  values (gid, aman, 'lunch', 'Lunch together?', 'Mic Mac', starts, now() - interval '1 hour') returning id into plan;
  perform test.push_is_set_up();

  assert send_due_reminders() = 1, 'sent';
  select * into strict sent from net.sent;
  assert sent.url = 'https://push.test' and sent.headers ->> 'x-webhook-secret' = 's3cret', 'to the push function';
  assert sent.body ->> 'type' = 'INSERT' and sent.body ->> 'table' = 'reminders', 'looks like a webhook';
  assert sent.body -> 'record' = jsonb_build_object(
    'kind', 'plan', 'ref_id', plan, 'group_id', gid, 'type', 'lunch',
    'title', 'Lunch together?', 'place', 'Mic Mac', 'at', starts), sent.body ->> 'record';

  assert send_due_reminders() = 0, 'only once';

  update plans set starts_at = starts + interval '5 minutes' where id = plan;
  assert send_due_reminders() = 1, 'again if it moves';
end $$;
rollback;

begin; -- which plans are due
do $$
declare
  aman uuid := test.person('Aman');
  gid uuid := test.gang(aman);
  titles text[];
begin
  insert into plans (group_id, created_by, kind, title, starts_at, created_at) values
    (gid, aman, 'other', 'started',   now(),                         now() - interval '1 day'),
    (gid, aman, 'other', 'in 30 min', now() + interval '30 minutes', now() - interval '1 day'),
    (gid, aman, 'other', 'in 31 min', now() + interval '31 minutes', now() - interval '1 day'),
    (gid, aman, 'other', 'just made', now() + interval '20 minutes', now() - interval '5 minutes');
  perform test.push_is_set_up();
  perform send_due_reminders();
  select array_agg(body -> 'record' ->> 'title') into titles from net.sent;
  assert titles = array['in 30 min'], titles::text;
end $$;
rollback;

begin; -- exams: the evening before, 7 to 10 pm in India
do $$
declare
  aman uuid := test.person('Aman');
  gid uuid := test.gang(aman);
  today date := (now() at time zone 'Asia/Kolkata')::date;
  sent jsonb;
begin
  insert into exams (group_id, created_by, subject, kind, exam_date, created_at) values
    (gid, aman, 'Today',    'quiz',    today,     now() - interval '3 days'),
    (gid, aman, 'Tomorrow', 'midterm', today + 1, now() - interval '3 days'),
    (gid, aman, 'Later',    'endterm', today + 2, now() - interval '3 days'),
    (gid, aman, 'Added tonight', 'lab', today + 1, test.ist('19:01'));
  perform test.push_is_set_up();

  assert not exists (select 1 from test.reminders_at(test.ist('18:59'))), 'not before 7 pm';
  assert not exists (select 1 from test.reminders_at(test.ist('22:00'))), 'not from 10 pm';
  select r into strict sent from test.reminders_at(test.ist('19:05')) r;
  assert sent ->> 'title' = 'Tomorrow' and sent ->> 'kind' = 'exam' and sent ->> 'type' = 'midterm'
     and (sent ->> 'at')::date = today + 1, sent::text;
  assert not exists (select 1 from test.reminders_at(test.ist('19:10'))), 'only once';
end $$;
rollback;

begin; -- without push set up nothing is sent, or marked as sent
do $$
declare
  aman uuid := test.person('Aman');
  gid uuid := test.gang(aman);
begin
  insert into plans (group_id, created_by, kind, title, starts_at, created_at)
  values (gid, aman, 'study', 'DSA', now() + interval '20 minutes', now() - interval '1 hour');
  assert send_due_reminders() = 0, 'nothing sent';
  assert not exists (select 1 from reminders_sent), 'nothing marked';
  perform test.push_is_set_up();
  assert send_due_reminders() = 1, 'sent once push works';
end $$;
rollback;

begin; -- old records are tidied away
do $$
begin
  insert into reminders_sent (kind, ref_id, due_at, sent_at) values
    ('plan', gen_random_uuid(), now(), now() - interval '31 days'),
    ('plan', gen_random_uuid(), now(), now() - interval '29 days');
  perform test.push_is_set_up();
  perform send_due_reminders();
  assert (select count(*) from reminders_sent) = 1, 'only the recent one is left';
end $$;
rollback;

begin; -- people can't trigger reminders or see the log; the schedule runs every 5 minutes
do $$
declare
  aman uuid := test.person('Aman');
begin
  insert into reminders_sent (kind, ref_id, due_at) values ('plan', gen_random_uuid(), now());
  perform test.login(aman);
  perform test.fails('select public.send_due_reminders()', 'permission denied%');
  assert not exists (select 1 from reminders_sent), 'the log is hidden';
  perform test.logout();
  assert (select array_agg(schedule || ' ' || command) from cron.job)
    = array['*/5 * * * * select public.send_due_reminders()'], 'scheduled once, even after running 0014 twice';
end $$;
rollback;
