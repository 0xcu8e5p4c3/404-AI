# Deployment dan Local Render Worker

Versi 0.2.0 · 1 Desember 2026 · Rancangan Phase 0.

## Lingkungan

| Lingkungan | Target dan data |
| --- | --- |
| Development | Node.js LTS, npm workspaces, Supabase lokal melalui Docker atau project development, fixture dan mock provider berlabel |
| CI dan pengujian | Instalasi dari lockfile, lint, typecheck, unit/API, migration/RLS nyata di PostgreSQL Supabase-compatible, concurrency worker, build |
| Pengujian integrasi | Render Free, Supabase pengujian, folder Drive privat dan bot Telegram uji, akun platform uji jika tersedia |
| Produksi berikutnya | Konfigurasi terpisah, deployment setelah persetujuan, backup teruji, VPS opsional melalui konfigurasi |

Render Free menjalankan HTTP API dan endpoint Telegram. Build dan start command ditetapkan setelah bootstrap workspace. Bind ke `0.0.0.0:$PORT`, pakai HTTPS endpoint dan health check `/healthz`. Uji readiness Supabase terpisah. Migrations dijalankan sekali lewat jalur CI atau operator yang berwenang sebelum aktivasi versi yang bergantung padanya. Status persisten disimpan di Supabase. Worker lokal menjalankan render berat. Saat cold start, webhook dan worker dapat retry aman melalui kunci deduplikasi. Ukur dampak cold start pada Telegram, WebSocket, polling, kuota, dan biaya operasional sebelum menetapkan SLA. Jika worker offline, polling berhenti dan queue tetap tersimpan. n8n dijalankan terpisah dengan credential store dan error workflow. Pemilihan host n8n menunggu kebutuhan operasi.

Pisahkan secret development, testing dan production. Gunakan deployment stateless dengan environment validation saat start, log JSON yang disanitasi, request ID, readiness timeout dan shutdown yang mengakhiri koneksi secara wajar. Siapkan rollback aplikasi, migration kompatibel dan prosedur pemulihan data. Catat versi proses, worker dan FFmpeg saat uji.

## AI worker tertanam (satu web service Render)

`render.yaml` hanya mendefinisikan satu web service dengan start command `npm start` (backend API). Sejak perbaikan jalur Muse2API, **loop AI worker berjalan tertanam di proses backend yang sama**, jadi service tunggal itu juga memproses antrean `employee_runs` dan mengirim request chat/grup/Report ke Muse2API. Tanpa loop ini run antre selamanya dan tidak ada request yang sampai ke Muse2API. Klaim run memakai `skip locked` + lease, sehingga aman bila worker mandiri ikut berjalan.

Env wajib di web service tersebut (lihat `render.yaml`, nilai secret diisi di dashboard Render, bukan di repo):

| Env | Keterangan |
| --- | --- |
| `DATABASE_URL` | Login aplikasi khusus (`nexus_api`), bukan role yang melewati RLS |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_OWNER_ID` | Bot dan Owner Mini App |
| `PROFILE_ENCRYPTION_KEY` | 64 hex; mendekripsi API key pekerja dari database. Tanpa ini request tidak terkirim (`NO_PROVIDER`) |
| `AI_DAILY_CALL_LIMIT`, `AI_MONTHLY_CALL_LIMIT` | **Harus lebih besar dari 0.** Nilai 0/kosong berarti semua run gagal `USAGE_LIMIT` sebelum request terkirim (fail-closed; log start memberi peringatan keras) |
| `AI_WORKER_EMBEDDED` | `true` (default). `false` hanya bila menjalankan `npm run worker:ai` sebagai proses terpisah — worker terpisah itu lalu wajib memakai `DATABASE_URL`, `TELEGRAM_OWNER_ID`, `PROFILE_ENCRYPTION_KEY` yang sama dan batas panggilan > 0 |

Base URL, API key, dan Model Muse2API **bukan** environment: ketiganya diinput per pekerja di tab Pekerja Mini App (API key tersimpan terenkripsi). Pekerja yang ketiganya belum lengkap gagal `PROVIDER_NOT_CONFIGURED` sebelum request. Log backend menunjukkan tahapannya: `[ai-worker] loop dimulai …`, `[chat] dispatch run dibuat …`, lalu log provider (endpoint, model, status HTTP, panjang jawaban) dan `[ai-worker] jawaban tersimpan …` — tanpa API key.

Catatan Render Free: service bisa tidur saat idle; request pertama membangunkan service (cold start), loop AI worker ikut mulai lagi dan mengambil run yang antre.

## Worker lokal

- Claim via API dengan prioritas, dependensi selesai, project aktif, capability cocok, dan waktu eligible. Transaksi menetapkan lease dan attempt unik. Worker mengirim heartbeat secara berkala sebelum TTL dan menghentikan settlement saat lease hilang.
- Job membawa snapshot script/storyboard, versi Scene JSON, aset, audio, subtitle, preset dan target artifact. Unduh ke direktori temporary per attempt. Validasi schema, frame duration, total timeline, allowed presets dan referensi aset sebelum render. Terima aset berizin melalui adapter, lalu periksa jenis dan hash.
- Render komposisi Remotion lokal. Gunakan FFmpeg untuk finalisasi dan FFprobe untuk inspeksi. Preset awal 1080 × 1920, 30 FPS, MP4 H.264/AAC, default 60 detik, watermark aktif secara default dan dapat dikonfigurasi per channel, subtitle Bahasa Indonesia burn-in dan SRT/ASS terpisah. Alignment berasal dari audio aktual. Schema resmi disimpan di shared/schemas. Scene membawa ID stabil, durasi dalam frame, referensi aset berversi, preset kamera/animasi/transisi, dan segmen audio/subtitle. Revisi menyimpan versi Scene JSON baru dan daftar scene terdampak. QC teknis cek file, decode, durasi, stream audio/video, rasio, FPS, scene, aset, subtitle dan watermark. Sinkronisasi, safe area, dan kesesuaian narasi diverifikasi dengan aturan dan sampel kreatif. Simpan hasil QC per versi render; publishing mensyaratkan QC kreatif dan teknis lulus.
- Upload output dengan artifact intent stabil per job. Sebelum upload, minta otorisasi aktif untuk attempt dan gunakan binding ke artifact itu. Ketika lease transfer saat upload, attempt lama tidak dapat menyelesaikan job. Attempt baru melakukan rekonsiliasi melalui Drive ID dan verifikasi digest dari artifact intent. Output yang berbeda masuk jalur pemeriksaan dan versi artifact baru yang dikontrol server.
- Laporkan progress monoton, waktu render, versi worker, diagnostics, dan Drive ID. Jika lease habis, job eligible untuk reclaim. Retry sementara dengan backoff dan batas attempt, serta manual retry yang tercatat. Worker restart mengambil ulang job dari snapshot, dengan resume dari checkpoint hanya jika versi input dan file lokal tervalidasi. Outbox mengirim notifikasi.
- Uji dua worker claim bersamaan, crash setelah claim, heartbeat kedaluwarsa, fail setelah upload dan sebelum commit, token lama mencoba settlement, pause/stop saat proses berjalan, dan retry setelah API restart.

## Credential bertahap

| Fase | Credential atau akses |
| --- | --- |
| 1 | Akses repo bila ada, project Supabase pengujian, URL dan credential server sesuai jalur DB, mekanisme sesi pengguna, Render service access untuk deployment |
| 2 | Google Cloud project dan Drive API, OAuth client ID/secret, redirect URI, consent akun Owner, kunci enkripsi, folder root |
| 3 | Token mesin worker terbatas, URL API, izin project dan Drive upload sesuai desain |
| 4 | ElevenLabs API key dan voice ID yang diizinkan per channel, provider alignment jika diperlukan |
| 6–7 | Base URL, API key, dan Model Muse2API per pekerja (diisi saat add pekerja di Mini App; API key tersimpan terenkripsi, PROFILE_ENCRYPTION_KEY sama di backend dan AI worker), batas panggilan AI worker |
| 8 | Telegram bot token, Telegram user ID Owner, secret webhook, URL Mini App, credential service n8n |
| 10 | OAuth app dan akses channel YouTube, akses Graph API akun Instagram dan Facebook serta izin/app review yang berlaku |
