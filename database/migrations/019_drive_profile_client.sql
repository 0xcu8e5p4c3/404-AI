create table nexus.drive_client_credentials (
  actor_id uuid primary key references nexus.users,
  client_id text not null,
  encrypted_secret text not null,
  revision uuid not null default gen_random_uuid()
);
alter table nexus.drive_client_credentials enable row level security;
create policy drive_client_owner on nexus.drive_client_credentials
  using(actor_id=nexus.actor()) with check(actor_id=nexus.actor());
grant select,insert on nexus.drive_client_credentials to nexus_api;
grant update(client_id,encrypted_secret,revision) on nexus.drive_client_credentials to nexus_api;

alter table nexus.drive_oauth_states add column client_revision uuid;
alter table nexus.drive_connections add column client_revision uuid;
