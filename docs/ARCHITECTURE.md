# Arsitektur NEXUS AI OFFICE

Versi 0.2.0 · 1 Desember 2026 · Usulan Phase 0 direkonsiliasi dengan baseline v1.0, spesifikasi v1.1 dan Master Development Prompt v1.2. [Register keputusan](TECHNICAL_DECISIONS.md).

## Topologi

```mermaid
flowchart LR
    O[Owner] --> T[Telegram Bot]
    O --> M[React Telegram Mini App]
    T --> A[API dan dispatcher]
    M -->|HTTPS dan WebSocket| A
    N[n8n] -->|Endpoint automasi| A
    A --> D[(Supabase PostgreSQL)]
    W[Local worker] -->|Klaim, heartbeat, laporan| A
    W -->|Remotion dan FFmpeg| V[Render lokal]
    W --> G[Google Drive privat]
    A --> G
    A --> P[AI dan provider resmi]
    A --> T
```

Modular monolith Node.js dan TypeScript menyelenggarakan API, webhook Telegram, dan aturan bisnis. Worker berjalan sebagai proses independen dan mengakses queue melalui API yang menjalankan transaksi PostgreSQL. n8n memicu workflows terpisah melalui kontrak API yang sama. Supabase menyimpan status persisten. Google Drive menyimpan konten media. Render Free menampung proses HTTP. Satu channel dipakai untuk uji operasional awal, dengan isolasi multi-project dan multi-channel sejak skema awal.

Fastify diusulkan karena validasi input/output per route, plugin encapsulation untuk batas modul, logging terstruktur, dan pengujian HTTP melalui injection. React dan TypeScript dipakai untuk panel Telegram Mini App. Phaser 3 merender kantor dari status backend. Remotion memakai komponen dan pustaka aset video tersendiri. Vite diusulkan untuk build frontend.

## Struktur monorepo

```text
apps/{backend-api,telegram-bot,telegram-mini-app,admin-dashboard}/
services/{organization,ai-orchestrator,employee-engine,skill-engine,task-engine,content-engine,asset-manager,video-engine,voice-engine,subtitle-engine,publishing-engine,notification-engine,reporting}/
workers/{local-render-worker,ai-worker,voice-worker,publishing-worker,documentation-worker}/
integrations/{supabase,google-drive,telegram,ai-providers,elevenlabs,youtube,instagram,facebook}/
video/{remotion,compositions,components,animations,presets,schemas}/
n8n/{workflows,templates}/
skills/{planning,scriptwriting,animation,voice,subtitles,quality-control,publishing}/
database/{migrations,seeds,diagrams}/
shared/{types,schemas,utilities}/
tests/{unit,integration,api,database,worker,e2e}/
docs/
docker/
```

Gunakan npm workspaces dan lockfile. Folder dibuat pada fase yang memerlukan modulnya. Adapter menerjemahkan protokol eksternal ke tipe domain. Setiap modul memiliki service dan repository sendiri. Mutasi lintas modul yang perlu atomik memakai transaksi bersama melalui service contract. Kontrak event berisi `event_id`, `event_type`, `schema_version`, `project_id`, `aggregate_id`, `occurred_at`, `correlation_id` dan payload tervalidasi. Simpan event penting dalam outbox pada transaksi mutasi. Konsumen deduplikasi dengan event ID. Nama event baseline §15 dipertahankan dengan envelope snake_case, termasuk project_id dan employee_id atau task_id saat relevan. WebSocket memberi sinyal perubahan. Klien memakai polling saat koneksi putus dan memuat ulang snapshot setelah reconnect atau cold start.

## Rancangan REST /api/v1

| Jalur | Kontrak dan kontrol akses |
| --- | --- |
| GET /healthz dan /readyz | Liveness proses dan readiness DB dengan timeout |
| POST /api/v1/auth/telegram | Validasi initData dan usia auth_date di backend, lalu buat sesi untuk identitas terdaftar |
| GET/POST /api/v1/projects | Daftar project pengguna dan pembuatan oleh principal berizin |
| GET/POST /api/v1/projects/:projectId/channels | Daftar dan buat channel sesuai keanggotaan |
| GET/POST /api/v1/tasks | Filter, pagination, pembuatan dengan channel opsional, assignee, prioritas, dependensi |
| GET /api/v1/tasks/:taskId | Status, attempt, dan event pekerjaan |
| POST /api/v1/tasks/:taskId/{retry,cancel} | Transisi tervalidasi seperti retry dan cancel, dengan versi yang diharapkan |
| POST /api/v1/approvals/:approvalId/decision | Approve atau reject dengan actor, snapshot, alasan, dan audit |
| POST /api/v1/webhooks/telegram | Verifikasi header secret Telegram, deduplikasi update_id |
| POST /api/v1/internal/workflows/:workflowId/runs | Credential mesin terbatas dan idempotency per run |
| POST /api/v1/internal/render-jobs/claim | Claim berdasarkan izin dan kemampuan worker, kosong menghasilkan 204 |
| POST /api/v1/internal/render-jobs/:jobId/{heartbeat,progress,complete,fail} | Token lease per attempt, progres monoton, settlement kondisional |
| GET /api/v1/projects/:projectId/events | Upgrade WebSocket dengan keanggotaan yang diverifikasi |

Mutasi penting menerima `Idempotency-Key` per actor, project dan operasi. Kunci yang sama dengan payload berbeda menghasilkan 409. Gunakan envelope baseline dengan success, data, meta.request_id, meta.timestamp dan error (code, message, details). Untuk task, scope berasal dari resource persisten atau project_id yang diverifikasi pada query/body. Katalog baseline §14 untuk detail dan arsip project, employee, skill, kalender, konten, media, render, publikasi, percakapan, workflow dan laporan tetap masuk fase modul masing-masing. Gunakan rate limit, batas body, request schema, pagination cursor, dan OpenAPI. Bot memeriksa identitas Owner untuk command dan callback. API memeriksa izin tiap operasi. Token Telegram, OAuth, worker, dan service role tetap di server atau worker sesuai perannya.

## Alur bisnis

Arka mengubah instruksi Owner menjadi task dan dependensi. Sasa membuat kalender tujuh hari dan brief dengan riwayat versi. Owner menyetujui kalender sebelum task produksi dibuat. Fajar membuat script berversi dan arahan visual. Owner menyetujui versi script sebelum Dinda membuat storyboard dan meminta aset berdasarkan scope serta tag. Aset baru masuk review sebelum digunakan dari library. Rani membuat voice-over ElevenLabs serta SRT dan ASS Bahasa Indonesia dari alignment audio aktual. Worker memvalidasi Scene JSON berversi, memasang aset pinned, merender video vertikal dan menjalankan QC teknis. Naya meninjau kualitas kreatif. QC gagal membuat task revisi untuk modul atau pekerja yang bertanggung jawab. Gilang menyiapkan metadata dan penjadwalan. Publishing worker memerlukan QC lulus dan approval Owner atas versi video, target akun, metadata, serta jadwal yang sama. Bima membangun laporan dari event, attempt, penggunaan aset, biaya, dan riwayat publikasi.

Employee Engine dan dispatcher digunakan bersama oleh delapan peran. Aktivasi awal terbatas pada Arka dan satu atau dua peran. Konteks percakapan mencakup project, karyawan, pengguna, dan konten opsional. Diskusi tim dipandu Arka dan rangkumannya bisa menjadi task. Office menampilkan task aktif, progres, dan detail karyawan berdasarkan data persisten. Status ruang rapat mengikuti sesi aktif.

Worker memakai OpenRouter sebagai provider awal. Adapter Anthropic tersedia melalui konfigurasi eksplisit. Router memeriksa jenis pekerjaan, batas panggilan, waktu tunggu dan token keluaran sebelum menyerahkan hasil ke review Owner. Claude Pro merupakan workspace interaktif Owner. Jika provider atau budget tidak tersedia, arahkan task ke review. Skills Manager menerima Markdown, ZIP, PDF dan referensi atau template. Alurnya validasi berkas, pemindaian, parse metadata, review Owner, publish versi dan assignment. Permission registry menentukan tool yang diizinkan. Emergency stop dan pause diperiksa sebelum claim dan sebelum side effect eksternal.

n8n memakai WF-001 sampai WF-016 secara terpisah sesuai katalog v1.2. Tiap workflow memiliki versi, schema input/output, status, timeout, retry, dan error workflow. Validasi, approval, locking, dan pencatatan hasil tetap berada di API. Jalur pemulihan menyimpan correlation ID, melakukan backoff untuk kegagalan sementara, dan mengarahkan kegagalan permanen ke review Owner.
