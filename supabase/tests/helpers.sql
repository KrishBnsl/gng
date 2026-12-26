-- Shorthand for the tests. Each test runs in a transaction that's rolled back.

create schema test;
grant usage on schema test to authenticated;

-- From here on, act as this person: row-level security applies, as it does for the app.
create function test.login(who uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', who::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

-- Back to the database owner, who sees and may do everything.
create function test.logout() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claim.sub', '', true);
end;
$$;

create function test.person(name text) returns uuid language plpgsql as $$
declare
  who uuid := gen_random_uuid();
begin
  insert into auth.users (id) values (who);
  insert into profiles (id, display_name) values (who, name);
  return who;
end;
$$;

create function test.gang(admin uuid, variadic members uuid[] default '{}') returns uuid language plpgsql as $$
declare
  gid uuid;
begin
  insert into groups (name, invite_code, created_by) values ('Gang', gen_random_uuid()::text, admin) returning id into gid;
  insert into group_members (group_id, user_id, role) values (gid, admin, 'admin');
  insert into group_members (group_id, user_id) select gid, unnest(members);
  return gid;
end;
$$;

create function test.message(gid uuid, sender uuid, epoch int default 1) returns bigint language sql as $$
  insert into messages (group_id, user_id, epoch, ciphertext) values (gid, sender, epoch, 'secret') returning id;
$$;

-- What the app does to vote: an upsert. Null takes the vote back.
create function test.vote(gid uuid, message bigint, choice text, epoch int default 1) returns void language sql as $$
  insert into poll_votes (message_id, group_id, epoch, ciphertext)
  values (message, gid, case when choice is not null then epoch end, choice)
  on conflict (message_id, user_id) do update
    set group_id = excluded.group_id, epoch = excluded.epoch, ciphertext = excluded.ciphertext;
$$;

-- [command] has to fail, with an error like [expected].
create function test.fails(command text, expected text) returns void language plpgsql as $$
begin
  begin
    execute command;
  exception when others then
    if sqlerrm not like expected then
      raise exception 'expected an error like "%", got "%"', expected, sqlerrm;
    end if;
    return;
  end;
  raise exception 'should have failed: %', command;
end;
$$;

create function test.push_is_set_up() returns void language sql as $$
  insert into vault.decrypted_secrets values ('push_function_url', 'https://push.test'), ('push_webhook_secret', 's3cret');
$$;
