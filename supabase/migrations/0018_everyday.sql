-- gng 0018: attendance, shared expenses, "I'm bored", and a backup of your encryption key.
-- Run after 0017. Safe to run more than once. Deploy the `push` function again afterwards: "I'm bored" and the
-- Sunday "settle up" reminder go through it.

------------------------------------------------------------------------------
-- Attendance: yours alone, nobody else can see it
------------------------------------------------------------------------------

-- By subject and time rather than by timetable slot, so it survives editing your timetable.
create table if not exists public.attendance (
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  day     date not null,
  starts  time not null,
  subject text not null check (char_length(subject) between 1 and 40),
  status  text not null check (status in ('went', 'missed', 'cancelled')),
  primary key (user_id, day, starts, subject)
);
alter table public.attendance enable row level security;
drop policy if exists "own attendance" on public.attendance;
create policy "own attendance" on public.attendance for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- What you'd already attended before you started counting here, and the share you need.
create table if not exists public.attendance_subjects (
  user_id      uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  subject      text not null check (char_length(subject) between 1 and 40),
  went_before  int not null default 0,
  total_before int not null default 0,
  target       int not null default 75 check (target between 1 and 100),
  primary key (user_id, subject),
  check (went_before >= 0 and total_before between went_before and 500)
);
alter table public.attendance_subjects enable row level security;
drop policy if exists "own attendance subjects" on public.attendance_subjects;
create policy "own attendance subjects" on public.attendance_subjects for all using (user_id = auth.uid()) with check (user_id = auth.uid());

------------------------------------------------------------------------------
-- Shared expenses. Amounts are in paise, so they always add up.
------------------------------------------------------------------------------

-- A 'payment' is somebody paying somebody back: one share, for the person who got the money.
create table if not exists public.expenses (
  id         uuid primary key default gen_random_uuid(),
  group_id   uuid not null references public.groups (id) on delete cascade,
  created_by uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  paid_by    uuid not null references public.profiles (id) on delete cascade,
  kind       text not null default 'expense' check (kind in ('expense', 'payment')),
  title      text not null check (char_length(title) between 1 and 80),
  amount     int  not null check (amount between 1 and 100000000),
  created_at timestamptz not null default now()
);
create index if not exists expenses_group on public.expenses (group_id, created_at desc);
create table if not exists public.expense_shares (
  expense_id uuid not null references public.expenses (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  group_id   uuid not null references public.groups (id) on delete cascade,
  amount     int  not null check (amount > 0),
  primary key (expense_id, user_id)
);
create index if not exists expense_shares_group on public.expense_shares (group_id);
alter table public.expenses enable row level security;
alter table public.expense_shares enable row level security;
-- Only add_expense() adds them (so the shares always add up), and only whoever added one can take it out.
drop policy if exists "members read expenses" on public.expenses;
create policy "members read expenses" on public.expenses for select using (public.is_member(group_id));
drop policy if exists "creator deletes expense" on public.expenses;
create policy "creator deletes expense" on public.expenses for delete using (created_by = auth.uid() and public.is_member(group_id));
drop policy if exists "members read shares" on public.expense_shares;
create policy "members read shares" on public.expense_shares for select using (public.is_member(group_id));

create or replace function public.rupees(paise int) returns text
language sql immutable as $$
  select '₹' || case when paise % 100 = 0 then (paise / 100)::text else to_char(paise / 100.0, 'FM99999990.00') end;
$$;

-- p_shares: {"<user id>": paise, ...}, adding up to p_amount.
create or replace function public.add_expense(
  p_group uuid, p_title text, p_amount int, p_paid_by uuid, p_shares jsonb, p_kind text default 'expense'
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  new_id uuid;
  payer text;
  body text;
begin
  if not public.is_member(p_group) then raise exception 'not a member'; end if;
  if (select kind from groups where id = p_group) = 'channel' then raise exception 'Expenses belong to the gang'; end if;
  if jsonb_typeof(p_shares) is distinct from 'object' or p_shares = '{}'::jsonb then raise exception 'Pick who it''s for'; end if;
  if (select coalesce(sum(value::int), 0) from jsonb_each_text(p_shares)) <> p_amount then raise exception 'The shares don''t add up'; end if;
  if exists (select 1 from (select key::uuid as who from jsonb_object_keys(p_shares) key union select p_paid_by) x
             where not exists (select 1 from group_members m where m.group_id = p_group and m.user_id = x.who)) then
    raise exception 'Someone in this isn''t in the gang any more';
  end if;
  if p_kind = 'payment' and ((select count(*) from jsonb_object_keys(p_shares)) <> 1 or p_shares ? p_paid_by::text) then
    raise exception 'A payment goes to one other person';
  end if;

  insert into expenses (group_id, created_by, paid_by, kind, title, amount)
  values (p_group, auth.uid(), p_paid_by, p_kind, trim(p_title), p_amount) returning id into new_id;
  insert into expense_shares (expense_id, user_id, group_id, amount)
  select new_id, key::uuid, p_group, value::int from jsonb_each_text(p_shares);

  select display_name into payer from profiles where id = p_paid_by;
  if p_kind = 'payment' then
    body := payer || ' paid ' || (select display_name from profiles where id = (select key::uuid from jsonb_object_keys(p_shares) key))
            || ' back ' || rupees(p_amount);
  else
    body := payer || ' paid ' || rupees(p_amount) || ' for ' || trim(p_title);
  end if;
  insert into messages (group_id, user_id, body, kind) values (p_group, auth.uid(), body, 'system');
  return new_id;
end;
$$;
revoke execute on function public.add_expense(uuid, text, int, uuid, jsonb, text) from public, anon;
grant execute on function public.add_expense(uuid, text, int, uuid, jsonb, text) to authenticated;

-- What everyone's balance comes to, in every gang: positive is owed money, negative owes it.
create or replace function public.send_settle_reminders() returns int
language plpgsql security definer set search_path = public as $$
declare
  url text;
  secret text;
  r record;
  sent int := 0;
begin
  select decrypted_secret into url from vault.decrypted_secrets where name = 'push_function_url';
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'push_webhook_secret';
  if url is null or secret is null then return 0; end if;
  for r in
    select x.group_id, x.user_id, sum(x.paise) as balance
    from (select group_id, paid_by as user_id, amount as paise from expenses
          union all
          select group_id, user_id, -amount from expense_shares) x
    join group_members m on m.group_id = x.group_id and m.user_id = x.user_id
    group by x.group_id, x.user_id
    -- Not over a cup of chai, and not about something from yesterday.
    having sum(x.paise) <= -2000
       and (select min(e.created_at) from expenses e where e.group_id = x.group_id) < now() - interval '2 days'
  loop
    perform net.http_post(
      url := url,
      body := jsonb_build_object('type', 'INSERT', 'table', 'reminders', 'old_record', null, 'record',
        jsonb_build_object('kind', 'settle', 'ref_id', r.group_id, 'group_id', r.group_id, 'user_id', r.user_id,
                           'title', rupees((-r.balance)::int), 'at', now())),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', secret));
    sent := sent + 1;
  end loop;
  return sent;
end;
$$;
revoke execute on function public.send_settle_reminders() from public, anon, authenticated;
-- Sundays at 6 pm in India.
select cron.schedule('gng-settle-up', '30 12 * * 0', 'select public.send_settle_reminders()');

------------------------------------------------------------------------------
-- "I'm bored": tells the people who are free right now
------------------------------------------------------------------------------

create table if not exists public.bored (
  user_id     uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  group_id    uuid not null references public.groups (id) on delete cascade,
  created_at  timestamptz not null default now(),
  free_until  timestamptz not null,
  primary key (user_id, group_id)
);
create index if not exists bored_group on public.bored (group_id);
alter table public.bored enable row level security;
drop policy if exists "members see who's bored" on public.bored;
create policy "members see who's bored" on public.bored for select using (public.is_member(group_id));
drop policy if exists "not bored any more" on public.bored;
create policy "not bored any more" on public.bored for delete using (user_id = auth.uid());

-- Free until your next class, or for two hours. Returns {"free_until", "asked"}: how many people it went to.
create or replace function public.im_bored(gid uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  url text;
  secret text;
  ist timestamp := now() at time zone 'Asia/Kolkata';
  next_class time;
  till timestamptz;
  free uuid[];
begin
  if not public.is_member(gid) then raise exception 'not a member'; end if;
  if (select kind from groups where id = gid) <> 'gang' then raise exception 'That only works in a gang'; end if;
  if exists (select 1 from bored where user_id = auth.uid() and group_id = gid and created_at > now() - interval '30 minutes') then
    raise exception 'You just asked. Give them half an hour.';
  end if;
  if exists (select 1 from timetable_slots t where t.user_id = auth.uid() and t.day = extract(isodow from ist)
             and t.starts <= ist::time and t.ends > ist::time) then
    raise exception 'You have a class right now';
  end if;
  select min(t.starts) into next_class from timetable_slots t
  where t.user_id = auth.uid() and t.day = extract(isodow from ist) and t.starts > ist::time;
  till := least(now() + interval '2 hours', coalesce((ist::date + next_class) at time zone 'Asia/Kolkata', 'infinity'));

  -- Everyone who isn't in a class at the moment. People who never added their classes count as free.
  select coalesce(array_agg(m.user_id), '{}') into free from group_members m
  where m.group_id = gid and m.user_id <> auth.uid()
    and not exists (select 1 from timetable_slots t where t.user_id = m.user_id and t.day = extract(isodow from ist)
                    and t.starts <= ist::time and t.ends > ist::time);

  insert into bored (user_id, group_id, created_at, free_until) values (auth.uid(), gid, now(), till)
  on conflict (user_id, group_id) do update set created_at = excluded.created_at, free_until = excluded.free_until;

  select decrypted_secret into url from vault.decrypted_secrets where name = 'push_function_url';
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'push_webhook_secret';
  if url is not null and secret is not null and cardinality(free) > 0 then
    perform net.http_post(
      url := url,
      body := jsonb_build_object('type', 'INSERT', 'table', 'bored', 'old_record', null, 'record',
        jsonb_build_object('group_id', gid, 'user_id', auth.uid(), 'free_until', till, 'to', to_jsonb(free))),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-webhook-secret', secret));
  end if;
  return jsonb_build_object('free_until', till, 'asked', cardinality(free));
end;
$$;
revoke execute on function public.im_bored(uuid) from public, anon;
grant execute on function public.im_bored(uuid) to authenticated;

------------------------------------------------------------------------------
-- A backup of your encryption key, locked with a recovery code only you have
------------------------------------------------------------------------------

-- With it, a new phone reads everything the old one could, without waiting for a friend's phone to share the
-- keys again. The code has 125 random bits and never leaves the phone, so what's stored here is no use without it.
create table if not exists public.key_backups (
  user_id    uuid primary key default auth.uid() references public.profiles (id) on delete cascade,
  key_id     text not null,
  sealed     text not null check (char_length(sealed) <= 4000),
  created_at timestamptz not null default now()
);
alter table public.key_backups enable row level security;
drop policy if exists "own key backup" on public.key_backups;
create policy "own key backup" on public.key_backups for all using (user_id = auth.uid()) with check (user_id = auth.uid());

------------------------------------------------------------------------------
-- Realtime
------------------------------------------------------------------------------

do $$
declare
  tbl text;
begin
  foreach tbl in array array['expenses', 'bored'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = tbl) then
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    end if;
  end loop;
end $$;
