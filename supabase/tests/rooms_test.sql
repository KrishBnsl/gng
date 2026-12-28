-- Browsing together (migration 0025).

begin; -- who may use a room's channels
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
  dev uuid := test.person('Dev');
  gid uuid := test.gang(aman, riya);
  news uuid;
begin
  select id into news from groups where parent_id = gid and announcements;

  perform test.login(riya);
  assert can_use_room('room:' || gid), 'who''s there';
  assert can_use_room('room:' || gid || ':live'), 'and what they do';
  assert not can_use_room('room:' || gid || ':other'), 'nothing else';
  assert not can_use_room('typing:' || gid), 'only rooms';
  assert not can_use_room('room:nonsense'), 'a bad id is just refused';
  assert not can_use_room('room:' || news), 'only admins write in announcements';

  perform test.login(aman);
  assert can_use_room('room:' || news), 'and aman is one';

  perform test.login(dev);
  assert not can_use_room('room:' || gid), 'not in the gang';
  assert not can_use_room('room:' || gid || ':live');

  perform test.logout();
  delete from group_members where group_id = gid and user_id = riya;
  perform test.login(riya);
  assert not can_use_room('room:' || gid), 'not after leaving';
end $$;
rollback;

begin; -- a direct chat: only once it's accepted, and not after a block
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
  dm uuid;
begin
  insert into groups (name, invite_code, created_by, kind, dm_key, dm_status, requested_by)
  values ('dm', 'x-dm', aman, 'dm', least(aman::text, riya::text) || ':' || greatest(aman::text, riya::text), 'pending', aman) returning id into dm;
  insert into group_members (group_id, user_id) values (dm, aman), (dm, riya);

  perform test.login(aman);
  assert not can_use_room('room:' || dm), 'not in a request';
  perform test.logout();
  update groups set dm_status = 'accepted' where id = dm;
  perform test.login(aman);
  assert can_use_room('room:' || dm);
  perform test.logout();
  insert into blocks (blocker, blocked) values (riya, aman);
  perform test.login(aman);
  assert not can_use_room('room:' || dm), 'they blocked me';
  perform test.login(riya);
  assert not can_use_room('room:' || dm), 'nor for the one who did';
end $$;
rollback;

begin; -- the clock is the server's, in milliseconds
do $$
begin
  assert abs(server_time() - extract(epoch from clock_timestamp()) * 1000) < 1000;
end $$;
rollback;
