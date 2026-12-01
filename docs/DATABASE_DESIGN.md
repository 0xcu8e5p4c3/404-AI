# Rancangan database Supabase

Versi 0.2.0 · 1 Desember 2026 · Rancangan, belum diterapkan.

## Model data

| Domain | Tabel dan fungsi |
| --- | --- |
| Identitas | users, user_sessions, roles, permissions, role_permissions. UUID pengguna internal dapat dipetakan ke auth.users dan Telegram user ID yang unik. |
| Organisasi | projects, project_members, channels, departments, brand_profiles, video_presets. Keanggotaan menyimpan role dan status. |
| Pekerja dan skill | employees, employee_skills, employee_tools, employee_project_assignments, tools, skills, skill_versions, skill_assignments. employee_skills menyimpan kompetensi profil, skill_assignments mengikat skill version yang boleh dijalankan. |
| Tugas | tasks, task_dependencies, task_events, task_attempts. Task menyimpan status, prioritas, project, channel opsional, karyawan, versi dan waktu. Event menjadi riwayat. |
| Konten | content_plans, content_plan_versions, content_items, scripts, script_versions, storyboards, content_platform_targets. Storyboard terikat ke script version dan menyimpan Scene JSON berversi. |
| Media | media_assets, asset_versions, asset_usage, asset_generation_jobs, character_profiles, qc_results, drive_folders, file_artifacts, upload_attempts, render_jobs, render_attempts, subtitles. Metadata audio dan video disimpan sebagai file artifacts dengan hubungan ke snapshot produksi. |
| Publikasi | social_accounts, publishing_jobs, published_posts, publishing_logs. Identitas post eksternal unik per akun. |
| Komunikasi | conversations, conversation_members, messages, meetings, meeting_summaries. Konteks selalu membawa project; content ID opsional. |
| Persetujuan | approval_requests, approval_events. Simpan tipe aksi, snapshot atau digest manifest, actor, status, alasan dan waktu. |
| AI dan anggaran | ai_providers, ai_models, ai_usage, ai_execution_logs, cost_budgets. Simpan unit input/output, model, harga efektif, biaya, mata uang dan reservation per eksekusi. |
| Sistem dan automasi | workflow_registry, workflow_runs, integration_configs, integration_events, notifications, audit_logs, system_settings, idempotency_keys, outbox_events. |

```mermaid
erDiagram
    USERS ||--o{ PROJECT_MEMBERS : joins
    PROJECTS ||--o{ PROJECT_MEMBERS : has
    PROJECTS ||--o{ CHANNELS : has
    PROJECTS ||--o{ TASKS : scopes
    TASKS ||--o{ TASK_EVENTS : records
    TASKS ||--o{ TASK_ATTEMPTS : runs
    CHANNELS ||--o{ CONTENT_ITEMS : schedules
    CONTENT_ITEMS ||--o{ SCRIPTS : has
    SCRIPTS ||--o{ SCRIPT_VERSIONS : versions
    SCRIPT_VERSIONS ||--o{ STORYBOARDS : specifies
    STORYBOARDS ||--o{ RENDER_JOBS : pins
    RENDER_JOBS ||--o{ RENDER_ATTEMPTS : runs
    MEDIA_ASSETS ||--o{ ASSET_VERSIONS : versions
    ASSET_VERSIONS ||--o{ ASSET_USAGE : tracks
    FILE_ARTIFACTS ||--o{ ASSET_VERSIONS : stores
    CONTENT_ITEMS ||--o{ PUBLISHING_JOBS : targets
    APPROVAL_REQUESTS ||--o{ APPROVAL_EVENTS : records
    SOCIAL_ACCOUNTS ||--o{ PUBLISHING_JOBS : receives
    PUBLISHING_JOBS ||--o| PUBLISHED_POSTS : produces
```

## Constraints dan transaksi

- Arsipkan data penting dengan status atau soft delete serta pertahankan riwayat task saat karyawan dinonaktifkan. Simpan hasil QC untuk versi output, alasan gagal, dan task revisi terkait.
- Modelkan scope media global, project, atau channel dengan CHECK konsisten pada project/channel yang nullable untuk pustaka global. RLS mengizinkan baca global hanya jika aset disetujui, lisensi mengizinkan, dan principal berizin. Catat project konsumen, konten, scene, render job, usage role, serta versi aset. Izin lintas scope harus divalidasi eksplisit sebelum penggunaan. Simpan identitas karakter kanonis dan versi yang disetujui, serta generation jobs dengan provider, biaya estimasi/aktual, asal permintaan, status dan output.

- Gunakan UUID PK, `timestamptz` UTC, dan FK. Simpan zona penjadwalan sebagai IANA timezone. Pada parent scoped, tambahkan unique `(project_id, id)` untuk FK komposit. Untuk child yang juga terikat channel, sertakan channel pada FK relevan agar rujukan tidak melintasi channel. Uji invariant untuk child dengan channel opsional dalam constraint atau transaksi.
- Gunakan indeks berdasarkan pola akses `(project_id, status, created_at)` untuk tugas, `(project_id, channel_id, scheduled_at)` untuk konten, serta indeks parsial pada job yang siap diklaim. Gunakan unique `(script_id, version)`, `(asset_id, version)`, `(provider, external_account_id)` untuk identitas akun, dan `(social_account_id, external_post_id)` untuk posting. Terapkan GIN tags saat pencarian aset masuk MVP.
- Task mengenal pending, assigned, queued, in_progress, awaiting_approval, completed, failed, cancelled. Service memvalidasi transisi dan menulis audit/event secara atomik. Tolak self-dependency dan siklus dengan pengecekan yang diserialisasi per project. Optimistic version mencegah update tumpang tindih.
- Render lease memakai transaksi `FOR UPDATE SKIP LOCKED`, identitas attempt, lease expiry dan fencing token. Operasi heartbeat dan settlement memakai token aktif. Indeks queue mendukung penjadwalan eligible dan reclaim. Riwayat job dan attempt disimpan terpisah.
- Versi script, storyboard, aset, audio, subtitle, preset, dan manifest approval dibekukan untuk setiap eksekusi. Approval yang terkait versi lama tidak berlaku untuk output baru. Pause, stop dan approval diverifikasi kembali saat worker akan melakukan aksi eksternal.
- Gunakan status upload dan referensi Drive, digest serta metadata ukuran/mime. Media besar berada di Drive. Gunakan transaksi budget untuk reserve sebelum request dan rekonsiliasi nilai aktual setelah respons, dengan deduplikasi usage ID.
- Audit append-only pada jalur operasional. Batasi akses dan retensi pesan, log, dan prompt sesuai keputusan Owner. Hindari menyisipkan token atau raw initData ke log.

## Isolasi dan urutan migration

Aktifkan RLS pada tabel application-facing. Policy baca membutuhkan keanggotaan aktif pada project terkait. Policy tulis membutuhkan izin role dan `WITH CHECK` pada row baru; mutasi kritis memakai RPC terkontrol. Pengguna sesi Telegram harus dipetakan ke identitas dan role internal. Akses user-scoped melalui JWT yang diterima Supabase perlu dibuktikan pada Phase 1. Jika jalur tersebut belum tersedia, endpoint API tetap memverifikasi scope, dan operasi privileged menggunakan RPC khusus dengan grant sempit serta pemeriksaan actor yang diverifikasi. Service role melewati RLS sehingga penggunaannya dibatasi ke backend, bukan jalur generik atas nama user. Worker memakai credential mesin terbatas di API. Secrets tersimpan di secret manager atau terenkripsi server-side, dengan akses baca dibatasi.

1. Fase 1 menambah identitas, organisasi, task, idempotency, audit dan policy berikut uji lintas project.
2. Fase 2–3 menambah folder/file metadata, upload attempts, job, lease, render attempts dan outbox yang dibutuhkan.
3. Fase 4–7 menambah konten berversi, media, QC/approval, katalog skill, komunikasi, AI dan anggaran.
4. Fase 8–11 menambah metadata integrasi, publishing, laporan, dan hardening sesuai penerimaan tiap fase.

Gunakan migration bernomor dan SQL yang ditinjau, seed development terpisah, serta uji migrasi dari database kosong dan upgrade dari versi sebelumnya. Uji ID valid milik project lain, user yang baru dicabut, INSERT/UPDATE yang mengganti scope, akses lintas channel, role bot/worker, dan polling paralel.
