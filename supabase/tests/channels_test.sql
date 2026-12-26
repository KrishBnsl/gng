-- Channels (migration 0017).

begin; -- every gang has announcements, and members come, go and change role with the gang
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
  dev uuid := test.person('Dev');
  gid uuid := test.gang(aman, riya);
  news uuid;
  lunch uuid;
begin
  assert (select count(*) from groups where parent_id = gid) = 1, 'made with the gang';
  select id into news from groups where parent_id = gid and announcements;
  assert (select array_agg(role order by role) from group_members where group_id = news) = array['admin', 'member'];

  perform test.login(riya);
  lunch := (create_channel(gid, '  #Lunch   plans ')).id;
  assert (select name = 'Lunch plans' and kind = 'channel' and parent_id = gid from groups where id = lunch), 'tidied up';
  assert (select count(*) from group_members where group_id = lunch) = 2;

  perform test.logout();
  insert into group_members (group_id, user_id) values (gid, dev);
  assert (select count(*) from group_members where user_id = dev) = 3, 'joining the gang joins its channels';

  perform test.login(aman);
  perform set_member_role(gid, dev, 'admin');
  assert (select count(*) from group_members where user_id = dev and role = 'admin') = 3, 'an admin in all of them';
  perform test.fails(format('select set_member_role(%L, %L, ''member'')', lunch, dev), 'roles are set in the gang');

  delete from group_members where group_id = lunch and user_id = aman;
  assert (select count(*) from group_members where user_id = aman) = 3, 'you can''t leave just a channel';
  delete from group_members where group_id = gid and user_id = aman;
  perform test.logout();
  assert (select count(*) from group_members where user_id = aman) = 0, 'leaving the gang leaves them all';
end $$;
rollback;

begin; -- the last admin leaves: the same person takes over everywhere
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
  dev uuid := test.person('Dev');
  gid uuid := test.gang(aman, riya, dev);
begin
  perform test.login(aman);
  perform create_channel(gid, 'trips');
  delete from group_members where group_id = gid and user_id = aman;
  perform test.logout();
  assert (select count(distinct user_id) = 1 and count(*) = 3 from group_members where role = 'admin'), 'one new admin, in the gang and both channels';
end $$;
rollback;

begin; -- who may make, name and delete them
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
  zoya uuid := test.person('Zoya');
  gid uuid := test.gang(aman, riya);
  news uuid := (select id from groups where parent_id = gid);
  trips uuid;
begin
  perform test.login(riya);
  trips := (create_channel(gid, 'trips')).id;
  perform test.fails(format('select create_channel(%L, ''TRIPS'')', gid), 'There''s already a channel%');
  perform test.fails(format('select create_channel(%L, '' # '')', gid), 'Channel names have%');
  perform test.fails(format('select create_channel(%L, ''rules'', ''info'', true)', gid), 'Only admins can%');
  perform test.fails(format('select create_channel(%L, ''deeper'')', trips), 'You can''t add channels here');
  assert (update_group_info(trips, 'road trips')).name = 'road trips', 'members may edit this gang, so its channels too';
  perform test.fails(format('select delete_channel(%L)', trips), 'Only admins can delete%');

  perform test.login(zoya);
  perform test.fails(format('select create_channel(%L, ''spam'')', gid), 'You can''t add channels here');
  assert (select count(*) from groups where id in (gid, trips)) = 0, 'outsiders see nothing';

  perform test.login(aman);
  perform update_group_permissions(gid, 'admins');
  perform test.fails(format('select update_group_permissions(%L, null, ''everyone'')', news), 'only admins post in announcements');
  perform test.fails(format('select delete_channel(%L)', news), 'Every gang keeps%');
  perform test.login(riya);
  perform test.fails(format('select create_channel(%L, ''more'')', gid), 'You can''t add channels here');
  perform test.fails(format('select update_group_info(%L, ''mine'')', trips), 'you are not allowed%');

  perform test.login(aman);
  perform delete_channel(trips);
  assert (select count(*) from groups where parent_id = gid) = 1;
  assert (select body from messages where group_id = gid order by id desc limit 1) = 'Aman deleted the channel #road trips';
  for i in 1..20 loop perform create_channel(gid, 'c' || i); end loop;
  perform test.fails(format('select create_channel(%L, ''one more'')', gid), 'A gang can have up to 20%');
end $$;
rollback;

begin; -- announcements: everyone reads, admins write
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
  gid uuid := test.gang(aman, riya);
  news uuid := (select id from groups where parent_id = gid);
  m bigint;
begin
  perform test.login(riya);
  perform test.fails(format('select test.message(%L, %L)', news, riya), '%row-level security%');
  perform test.fails(format('select start_call(%L, false)', news), 'only admins can start a call%');
  perform test.login(aman);
  m := test.message(news, aman);
  perform test.login(riya);
  assert (select count(*) from messages where id = m) = 1;
  assert (select unread_count = 1 and announcements and parent_id = gid from my_channels()), 'unread, in her list of channels';
  assert (select count(*) from my_conversations()) = 1, 'which older versions of the app don''t get';
  perform mark_seen(news, m, m);
  assert (select unread_count from my_channels()) = 0;
end $$;
rollback;

begin; -- muting carries over to new channels, and joining wakes phones once
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
  gid uuid := test.gang(aman, riya);
  before int;
begin
  insert into vault.decrypted_secrets values ('push_function_url', 'x'), ('push_webhook_secret', 'y') on conflict do nothing;
  perform test.login(riya);
  update group_members set muted_until = now() + interval '1 day' where group_id = gid;
  perform test.login(aman);
  perform create_channel(gid, 'trips');
  perform test.login(riya);
  assert (select muted_until > now() from my_channels() where name = 'trips'), 'muted like the gang';
  update group_members set muted_until = null where group_id = (select id from my_channels() where name = 'trips');
  assert (select muted_until > now() from group_members where group_id = gid and user_id = riya), 'unmuting one leaves the gang muted';
  update group_members set muted_until = null where group_id = gid;
  assert (select count(*) from my_channels() where muted_until is not null) = 0, 'unmuting the gang unmutes them all';
  perform test.logout();
  select count(*) into before from net.sent;
  insert into group_members (group_id, user_id) values (gid, test.person('Dev'));
  assert (select count(*) from net.sent where body ->> 'table' = 'group_members' and id > before) = 1, 'one push, not one per channel';
end $$;
rollback;

begin; -- deleting a gang takes its channels along
do $$
declare
  aman uuid := test.person('Aman');
  gid uuid := test.gang(aman);
begin
  delete from groups where id = gid;
  assert (select count(*) from groups) = 0 and (select count(*) from group_members) = 0;
end $$;
rollback;
