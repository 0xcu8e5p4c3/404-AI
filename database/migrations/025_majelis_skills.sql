-- Skill animasi Track A dari GitHub (bukan Phase baru).
-- Menambah nexus.agent_skills — skill yang dipasang Owner dari repo
-- GitHub (mis. artemnovitckii/claude-animation-skills) dan bisa dipilih
-- sebagai gaya animasi di Track A. Isi SKILL.md + file pendukung
-- (build.py/template.html) disimpan sebagai data, BUKAN dieksekusi:
-- server hanya fetch HTTP dari GitHub, tidak menjalankan kode repo.
-- Mengikuti pola migrasi 022: RLS + policy scoped + grant nexus_api.

create table if not exists nexus.agent_skills (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references nexus.projects,
  name text not null check (name ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  title text,
  description text,
  track text not null default 'A' check (track in ('A', 'B')),
  source_type text not null default 'github' check (source_type in ('github')),
  repo_url text not null,
  repo_owner text,
  repo_name text,
  branch text not null default 'main',
  skill_path text,
  content text not null check (octet_length(content) <= 102400),
  files jsonb not null default '{}'::jsonb,
  status text not null default 'installed' check (status in ('installed', 'disabled')),
  installed_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, name)
);

create index if not exists agent_skills_project_track_idx
  on nexus.agent_skills (project_id, track);

do $$
declare t text;
begin
  foreach t in array array['agent_skills'] loop
    execute format('alter table nexus.%I enable row level security', t);
    execute format('create policy scoped_read on nexus.%I for select using (nexus.has_project(project_id))', t);
    execute format('create policy scoped_write on nexus.%I for all using (nexus.has_project(project_id, true)) with check (nexus.has_project(project_id, true))', t);
    execute format('grant select, insert, update, delete on nexus.%I to nexus_api', t);
  end loop;
end $$;
