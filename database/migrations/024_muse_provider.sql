-- Muse-only provider: tambahkan 'muse' ke daftar provider yang diizinkan
-- di nexus.profile_credentials.
--
-- Nilai lama 'openrouter', 'anthropic', dan 'gemini' SENGAJA TETAP ADA di
-- constraint ini: baris kredensial lama yang sudah tersimpan di produksi
-- tidak boleh membuat migrasi ini gagal. Kode sudah tidak pernah lagi
-- memakai provider lama itu — satu-satunya provider LLM adalah Muse AI
-- (Meta Model API, muse-spark-1.3), dengan key dari profile secret 'muse',
-- env MUSE_API_KEY / MODEL_API_KEY, atau kunci terisolasi API_KEY_MUSE_01..10.
-- ElevenLabs (TTS, bukan LLM) tetap dipertahankan.
alter table nexus.profile_credentials drop constraint if exists profile_credentials_provider_check;
alter table nexus.profile_credentials add constraint profile_credentials_provider_check check (
  provider in (
    'github',
    'elevenlabs',
    'muse',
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
