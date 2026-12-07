-- Phase 2: Persistent Memory (Core + Room) & Muse AI Orchestration Contracts

create table if not exists nexus.core_memory (
  project_id uuid primary key references nexus.projects,
  owner_preferences text not null default '',
  visual_style text not null default '',
  production_rules text not null default '',
  updated_at timestamptz not null default now()
);

create table if not exists nexus.room_memory (
  project_id uuid not null references nexus.projects,
  room_key text not null check (char_length(room_key) between 1 and 64),
  context_summary text not null default '',
  pinned_facts jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (project_id, room_key)
);

create table if not exists nexus.orchestration_jobs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references nexus.projects,
  owner_id uuid not null references nexus.users,
  track text not null check (track in ('A', 'B')),
  objective text not null,
  status text not null default 'queued' check (
    status in ('queued', 'running', 'paused', 'retrying', 'review_required', 'completed', 'failed', 'cancelled')
  ),
  current_step integer not null default 0,
  pipeline_steps jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists nexus.agent_contracts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references nexus.projects,
  job_id uuid not null references nexus.orchestration_jobs,
  step_index integer not null,
  track text not null check (track in ('A', 'B', 'SHARED')),
  agent_slug text not null,
  status text not null check (status in ('queued', 'running', 'completed', 'failed', 'review_required')),
  envelope jsonb not null,
  created_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['core_memory', 'room_memory', 'orchestration_jobs', 'agent_contracts'] loop
    execute format('alter table nexus.%I enable row level security', t);
    execute format('create policy scoped_read on nexus.%I for select using (nexus.has_project(project_id))', t);
    execute format('create policy scoped_write on nexus.%I for all using (nexus.has_project(project_id, true)) with check (nexus.has_project(project_id, true))', t);
    execute format('grant select, insert, update on nexus.%I to nexus_api', t);
  end loop;
end $$;
