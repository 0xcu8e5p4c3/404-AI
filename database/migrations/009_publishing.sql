create table nexus.social_accounts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references nexus.projects,
  channel_id uuid not null,
  platform text not null check(platform in ('youtube','instagram','facebook')),
  external_account_id text not null,
  label text not null,
  created_at timestamptz not null default now(),
  unique(project_id,channel_id,id),
  unique(project_id,channel_id,platform,external_account_id),
  foreign key(project_id,channel_id) references nexus.channels(project_id,id)
);
create table nexus.creative_qc (
  project_id uuid not null,
  render_job_id uuid not null,
  passed boolean not null,
  note text not null,
  reviewer_id uuid not null references nexus.users,
  reviewed_at timestamptz not null default now(),
  primary key(render_job_id),
  foreign key(project_id,render_job_id) references nexus.render_jobs(project_id,id)
);
create table nexus.publishing_jobs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  channel_id uuid not null,
  account_id uuid not null,
  render_job_id uuid not null,
  artifact_id uuid not null,
  title text not null,
  caption text not null,
  scheduled_at timestamptz not null,
  state text not null default 'draft' check(state in ('draft','rejected','approved','processing','verifying','published','needs_review','failed')),
  approved_by uuid references nexus.users,
  approved_at timestamptz,
  claim_token uuid,
  lease_expires_at timestamptz,
  external_post_id text,
  external_url text,
  verify_after timestamptz,
  verification_count integer not null default 0,
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(project_id,id),
  unique(account_id,render_job_id),
  unique(account_id,external_post_id),
  foreign key(project_id,channel_id,account_id) references nexus.social_accounts(project_id,channel_id,id),
  foreign key(project_id,render_job_id) references nexus.render_jobs(project_id,id),
  foreign key(project_id,artifact_id) references nexus.file_artifacts(project_id,id)
);
create index publishing_due on nexus.publishing_jobs(scheduled_at,verify_after) where state in ('approved','processing','verifying');
create table nexus.publishing_logs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  job_id uuid not null,
  event text not null,
  created_at timestamptz not null default now(),
  foreign key(project_id,job_id) references nexus.publishing_jobs(project_id,id)
);
create index publication_log_history on nexus.publishing_logs(project_id,job_id,created_at);
do $$
declare t text;
begin
  foreach t in array array['social_accounts','creative_qc','publishing_jobs','publishing_logs'] loop
    execute format('alter table nexus.%I enable row level security',t);
    execute format('create policy project_read on nexus.%I for select using (nexus.has_project(project_id))',t);
    execute format('create policy project_write on nexus.%I for all using (nexus.has_project(project_id,true)) with check (nexus.has_project(project_id,true))',t);
    execute format('grant select,insert on nexus.%I to nexus_api',t);
  end loop;
end $$;
grant update(state,approved_by,approved_at,claim_token,lease_expires_at,external_post_id,external_url,verify_after,verification_count,error_code,updated_at)
  on nexus.publishing_jobs to nexus_api;
