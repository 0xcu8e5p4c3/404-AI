-- Konfigurasi Muse2API per pekerja (2026-12-19).
-- Base URL, API key, dan Model diinput Owner per pekerja di tab Pekerja
-- Mini App — tidak lagi dari environment global. API key tetap terenkripsi
-- di api_key_ciphertext (migrasi 024); base_url dan model bukan secret.
-- Kolom nullable agar pekerja lama (ditambah sebelum fitur ini) dan baris
-- 12 peran lama tidak rusak: pekerja lama tetap tampil, Owner melengkapi
-- Base URL + Model lewat Edit; selama belum lengkap pemanggilan AI untuk
-- pekerja itu fail-closed (PROVIDER_NOT_CONFIGURED), tanpa fallback env.
alter table nexus.employees add column if not exists base_url text;
alter table nexus.employees add column if not exists model text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'employees_base_url_length'
      and conrelid = 'nexus.employees'::regclass
  ) then
    alter table nexus.employees
      add constraint employees_base_url_length
      check (base_url is null or char_length(base_url) between 1 and 500);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'employees_model_length'
      and conrelid = 'nexus.employees'::regclass
  ) then
    alter table nexus.employees
      add constraint employees_model_length
      check (model is null or char_length(model) between 1 and 200);
  end if;
end $$;
