-- What a message request may and may not show (migration 0019).

begin;
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
  stranger uuid := test.person('Stranger');
  gang uuid := test.gang(aman, riya);
  dm uuid;
begin
  -- Aman shares a live location and has a class.
  perform test.login(aman);
  insert into timetable_slots (user_id, day, starts, ends, subject) values (aman, 1, '09:00', '10:00', 'DSA');
  insert into locations (mode, lat, lng, live_until) values ('live', 28.75, 77.11, now() + interval '1 hour');
  insert into lunch_logs (user_id, dish) values (aman, 'Momos');
  -- So does the stranger: the person who got the request sees nothing either.
  perform test.login(stranger);
  insert into timetable_slots (user_id, day, starts, ends, subject) values (stranger, 1, '09:00', '10:00', 'OS');
  insert into locations (mode, lat, lng, live_until) values ('live', 28.70, 77.10, now() + interval '1 hour');

  dm := (request_direct_chat(aman)).id;
  assert (select dm_status from groups where id = dm) = 'pending', 'a request';
  assert not exists (select 1 from group_presence(dm) where user_id = aman), 'no location before it is accepted';
  assert not exists (select 1 from timetable_slots where user_id = aman), 'no classes';
  assert not exists (select 1 from lunch_logs where user_id = aman), 'no lunch';
  assert not exists (select 1 from locations where user_id = aman), 'nor straight from the table';
  perform test.login(aman);
  assert not exists (select 1 from group_presence(dm) where user_id = stranger), 'the other way round too';
  assert not exists (select 1 from timetable_slots where user_id = stranger), 'the other way round too';
  assert exists (select 1 from timetable_slots where user_id = aman) and exists (select 1 from lunch_logs where user_id = aman), 'your own';

  -- A gang is as it was.
  perform test.login(riya);
  assert (select lat from group_presence(gang) where user_id = aman) = 28.75, 'gang-mates see it';
  assert exists (select 1 from timetable_slots where user_id = aman), 'and the classes';
  assert exists (select 1 from lunch_logs where user_id = aman), 'and lunch';
  assert not exists (select 1 from group_presence(dm)), 'not a member of that DM';

  -- And so is a DM, once it's accepted.
  perform test.login(aman);
  perform respond_dm_request(dm, true);
  perform test.login(stranger);
  assert not exists (select 1 from group_presence(dm) where user_id = aman), 'a location takes more than that (0020)';
  assert exists (select 1 from timetable_slots where user_id = aman), 'accepted';
end $$;
rollback;
