# Phase 2 — Integrasi Google Drive

Versi 0.2.0.

API menggunakan OAuth Google dengan scope `drive.file`, consent akun Owner, state sekali pakai, PKCE, dan penyimpanan refresh token terenkripsi di PostgreSQL. Migrasi `002_drive.sql` menambahkan koneksi, mapping folder, intent artifact, serta riwayat upload dengan RLS. Hanya metadata dan ID Drive yang disimpan di database.

## Konfigurasi

1. Di Google Cloud, aktifkan Drive API dan buat OAuth Client bertipe **Web application**. Tambahkan akun Owner sebagai test user bila consent screen dalam mode Testing. Daftarkan redirect URI yang persis sama dengan `DRIVE_REDIRECT_URI`, berakhiran `/api/v1/integrations/google-drive/callback`.
2. Isi `DRIVE_REDIRECT_URI` dan `DRIVE_ENCRYPTION_KEY` di backend dan worker. Sesudah migrasi 019, isi Client ID dan Client Secret dari **Profil → Google Drive**, lalu hubungkan akun. Kredensial environment `DRIVE_CLIENT_ID` dan `DRIVE_CLIENT_SECRET` tetap didukung sebagai fallback. Gunakan `openssl rand -hex 32` untuk kunci enkripsi. Simpan kunci tersebut secara persisten. Perubahan kunci mengharuskan otorisasi ulang. Gunakan akun Google Owner yang sama saat reconnect agar izin terhadap folder lama tetap tersedia.
3. Jalankan `npm run migrate` menggunakan koneksi operator, lalu restart API.
4. Dengan bearer session Telegram Owner, panggil `POST /api/v1/integrations/google-drive/authorize` dan buka `data.authorization_url` di browser. Google mengarahkan kembali ke callback. Callback sukses mengembalikan `data.connected: true`.

Bila empat pengaturan Drive kosong, backend dapat menjalankan fitur Phase 1 dan endpoint otorisasi/upload mengembalikan status Drive disabled.

## Upload dan pencarian metadata

Kirim body biner dengan `Content-Type: application/octet-stream`, bearer token, dan `Idempotency-Key`. Endpoint `POST /api/v1/media/upload` menerima query `project_id`, `channel_id`, `category`, `name`, `mime_type`, serta `content_id` untuk kategori konten. Contoh laporan:

```sh
curl --fail-with-body \
  -H "Authorization: Bearer $NEXUS_TOKEN" \
  -H 'Content-Type: application/octet-stream' \
  -H 'Idempotency-Key: report-001' \
  --data-binary @report.txt \
  "$NEXUS_URL/api/v1/media/upload?project_id=$PROJECT_ID&channel_id=$CHANNEL_ID&category=REPORTS&name=report.txt&mime_type=text%2Fplain"
```

Panggil `GET /api/v1/media/:id` untuk metadata artifact tervalidasi. Untuk retry, kirim kembali bytes, metadata, dan idempotency key yang sama. Adapter memakai upload resumable Google dengan chunk 256 KiB, memeriksa offset jika respons chunk hilang, lalu memverifikasi ID, parent, ukuran, MIME, dan checksum Drive. Bila proses restart, request baru memeriksa ID yang sudah dicatat dan memulai sesi baru bila file belum selesai. URL sesi resumable tidak disimpan. Folder dibuat saat dibutuhkan di bawah `NEXUS_AI_OFFICE/PROJECTS/`. Aplikasi tidak menambah izin sharing.

Upload HTTP tahap ini dibatasi 16 MiB. Worker untuk media lebih besar mengikuti Phase 3. Layer HTTP memeriksa kategori, MIME, signature format umum atau UTF-8/JSON. Pemeriksaan kualitas media penuh masuk pipeline produksi. UUID konten dipakai untuk pengelompokan folder sampai modul konten tersedia.

## Verifikasi

Pengujian PostgreSQL lokal menjalankan migrasi fondasi dan Drive. Suite Phase 2 menguji OAuth/PKCE dengan state sekali pakai, kelanjutan chunk setelah koneksi terputus, rekonsiliasi file setelah checksum respons gagal, konflik idempotensi, dan lookup metadata. Google API dalam suite disimulasikan. Consent dan upload ke akun Google Owner, serta verifikasi di Supabase/Render, memerlukan konfigurasi layanan pengujian.

[Lanjut dari panduan setup](../README.md)
