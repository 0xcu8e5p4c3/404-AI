create table nexus.render_jobs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references nexus.projects,
  channel_id uuid not null,
  content_id uuid not null,
  state text not null default 'queued' check (state in ('queued','running','verified','failed')),
  manifest jsonb not null,
  lease_token uuid,
  lease_expires_at timestamptz,
  attempt integer not null default 0,
  progress integer not null default 0 check (progress between 0 and 100),
  available_at timestamptz not null default now(),
  result jsonb,
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id,id),
  foreign key (project_id,channel_id) references nexus.channels (project_id,id)
);
create index render_queue on nexus.render_jobs (available_at,created_at) where state in ('queued','running');
create table nexus.render_attempts (
  project_id uuid not null,
  job_id uuid not null,
  attempt integer not null,
  worker_version text not null,
  state text not null check (state in ('running','verified','failed','expired')),
  error_code text,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  primary key (job_id,attempt),
  foreign key (project_id,job_id) references nexus.render_jobs (project_id,id)
);
alter table nexus.render_jobs enable row level security;
alter table nexus.render_attempts enable row level security;
create policy render_read on nexus.render_jobs for select using (nexus.has_project(project_id));
create policy render_write on nexus.render_jobs for all
  using (nexus.has_project(project_id,true)) with check (nexus.has_project(project_id,true));
create policy render_attempt_read on nexus.render_attempts for select using (nexus.has_project(project_id));
create policy render_attempt_write on nexus.render_attempts for all
  using (nexus.has_project(project_id,true)) with check (nexus.has_project(project_id,true));
grant select, insert on nexus.render_jobs,nexus.render_attempts to nexus_api;
grant update (state,lease_token,lease_expires_at,attempt,progress,available_at,result,error_code,updated_at) on nexus.render_jobs to nexus_api;
grant update (state,error_code,finished_at) on nexus.render_attempts to nexus_api;
