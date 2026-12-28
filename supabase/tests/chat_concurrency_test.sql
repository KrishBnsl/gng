-- Exercise overlapping RPCs with independent sessions on the throwaway database.
begin;
create extension dblink;
create table test.chat_race_fixture as
select owner_id, member_id, gid, test.message(gid, owner_id) as mid
from (
  select *, test.gang(owner_id, member_id) as gid
  from (select test.person('Owner') as owner_id, test.person('Member') as member_id) people
) gang;
commit;

begin;
do $$
declare
  fixture test.chat_race_fixture;
  connection text := format('dbname=%L user=%L host=%L port=%L options=%L',
    current_database(), session_user, split_part(current_setting('unix_socket_directories'), ',', 1),
    current_setting('port'), '-c statement_timeout=5000');
  first_pid int;
  second_pid int;
  first_call uuid;
  second_call uuid;
  deadline timestamptz;
begin
  select * into strict fixture from test.chat_race_fixture;
  perform dblink_connect('first', connection);
  perform dblink_connect('second', connection);
  select pid into first_pid from dblink('first', 'select pg_backend_pid()') as r(pid int);
  select pid into second_pid from dblink('second', 'select pg_backend_pid()') as r(pid int);

  perform dblink_exec('first', format('begin; set local role authenticated; set local "request.jwt.claim.sub" = %L', fixture.owner_id));
  select id into first_call from dblink('first', format('select id from start_call(%L, false)', fixture.gid)) as r(id uuid);
  perform dblink_exec('second', format('begin; set local role authenticated; set local "request.jwt.claim.sub" = %L', fixture.member_id));
  perform dblink_send_query('second', format('select id from start_call(%L, true)', fixture.gid));
  deadline := clock_timestamp() + interval '2 seconds';
  while dblink_is_busy('second') = 1 and not (first_pid = any(pg_blocking_pids(second_pid))) loop
    assert clock_timestamp() < deadline, 'the second call start did not reach the first';
    perform pg_sleep(0.01);
  end loop;
  perform dblink_exec('first', 'commit');
  select id into second_call from dblink_get_result('second') as r(id uuid);
  perform * from dblink_get_result('second') as r(id uuid);
  perform dblink_exec('second', 'commit');
  assert first_call = second_call, 'both starters get the same call';
  assert (select count(*) from calls where group_id = fixture.gid and ended_at is null) = 1, 'one active call';
  assert (select count(*) from messages where group_id = fixture.gid and kind = 'call') = 1, 'one history entry';

  perform dblink_exec('first', format('begin; set local role authenticated; set local "request.jwt.claim.sub" = %L', fixture.owner_id));
  perform result from dblink('first', format('select delete_message_for_everyone(%L)', fixture.mid)) as r(result text);
  perform dblink_exec('second', format('begin; set local role authenticated; set local "request.jwt.claim.sub" = %L', fixture.member_id));
  perform dblink_send_query('second', format('select pin_message(%L)', fixture.mid));
  deadline := clock_timestamp() + interval '2 seconds';
  while dblink_is_busy('second') = 1 and not (first_pid = any(pg_blocking_pids(second_pid))) loop
    assert clock_timestamp() < deadline, 'the pin did not reach the delete';
    perform pg_sleep(0.01);
  end loop;
  perform dblink_exec('first', 'commit');
  perform * from dblink_get_result('second', false) as r(result text);
  assert dblink_error_message('second') like '%That message can''t be pinned%', 'a concurrent delete prevents pinning';
  assert not exists (select 1 from message_pins where message_id = fixture.mid and unpinned_at is null), 'the deleted message occupies no slot';

  perform dblink_disconnect('first');
  perform dblink_disconnect('second');
  delete from groups where id = fixture.gid;
  delete from auth.users where id in (fixture.owner_id, fixture.member_id);
end $$;
drop table test.chat_race_fixture;
drop extension dblink;
commit;
