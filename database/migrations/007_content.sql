alter table nexus.projects add column paused_at timestamptz;
grant update(paused_at) on nexus.projects to nexus_api;
create table nexus.content_plans (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  channel_id uuid not null,
  start_date date not null,
  state text not null default 'draft' check(state in ('draft','approved')),
  created_at timestamptz not null default now(),
  unique(project_id,channel_id,id),
  unique(project_id,channel_id,start_date),
  foreign key(project_id,channel_id) references nexus.channels(project_id,id)
);
create table nexus.content_items (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  channel_id uuid not null,
  plan_id uuid not null,
  scheduled_date date not null,
  title text not null,
  brief text not null,
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  unique(project_id,id),
  unique(project_id,channel_id,id),
  unique(project_id,channel_id,scheduled_date),
  foreign key(project_id,channel_id,plan_id) references nexus.content_plans(project_id,channel_id,id)
);
create table nexus.content_versions (
  project_id uuid not null,
  content_id uuid not null,
  revision integer not null,
  title text not null,
  brief text not null,
  created_at timestamptz not null default now(),
  primary key(content_id,revision),
  foreign key(project_id,content_id) references nexus.content_items(project_id,id)
);
create table nexus.script_versions (
  project_id uuid not null,
  content_id uuid not null,
  version integer not null,
  content_revision integer not null,
  script text not null,
  scene jsonb not null,
  approved_at timestamptz,
  approved_by uuid references nexus.users,
  created_at timestamptz not null default now(),
  primary key(content_id,version),
  foreign key(project_id,content_id) references nexus.content_items(project_id,id),
  foreign key(content_id,content_revision) references nexus.content_versions(content_id,revision)
);
do $$
declare t text;
begin
  foreach t in array array['content_plans','content_items','content_versions','script_versions'] loop
    execute format('alter table nexus.%I enable row level security',t);
    execute format('create policy project_read on nexus.%I for select using (nexus.has_project(project_id))',t);
    execute format('create policy project_write on nexus.%I for all using (nexus.has_project(project_id,true)) with check (nexus.has_project(project_id,true))',t);
    execute format('grant select,insert on nexus.%I to nexus_api',t);
  end loop;
end $$;
grant update(state) on nexus.content_plans to nexus_api;
grant update(title,brief,revision) on nexus.content_items to nexus_api;
grant update(approved_at,approved_by) on nexus.script_versions to nexus_api;
