-- Synced stickers (migration 0016).

begin; -- only yours, stamped by the server, and removing keeps the row
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
  a text := repeat('a', 32);
begin
  perform test.login(aman);
  insert into stickers (id, updated_at) values (a, '2001-01-01');
  assert (select updated_at > now() - interval '1 minute' and deleted_at is null from stickers), 'the server''s time';
  insert into stickers (id, deleted_at) values (a, '2001-01-01') on conflict (user_id, id) do update set deleted_at = excluded.deleted_at;
  assert (select deleted_at > now() - interval '1 minute' from stickers), 'removed, and still there to tell other devices';
  update stickers set deleted_at = null;
  assert (select deleted_at is null from stickers), 'added again';
  perform test.fails(format('insert into stickers (user_id, id) values (%L, %L)', riya, a), '%row-level security%');
  perform test.fails('insert into stickers (id) values (''../x'')', '%check constraint%');

  perform test.login(riya);
  assert (select count(*) from stickers) = 0, 'Riya sees none of Aman''s';
  update stickers set deleted_at = now();
  perform test.login(aman);
  assert (select deleted_at is null from stickers), 'or changes them';
end $$;
rollback;

begin; -- at most 500, not counting removed ones
do $$
declare
  aman uuid := test.person('Aman');
begin
  perform test.login(aman);
  insert into stickers (id) select md5(i::text) from generate_series(1, 500) i;
  perform test.fails('insert into stickers (id) values (md5(''x''))', 'You can sync up to 500%');
  update stickers set deleted_at = now() where id = md5('1');
  insert into stickers (id) values (md5('x'));
end $$;
rollback;

begin; -- the key: one per account, replaced only for a new phone, which starts over
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
begin
  insert into user_keys (user_id, public_key, key_id) values (aman, 'p', 'old'), (riya, 'p', 'r');
  perform test.login(aman);
  insert into sticker_keys (key_id, wrapped_key) values ('old', 'w1');
  insert into stickers (id) values (repeat('a', 32));
  perform test.fails('insert into sticker_keys (key_id, wrapped_key) values (''old'', ''w2'')', '%duplicate key%');
  perform test.fails('select replace_sticker_key(''old'', ''new'', ''w2'')', 'not the account%');
  assert not replace_sticker_key('old', 'old', 'w2'), 'nothing to replace';
  assert (select count(*) from stickers) = 1, 'and nothing lost';

  perform test.logout();
  update user_keys set key_id = 'new' where user_id = aman;
  perform test.login(aman);
  assert replace_sticker_key('old', 'new', 'w2');
  assert (select wrapped_key from sticker_keys) = 'w2' and (select count(*) from stickers) = 0, 'started over';
  assert not replace_sticker_key('old', 'new', 'w3'), 'the second device uses the first one''s key';

  perform test.login(riya);
  assert (select count(*) from sticker_keys) = 0;
end $$;
rollback;

begin; -- files: your own folder only
do $$
declare
  aman uuid := test.person('Aman');
  riya uuid := test.person('Riya');
begin
  execute 'grant usage on schema storage to authenticated';
  execute 'grant all on storage.objects to authenticated';
  perform test.login(aman);
  insert into storage.objects (bucket_id, name) values ('stickers', aman || '/x');
  perform test.fails(format('insert into storage.objects (bucket_id, name) values (''stickers'', %L)', riya || '/x'), '%row-level security%');
  perform test.login(riya);
  assert (select count(*) from storage.objects where bucket_id = 'stickers') = 0;
end $$;
rollback;
