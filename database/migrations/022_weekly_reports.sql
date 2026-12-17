-- Weekly Report storage & automated reminder schedule
create table if not exists nexus.weekly_reports (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references nexus.projects,
  employee_id uuid references nexus.employees,
  agent_slug text not null,
  agent_name text not null,
  platform text not null check (platform in ('adobe_stock', 'yt_short', 'fb_pro')),
  week_start date not null,
  metrics jsonb not null,
  revenue_usd numeric(12, 2) not null default 0,
  notes text not null default '',
  source_message_id uuid,
  created_at timestamptz not null default now()
);

create index if not exists weekly_reports_project_platform_idx
  on nexus.weekly_reports(project_id, platform, week_start desc, created_at desc);

create table if not exists nexus.weekly_report_schedules (
  project_id uuid primary key references nexus.projects,
  enabled boolean not null default false,
  day_of_week integer not null default 5 check (day_of_week between 0 and 6),
  run_hour integer not null default 18 check (run_hour between 0 and 23),
  run_minute integer not null default 0 check (run_minute between 0 and 59),
  timezone text not null default 'Asia/Jakarta',
  target_agents text[] not null default array['muse']::text[],
  last_reminded_at timestamptz,
  updated_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['weekly_reports', 'weekly_report_schedules'] loop
    execute format('alter table nexus.%I enable row level security', t);
    execute format('create policy scoped_read on nexus.%I for select using (nexus.has_project(project_id))', t);
    execute format('create policy scoped_write on nexus.%I for all using (nexus.has_project(project_id, true)) with check (nexus.has_project(project_id, true))', t);
    execute format('grant select, insert, update on nexus.%I to nexus_api', t);
  end loop;
end $$;
