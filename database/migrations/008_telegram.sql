create table nexus.telegram_updates (
  update_id bigint primary key,
  processed_at timestamptz not null default now()
);
grant insert,delete on nexus.telegram_updates to nexus_api;
create table nexus.team_meetings (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references nexus.projects,
  title text not null,
  summary text not null,
  task_id uuid,
  created_at timestamptz not null default now(),
  foreign key(project_id,task_id) references nexus.tasks(project_id,id)
);
alter table nexus.team_meetings enable row level security;
create policy meeting_read on nexus.team_meetings for select using(nexus.has_project(project_id));
create policy meeting_insert on nexus.team_meetings for insert with check(nexus.has_project(project_id,true));
grant select,insert on nexus.team_meetings to nexus_api;
