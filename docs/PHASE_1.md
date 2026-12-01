# Phase 1 — Core foundation

Versi 0.1.0 · 1 Desember 2026.

| Ruang lingkup | Status dan bukti |
| --- | --- |
| Workspace dan API Fastify | VERIFIED lokal. npm workspaces, TypeScript, response envelope, request ID, rate limiting, health dan readiness. |
| Auth Telegram Mini App | TESTED dengan fixture bertanda tangan. Owner allowlist, cek timestamp, anti-replay, sesi bearer 8 jam, penyimpanan hash token. Login dengan bot nyata menunggu akun pengujian. |
| Project/channel/task | VERIFIED lokal. Project list/create/detail/rename/archive, channel list/create, task list/create/detail serta retry/cancel dengan nomor versi. API belum menjalankan task. |
| Skema, audit dan RLS | VERIFIED di PostgreSQL 16 lokal. FK komposit mengikat channel ke project, perubahan menulis audit dan task event dalam transaksi, role aplikasi dibatasi. |
| Supabase dan Render Free | IMPLEMENTED untuk konfigurasi dan migration runner. Pengujian layanan hosted menunggu akses project Supabase pengujian, repository/Render, dan bot Telegram uji. |

Implementasi memilih koneksi PostgreSQL langsung untuk transaksi dan scope RLS per request. Sesi aplikasi dipetakan ke UUID internal setelah validasi Telegram. Auth produksi Phase 1 membatasi login pada satu Owner terkonfigurasi. Pengelolaan akses anggota melalui API, dashboard, bot live, penugasan worker, dan integrasi produksi media mengikuti fase masing-masing.

## API Phase 1

| Metode dan jalur | Data |
| --- | --- |
| GET /healthz dan /readyz | Liveness dan readiness database |
| POST /api/v1/auth/telegram | `init_data` asli dari Telegram WebApp |
| GET /api/v1/projects | `limit`, `cursor` opsional |
| POST /api/v1/projects | `name` |
| GET/PATCH /api/v1/projects/:id | PATCH menerima `name` |
| POST /api/v1/projects/:id/archive | Arsip project, riwayat masih bisa dibaca |
| GET/POST /api/v1/projects/:id/channels | GET menerima pagination. POST menerima `name`, `timezone` opsional |
| GET /api/v1/tasks | `project_id` wajib, pagination opsional |
| POST /api/v1/tasks | `project_id`, `title`, opsional `channel_id`, `description`, `priority` 0–100 |
| GET /api/v1/tasks/:id | Task dan task event dengan pagination |
| POST /api/v1/tasks/:id/retry atau cancel | `version` wajib. Retry memerlukan status failed. |

Kirim `Authorization: Bearer <access_token>` pada request bisnis dan `Idempotency-Key` pada mutasi. Gunakan kunci baru untuk aksi baru dalam operasi dan scope yang sama. Jika jaringan terputus setelah request terkirim, gunakan kunci serta payload yang sama saat retry. Respons memakai `success`, `data`, `meta.request_id`, `meta.timestamp`, dan `error`.

## Hasil pengujian

- `npm test` dengan database disposable menjalankan dua suite tanpa kegagalan atau skip.
- Smoke test HTTP melalui proses server memverifikasi health dan readiness. Sesi fixture serta project tetap dapat dibaca setelah container PostgreSQL direstart.
- Migration diterapkan pada database kosong dan dijalankan ulang untuk memverifikasi pemeriksaan riwayat. Konfigurasi Compose lolos validasi.

## Changelog

- 0.1.0 · Backend, skema fondasi, pengujian PostgreSQL lokal, Compose, dan Blueprint Render.

[Setup dan deployment](../README.md)
