create table nexus.media_assets (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references nexus.projects,
  channel_id uuid not null,
  name text not null,
  category text not null check(category in ('CHARACTERS','BACKGROUNDS','PROPS','ILLUSTRATIONS')),
  style text not null,
  tags text[] not null,
  context text not null,
  canonical boolean not null default false,
  created_at timestamptz not null default now(),
  unique (project_id,id),
  foreign key (project_id,channel_id) references nexus.channels (project_id,id),
  check (not canonical or category='CHARACTERS')
);
create unique index canonical_per_channel_style on nexus.media_assets (project_id,channel_id,style) where canonical;
create index asset_lookup on nexus.media_assets (project_id,channel_id,category,style);
create index asset_tags on nexus.media_assets using gin(tags);
create table nexus.asset_versions (
  project_id uuid not null,
  asset_id uuid not null,
  version integer not null,
  artifact_id uuid not null,
  width integer not null check(width>0),
  height integer not null check(height>0),
  source jsonb not null,
  created_at timestamptz not null default now(),
  primary key(asset_id,version),
  unique(project_id,asset_id,version),
  foreign key(project_id,asset_id) references nexus.media_assets(project_id,id),
  foreign key(project_id,artifact_id) references nexus.file_artifacts(project_id,id)
);
create table nexus.asset_usage (
  project_id uuid not null,
  render_job_id uuid not null,
  asset_id uuid not null,
  version integer not null,
  scene_id text not null,
  primary key(render_job_id,asset_id,version,scene_id),
  foreign key(project_id,render_job_id) references nexus.render_jobs(project_id,id),
  foreign key(project_id,asset_id,version) references nexus.asset_versions(project_id,asset_id,version)
);
create table nexus.asset_generation_requests (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references nexus.projects,
  channel_id uuid not null,
  requirements jsonb not null,
  state text not null default 'awaiting_review' check(state in ('awaiting_review','fulfilled','rejected')),
  created_at timestamptz not null default now(),
  foreign key(project_id,channel_id) references nexus.channels(project_id,id)
);
do $$
declare t text;
begin
  foreach t in array array['media_assets','asset_versions','asset_usage','asset_generation_requests'] loop
    execute format('alter table nexus.%I enable row level security',t);
    execute format('create policy scoped_read on nexus.%I for select using (nexus.has_project(project_id))',t);
    execute format('create policy scoped_insert on nexus.%I for insert with check (nexus.has_project(project_id,true))',t);
    execute format('grant select, insert on nexus.%I to nexus_api',t);
  end loop;
end $$;
