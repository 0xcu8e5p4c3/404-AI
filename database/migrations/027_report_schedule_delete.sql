-- Hapus jadwal Report dari Mini App: role aplikasi perlu hak DELETE pada
-- tabel jadwal. Policy RLS scoped_write (migrasi 022) sudah mencakup
-- delete untuk Owner project; migrasi ini hanya menambah grant-nya.
grant delete on nexus.weekly_report_schedules to nexus_api;
