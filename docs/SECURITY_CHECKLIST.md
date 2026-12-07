# Security Checklist — Majelis AI Phase 7 (pra-produksi)

Centang satu per satu SEBELUM push ke branch + PR. Bila satu item
gagal, perbaiki dulu — jangan push dengan checklist belum penuh.

## Autentikasi & otorisasi

- [ ] Login Mini App hanya Owner (`TELEGRAM_OWNER_ID`); `verifyTelegram`
      menolak `initData` palsu/kedaluwarsa (test Phase 7).
- [ ] Semua endpoint write memakai `ownerHttp` + `Idempotency-Key`
      (tidak ada endpoint write baru tanpa itu di set ini).
- [ ] Endpoint internal (`/internal/automation/run-due`) memakai bearer
      `MAJELIS_SCHEDULER_TOKEN` (timing-safe), bukan sesi Owner.
- [ ] Tidak ada endpoint baru yang membocorkan daftar user/proyek lain.

## Secret

- [ ] Tidak ada API key / token / password asli di file mana pun di set
      ini (cari: `grep -ri "sk-\|AIza\|ya29\|ghp_"` harus kosong
      kecuali kata `fixture` di test).
- [ ] API key per-agent hanya di `nexus.profile_credentials`
      (AES-256-GCM) atau env; tidak pernah di log/chat/prompt
      (`maskSecret` / `redactSecrets`, test Phase 7).
- [ ] `MAJELIS_SCHEDULER_TOKEN` minimal 32 karakter acak, berbeda
      dari token lain, disimpan di secret manager + n8n.
- [ ] `.env` tidak pernah di-commit (`.gitignore` repo sudah ada).

## Input & upload

- [ ] Semua body baru divalidasi Zod (`scheduleInput`, kriteria Track B,
      skema Track B di `packages/schemas/src/track-b.ts`).
- [ ] Upload divalidasi (`validateUpload`: allowlist ekstensi/MIME,
      batas ukuran, tolak path traversal) sebelum ke Drive/worker.
- [ ] `cron_expression` divalidasi 5 field + zona waktu IANA valid
      saat jadwal dibuat (bukan saat job jalan).

## Data & QC

- [ ] RLS aktif di tabel baru (`majelis_schedules`,
      `majelis_job_attempts`) + grant `nexus_api` (migrasi 022).
- [ ] Darma `REVISI` menghentikan delivery (QC gate, test Phase 5+7).
- [ ] Data riset berlabel jujur: `MOCK DATA` vs `TIKTOK_API`
      (tidak ada harga/komisi yang dikarang sebagai data nyata).
- [ ] Audit log ditulis untuk create/update/delete jadwal dan
      pause/resume/cancel job.

## Operasional

- [ ] Rate limit global + auth tidak dilonggarkan oleh set ini.
- [ ] Security headers terdaftar (`registerSecurityHeaders` — lihat
      APPLY.md langkah 7, satu baris di `app.ts`).
- [ ] Backup + restore teruji di database disposable
      (`docs/BACKUP_RECOVERY.md` § Drill).
- [ ] Monitoring endpoint hanya owner (`GET /monitoring` via `ownerHttp`).
