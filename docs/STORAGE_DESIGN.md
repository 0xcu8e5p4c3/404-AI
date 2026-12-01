# Penyimpanan dan aset Google Drive

Versi 0.2.0 · 1 Desember 2026 · Rancangan, belum diuji dengan akun Owner.

## Otorisasi dan folder

Gunakan authorization code flow Google OAuth 2.0 melalui backend dengan state sekali pakai, redirect URI HTTPS terdaftar, PKCE jika didukung oleh konfigurasi client, dan offline access untuk operasi worker. Uji scope `drive.file` untuk folder yang dibuat atau dipilih melalui aplikasi. Owner memberi akses melalui akun pemilik. Enkripsi refresh token dengan kunci terpisah, batasi akses ke proses yang bertugas, dan tangani revoked grant sebagai reconnect oleh Owner. Adapter menyegarkan access token dan menyembunyikannya dari frontend. Jika worker mengunggah langsung, backend menerbitkan access token atau sesi upload melalui kanal mesin yang dibatasi, dengan pola sesi upload per file sebagai pilihan awal. Perlakukan URI resumable sebagai rahasia.

```text
NEXUS_AI_OFFICE/PROJECTS/<projectId>/<channelId>/
  CONTENT/<contentId>/{SCRIPT,STORYBOARD,AUDIO,SUBTITLE,DRAFT,FINAL,THUMBNAIL}/
  ASSETS/{CHARACTERS,BACKGROUNDS,PROPS,ILLUSTRATIONS}/
  REPORTS/
```

Folder service menyimpan mapping unique per project, channel dan logical path. Serialize provisioning per logical path, tag folder menggunakan `appProperties`, cek parent ID, dan rekonsiliasi timeout sebelum membuat ulang. Root ID dicatat setelah provisioning. Sharing mengikuti izin akun Owner. Tautan web view membutuhkan hak akses terhadap file.

## Upload, verifikasi, dan recovery

1. API mencatat artifact intent dengan project, channel, content atau asset ID, nama, mime, ukuran, digest dan idempotency key. Validasi format dan batas ukuran. Tentukan parent melalui folder service.
2. Siapkan satu Drive file ID menggunakan `files.generateIds` untuk file biner dan simpan sebelum create. Saat hasil create ambigu, cek Drive ID itu sebelum retry. Mulai resumable upload, simpan sesi terenkripsi bila perlu, dan lanjutkan dari offset yang dikonfirmasi Drive. Saat sesi kedaluwarsa, periksa keberadaan file dan lanjutkan dengan ID yang sama jika belum ada.
3. Retry terbatas dengan jitter untuk timeout, rate limit, dan gangguan server. Hormati Retry-After. Permission atau revoked grant meminta perbaikan konfigurasi. Log status tanpa URI sesi atau token.
4. Verifikasi Drive file ID, parent, mime, ukuran, dan checksum yang disediakan Drive. Untuk kebutuhan verifikasi byte tambahan gunakan digest lokal dan unduh ulang secara terukur. Simpan Drive ID, parent, nama, mime, ukuran, checksum, `webViewLink`, waktu, status dan asosiasi project. Settlement mencatat artifact verified dan outbox event dalam transaksi database.
5. Jika unggahan sudah berhasil dan commit database gagal, rekonsiliasi menggunakan Drive ID yang tersimpan sebelum upload. Simpan history attempt. File yatim atau duplikat yang perlu dihapus diajukan ke Owner.

## Reuse dan kualitas aset

Filter project, channel, tipe, gaya, status approved, dan kompatibilitas dimensi. Urutkan kecocokan tag serta metadata sebelum meminta generasi. Aset baru dicatat dengan file hash, dimensi, aspect ratio, provider, model, prompt, versi, status, thumbnail, timestamps dan usage. Simpan embeddings opsional setelah ada data kalibrasi. Setiap render mencatat versi aset yang persis digunakan. Perubahan master character memerlukan persetujuan Owner. Pisahkan aset Phaser dari library video dan batasi elemen brand pada channel pemiliknya.

Kebutuhan aset per scene mencakup konteks, mood, waktu, rasio dan area aman karakter/subtitle. Background dibuat sesuai kebutuhan storyboard dengan ruang bagi karakter kanonis yang dipasang terpisah. Tentukan alasan keputusan reuse atau generasi, catat penolakan dan frekuensi pemakaian, dan pertahankan preferensi exact match sebelum semantic atau visual match. Cache generasi dengan prompt normal, parameter, gaya dan versi model; hasil tetap melewati pemeriksaan konteks. Pustaka global untuk aset generik memerlukan izin dan lisensi eksplisit. Kandidat global yang disetujui dapat diakses via adapter dengan aturan yang sama untuk setiap konsumen; folder dan file tetap privat.

Uji resumability dengan putus koneksi saat upload, duplikasi request, expiry sesi, revoked grant, checksum mismatch, gagal commit setelah Drive sukses, serta akses project lain dan sifat privat file.
