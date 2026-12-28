-- Linking a browser (migration 0015).

begin; -- left by the phone, picked up and cleared by the browser, for the same account only
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
begin
  perform test.login(aman);
  insert into web_links (id, sealed) values ('0123456789abcdef', 'x');
  assert (select sealed from web_links where id = '0123456789abcdef') = 'x', 'my browser can pick it up';

  perform test.login(riya);
  assert (select count(*) from web_links) = 0, 'nobody else sees it';
  delete from web_links;
  perform test.fails(format('insert into web_links (user_id, id, sealed) values (%L, %L, %L)', aman, 'aaaaaaaaaaaaaaaa', 'x'), '%row-level security%');

  perform test.login(aman);
  assert (select count(*) from web_links) = 1, 'nobody else can clear it';
  delete from web_links where id = '0123456789abcdef';
  assert (select count(*) from web_links) = 0, 'cleared';
end $$;
rollback;

begin; -- only for 10 minutes, whatever time the phone claims
do $$
declare
  aman uuid := test.person('Aman');
begin
  perform test.login(aman);
  insert into web_links (id, sealed, created_at) values ('0123456789abcdef', 'x', now() + interval '1 year');
  perform test.logout();
  assert (select created_at from web_links) = now(), 'the server decides the time';
  update web_links set created_at = now() - interval '11 minutes';

  perform test.login(aman);
  assert (select count(*) from web_links) = 0, 'too old to pick up';
  insert into web_links (id, sealed) values ('fedcba9876543210', 'y');
  perform test.logout();
  assert (select count(*) from web_links) = 1, 'the old one is gone';
end $$;
rollback;

begin; -- scheduled cleanup removes expired rows without a new link insert
do $$
declare
  aman uuid := test.person('Aman');
  cleanup text;
begin
  insert into web_links (user_id, id, sealed) values
    (aman, '0123456789abcdef', 'expired'), (aman, 'fedcba9876543210', 'fresh');
  update web_links set created_at = now() - interval '10 minutes' where sealed = 'expired';

  select command into strict cleanup from cron.job where jobname = 'gng-web-links-cleanup' and schedule = '* * * * *';
  execute cleanup;
  assert (select array_agg(sealed) from web_links) = array['fresh'], 'only the fresh link remains';
end $$;
rollback;

begin; -- no odd ids, nothing oversized
do $$
declare
  aman uuid := test.person('Aman');
begin
  perform test.login(aman);
  perform test.fails('insert into web_links (id, sealed) values (''nope'', ''x'')', '%check constraint%');
  perform test.fails('insert into web_links (id, sealed) values (''0123456789abcdef'', repeat(''x'', 4001))', '%check constraint%');
end $$;
rollback;
