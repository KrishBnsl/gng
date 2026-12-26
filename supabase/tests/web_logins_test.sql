-- Logging in by QR code (migration 0019).

begin; -- left by a phone, taken once, by someone who isn't logged in, and never listed
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
begin
  perform test.login(aman);
  insert into web_logins (id, sealed, created_at) values ('0123456789abcdef', 'secret', '2001-01-01');
  assert (select count(*) from web_logins) = 0, 'not even your own';
  perform test.fails(format('insert into web_logins (id, sealed, user_id) values (''1123456789abcdef'', ''x'', %L)', riya), '%row-level security%');
  perform test.fails('insert into web_logins (id, sealed) values (''nope'', ''x'')', '%check constraint%');

  perform test.logout();
  assert (select created_at > now() - interval '1 minute' from web_logins), 'the server''s time';
  perform set_config('role', 'anon', true);
  assert (select count(*) from web_logins) = 0, 'nobody can list them';
  assert take_web_login('ffffffffffffffff') is null, 'not without the code';
  assert take_web_login('0123456789abcdef') = 'secret';
  assert take_web_login('0123456789abcdef') is null, 'only once';
end $$;
rollback;

begin; -- old ones don't work, and are cleared
do $$
declare
  aman uuid := test.person('Aman');
begin
  perform test.login(aman);
  insert into web_logins (id, sealed) values ('0123456789abcdef', 'secret');
  perform test.logout();
  update web_logins set created_at = now() - interval '11 minutes';
  assert take_web_login('0123456789abcdef') is null;
  perform test.login(aman);
  insert into web_logins (id, sealed) values ('1123456789abcdef', 'secret');
  perform test.logout();
  assert (select array_agg(id) from web_logins) = array['1123456789abcdef'];
end $$;
rollback;
