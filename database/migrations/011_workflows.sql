grant select(processed_at) on nexus.telegram_updates to nexus_api;
create table nexus.workflow_runs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references nexus.projects,
  workflow_id text not null,
  period_start date not null,
  output jsonb not null,
  created_at timestamptz not null default now(),
  unique(project_id,workflow_id,period_start)
);
alter table nexus.workflow_runs enable row level security;
create policy workflow_read on nexus.workflow_runs for select using(nexus.has_project(project_id));
create policy workflow_insert on nexus.workflow_runs for insert with check(nexus.has_project(project_id,true));
grant select,insert on nexus.workflow_runs to nexus_api;
