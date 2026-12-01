alter table nexus.render_jobs add column retry_of uuid;
alter table nexus.render_jobs add foreign key(project_id,retry_of) references nexus.render_jobs(project_id,id);
alter table nexus.asset_generation_requests add column output_asset_id uuid;
alter table nexus.asset_generation_requests add foreign key(project_id,output_asset_id) references nexus.media_assets(project_id,id);
grant update(state,output_asset_id) on nexus.asset_generation_requests to nexus_api;
create policy generation_update on nexus.asset_generation_requests for update
using (nexus.has_project(project_id,true)) with check (nexus.has_project(project_id,true));

create table nexus.notifications (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references nexus.projects,
  event_type text not null,
  resource_id uuid not null,
  created_at timestamptz not null default now()
);
create index nexus_notifications_project on nexus.notifications(project_id,created_at desc);
alter table nexus.notifications enable row level security;
create policy notification_read on nexus.notifications for select using (nexus.has_project(project_id));
create policy notification_insert on nexus.notifications for insert with check (nexus.has_project(project_id,true));
grant select, insert on nexus.notifications to nexus_api;
