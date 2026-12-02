create table nexus.profile_openrouter_settings (
  user_id uuid primary key references nexus.users,
  model text not null check (char_length(model) between 1 and 200)
);
alter table nexus.profile_openrouter_settings enable row level security;
create policy openrouter_settings_owner on nexus.profile_openrouter_settings
  using (user_id=nexus.actor()) with check (user_id=nexus.actor());
grant select,insert,delete on nexus.profile_openrouter_settings to nexus_api;
grant update(model) on nexus.profile_openrouter_settings to nexus_api;
