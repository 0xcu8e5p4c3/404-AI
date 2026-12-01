create table nexus.employees (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  role text not null,
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);
insert into nexus.employees(slug,name,role,enabled) values
 ('arka','Arka','Manager',true),('sasa','Sasa','Content Planner',true),('fajar','Fajar','Scriptwriter',true),
 ('dinda','Dinda','Video Animator',false),('rani','Rani','Voice & Subtitle',false),('naya','Naya','Quality Control',false),
 ('gilang','Gilang','Publisher',false),('bima','Bima','Documentation & Reporting',false);

create table nexus.employee_assignments (
  project_id uuid not null references nexus.projects,
  employee_id uuid not null references nexus.employees,
  enabled boolean not null default true,
  permissions text[] not null default array['draft']::text[] check (permissions <@ array['draft']::text[]),
  primary key(project_id,employee_id)
);
create table nexus.skills (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references nexus.projects,
  name text not null,
  unique(project_id,id),
  unique(project_id,name)
);
create table nexus.skill_versions (
  project_id uuid not null,
  skill_id uuid not null,
  version integer not null,
  instructions text not null,
  created_at timestamptz not null default now(),
  primary key(skill_id,version),
  unique(project_id,skill_id,version),
  foreign key(project_id,skill_id) references nexus.skills(project_id,id)
);
create table nexus.skill_assignments (
  project_id uuid not null,
  employee_id uuid not null,
  skill_id uuid not null,
  version integer not null,
  primary key(project_id,employee_id,skill_id),
  foreign key(project_id,employee_id) references nexus.employee_assignments,
  foreign key(project_id,skill_id,version) references nexus.skill_versions(project_id,skill_id,version)
);
create table nexus.conversations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  employee_id uuid not null,
  user_id uuid not null references nexus.users,
  title text not null,
  created_at timestamptz not null default now(),
  unique(project_id,id,user_id),
  foreign key(project_id,employee_id) references nexus.employee_assignments
);
create table nexus.messages (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  conversation_id uuid not null,
  user_id uuid not null,
  sender text not null check(sender in ('owner','employee')),
  body text not null,
  created_at timestamptz not null default now(),
  unique(project_id,conversation_id,id),
  foreign key(project_id,conversation_id,user_id) references nexus.conversations(project_id,id,user_id)
);
create table nexus.employee_runs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  task_id uuid not null,
  employee_id uuid not null,
  conversation_id uuid not null,
  owner_id uuid not null,
  status text not null default 'queued' check(status in ('queued','running','awaiting_approval','completed','failed','cancelled')),
  input jsonb not null,
  output text,
  review_reason text,
  lease_token uuid,
  lease_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(project_id,id),
  unique(project_id,task_id),
  foreign key(project_id,task_id) references nexus.tasks(project_id,id),
  foreign key(project_id,employee_id) references nexus.employee_assignments,
  foreign key(project_id,conversation_id,owner_id) references nexus.conversations(project_id,id,user_id)
);
create index employee_queue on nexus.employee_runs(created_at) where status in ('queued','running');
create table nexus.approval_requests (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  run_id uuid not null,
  state text not null default 'pending' check(state in ('pending','approved','rejected')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  unique(project_id,id),
  unique(project_id,run_id),
  foreign key(project_id,run_id) references nexus.employee_runs(project_id,id)
);
create table nexus.approval_events (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  approval_id uuid not null,
  actor_id uuid not null references nexus.users,
  decision text not null check(decision in ('approved','rejected')),
  reason text not null,
  created_at timestamptz not null default now(),
  foreign key(project_id,approval_id) references nexus.approval_requests(project_id,id)
);
create table nexus.ai_usage (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  run_id uuid not null,
  provider text not null,
  model text not null,
  input_tokens integer check(input_tokens>=0),
  output_tokens integer check(output_tokens>=0),
  state text not null check(state in ('reserved','completed','failed')),
  created_at timestamptz not null default now(),
  unique(project_id,run_id),
  foreign key(project_id,run_id) references nexus.employee_runs(project_id,id)
);
do $$
declare t text;
begin
  foreach t in array array['employee_assignments','skills','skill_versions','skill_assignments','employee_runs',
     'approval_requests','approval_events','ai_usage'] loop
    execute format('alter table nexus.%I enable row level security',t);
    execute format('create policy scoped_read on nexus.%I for select using (nexus.has_project(project_id))',t);
    execute format('create policy scoped_write on nexus.%I for all using (nexus.has_project(project_id,true)) with check (nexus.has_project(project_id,true))',t);
    execute format('grant select, insert on nexus.%I to nexus_api',t);
  end loop;
end $$;
alter table nexus.conversations enable row level security;
alter table nexus.messages enable row level security;
create policy conversation_read on nexus.conversations for select using(user_id=nexus.actor() and nexus.has_project(project_id));
create policy conversation_create on nexus.conversations for insert with check(user_id=nexus.actor() and nexus.has_project(project_id,true));
create policy message_read on nexus.messages for select using(user_id=nexus.actor() and nexus.has_project(project_id));
create policy message_create on nexus.messages for insert with check(user_id=nexus.actor() and nexus.has_project(project_id,true));
grant select, insert on nexus.conversations,nexus.messages to nexus_api;
grant select on nexus.employees to nexus_api;
grant update(enabled,permissions) on nexus.employee_assignments to nexus_api;
grant update(version) on nexus.skill_assignments to nexus_api;
grant update(status,output,review_reason,lease_token,lease_expires_at,updated_at) on nexus.employee_runs to nexus_api;
grant update(state,decided_at) on nexus.approval_requests to nexus_api;
grant update(state,input_tokens,output_tokens) on nexus.ai_usage to nexus_api;
