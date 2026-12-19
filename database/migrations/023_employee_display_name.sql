-- Nama & deskripsi tampilan pekerja (hanya tampilan aplikasi).
-- display_name / display_description mengubah nama dan deskripsi yang dilihat
-- Owner di Mini App (daftar pekerja, nameplate 3D, log chat). Keduanya TIDAK
-- mengubah konfigurasi AI: slug, persona, API key per peran, dan input
-- dispatch tetap memakai name/role asli dari nexus.employees.
-- NULL berarti pakai nama/deskripsi bawaan.
alter table nexus.employees add column if not exists display_name text;
alter table nexus.employees add column if not exists display_description text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'employees_display_name_length'
      and conrelid = 'nexus.employees'::regclass
  ) then
    alter table nexus.employees
      add constraint employees_display_name_length
      check (display_name is null or char_length(display_name) between 1 and 60);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'employees_display_description_length'
      and conrelid = 'nexus.employees'::regclass
  ) then
    alter table nexus.employees
      add constraint employees_display_description_length
      check (display_description is null or char_length(display_description) between 1 and 200);
  end if;
end $$;
