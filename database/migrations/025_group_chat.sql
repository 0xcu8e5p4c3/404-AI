-- Grup Chat bersama: satu timeline grup per project. Owner kirim pesan ke
-- grup, pekerja membalas di timeline yang sama (masing-masing memakai API
-- key-nya sendiri). Chat pribadi per pekerja tetap memakai
-- nexus.conversations/nexus.messages yang sudah ada.
-- worker_id memakai references employees biasa (bukan composite) supaya
-- balasan pekerja yang sudah dihapus (soft-delete) tetap tampil dengan
-- nama terakhirnya dari join.
create table if not exists nexus.group_chat_messages (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references nexus.projects,
  sender text not null check (sender in ('owner', 'worker')),
  worker_id uuid references nexus.employees,
  body text not null,
  created_at timestamptz not null default now(),
  check (
    (sender = 'owner' and worker_id is null)
    or (sender = 'worker' and worker_id is not null)
  )
);

create index if not exists group_chat_messages_project_created_idx
  on nexus.group_chat_messages(project_id, created_at, id);

alter table nexus.group_chat_messages enable row level security;
create policy scoped_read on nexus.group_chat_messages
  for select using (nexus.has_project(project_id));
create policy scoped_write on nexus.group_chat_messages
  for all using (nexus.has_project(project_id, true))
  with check (nexus.has_project(project_id, true));
grant select, insert on nexus.group_chat_messages to nexus_api;
