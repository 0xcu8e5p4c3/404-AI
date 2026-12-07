-- Phase 1: Transform 404-AI employee roster into 12 Majelis AI Agents
alter table nexus.employees
  add column if not exists agent_type text not null default 'llm' check (agent_type in ('llm', 'deterministic')),
  add column if not exists sort_order integer not null default 0,
  add column if not exists is_majelis boolean not null default false;

-- Deactivate legacy 404-AI employees while preserving foreign key integrity
update nexus.employees
set enabled = false, is_majelis = false
where slug in ('arka', 'sasa', 'fajar', 'dinda', 'rani', 'naya', 'gilang', 'bima');

-- Upsert the 12 Majelis AI Agents
insert into nexus.employees (slug, name, role, enabled, agent_type, sort_order, is_majelis) values
  ('muse', 'Muse', 'Admin & Orchestrator', true, 'llm', 1, true),
  ('arya', 'Arya', 'Production Planner', true, 'llm', 2, true),
  ('danu', 'Danu', 'Market & Data Analyst', true, 'llm', 3, true),
  ('baskara', 'Baskara', 'Business Strategist', true, 'llm', 4, true),
  ('rangga', 'Rangga', 'Story & Script Writer', true, 'llm', 5, true),
  ('kael', 'Kael', 'Hook & Affiliate Copywriter', true, 'llm', 6, true),
  ('nara', 'Nara', 'Visual & Creative Director', true, 'llm', 7, true),
  ('bayu', 'Bayu', 'Remotion Production Mapper', true, 'llm', 8, true),
  ('tantra', 'Tantra', 'Render & Automation Engineer', true, 'deterministic', 9, true),
  ('gading', 'Gading', 'SEO & Metadata Specialist', true, 'llm', 10, true),
  ('darma', 'Darma', 'Quality Control', true, 'llm', 11, true),
  ('surya', 'Surya', 'Integration & Delivery Engineer', true, 'deterministic', 12, true)
on conflict (slug) do update set
  name = excluded.name,
  role = excluded.role,
  enabled = excluded.enabled,
  agent_type = excluded.agent_type,
  sort_order = excluded.sort_order,
  is_majelis = excluded.is_majelis;

-- Extend profile_credentials to support Gemini and isolated per-agent API keys (API_KEY_MUSE_01..10)
alter table nexus.profile_credentials drop constraint if exists profile_credentials_provider_check;
alter table nexus.profile_credentials add constraint profile_credentials_provider_check check (
  provider in (
    'github',
    'elevenlabs',
    'openrouter',
    'anthropic',
    'gemini',
    'api_key_muse_01',
    'api_key_muse_02',
    'api_key_muse_03',
    'api_key_muse_04',
    'api_key_muse_05',
    'api_key_muse_06',
    'api_key_muse_07',
    'api_key_muse_08',
    'api_key_muse_09',
    'api_key_muse_10'
  )
);
