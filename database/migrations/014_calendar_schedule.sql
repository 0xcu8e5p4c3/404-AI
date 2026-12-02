alter table nexus.content_items add column scheduled_time time;
alter table nexus.content_versions add column scheduled_date date;
alter table nexus.content_versions add column scheduled_time time;
grant update(scheduled_date,scheduled_time) on nexus.content_items to nexus_api;
