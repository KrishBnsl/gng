-- The parts of a Supabase database that the migrations rely on, for plain Postgres.

create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create schema extensions;

create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;

create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
create table storage.objects (bucket_id text, name text, owner uuid);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$
  select (string_to_array(name, '/'))[1 : cardinality(string_to_array(name, '/')) - 1];
$$;

create schema realtime;
create table realtime.messages (topic text);
alter table realtime.messages enable row level security;
create function realtime.topic() returns text language sql stable as $$ select ''::text $$;
create publication supabase_realtime;

create schema vault;
create table vault.decrypted_secrets (name text primary key, decrypted_secret text);

-- pg_net: remembers what would have been sent.
create schema net;
create table net.sent (id bigint generated always as identity, url text, body jsonb, headers jsonb);
create table net._http_response (id bigint, status_code int, timed_out boolean, error_msg text);
create function net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds int default 5000) returns bigint language sql as $$
  insert into net.sent (url, body, headers) values (url, body, headers) returning id;
$$;

-- pg_cron: remembers what was scheduled.
create schema cron;
create table cron.job (jobname text primary key, schedule text, command text);
create function cron.schedule(job_name text, schedule text, command text) returns bigint language sql as $$
  insert into cron.job values (job_name, schedule, command)
  on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command
  returning 1::bigint;
$$;
