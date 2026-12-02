create table nexus.drive_short_sources (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  channel_id uuid not null,
  folder_id text not null,
  drive_id text not null,
  name text not null,
  size_bytes integer not null check(size_bytes between 1 and 268435456),
  md5 text not null check(md5 ~ '^[0-9a-f]{32}$'),
  sha256 text check(sha256 ~ '^[0-9a-f]{64}$'),
  state text not null default 'queued' check(state in ('queued','processing','ready','failed')),
  attempts integer not null default 0,
  available_at timestamptz not null default now(),
  claim_token uuid,
  lease_expires_at timestamptz,
  error_code text,
  created_at timestamptz not null default now(),
  unique(project_id,channel_id,id),
  unique(project_id,channel_id,drive_id),
  foreign key(project_id,channel_id) references nexus.channels(project_id,id),
  check((state='ready')=(sha256 is not null))
);
alter table nexus.drive_short_sources enable row level security;
create policy short_source_read on nexus.drive_short_sources for select using(nexus.has_project(project_id));
create policy short_source_write on nexus.drive_short_sources for all
  using(nexus.has_project(project_id,true)) with check(nexus.has_project(project_id,true));
grant select,insert on nexus.drive_short_sources to nexus_api;
grant update(sha256,state,attempts,available_at,claim_token,lease_expires_at,error_code) on nexus.drive_short_sources to nexus_api;
create index drive_short_pending on nexus.drive_short_sources(project_id,channel_id,folder_id,available_at)
  where state in ('queued','processing');

alter table nexus.publishing_jobs alter column render_job_id drop not null;
alter table nexus.publishing_jobs alter column artifact_id drop not null;
alter table nexus.publishing_jobs add column drive_short_source_id uuid;
alter table nexus.publishing_jobs add foreign key(project_id,channel_id,drive_short_source_id)
  references nexus.drive_short_sources(project_id,channel_id,id);
alter table nexus.publishing_jobs add unique(account_id,drive_short_source_id);
alter table nexus.publishing_jobs add check(
  (render_job_id is not null and artifact_id is not null and drive_short_source_id is null) or
  (render_job_id is null and artifact_id is null and drive_short_source_id is not null)
);
