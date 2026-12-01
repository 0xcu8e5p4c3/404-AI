create table nexus.voice_usage (
  project_id uuid not null,
  render_job_id uuid not null,
  attempt integer not null,
  scene_id text not null,
  characters integer not null check(characters>0),
  created_at timestamptz not null default now(),
  primary key(render_job_id,attempt,scene_id),
  foreign key(project_id,render_job_id) references nexus.render_jobs(project_id,id)
);
create index voice_monthly on nexus.voice_usage(project_id,created_at);
alter table nexus.voice_usage enable row level security;
create policy voice_read on nexus.voice_usage for select using(nexus.has_project(project_id));
create policy voice_insert on nexus.voice_usage for insert with check(nexus.has_project(project_id,true));
grant select,insert on nexus.voice_usage to nexus_api;
