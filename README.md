# 404 AI

Versi 0.11.0. Phase 1 menyediakan fondasi API untuk Owner dengan autentikasi Telegram Mini App, data project/channel/task, serta PostgreSQL sebagai penyimpanan persisten. Lihat [status Phase 1](docs/PHASE_1.md) dan [rancangan arsitektur](docs/ARCHITECTURE.md).

Phase 2 menambahkan OAuth dan upload Google Drive. Lihat [konfigurasi dan pengujian Drive](docs/PHASE_2.md).

Phase 3–6 menambahkan antrean render, produksi video vertikal, versi aset, dan dispatcher AI. Lihat [setup worker dan API Phase 3–6](docs/PHASE_3_6.md).

Phase 7–11 menambahkan Content Factory, Mini App Telegram dengan Virtual Office, Publishing Center, laporan, dan kontrol operasi. Lihat [panduan Phase 7–11](docs/PHASE_7_11.md).

## Skill Muse

Repo ini menyediakan skill Muse Code **majelis-ai-memory** tentang
sistem Memory Majelis AI (Core Memory + Room Memory, Phase 2) beserta
12 agent, orkestrasi Muse, dan pipeline Track A/B — lihat
[`skills/majelis-ai-memory/`](skills/majelis-ai-memory/). Install
dari GitHub (perintah resmi Muse Code, lihat
https://dev.meta.ai/docs/muse-code/extending):

```sh
git clone https://github.com/0xcu8e5p4c3/404-AI.git
cd 404-AI
muse skills validate ./skills/majelis-ai-memory
muse skills install ./skills/majelis-ai-memory --scope user
muse skills list
```

Skill ini tidak berisi secret dan tidak mengubah kode produksi.
Instalasi dari GitHub belum dicoba di sini; detail dan cara manual ada
di [`skills/majelis-ai-memory/README.md`](skills/majelis-ai-memory/README.md).

## Pengembangan lokal

Gunakan Node.js 24, npm dan Docker Compose.

```sh
npm ci
docker compose up -d db
cp .env.example .env
```

Isi `MIGRATION_DATABASE_URL` untuk PostgreSQL lokal dengan `postgresql://postgres:nexus_local_only@127.0.0.1:55432/postgres`. Jalankan `npm run migrate`, lalu buat pengguna aplikasi lokal.

```sh
docker compose exec -T db psql -U postgres -v ON_ERROR_STOP=1 <<'SQL'
create role nexus_local_app login password 'nexus_local_app_only' nobypassrls;
grant nexus_api to nexus_local_app;
SQL
```

Isi `DATABASE_URL` dengan `postgresql://nexus_local_app:nexus_local_app_only@127.0.0.1:55432/postgres`. Nilai ini khusus Compose lokal. Isi `TELEGRAM_BOT_TOKEN` dan `TELEGRAM_OWNER_ID` dengan bot uji dan ID Owner untuk login nyata. Untuk menjalankan health check tanpa akun Telegram, gunakan nilai fixture seperti token `fixture:local-telegram-token` dan ID `12345`.

```sh
npm run build
npm start
curl -fsS http://localhost:3000/healthz
curl -fsS http://localhost:3000/readyz
curl -fsS http://localhost:3000/office/
```

Untuk menguji database, gunakan database disposable yang telah dimigrasi dan role aplikasi yang sama. Pengujian membuat record fixture.

```sh
TEST_DATABASE_URL=postgresql://nexus_local_app:nexus_local_app_only@127.0.0.1:55432/postgres npm test
```

Tanpa `TEST_DATABASE_URL`, suite Telegram berjalan dan suite PostgreSQL dilewati.

## Supabase dan Render

1. Gunakan project Supabase pengujian. Simpan connection string migrasi berhak DDL sebagai `MIGRATION_DATABASE_URL`. Pilih koneksi langsung jika jaringan mendukungnya atau session pooler. Gunakan TLS yang memverifikasi server, misalnya `sslmode=verify-full` dengan CA Supabase bila diperlukan.
2. Jalankan `npm run migrate` terhadap project pengujian. Sebagai admin database, buat login khusus untuk aplikasi dan berikan role `nexus_api`. Atur password kuat melalui console atau secret manager. API memeriksa role saat start dan menolak koneksi yang dapat melewati RLS.
3. Hubungkan repository Git ke Render Blueprint dari `render.yaml`. Pasang `DATABASE_URL` yang menggunakan login khusus, token bot uji, dan ID Owner di secret settings Render. Untuk session pooler, gunakan format username custom role sesuai panel koneksi Supabase. Jangan aktifkan schema `nexus` di Data API jika API HTTP 404 AI menjadi jalur akses.
4. Cek `/healthz` dan `/readyz`. Uji login dari Mini App uji serta buat project dan task. Restart service lalu ulangi GET yang sama. Simpan bukti sebelum menandai deployment terverifikasi.

`MIGRATION_DATABASE_URL` hanya diperlukan oleh operator migrasi. Blueprint menyimpan konfigurasi deployment, sementara secret tetap di Render.

## Percakapan Muse2API

Buka **Pekerja** dari Mini App dan add pekerja (nama, deskripsi, serta Base URL, API key, dan Model Muse2API-nya sendiri; maksimal 15 pekerja, kantor mulai kosong dan setiap pekerja muncul di mejanya di Virtual Office). Nama/deskripsi hanya tampilan aplikasi — tidak ada persona dan tidak memengaruhi agent. Satu-satunya provider LLM adalah Muse2API melalui endpoint OpenAI-compatible `{Base URL pekerja}/v1/chat/completions` dengan Model pekerja itu; API key tiap pekerja disimpan terenkripsi di database (perlu `PROFILE_ENCRYPTION_KEY` yang sama di backend dan AI worker) dan dikirim sebagai Bearer key pekerja itu. Atur batas panggilan harian dan bulanan AI worker yang lebih besar dari 0. Tidak ada konfigurasi Muse2API bersama di environment dan tidak ada fallback antar-pekerja/provider/env; pekerja yang Base URL/Model/API key-nya belum lengkap fail-closed dan dilengkapi lewat Edit di tab Pekerja. AI worker berjalan tertanam di proses backend secara default (deployment satu web service Render ikut memproses chat); `npm run worker:ai` terpisah hanya opsional dengan `AI_WORKER_EMBEDDED=false` di backend. Env wajib di service backend: `DATABASE_URL`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_OWNER_ID`, `PROFILE_ENCRYPTION_KEY`, serta `AI_DAILY_CALL_LIMIT` dan `AI_MONTHLY_CALL_LIMIT` lebih besar dari 0 (0 berarti run gagal `USAGE_LIMIT` sebelum request terkirim). Percakapan hanya menghasilkan jawaban teks (streaming belum tersedia).

### Kalender dan log tim

Jalankan migrasi sebelum memakai kalender. Di **Pekerjaan**, pilih channel dan minggu, lalu tekan **Minta jadwal ke Sasa**. AI worker membuat tujuh usulan berisi ide dan jam lokal channel. Jadwal disimpan setelah Owner menekan **Setujui**. Pilih **Chat Sasa** pada usulan atau item kalender untuk meminta perubahan. Perubahan yang masih menunggu persetujuan tidak mengubah jadwal yang sudah tersimpan. Satu channel tetap memiliki paling banyak satu item per tanggal.

**Chat** menampilkan log pesan Owner dan tanggapan pekerja yang tersimpan pada project. Filter pekerja membantu melihat percakapan dan usulan Sasa. AI worker harus aktif untuk membalas atau menyiapkan jadwal.

### Otomatisasi kalender dengan n8n

Impor `n8n/workflows/WF-003-weekly-calendar.json` dalam keadaan nonaktif. Workflow mengantrekan usulan Sasa setiap Jumat pukul 17.00 WIB untuk minggu berikutnya. Siapkan `N8N_CALENDAR_TOKEN` acak (minimal 32 karakter), `N8N_CALENDAR_PROJECT_ID`, dan `N8N_CALENDAR_CHANNEL_ID` di backend. Owner perlu pernah login dan Sasa harus aktif pada project tujuan.

Di n8n, isi variabel `NEXUS_URL` dengan origin backend tanpa slash terakhir, atau isi URL node HTTP secara langsung. Pilih credential Header Auth bernama `Authorization` dengan nilai `Bearer <N8N_CALENDAR_TOKEN>`. Jalankan manual untuk memeriksa hasil `queued`, kemudian aktifkan workflow. AI worker harus berjalan untuk membuat usulan. Usulan diperiksa di **Pekerjaan** untuk minggu yang dimulai Senin berikutnya. Pengulangan untuk minggu yang sama tidak membuat job ganda. Workflow tidak melakukan approval, rendering, atau publikasi.

### Produksi konten di Mini App

Terapkan migrasi 016 sebelum menjalankan versi ini. Di **Profil → Google Drive**, hubungkan akun Google menggunakan OAuth. Setelah migrasi 019, isi **Client ID** dan **Client Secret** di Profil. Server API dan worker Drive memakai `DRIVE_REDIRECT_URI` dan `DRIVE_ENCRYPTION_KEY` yang sama. Pasangan `DRIVE_CLIENT_ID` dan `DRIVE_CLIENT_SECRET` dari environment menjadi fallback sebelum kredensial Profil disimpan. Daftarkan URL callback `/api/v1/integrations/google-drive/callback` pada OAuth client Google Cloud dan aktifkan Google Drive API. Di **Skill**, gunakan tautan Markdown GitHub publik.

1. Di **Pekerjaan**, pilih channel. Minta usulan Sasa atau isi jadwal tujuh hari secara manual, lalu setujui kalender.
2. Pilih **Buka produksi** pada konten. Masukkan ID suara ElevenLabs dan minta draft Fajar atau tulis naskah manual. Tinjau storyboard dan setujui versi naskah.
3. Pilih **Buat video**. Jalankan render worker dengan akses Drive dan ElevenLabs. Buka artefak di Drive setelah render selesai, tinjau visual, suara, dan subtitle, lalu simpan keputusan QC kreatif.
4. Pilih akun YouTube, Instagram Reels, atau Facebook Reels (Page). Tulis caption manual atau minta draft Gilang. Isi waktu publikasi dengan offset eksplisit, contohnya `2026-12-07T17:00:00+07:00`.
5. Simpan draft publikasi untuk video yang lulus QC. Owner meninjau akun, jadwal, judul, dan caption sebelum menyetujui. Publishing worker membutuhkan otorisasi platform dan `PUBLISHING_ENABLED=true` untuk mengirim ke akun tujuan.

Lihat [konfigurasi OAuth dan akun publikasi](docs/PHASE_7_11.md) dan [konfigurasi Drive](docs/PHASE_2.md). Persetujuan dan pembuatan draft dapat dilakukan dengan akun uji. Jangan aktifkan publishing worker pada akun produksi sebelum menguji otorisasi akun tujuan.

### Publikasi otomatis dari folder Drive

Jalur ini memakai video siap tayang untuk YouTube Shorts, Instagram Reels, atau Facebook Reels. Folder khusus menjadi sumber persetujuan otomatis untuk akun tujuan yang dikonfigurasi. Gunakan folder kosong saat aktivasi awal jika video lama tidak boleh dipublikasikan. Worker membaca file MP4 langsung di folder, termasuk file yang sudah ada saat pemindaian pertama. Folder tetap utuh dan satu ID file hanya diantrekan sekali per channel.

1. Terapkan migrasi 017, deploy ulang API, dan perbarui publishing worker. Buat akun tujuan di pengaturan produksi channel dan ambil ID internalnya dari `GET /api/v1/projects/<project>/social-accounts`.
2. Isi `DRIVE_SHORT_INBOX_ENABLED=true` di backend dan worker impor. Sambungkan ulang Google Drive dari Profil untuk memberikan akses baca file yang ditambahkan langsung melalui Drive. Aplikasi meminta scope Google `drive.readonly` bersama `drive.file`; konfigurasi OAuth Google mungkin memerlukan verifikasi scope tambahan. Worker hanya memindai folder yang dipilih.
3. Di worker impor, isi `DRIVE_SHORT_PROJECT_ID`, `DRIVE_SHORT_CHANNEL_ID`, `DRIVE_SHORT_FOLDER_ID`, dan `DRIVE_SHORT_ACCOUNT_IDS` (ID internal akun, dipisahkan koma). Untuk YouTube, isi kedua deklarasi eksplisit `DRIVE_SHORT_YOUTUBE_MADE_FOR_KIDS` dan `DRIVE_SHORT_YOUTUBE_SYNTHETIC_MEDIA` sesuai semua video dalam folder tujuan tersebut.
4. Siapkan FFmpeg, FFprobe, dan Whisper.cpp lokal dengan model multibahasa. Isi `WHISPER_MODEL_PATH` dan, jika perlu, `WHISPER_CLI`. Gunakan MP4 H.264/AAC vertikal atau persegi, 3–180 detik, maksimal 256 MiB. Batas tambahan tiap platform tetap berlaku. Audio ditranskrip secara lokal. AI menerima teks transkrip untuk menyusun judul dan caption melalui konfigurasi Muse2API AI worker dan API key pekerja terkait.
5. Jalankan `npm run worker:drive-shorts` dan `npm run worker:publish` setelah build, dengan token platform yang sesuai. Worker impor memindai setiap menit saat idle. Lihat status asal file dan tiap tujuan di **Pekerjaan → Video siap tayang dari Drive**. Video yang masih menunggu upload bisa dibatalkan dari sana. Jika status platform ambigu, periksa akun tujuan sebelum memasukkan ID tayangan untuk verifikasi.

Gangguan sementara saat impor dijadwalkan ulang dengan jeda. File yang berubah setelah ditemukan, tidak memenuhi format, atau tidak memiliki transkrip tidak diunggah. Setelah status gagal permanen, gunakan salinan baru dengan ID file baru setelah memperbaiki penyebabnya. Setelah video masuk antrean publikasi, gunakan tombol pembatalan untuk membatalkan upload. Memindahkan file Drive saja tidak membatalkan antrean.
