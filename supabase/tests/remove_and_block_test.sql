-- Removing someone from a gang, and blocking (migration 0022).

begin; -- who can remove whom, and what it takes along
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
  dev uuid := test.person('Dev');
  zoya uuid := test.person('Zoya');
  gid uuid := test.gang(aman, riya, dev);
  other uuid := test.gang(zoya);
  news uuid := (select id from groups where parent_id = gid);
begin
  perform test.login(riya);
  perform test.fails(format('select remove_member(%L, %L)', gid, dev), 'Only admins can remove%');
  perform test.login(zoya);
  perform test.fails(format('select remove_member(%L, %L)', gid, dev), 'Only admins can remove%');
  perform test.login(aman);
  perform test.fails(format('select remove_member(%L, %L)', gid, aman), 'To go yourself%');
  perform test.fails(format('select remove_member(%L, %L)', news, dev), 'You can only remove people from a gang');

  perform remove_member(gid, riya);
  perform remove_member(gid, riya); -- twice is fine
  assert (select count(*) from group_members where user_id = riya) = 0, 'out of the gang and its channels';
  assert (select array_agg(body) from messages where body like '%removed%') = array['Aman removed Riya'], 'said once';
  perform test.login(riya);
  assert not exists (select 1 from my_conversations()) and not exists (select 1 from my_channels()), 'gone from her list';
  assert not exists (select 1 from messages where group_id = gid), 'she reads nothing any more';
  assert (select group_id from group_removals) = gid, 'but her phone can tell why';
  perform test.fails(format('select test.message(%L, %L)', gid, riya), '%row-level security%');

  -- An admin can remove another admin; a gang always keeps one.
  perform test.login(aman);
  perform set_member_role(gid, dev, 'admin');
  perform test.login(dev);
  perform remove_member(gid, aman);
  perform test.logout();
  assert (select array_agg(user_id) from group_members where group_id = gid and role = 'admin') = array[dev];
end $$;
rollback;

begin; -- coming back: a day later, and only if an admin says yes
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
  dev uuid := test.person('Dev');
  gid uuid := test.gang(aman, riya, dev);
  code text := 'REJOIN';
begin
  update groups set invite_code = code where id = gid;
  perform test.login(dev);
  perform test.fails(format('select ask_to_rejoin(%L)', code), 'You can just join%');
  perform test.login(aman);
  perform remove_member(gid, riya);
  perform test.login(riya);
  perform test.fails(format('select join_group(%L)', code), 'You were removed%');
  perform test.fails(format('select ask_to_rejoin(%L)', code), 'You can''t ask yet%');
  update group_removals set removed_at = now() - interval '2 days';
  perform test.fails(format('select ask_to_rejoin(%L)', code), 'You can''t ask yet%'); -- she can't change that herself
  delete from group_removals;
  perform test.fails(format('select join_group(%L)', code), 'You were removed%');

  perform test.logout();
  update group_removals set removed_at = now() - interval '25 hours';
  perform test.login(riya);
  perform test.fails(format('select join_group(%L)', code), 'You were removed%');
  perform ask_to_rejoin(code);
  perform ask_to_rejoin(code);
  perform test.fails(format('select answer_rejoin(%L, %L, true)', gid, riya), 'Only admins%');
  assert not exists (select 1 from rejoin_requests(gid));
  perform test.login(dev);
  perform test.fails(format('select answer_rejoin(%L, %L, true)', gid, riya), 'Only admins%');
  assert not exists (select 1 from rejoin_requests(gid)) and not exists (select 1 from group_removals), 'just for admins';
  assert (select count(*) from messages where body like 'Riya wants to come back%') = 1, 'said once';

  -- No: another day.
  perform test.login(aman);
  assert (select display_name from rejoin_requests(gid)) = 'Riya';
  perform answer_rejoin(gid, riya, false);
  assert not exists (select 1 from rejoin_requests(gid));
  perform test.login(riya);
  perform test.fails(format('select ask_to_rejoin(%L)', code), 'You can''t ask yet%');

  -- Yes: back in the gang and its channels, as a member.
  perform test.logout();
  update group_removals set removed_at = now() - interval '25 hours';
  perform test.login(riya);
  perform ask_to_rejoin(code);
  perform test.login(aman);
  perform answer_rejoin(gid, riya, true);
  perform answer_rejoin(gid, riya, true);
  perform test.login(riya);
  assert (select array_agg(role) from group_members where user_id = riya) = array['member', 'member'];
  assert not exists (select 1 from group_removals);
  delete from group_members where group_id = gid and user_id = riya;
  assert (join_group(code)).id = gid, 'whoever leaves by themselves can still just come back';
end $$;
rollback;

begin; -- a block closes the DM both ways, and leaves gangs alone
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
  gid uuid := test.gang(aman, riya);
  dm uuid;
  m bigint;
  hers bigint;
begin
  perform test.login(riya);
  insert into timetable_slots (user_id, day, starts, ends, subject) values (riya, 1, '09:00', '10:00', 'DSA');
  dm := (request_direct_chat(aman)).id;
  m := test.message(dm, riya);
  insert into dm_spots (group_id) values (dm);
  perform publish_epoch(dm, 1, jsonb_build_array(jsonb_build_object('recipient_id', riya, 'recipient_key_id', 'k', 'wrapped_key', 'w')));
  perform test.login(aman);
  hers := test.message(dm, aman);
  perform start_call(dm, false);

  perform test.fails(format('select set_blocked(%L, true)', aman), 'You can''t block yourself');
  perform set_blocked(riya, true);
  perform set_blocked(riya, true);
  assert (select display_name from my_blocks()) = 'Riya';
  assert not exists (select 1 from calls where group_id = dm and ended_at is null), 'the call is over';
  assert not exists (select 1 from dm_spots), 'and so is sharing a spot';
  perform test.fails(format('select test.message(%L, %L)', dm, aman), 'This can''t be sent');

  perform test.login(riya);
  assert not exists (select 1 from blocks) and not exists (select 1 from my_blocks()), 'she isn''t told';
  perform test.fails(format('select dm_is_blocked(%L)', dm), 'permission denied%');
  perform test.fails(format('select test.message(%L, %L)', dm, riya), 'This can''t be sent');
  perform test.fails(format('select edit_message(%s, 1, ''psst'')', m), 'This can''t be sent');
  perform test.fails(format('select start_call(%L, true)', dm), 'This can''t be sent');
  perform test.fails(format('insert into plans (group_id, created_by, kind, title, starts_at) values (%L, %L, ''lunch'', ''talk to me'', now())', dm, riya), 'This can''t be sent');
  perform test.fails(format('select add_expense(%L, ''talk to me'', 100, %L, ''{"%s": 100}'')', dm, riya, aman), 'This can''t be sent');
  perform test.fails(format('insert into reactions (message_id, group_id, epoch, ciphertext) values (%s, %L, 1, ''x'')', hers, dm), 'This can''t be sent');
  perform test.fails(format('insert into dm_spots (group_id) values (%L)', dm), 'This can''t be sent');
  perform delete_message_for_everyone(m); -- taking something back is fine
  assert (request_direct_chat(aman)).id = dm, 'what was said can still be read';
  assert not exists (select 1 from search_people('aman')), 'she doesn''t find him';

  -- The gang.
  perform test.message(gid, riya);
  perform start_call(gid, false);
  perform test.login(aman);
  perform test.message(gid, aman);
  assert exists (select 1 from timetable_slots where user_id = riya), 'still gang-mates';
  assert exists (select 1 from search_people('riya')), 'he finds her, to unblock her';

  -- Without a gang there's just the public card.
  perform test.logout();
  delete from groups where id = gid;
  perform test.login(aman);
  assert not exists (select 1 from timetable_slots where user_id = riya) and not exists (select 1 from profiles where id = riya);
  assert (select profiles ->> 'display_name' = 'Riya' and not profiles ? 'birthday' from group_member_profiles(dm) where user_id = riya);

  perform set_blocked(riya, false);
  perform test.message(dm, aman);
  perform test.login(riya);
  perform test.message(dm, riya);
end $$;
rollback;

begin; -- blocked people can't send requests, a no lasts a week, and leaving a DM isn't undone
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
  zoya uuid := test.person('Zoya');
  dm uuid;
begin
  -- Blocking someone who sent a request takes the request away.
  perform test.login(zoya);
  dm := (request_direct_chat(aman)).id;
  perform test.login(aman);
  perform set_blocked(zoya, true);
  assert not exists (select 1 from my_conversations());
  perform test.fails(format('select request_direct_chat(%L)', zoya), 'You blocked them%');
  perform test.login(zoya);
  perform test.fails(format('select request_direct_chat(%L)', aman), 'You can''t message this person right now');
  perform test.fails(format('select open_direct_chat(%L)', aman), 'You can''t message this person right now');

  -- A no: the same answer as for a block.
  perform test.login(riya);
  dm := (request_direct_chat(aman)).id;
  perform test.message(dm, riya);
  perform test.login(aman);
  perform respond_dm_request(dm, false);
  perform test.login(riya);
  perform test.fails(format('select request_direct_chat(%L)', aman), 'You can''t message this person right now');
  assert not exists (select 1 from dm_declines);
  -- He can change his mind.
  perform test.login(aman);
  dm := (request_direct_chat(riya)).id;
  perform test.login(riya);
  assert (request_direct_chat(aman)).dm_status = 'accepted';
  perform test.message(dm, riya);
  perform test.login(aman);
  perform test.message(dm, aman);

  -- He leaves: she can only ask, also when she asks twice or they share a gang by now.
  delete from group_members where group_id = dm and user_id = aman;
  perform test.logout();
  perform test.gang(aman, riya);
  perform test.login(riya);
  assert (request_direct_chat(aman)).dm_status = 'pending';
  assert (request_direct_chat(aman)).dm_status = 'pending';
  perform test.login(aman);
  assert (select requested_by from my_conversations() where kind = 'dm') = riya, 'a request';
  perform respond_dm_request(dm, false);
  assert not exists (select 1 from my_conversations() where kind = 'dm');
  perform test.login(riya);
  assert (select count(*) from messages where group_id = dm) = 2, 'she keeps what was said';
  perform test.fails(format('select request_direct_chat(%L)', aman), 'You can''t message this person right now');
  perform test.logout();
  update dm_declines set declined_at = now() - interval '8 days';
  perform test.login(riya);
  perform request_direct_chat(aman);
  perform test.login(aman);
  perform respond_dm_request(dm, true);
  perform test.message(dm, aman);
end $$;
rollback;
