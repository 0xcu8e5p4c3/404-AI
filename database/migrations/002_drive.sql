create table nexus.drive_oauth_states (
  state_hash text primary key,
  actor_id uuid not null references nexus.users,
  verifier text not null,
  expires_at timestamptz not null
);
create table nexus.drive_connections (
  actor_id uuid primary key references nexus.users,
  encrypted_refresh_token text not null,
  updated_at timestamptz not null default now()
);
create table nexus.drive_folders (
  project_id uuid not null references nexus.projects,
  logical_path text not null,
  drive_id text not null unique,
  primary key (project_id, logical_path)
);
create table nexus.file_artifacts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references nexus.projects,
  channel_id uuid not null,
  actor_id uuid not null references nexus.users,
  idempotency_key text not null,
  fingerprint text not null,
  name text not null,
  mime_type text not null,
  size_bytes integer not null check (size_bytes > 0),
  sha256 text not null,
  category text not null,
  content_id uuid,
  drive_id text unique,
  parent_id text,
  web_view_link text,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  unique (actor_id, project_id, idempotency_key),
  unique (project_id, id),
  foreign key (project_id, channel_id) references nexus.channels (project_id, id)
);
create table nexus.upload_attempts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  artifact_id uuid not null,
  state text not null check (state in ('uploading', 'failed', 'verified')),
  error_code text,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  foreign key (project_id, artifact_id) references nexus.file_artifacts (project_id, id)
);
create index on nexus.upload_attempts (project_id, artifact_id, started_at);

alter table nexus.drive_connections enable row level security;
create policy connection_owner on nexus.drive_connections using (actor_id = nexus.actor())
with check (actor_id = nexus.actor());

alter table nexus.drive_folders enable row level security;
create policy folder_read on nexus.drive_folders for select using (nexus.has_project(project_id));
create policy folder_create on nexus.drive_folders for insert with check (nexus.has_project(project_id, true));

alter table nexus.file_artifacts enable row level security;
create policy artifact_read on nexus.file_artifacts for select using (nexus.has_project(project_id));
create policy artifact_create on nexus.file_artifacts for insert
with check (nexus.has_project(project_id, true) and actor_id = nexus.actor());
create policy artifact_update on nexus.file_artifacts for update
using (nexus.has_project(project_id, true) and actor_id = nexus.actor())
with check (nexus.has_project(project_id, true) and actor_id = nexus.actor());

alter table nexus.upload_attempts enable row level security;
create policy upload_read on nexus.upload_attempts for select using (nexus.has_project(project_id));
create policy upload_write on nexus.upload_attempts for all
using (nexus.has_project(project_id, true)) with check (nexus.has_project(project_id, true));

grant select, insert, delete on nexus.drive_oauth_states to nexus_api;
grant select, insert, update on nexus.drive_connections to nexus_api;
grant select, insert on nexus.drive_folders, nexus.file_artifacts, nexus.upload_attempts to nexus_api;
grant update (drive_id, parent_id, web_view_link, verified_at) on nexus.file_artifacts to nexus_api;
grant update (state, error_code, finished_at) on nexus.upload_attempts to nexus_api;

create table nexus.drive_owner_folders (
  actor_id uuid not null references nexus.users,
  logical_path text not null,
  drive_id text not null unique,
  primary key (actor_id, logical_path)
);
alter table nexus.drive_owner_folders enable row level security;
create policy owner_folders on nexus.drive_owner_folders using (actor_id = nexus.actor())
with check (actor_id = nexus.actor());
grant select, insert on nexus.drive_owner_folders to nexus_api;
