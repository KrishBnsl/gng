-- Hidden chats and "share my spot" (migration 0020).

begin; -- what you hide is nobody else's business
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
  zoya uuid := test.person('Zoya');
  gang uuid := test.gang(aman, riya);
begin
  perform test.login(aman);
  insert into hidden_chats (group_id) values (gang);
  insert into hidden_chats (group_id) values (gang) on conflict (user_id, group_id) do nothing; -- what the app does, again
  assert (select count(*) from hidden_chats) = 1, 'mine';
  perform test.login(riya);
  assert not exists (select 1 from hidden_chats), 'not even someone in the same gang can tell';
  perform test.fails(format('insert into hidden_chats (user_id, group_id) values (%L, %L)', aman, gang), '%row-level security%');
  perform test.login(zoya);
  perform test.fails(format('insert into hidden_chats (group_id) values (%L)', gang), '%row-level security%');
  perform test.login(aman);
  delete from hidden_chats where group_id = gang;
  assert not exists (select 1 from hidden_chats), 'and shown again';
end $$;
rollback;

begin; -- a DM with someone outside your gangs shows your spot only while you share it there
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
  dev uuid := test.person('Dev');
  gang uuid := test.gang(aman, riya);
  dm uuid;
  close_dm uuid;
begin
  perform test.login(aman);
  insert into locations (mode, lat, lng, live_until) values ('live', 28.75, 77.11, now() + interval '1 hour');
  perform test.login(dev);
  dm := (request_direct_chat(aman)).id;
  perform test.login(aman);
  perform test.fails(format('insert into dm_spots (group_id) values (%L)', dm), '%row-level security%'); -- not before it's accepted
  perform respond_dm_request(dm, true);
  perform test.login(dev);
  assert not exists (select 1 from group_presence(dm)), 'accepting a chat is not sharing your location';
  perform test.fails(format('insert into dm_spots (group_id, user_id) values (%L, %L)', dm, aman), '%row-level security%');

  perform test.login(aman);
  insert into dm_spots (group_id) values (dm);
  insert into dm_spots (group_id) values (dm) on conflict (group_id, user_id) do nothing;
  perform test.login(dev);
  assert (select lat from group_presence(dm) where user_id = aman) = 28.75, 'now it is';
  assert not exists (select 1 from group_presence(gang)), 'not in that gang';
  perform test.login(aman);
  assert not exists (select 1 from group_presence(dm) where user_id = dev), 'and it goes one way';

  -- Only for that DM: the gang doesn't see it, nor does a DM with someone from the gang.
  update locations set dm_only = true;
  close_dm := (request_direct_chat(riya)).id;
  perform test.login(riya);
  assert not exists (select 1 from group_presence(gang) where user_id = aman), 'not the gang';
  assert not exists (select 1 from group_presence(close_dm) where user_id = aman), 'not a gang-mate in a DM';
  perform test.login(dev);
  assert exists (select 1 from group_presence(dm) where user_id = aman), 'still Dev';

  -- Shared with everyone again: a gang-mate sees it in the DM without the switch.
  perform test.login(aman);
  update locations set dm_only = false;
  assert exists (select 1 from group_presence(gang) where user_id = aman), 'your own, always';
  delete from dm_spots where group_id = dm;
  perform test.login(riya);
  assert exists (select 1 from group_presence(close_dm) where user_id = aman) and exists (select 1 from group_presence(gang) where user_id = aman), 'as before';
  perform test.login(dev);
  assert not exists (select 1 from group_presence(dm) where user_id = aman), 'switched off again';
end $$;
rollback;
