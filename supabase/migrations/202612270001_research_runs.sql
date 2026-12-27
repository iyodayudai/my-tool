-- In SQL Editor, set app.research_owner_uid to the existing app user's UUID
-- with SET before running this migration. Keep the UUID substitution local.
begin;

create table public.research_runs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  parent_id uuid,
  title text not null check (char_length(btrim(title)) between 1 and 160),
  repo_url text check (char_length(repo_url) <= 500),
  instructions text not null check (char_length(btrim(instructions)) between 1 and 12000),
  status text not null default 'queued'
    check (status in ('queued', 'running', 'review', 'done', 'failed')),
  reference text not null default '' check (char_length(reference) <= 400),
  report text not null default '' check (char_length(report) <= 100000),
  revision integer not null default 0 check (revision >= 0),
  created_at timestamptz not null default now(),
  unique (owner_id, id),
  foreign key (owner_id, parent_id) references public.research_runs(owner_id, id)
);

create index research_runs_owner_recent
  on public.research_runs(owner_id, created_at desc, id desc);

alter table public.research_runs enable row level security;
revoke all on public.research_runs from public, anon, authenticated;
grant select on public.research_runs to authenticated;
grant insert (owner_id, parent_id, title, repo_url, instructions)
  on public.research_runs to authenticated;
grant update (status, reference, report, revision)
  on public.research_runs to authenticated;

do $policy$
declare
  owner_uid uuid := nullif(current_setting('app.research_owner_uid', true), '')::uuid;
begin
  if owner_uid is null or not exists (select 1 from auth.users where id = owner_uid) then
    raise exception 'Set app.research_owner_uid to an existing app user UUID';
  end if;

  execute format(
    'create policy research_owner_only on public.research_runs for all to authenticated
       using ((select auth.uid()) = %L::uuid and owner_id = (select auth.uid()))
       with check ((select auth.uid()) = %L::uuid and owner_id = (select auth.uid()))',
    owner_uid, owner_uid
  );
end
$policy$;

commit;
