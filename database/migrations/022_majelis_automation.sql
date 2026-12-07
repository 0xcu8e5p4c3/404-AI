-- Phase 6: Majelis AI Automation & Queue
-- Lanjutan penomoran migrasi yang sudah ada (020 agents, 021 orchestration/memory).
-- Menambah:
--   1. Kolom lease/attempt pada nexus.orchestration_jobs (mengikuti pola
--      nexus.render_jobs di migrasi 003: lease_token + fencing token,
--      lease_expires_at, attempt, available_at).
--   2. nexus.majelis_schedules — jadwal harian/mingguan Track A & B.
--   3. nexus.majelis_job_attempts — riwayat attempt per job orkestrasi.
-- Semua tabel baru memakai RLS + grant nexus_api seperti migrasi 021.

alter table nexus.orchestration_jobs
  add column if not exists attempt integer not null default 0,
  add column if not exists lease_token uuid,
  add column if not exists lease_expires_at timestamptz,
  add column if not exists available_at timestamptz,
  add column if not exists next_retry_at timestamptz;

create table if not exists nexus.majelis_schedules (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references nexus.projects,
  track text not null check (track in ('A', 'B')),
  name text not null check (char_length(name) between 1 and 120),
  cron_expression text not null,
  time_zone text not null default 'Asia/Jakarta',
  payload jsonb not null default '{}'::jsonb,
  enabled boolean not null default true,
  last_run_at timestamptz,
  next_run_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists nexus.majelis_job_attempts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references nexus.projects,
  job_id uuid not null references nexus.orchestration_jobs on delete cascade,
  attempt integer not null,
  state text not null check (state in ('running', 'completed', 'failed')),
  error_code text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);

create index if not exists majelis_schedules_due_idx
  on nexus.majelis_schedules (next_run_at) where enabled;
create index if not exists orchestration_jobs_claim_idx
  on nexus.orchestration_jobs (status, available_at, created_at);
create index if not exists majelis_job_attempts_job_idx
  on nexus.majelis_job_attempts (job_id, attempt);

do $$
declare t text;
begin
  foreach t in array array['majelis_schedules', 'majelis_job_attempts'] loop
    execute format('alter table nexus.%I enable row level security', t);
    execute format('create policy scoped_read on nexus.%I for select using (nexus.has_project(project_id))', t);
    execute format('create policy scoped_write on nexus.%I for all using (nexus.has_project(project_id, true)) with check (nexus.has_project(project_id, true))', t);
    execute format('grant select, insert, update, delete on nexus.%I to nexus_api', t);
  end loop;
end $$;
