# Backup & Recovery — Majelis AI (Phase 7)

Prosedur ini untuk operator (pemilik). Jalankan di mesin yang punya
akses database, BUKAN dari Mini App. Semua perintah di bawah ini
adalah perintah yang harus dijalankan pengguna sendiri — tidak ada
yang dijalankan otomatis oleh set perubahan ini.

## 1. Yang di-backup

| Komponen | Cara | Frekuensi |
|---|---|---|
| PostgreSQL (schema `nexus` + data) | `pg_dump` (lihat §2) | Harian, sebelum migrasi apa pun |
| Kredensial profil terenkripsi | Termasuk di dump DB (ciphertext). Kunci dekripsi (`PROFILE_ENCRYPTION_KEY`, 64 hex) TIDAK ada di dump — simpan terpisah di secret manager | Sekali, saat dibuat; rotasi bila bocor |
| Google Drive (hasil produksi) | Folder `Majelis AI/` adalah sumber kebenaran media; jangan hapus folder Drive saat restore DB | Berkelanjutan (Drive menyimpan versi) |
| Kode + migrasi | Git (branch + PR, lihat APPLY.md) | Setiap perubahan |

## 2. Backup database

```sh
# Ganti <MIGRATION_DATABASE_URL> dengan connection string migrasi (DDL).
# Jangan pakai DATABASE_URL aplikasi (role nexus_api tidak boleh dump semua).
pg_dump "<MIGRATION_DATABASE_URL>" \
  --schema=nexus --format=custom --file="majelis-backup-$(date +%Y%m%d).dump"

# Verifikasi file tidak kosong dan bisa dibaca header-nya:
pg_restore --list "majelis-backup-$(date +%Y%m%d).dump" | head -20
```

Simpan file dump di luar VM aplikasi (object storage / Drive terpisah).
Catat: tanggal, migrasi terakhir yang sudah diterapkan
(`022_majelis_automation`, `023_majelis_hardening`), dan hash file.

## 3. Restore database (disposable dulu, baru produksi)

```sh
# 1. Buat database kosong baru, JANGAN timpa database produksi langsung.
createdb majelis_restore_test

# 2. Restore ke database uji dan jalankan migrasi yang tertinggal bila ada.
pg_restore -d majelis_restore_test "majelis-backup-YYYYMMDD.dump"

# 3. Uji di database uji: npm run migrate (dengan MIGRATION_DATABASE_URL
#    yang menunjuk ke database uji), lalu npm test (lihat APPLY.md).
# 4. Bila lolos, baru ulangi restore ke database produksi pada jendela
#    maintenance, setelah backup terbaru diambil lagi.
```

## 4. Restore role & RLS

Dump `pg_dump --schema=nexus` TIDAK menyertakan role. Setelah restore,
buat ulang role aplikasi (lihat README repo — `create role
nexus_local_app ... grant nexus_api`) dan jalankan
`assertScopedRole` lewat `npm start` (API menolak start bila role
dapat melewati RLS). Jangan pernah menjalankan API dengan role
superuser / pemilik schema.

## 5. RTO / RPO

- RPO (data yang boleh hilang): maksimal 24 jam (backup harian).
- RTO (waktu pulih): target 2 jam — restore dump + migrasi +
  verifikasi `/healthz` + `/readyz` + login Mini App.
- Bila Drive dan DB tidak sinkron (video ada di Drive tapi job
  `failed` di DB), sumber kebenaran media adalah Drive; job dapat
  dibuat ulang dari folder Drive (lihat Phase 4: verifikasi folder).

## 6. Drill (wajib sebelum menyatakan Phase 7 selesai)

1. Backup database disposable (langkah 2).
2. Restore ke database uji baru (langkah 3).
3. Jalankan `npm run migrate` + `npm test` terhadap database uji.
4. Verifikasi `/healthz` dan `/readyz` memakai `DATABASE_URL` uji.
5. Catat durasi dan hasil di `docs/PHASE_7_MAJELIS.md` (centang DoD).
6. Hapus database uji setelah drill.
