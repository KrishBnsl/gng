-- Poll votes, and what deleting a message cleans up (migration 0013).

begin; -- vote, change it, take it back
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
  gid uuid := test.gang(aman, riya);
  m bigint := test.message(gid, aman);
begin
  perform test.login(riya);
  perform test.vote(gid, m, 'first');
  perform test.vote(gid, m, 'second');
  perform test.login(aman);
  perform test.vote(gid, m, 'mine');
  assert (select array_agg(ciphertext order by ciphertext) from poll_votes) = array['mine', 'second'], 'one vote each, the latest';

  perform test.login(riya);
  perform test.vote(gid, m, null);
  assert (select ciphertext is null and epoch is null from poll_votes where user_id = riya), 'taken back, but the row stays';
end $$;
rollback;

begin; -- nobody can vote for, or change, someone else
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
  gid uuid := test.gang(aman, riya);
  m bigint := test.message(gid, aman);
  changed int;
begin
  perform test.login(riya);
  perform test.fails(
    format('insert into poll_votes (message_id, user_id, group_id, epoch, ciphertext) values (%s, %L, %L, 1, ''x'')', m, aman, gid),
    '%row-level security%');
  perform test.vote(gid, m, 'riya');
  perform test.login(aman);
  update poll_votes set ciphertext = 'changed' where user_id = riya;
  get diagnostics changed = row_count;
  assert changed = 0, 'Riya''s vote is out of reach';
end $$;
rollback;

begin; -- outsiders can't vote or see votes, nor can people who left
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
  stranger uuid := test.person('Stranger');
  gid uuid := test.gang(aman, riya);
  own uuid := test.gang(stranger);
  m bigint := test.message(gid, aman);
begin
  perform test.login(riya);
  perform test.vote(gid, m, 'riya');

  perform test.login(stranger);
  assert not exists (select 1 from poll_votes), 'votes are hidden from outsiders';
  perform test.fails(format('select test.vote(%L, %s, ''x'')', gid, m), '%row-level security%');
  -- Nor by claiming the message is in a chat of theirs.
  perform test.fails(format('select test.vote(%L, %s, ''x'')', own, m), '%row-level security%');

  perform test.logout();
  delete from group_members where group_id = gid and user_id = riya;
  perform test.login(riya);
  assert not exists (select 1 from poll_votes), 'votes are hidden once you leave';
  perform test.fails(format('select test.vote(%L, %s, ''x'')', gid, m), '%row-level security%');
end $$;
rollback;

begin; -- someone in two chats can't file a vote from one under the other
do $$
declare
  aman uuid := test.person('Aman');
  gid uuid := test.gang(aman);
  other uuid := test.gang(aman);
  m bigint := test.message(gid, aman);
begin
  perform test.login(aman);
  perform test.fails(format('select test.vote(%L, %s, ''x'')', other, m), '%row-level security%');
  perform test.vote(gid, m, 'x');
  perform test.fails(format('update poll_votes set group_id = %L where message_id = %s', other, m), '%row-level security%');
end $$;
rollback;

begin; -- votes only on messages people wrote, and not too long
do $$
declare
  aman uuid := test.person('Aman');
  gid uuid := test.gang(aman);
  m bigint := test.message(gid, aman);
  notice bigint;
begin
  insert into messages (group_id, kind, body) values (gid, 'system', 'Riya joined the gang') returning id into notice;
  perform test.login(aman);
  perform test.fails(format('select test.vote(%L, %s, ''x'')', gid, notice), '%row-level security%');
  perform test.fails(format('select test.vote(%L, %s, repeat(''x'', 513))', gid, m), '%check constraint%');
end $$;
rollback;

begin; -- deleting a poll for everyone clears its votes and unpins it
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
  gid uuid := test.gang(aman, riya);
  m bigint := test.message(gid, aman);
  other bigint := test.message(gid, aman);
begin
  perform test.login(riya);
  perform test.vote(gid, m, 'riya'), test.vote(gid, other, 'riya');
  perform pin_message(m), pin_message(other);
  perform test.fails(format('select delete_message_for_everyone(%s)', m), 'You can only delete your own messages');

  perform test.login(aman);
  perform delete_message_for_everyone(m);
  assert (select ciphertext is null and deleted_at is not null from messages where id = m), 'the message is wiped';
  assert (select array_agg(message_id) from poll_votes) = array[other], 'only its votes are gone';
  assert (select array_agg(message_id) from message_pins where unpinned_at is null) = array[other], 'only it is unpinned';
  perform test.fails(format('select test.vote(%L, %s, ''x'')', gid, m), '%row-level security%');
end $$;
rollback;

begin; -- a vote can be the only thing written with a key: people who lack that key still need it
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
  gid uuid := test.gang(aman, riya);
  m bigint := test.message(gid, aman, 1);
begin
  insert into user_keys (user_id, public_key, key_id) values (aman, 'pub-a', 'key-a'), (riya, 'pub-r', 'key-r');
  insert into conversation_keys (group_id, epoch, recipient_id, recipient_key_id, wrapped_key, created_by)
  values (gid, 1, aman, 'key-a', 'w', aman), (gid, 1, riya, 'key-r', 'w', aman), (gid, 2, aman, 'key-a', 'w', aman);
  perform test.login(aman);
  assert not exists (select 1 from key_shares_needed()), 'nothing was written with key 2 yet';
  perform test.vote(gid, m, 'aman', 2);
  assert (select array_agg((epoch, recipient_id)::text) from key_shares_needed()) = array[(2, riya)::text], 'Riya needs key 2';
end $$;
rollback;

begin; -- phones hear about pins and votes as they happen
do $$
begin
  assert (select count(*) from pg_publication_tables
          where pubname = 'supabase_realtime' and tablename in ('message_pins', 'poll_votes')) = 2, 'both are published';
end $$;
rollback;
