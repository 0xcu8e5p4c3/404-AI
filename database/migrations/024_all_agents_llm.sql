-- Semua 12 peran adalah agent LLM (keputusan Owner 2026-12-19):
-- Tantra dan Surya tidak lagi deterministic/sistem-saja, mereka agent
-- LLM penuh dengan key terisolasi sendiri (API_KEY_MUSE_11 dan _12).
-- Pemetaan key 01-10 tidak berubah.
update nexus.employees
set agent_type = 'llm'
where slug in ('tantra', 'surya');

-- Perluas provider kredensial profil agar menerima key Tantra & Surya.
-- Daftar lengkap mencakup semua nilai yang sudah diizinkan migrasi 020
-- ditambah api_key_muse_11 dan api_key_muse_12, supaya baris lama
-- tidak melanggar constraint baru. Idempotent: drop lalu add.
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
    'api_key_muse_10',
    'api_key_muse_11',
    'api_key_muse_12'
  )
);
