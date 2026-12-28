-- Settling up with people who left, blocking after leaving, one call at a time, and reminders that failed (migration 0023).

begin; -- a debt can be settled after someone left
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
  dev uuid := test.person('Dev');
  zoya uuid := test.person('Zoya');
  gid uuid := test.gang(aman, riya, dev);
begin
  perform test.login(aman);
  perform add_expense(gid, 'Lunch', 30000, aman, jsonb_build_object(aman, 10000, riya, 10000, dev, 10000));
  assert not exists (select 1 from past_expense_people(gid)), 'everyone is still here';
  perform remove_member(gid, riya);
  assert (select display_name from past_expense_people(gid)) = 'Riya', 'so the list can say who it is';
  perform test.fails(format('select add_expense(%L, ''Chai'', 1000, %L, ''{"%s": 1000}'')', gid, aman, riya), 'Someone in this isn''t in the gang%');
  perform test.fails(format('select add_expense(%L, ''Settled up'', 1000, %L, ''{"%s": 1000}'', ''payment'')', gid, zoya, aman), 'Someone in this isn''t in the gang%');
  perform add_expense(gid, 'Settled up', 10000, riya, jsonb_build_object(aman, 10000), 'payment');
  assert (select body from messages where group_id = gid order by id desc limit 1) = 'Riya paid Aman back ₹100';
  -- The other way round: owing someone who left.
  perform test.login(dev);
  perform add_expense(gid, 'Cab', 5000, dev, jsonb_build_object(aman, 5000));
  delete from group_members where group_id = gid and user_id = dev;
  perform test.fails(format('select * from add_expense(%L, ''Settled up'', 5000, %L, ''{"%s": 5000}'', ''payment'')', gid, aman, dev), 'not a member');
  assert not exists (select 1 from past_expense_people(gid)), 'nothing for outsiders';
  perform test.login(aman);
  perform add_expense(gid, 'Settled up', 5000, aman, jsonb_build_object(dev, 5000), 'payment');
end $$;
rollback;

begin; -- settle-up reminders are about old debts only
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
  dev uuid := test.person('Dev');
  gid uuid := test.gang(aman, riya, dev);
  old uuid;
begin
  perform test.push_is_set_up();
  perform test.login(aman);
  old := add_expense(gid, 'Old', 10000, aman, jsonb_build_object(dev, 10000));
  perform test.logout();
  update expenses set created_at = now() - interval '3 days' where id = old;
  perform test.login(aman);
  perform add_expense(gid, 'Today', 10000, aman, jsonb_build_object(riya, 10000));
  perform test.logout();
  truncate net.sent;
  assert send_settle_reminders() = 1;
  assert (select body -> 'record' ->> 'user_id' from net.sent) = dev::text, 'not Riya, who owes it since today';
  -- Paid back, and owing again since today.
  perform test.login(dev);
  perform add_expense(gid, 'Settled up', 10000, dev, jsonb_build_object(aman, 10000), 'payment');
  perform test.login(aman);
  perform add_expense(gid, 'Snacks', 9000, aman, jsonb_build_object(dev, 9000));
  perform test.logout();
  assert send_settle_reminders() = 0;
end $$;
rollback;

begin; -- blocking someone who asked again after you left: they keep their chat
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
  dm uuid;
begin
  perform test.login(riya);
  dm := (request_direct_chat(aman)).id;
  perform test.message(dm, riya);
  perform test.login(aman);
  perform respond_dm_request(dm, true);
  perform test.message(dm, aman);
  delete from group_members where group_id = dm and user_id = aman;
  perform test.login(riya);
  assert (request_direct_chat(aman)).dm_status = 'pending';
  perform test.login(aman);
  perform set_blocked(riya, true);
  assert not exists (select 1 from my_conversations()), 'gone for him';
  perform test.login(riya);
  assert (select count(*) from messages where group_id = dm) = 2, 'not for her';
  perform test.fails(format('select test.message(%L, %L)', dm, riya), 'This can''t be sent');
end $$;
rollback;

begin; -- the second to call joins the first one's call
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
  gid uuid := test.gang(aman, riya);
  first uuid;
begin
  perform test.login(aman);
  first := (start_call(gid, false)).id;
  assert exists (select 1 from pg_locks where locktype = 'advisory' and granted and pid = pg_backend_pid()), 'and whoever calls at that very moment waits for it';
  perform test.login(riya);
  assert (start_call(gid, true)).id = first;
end $$;
rollback;

begin; -- a reminder that failed goes out again; one that arrived, or may have, doesn't
do $$
declare
  aman uuid := test.person('Aman');
  gid uuid := test.gang(aman);
  request bigint;
begin
  perform test.push_is_set_up();
  insert into plans (group_id, created_by, kind, title, starts_at, created_at) values (gid, aman, 'lunch', 'Lunch', now() + interval '20 minutes', now() - interval '2 hours');
  assert send_due_reminders() = 1 and send_due_reminders() = 0, 'once, while there is no answer yet';
  select request_id into strict request from reminders_sent;
  insert into net._http_response values (request, 503, false, null);
  assert send_due_reminders() = 1, 'the push function was down';
  select request_id into strict request from reminders_sent;
  insert into net._http_response values (request, null, false, 'could not connect');
  assert send_due_reminders() = 1, 'or could not be reached';
  select request_id into strict request from reminders_sent;
  insert into net._http_response values (request, null, true, 'timeout');
  assert send_due_reminders() = 0, 'slow: it may well have arrived';
  update net._http_response set status_code = 200, timed_out = false where id = request;
  assert send_due_reminders() = 0;
end $$;
rollback;
