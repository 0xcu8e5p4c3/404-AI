create table nexus.profile_credentials (
  user_id uuid not null references nexus.users,
  provider text not null check (provider in ('github','elevenlabs','openrouter','anthropic')),
  ciphertext text not null,
  updated_at timestamptz not null default now(),
  primary key (user_id,provider)
);
alter table nexus.profile_credentials enable row level security;
create policy credential_owner on nexus.profile_credentials
  using (user_id=nexus.actor()) with check (user_id=nexus.actor());
grant select,insert,delete on nexus.profile_credentials to nexus_api;
grant update(ciphertext,updated_at) on nexus.profile_credentials to nexus_api;
