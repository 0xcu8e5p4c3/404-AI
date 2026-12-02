update nexus.employees set enabled=true where slug='gilang';
alter table nexus.script_versions add column source_run_id uuid references nexus.employee_runs;
alter table nexus.script_versions add unique (content_id,source_run_id);
