-- Attendance, expenses, "I'm bored" and key backups (migration 0018).

begin; -- attendance and key backups are private, even inside a gang
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
  gid uuid := test.gang(aman, riya);
begin
  perform test.login(aman);
  insert into attendance (day, starts, subject, status) values (current_date, '09:00', 'DSA', 'went');
  insert into attendance_subjects (subject, went_before, total_before) values ('DSA', 18, 24);
  insert into key_backups (key_id, sealed) values ('k1', 'locked');
  perform test.fails('insert into attendance_subjects (subject, went_before, total_before) values (''OS'', 5, 4)', '%check constraint%');
  perform test.login(riya);
  assert not exists (select 1 from attendance) and not exists (select 1 from attendance_subjects) and not exists (select 1 from key_backups), 'hidden';
  perform test.fails(format('insert into attendance (user_id, day, starts, subject, status) values (%L, current_date, ''10:00'', ''OS'', ''missed'')', aman), '%row-level security%');
  perform test.fails(format('insert into key_backups (user_id, key_id, sealed) values (%L, ''k2'', ''mine now'')', aman), '%row-level security%');
end $$;
rollback;

begin; -- an expense: the shares have to add up, everyone sees it, and it's told in the chat
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
  zoya uuid := test.person('Zoya');
  gid uuid := test.gang(aman, riya);
  lunch uuid;
begin
  perform test.login(aman);
  lunch := add_expense(gid, ' Lunch ', 64050, aman, jsonb_build_object(aman, 32025, riya, 32025));
  assert (select title = 'Lunch' and amount = 64050 and kind = 'expense' from expenses where id = lunch);
  assert (select body from messages where group_id = gid order by id desc limit 1) = 'Aman paid ₹640.50 for Lunch';
  perform test.fails(format('select add_expense(%L, ''Chai'', 100, %L, %L)', gid, aman, jsonb_build_object(riya, 99)), 'The shares don''t add up');
  perform test.fails(format('select add_expense(%L, ''Chai'', 100, %L, ''{}'')', gid, aman), 'Pick who%');
  perform test.fails(format('select add_expense(%L, ''Chai'', 100, %L, %L)', gid, aman, jsonb_build_object(zoya, 100)), 'Someone in this%');
  perform test.fails(format('select add_expense(%L, ''Chai'', 0, %L, %L)', gid, aman, jsonb_build_object(riya, 0)), '%check constraint%');
  perform test.fails(format('select add_expense(%L, ''Chai'', 100, %L, %L)', gid, aman, jsonb_build_object(riya, 200, aman, -100)), '%check constraint%');
  perform test.fails(format('insert into expenses (group_id, paid_by, title, amount) values (%L, %L, ''Sneaky'', 1)', gid, riya), '%row-level security%');

  perform test.login(riya);
  assert (select count(*) from expense_shares) = 2, 'members see the shares';
  delete from expenses where id = lunch;
  assert exists (select 1 from expenses where id = lunch), 'only whoever added it can delete it';
  perform add_expense(gid, 'Settled', 32025, riya, jsonb_build_object(aman, 32025), 'payment');
  assert (select body from messages where group_id = gid order by id desc limit 1) = 'Riya paid Aman back ₹320.25';
  perform test.fails(format('select add_expense(%L, ''x'', 100, %L, %L, ''payment'')', gid, riya, jsonb_build_object(riya, 100)), 'A payment goes to one%');

  perform test.login(zoya);
  assert not exists (select 1 from expenses) and not exists (select 1 from expense_shares), 'not for outsiders';
  perform test.fails(format('select add_expense(%L, ''Chai'', 100, %L, %L)', gid, aman, jsonb_build_object(aman, 100)), 'not a member');

  perform test.login(aman);
  delete from expenses where id = lunch;
  assert (select count(*) from expense_shares) = 1, 'its shares go with it';
end $$;
rollback;

begin; -- "settle up" reminders: people who owe real money, for more than a couple of days
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
  dev uuid := test.person('Dev');
  gid uuid := test.gang(aman, riya, dev);
begin
  perform test.login(aman);
  perform add_expense(gid, 'Trip', 31500, aman, jsonb_build_object(aman, 10000, riya, 20000, dev, 1500));
  perform test.fails('select send_settle_reminders()', 'permission denied%');
  perform test.logout();
  assert send_settle_reminders() = 0, 'push isn''t set up';
  perform test.push_is_set_up();
  assert send_settle_reminders() = 0, 'too soon';
  update expenses set created_at = now() - interval '3 days';
  truncate net.sent;
  assert send_settle_reminders() = 1, 'Dev only owes ₹15';
  assert (select body -> 'record' ->> 'user_id' = riya::text and body -> 'record' ->> 'title' = '₹200' and body -> 'record' ->> 'kind' = 'settle' from net.sent);
  perform test.login(riya);
  perform add_expense(gid, 'Settled', 20000, riya, jsonb_build_object(aman, 20000), 'payment');
  perform test.logout();
  assert send_settle_reminders() = 0, 'paid back';
  assert (select schedule from cron.job where jobname = 'gng-settle-up') = '30 12 * * 0';
end $$;
rollback;

begin; -- bored: goes to whoever isn't in class, not too often, and not from class
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
  dev uuid := test.person('Dev');
  zoya uuid := test.person('Zoya');
  gid uuid := test.gang(aman, riya, dev);
  news uuid := (select id from groups where parent_id = gid);
  today int := extract(isodow from now() at time zone 'Asia/Kolkata');
  r jsonb;
begin
  -- Riya has class all day today, Dev never added his classes.
  insert into timetable_slots (user_id, day, starts, ends, subject) values (riya, today, '00:00', '23:59:59', 'Lab');
  perform test.push_is_set_up();
  truncate net.sent;
  perform test.login(aman);
  r := im_bored(gid);
  assert (r ->> 'asked')::int = 1, r::text;
  assert (r ->> 'free_until')::timestamptz <= now() + interval '2 hours' and (r ->> 'free_until')::timestamptz > now();
  perform test.fails(format('select im_bored(%L)', gid), 'You just asked%');
  perform test.fails(format('select im_bored(%L)', news), 'That only works in a gang');
  perform test.login(riya);
  assert (select count(*) from bored) = 1, 'the gang can see it';
  perform test.fails(format('select im_bored(%L)', gid), 'You have a class%');
  delete from bored;
  assert (select count(*) from bored) = 1, 'only yours';
  perform test.login(zoya);
  assert not exists (select 1 from bored);
  perform test.fails(format('select im_bored(%L)', gid), 'not a member');
  perform test.login(aman);
  delete from bored;
  assert not exists (select 1 from bored), 'found something to do';
  perform test.logout();
  assert (select body -> 'record' -> 'to' = to_jsonb(array[dev]) and body ->> 'table' = 'bored' from net.sent), 'only to Dev';
end $$;
rollback;
