alter table nexus.tasks add column manual_employee_id uuid references nexus.employees;
alter table nexus.tasks add check(manual_employee_id is null or channel_id is not null);
create unique index tasks_manual_role_per_channel
  on nexus.tasks(project_id,channel_id,manual_employee_id) where manual_employee_id is not null;
