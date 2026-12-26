-- Pinned messages (migration 0013).

begin; -- pin, unpin, pin again
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
  gid uuid := test.gang(aman, riya);
  m bigint := test.message(gid, aman);
begin
  perform test.login(riya);
  perform pin_message(m);
  perform pin_message(m); -- twice is fine
  assert (select count(*) from message_pins where unpinned_at is null and pinned_by = riya) = 1, 'pinned once, by Riya';

  perform test.login(aman);
  perform unpin_message(m);
  assert (select unpinned_at is not null from message_pins where message_id = m), 'the row stays, for realtime';

  perform pin_message(m);
  assert (select unpinned_at is null and pinned_by = aman from message_pins where message_id = m), 'pinned again, by Aman';
end $$;
rollback;

begin; -- at most 3 per chat
do $$
declare
  aman uuid := test.person('Aman');
  gid uuid := test.gang(aman);
  other uuid := test.gang(aman);
  m bigint[] := array[test.message(gid, aman), test.message(gid, aman), test.message(gid, aman), test.message(gid, aman)];
  elsewhere bigint := test.message(other, aman);
begin
  perform test.login(aman);
  perform pin_message(m[1]), pin_message(m[2]), pin_message(m[3]);
  perform test.fails(format('select pin_message(%s)', m[4]), 'Only 3 messages can be pinned%');
  perform pin_message(elsewhere); -- other chats have their own 3
  perform unpin_message(m[1]);
  perform pin_message(m[4]);
end $$;
rollback;

begin; -- outsiders can't pin, unpin or see pins
do $$
declare
  aman uuid := test.person('Aman');
  stranger uuid := test.person('Stranger');
  gid uuid := test.gang(aman);
  m bigint := test.message(gid, aman);
begin
  perform test.login(aman);
  perform pin_message(m);
  perform test.login(stranger);
  perform test.fails(format('select pin_message(%s)', m), 'Couldn''t find that message');
  perform test.fails('select pin_message(-1)', 'Couldn''t find that message');
  perform test.fails(format('select unpin_message(%s)', m), 'You can''t unpin messages here');
  assert not exists (select 1 from message_pins), 'pins are hidden from outsiders';
end $$;
rollback;

begin; -- only through the functions
do $$
declare
  aman uuid := test.person('Aman');
  gid uuid := test.gang(aman);
  m bigint := test.message(gid, aman);
begin
  perform test.login(aman);
  perform test.fails(format('insert into message_pins (message_id, group_id) values (%s, %L)', m, gid), '%row-level security%');
end $$;
rollback;

begin; -- when only admins can send messages, only admins can pin
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
  gid uuid := test.gang(aman, riya);
  m bigint := test.message(gid, aman);
begin
  update groups set message_permission = 'admins' where id = gid;
  perform test.login(riya);
  perform test.fails(format('select pin_message(%s)', m), 'You can''t pin messages here');
  perform test.login(aman);
  perform pin_message(m);
  perform test.login(riya);
  perform test.fails(format('select unpin_message(%s)', m), 'You can''t unpin messages here');
end $$;
rollback;

begin; -- in a message request, only the person who sent it can pin
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
  gid uuid;
  m bigint;
begin
  perform test.login(aman);
  gid := (request_direct_chat(riya)).id;
  perform test.logout();
  m := test.message(gid, aman);
  perform test.login(riya);
  perform test.fails(format('select pin_message(%s)', m), 'You can''t pin messages here');
  perform test.login(aman);
  perform pin_message(m);
  perform test.login(riya);
  perform test.fails(format('select unpin_message(%s)', m), 'You can''t unpin messages here');
  perform respond_dm_request(gid, true);
  perform unpin_message(m);
end $$;
rollback;

begin; -- announcements and deleted messages can't be pinned
do $$
declare
  aman uuid := test.person('Aman');
  gid uuid := test.gang(aman);
  notice bigint;
  deleted bigint := test.message(gid, aman);
begin
  insert into messages (group_id, kind, body) values (gid, 'system', 'Riya joined the gang') returning id into notice;
  perform test.login(aman);
  perform delete_message_for_everyone(deleted);
  perform test.fails(format('select pin_message(%s)', notice), 'That message can''t be pinned');
  perform test.fails(format('select pin_message(%s)', deleted), 'That message can''t be pinned');
end $$;
rollback;

begin; -- people who join later don't see pins from before their history (the last 100 messages)
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
  gid uuid := test.gang(aman);
  too_old bigint := test.message(gid, aman);
  recent bigint;
begin
  perform test.message(gid, aman) from generate_series(1, 99);
  recent := test.message(gid, aman);
  perform test.login(aman);
  perform pin_message(too_old), pin_message(recent);
  perform test.logout();
  insert into group_members (group_id, user_id) values (gid, riya);
  perform test.login(riya);
  assert (select array_agg(message_id) from message_pins) = array[recent], 'only the recent pin';
  perform test.fails(format('select pin_message(%s)', too_old), 'Couldn''t find that message');
end $$;
rollback;
