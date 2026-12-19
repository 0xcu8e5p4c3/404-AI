-- Pekerja bebas/dinamis (redesain 2026-12-19).
-- Pekerja tidak lagi 12 peran tetap: Owner add pekerja sendiri dengan
-- nama + deskripsi + API key. Nama/deskripsi hanya tampilan aplikasi dan
-- tidak memengaruhi agent (tanpa persona). Virtual Office mulai kosong;
-- setiap pekerja yang di-add menempati satu dari 15 slot meja tetap.
-- Baris 12 peran lama TIDAK dihapus (riwayat chat/report tetap aman),
-- hanya tidak ditampilkan lagi (aplikasi memfilter is_custom = true).
alter table nexus.employees add column if not exists is_custom boolean not null default false;
alter table nexus.employees add column if not exists desk_slot integer;
alter table nexus.employees add column if not exists api_key_ciphertext text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'employees_desk_slot_range'
      and conrelid = 'nexus.employees'::regclass
  ) then
    alter table nexus.employees
      add constraint employees_desk_slot_range
      check (desk_slot is null or desk_slot between 1 and 15);
  end if;
end $$;

-- Satu slot meja hanya dipakai satu pekerja custom aktif.
create unique index if not exists employees_custom_desk_slot_unique
  on nexus.employees (desk_slot)
  where is_custom and enabled and desk_slot is not null;

-- Backend sekarang membuat/mengubah baris pekerja custom.
grant insert, update on nexus.employees to nexus_api;

-- Report (dulu Weekly Report): jadwal meminta laporan diatur Owner sendiri
-- per interval hari (1-30), bukan lagi hari dalam seminggu. Jadwal lama
-- tetap terbaca dengan interval bawaan 7 hari.
alter table nexus.weekly_report_schedules
  add column if not exists interval_days integer not null default 7;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'weekly_report_schedules_interval_days_range'
      and conrelid = 'nexus.weekly_report_schedules'::regclass
  ) then
    alter table nexus.weekly_report_schedules
      add constraint weekly_report_schedules_interval_days_range
      check (interval_days between 1 and 30);
  end if;
end $$;
