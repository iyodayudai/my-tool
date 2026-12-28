-- In SQL Editor, set app.exercise_owner_uid to the existing app user's UUID
-- with SET before running this migration. Keep the UUID substitution local.
begin;

create table public.exercise_plans (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  plan_date date not null,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  note text not null default '' check (char_length(note) <= 1000),
  revision integer not null default 0 check (revision >= 0),
  created_at timestamptz not null default now(),
  unique (owner_id, id)
);

-- plan_id is null for achievements that were not planned. Deleting a plan keeps
-- its achievement and only clears the link. A plan has at most one achievement.
create table public.exercise_records (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  plan_id uuid,
  record_date date not null,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  note text not null default '' check (char_length(note) <= 1000),
  revision integer not null default 0 check (revision >= 0),
  created_at timestamptz not null default now(),
  unique (owner_id, plan_id),
  foreign key (owner_id, plan_id) references public.exercise_plans(owner_id, id)
    on delete set null (plan_id)
);

create index exercise_plans_owner_date on public.exercise_plans(owner_id, plan_date);
create index exercise_records_owner_date on public.exercise_records(owner_id, record_date desc);

alter table public.exercise_plans enable row level security;
alter table public.exercise_records enable row level security;
revoke all on public.exercise_plans, public.exercise_records from public, anon, authenticated;
grant select, delete on public.exercise_plans, public.exercise_records to authenticated;
grant insert (owner_id, plan_date, title, note) on public.exercise_plans to authenticated;
grant update (plan_date, title, note, revision) on public.exercise_plans to authenticated;
grant insert (owner_id, plan_id, record_date, title, note) on public.exercise_records to authenticated;
grant update (record_date, title, note, revision) on public.exercise_records to authenticated;

do $policy$
declare
  owner_uid uuid := nullif(current_setting('app.exercise_owner_uid', true), '')::uuid;
  target text;
  allowed text;
begin
  if owner_uid is null or not exists (select 1 from auth.users where id = owner_uid) then
    raise exception 'Set app.exercise_owner_uid to an existing app user UUID';
  end if;

  allowed := format(
    '((select auth.uid()) = %L::uuid and owner_id = (select auth.uid()))', owner_uid);

  foreach target in array array['exercise_plans', 'exercise_records'] loop
    execute format('create policy %I on public.%I for select to authenticated using %s',
      target || '_owner_select', target, allowed);
    execute format('create policy %I on public.%I for insert to authenticated with check %s',
      target || '_owner_insert', target, allowed);
    execute format('create policy %I on public.%I for update to authenticated using %s with check %s',
      target || '_owner_update', target, allowed, allowed);
    execute format('create policy %I on public.%I for delete to authenticated using %s',
      target || '_owner_delete', target, allowed);
  end loop;
end
$policy$;

commit;
