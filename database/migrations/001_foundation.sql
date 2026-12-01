do $$ begin
  if not exists (select from pg_roles where rolname = 'nexus_api') then
    create role nexus_api nologin nobypassrls;
  end if;
end $$;

create schema nexus;
revoke all on schema nexus from public;
grant usage on schema nexus to nexus_api;

create function nexus.actor() returns uuid language sql stable
as $$ select nullif(current_setting('nexus.actor_id', true), '')::uuid $$;

create table nexus.users (
  id uuid primary key default gen_random_uuid(),
  telegram_id text not null unique check (telegram_id ~ '^[1-9][0-9]*$'),
  created_at timestamptz not null default now()
);
create table nexus.user_sessions (
  token_hash text primary key,
  user_id uuid not null references nexus.users,
  expires_at timestamptz not null
);
create index on nexus.user_sessions (expires_at);
create table nexus.telegram_logins (
  proof_hash text primary key,
  expires_at timestamptz not null
);
create table nexus.projects (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_by uuid not null references nexus.users,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create table nexus.project_members (
  project_id uuid not null references nexus.projects,
  user_id uuid not null references nexus.users,
  role text not null check (role in ('owner', 'viewer')),
  primary key (project_id, user_id)
);
create index on nexus.project_members (user_id, project_id);
create function nexus.has_project(target uuid, write_access boolean default false)
returns boolean language sql stable as $$
  select exists (
    select 1 from nexus.project_members
     where project_id = target and user_id = nexus.actor()
       and (not write_access or role = 'owner')
  )
$$;
create table nexus.channels (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references nexus.projects,
  name text not null,
  timezone text not null default 'Asia/Jakarta',
  created_at timestamptz not null default now(),
  unique (project_id, id),
  unique (project_id, name)
);
create table nexus.tasks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references nexus.projects,
  channel_id uuid,
  title text not null,
  description text not null default '',
  priority integer not null default 0 check (priority between 0 and 100),
  status text not null default 'pending' check (status in (
    'pending', 'assigned', 'queued', 'in_progress', 'awaiting_approval', 'completed', 'failed', 'cancelled'
  )),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, id),
  foreign key (project_id, channel_id) references nexus.channels (project_id, id)
);
create index on nexus.tasks (project_id, id);
create table nexus.task_events (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  task_id uuid not null,
  actor_id uuid not null references nexus.users,
  event_type text not null,
  data jsonb not null,
  created_at timestamptz not null default now(),
  foreign key (project_id, task_id) references nexus.tasks (project_id, id)
);
create index on nexus.task_events (task_id, created_at, id);
create table nexus.audit_logs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references nexus.projects,
  actor_id uuid not null references nexus.users,
  action text not null,
  resource_id uuid not null,
  request_id text not null,
  created_at timestamptz not null default now()
);
create index on nexus.audit_logs (project_id, created_at);
create table nexus.idempotency_keys (
  actor_id uuid not null references nexus.users,
  operation text not null,
  key text not null,
  fingerprint text not null,
  response jsonb not null,
  created_at timestamptz not null default now(),
  primary key (actor_id, operation, key)
);

alter table nexus.projects enable row level security;
alter table nexus.project_members enable row level security;
alter table nexus.channels enable row level security;
alter table nexus.tasks enable row level security;
alter table nexus.task_events enable row level security;
alter table nexus.audit_logs enable row level security;
alter table nexus.idempotency_keys enable row level security;

create policy project_read on nexus.projects for select
using ((created_by = nexus.actor()) or nexus.has_project(id));
create policy project_create on nexus.projects for insert with check (created_by = nexus.actor());
create policy project_update on nexus.projects for update
using (nexus.has_project(id, true)) with check (nexus.has_project(id, true));
create policy membership_read on nexus.project_members for select using (user_id = nexus.actor());
create policy membership_bootstrap on nexus.project_members for insert with check (
  user_id = nexus.actor() and role = 'owner' and exists (
    select 1 from nexus.projects where id = project_id and created_by = nexus.actor()
  )
);
create policy channel_read on nexus.channels for select using (nexus.has_project(project_id));
create policy channel_create on nexus.channels for insert with check (nexus.has_project(project_id, true));
create policy task_read on nexus.tasks for select using (nexus.has_project(project_id));
create policy task_create on nexus.tasks for insert with check (nexus.has_project(project_id, true));
create policy task_update on nexus.tasks for update
using (nexus.has_project(project_id, true)) with check (nexus.has_project(project_id, true));
create policy event_read on nexus.task_events for select using (nexus.has_project(project_id));
create policy event_append on nexus.task_events for insert
with check (actor_id = nexus.actor() and nexus.has_project(project_id, true));
create policy audit_read on nexus.audit_logs for select using (nexus.has_project(project_id));
create policy audit_append on nexus.audit_logs for insert
with check (actor_id = nexus.actor() and nexus.has_project(project_id, true));
create policy idempotency_owner on nexus.idempotency_keys
using (actor_id = nexus.actor()) with check (actor_id = nexus.actor());

grant select, insert on nexus.users to nexus_api;
grant select, insert, delete on nexus.user_sessions, nexus.telegram_logins to nexus_api;
grant select, insert on nexus.projects, nexus.project_members, nexus.channels, nexus.tasks,
  nexus.task_events, nexus.audit_logs, nexus.idempotency_keys to nexus_api;
grant update (name, archived_at, updated_at) on nexus.projects to nexus_api;
grant update (status, version, updated_at) on nexus.tasks to nexus_api;
