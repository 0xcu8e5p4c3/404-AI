# PHASE 6 — Automation & Queue (Majelis AI)

## Status

**Diterapkan ke salinan lokal 2026-12-07; Gate 1 build LOLOS, Gate 3 test LOLOS (7 test Phase 6, tanpa regresi). Migrasi 022 dan smoke test DB belum terbukti (tidak ada Postgres di VM) — lihat `APPLY.md` §6. Belum di-push.**
Lihat `APPLY.md` untuk urutan apply dan rencana test yang wajib lolos
sebelum push.

## Yang sudah ada (dipertahankan)

- `nexus.orchestration_jobs` (migrasi 021) dengan status
  `queued/running/paused/retrying/review_required/completed/failed/cancelled`.
- `RenderQueue` (`apps/backend-api/src/render-queue.ts`) — pola lease +
  fencing token + backoff yang sudah bekerja untuk render.
- n8n WF-003 (kalender mingguan Jumat 17.00 WIB) sebagai contoh pola
  workflow terjadwal.

## Yang ditambahkan Phase 6 (di set ini)

| File (set ini) | Tujuan repo | Isi |
|---|---|---|
| `database/migrations/022_majelis_automation.sql` | `database/migrations/022_majelis_automation.sql` | Kolom lease/attempt di `orchestration_jobs`; tabel `majelis_schedules` + `majelis_job_attempts`; RLS + grant `nexus_api`; indeks |
| `apps/backend-api/src/majelis-automation.ts` | `apps/backend-api/src/majelis-automation.ts` | `cronMatches` / `nextRunAfter` (cron 5-field + zona IANA, tanpa dependensi baru), `OrchestrationQueue` (claim/heartbeat/settle/transition, lease 90 dtk, max 3 attempt, backoff 10·2^attempt dtk), `runDueSchedules` (idempotent per jadwal+slot), `reapExpiredLeases` (recovery) |
| `apps/backend-api/src/automation-routes.ts` | `apps/backend-api/src/automation-routes.ts` | CRUD jadwal, antrean, pause/resume/cancel job, `GET /monitoring`, `POST /internal/automation/run-due` (bearer `MAJELIS_SCHEDULER_TOKEN`, timing-safe) |
| `workers/automation-worker/main.ts` | `workers/automation-worker/main.ts` | Worker deterministik: jadwal jatuh tempo + reap lease kedaluwarsa tiap 10 detik; TIDAK mengeksekusi langkah LLM (tetap ai-worker) |
| `n8n/workflows/WF-020-majelis-daily.json` | `n8n/workflows/WF-020-majelis-daily.json` | Trigger tiap menit -> `POST /internal/automation/run-due` (nonaktif saat impor) |
| `apps/telegram-mini-app/src/ProductionQueuePanel.tsx` | `apps/telegram-mini-app/src/ProductionQueuePanel.tsx` | Monitoring, antrean (pause/resume/cancel), form jadwal |
| `apps/telegram-mini-app/src/style.majelis-phase6.css` | `apps/telegram-mini-app/src/style.majelis-phase6.css` | Class monitoring/antrean, token Grok Monochrome |
| `apps/telegram-mini-app/src/main.patch.md` | (instruksi patch) | Daftarkan panel + catatan PATCH/DELETE `api()` |
| `tests/majelis-phase6.test.ts` | `tests/majelis-phase6.test.ts` | 7 test: status API, backoff, cron harian/mingguan/langkah, cron invalid, `nextRunAfter` |

## Status job

DB (lowercase) dipetakan ke API (UPPERCASE, rencana §6):
`queued→QUEUED`, `running→RUNNING`, `paused→PAUSED`,
`retrying→RETRYING`, `review_required→REVIEW_REQUIRED`,
`completed→COMPLETED`, `failed→FAILED`, `cancelled→CANCELLED`.

## Concurrency & recovery

- Claim memakai `FOR UPDATE SKIP LOCKED` — dua worker tidak pernah
  mengambil job yang sama.
- Lease 90 detik + fencing token (`lease_token` UUID); heartbeat
  memperpanjang lease; settle tanpa lease valid melempar `LEASE_LOST`.
- Gagal retryable -> `RETRYING` dengan backoff 10, 20, 40 detik;
  attempt ke-3 gagal -> `FAILED` + notifikasi.
- Lease kedaluwarsa tanpa `employee_run` aktif -> `reapExpiredLeases`
  mengembalikan ke `RETRYING`/`FAILED`.
- Jadwal idempotent: satu slot (jadwal + menit) hanya membuat satu job.

## Monitoring

`GET /api/v1/projects/:id/monitoring` mengembalikan: job per status,
job aktif, job `review_required`, job gagal 24 jam, render terverifikasi
24 jam, jadwal aktif, jadwal berikutnya, AI calls hari ini.
Ditampilkan di Mini App (Production Queue), refresh tiap 30 detik.

## Definition of Done

- [ ] Migrasi 022 lolos di database disposable (APPLY.md § Test langkah 2).
- [ ] `npm run build` + `npm test` lolos (7 test Phase 6, tanpa regresi).
- [ ] Smoke test: buat jadwal -> job dibuat saat jatuh tempo (tidak ganda),
      pause/resume/cancel bekerja, monitoring menampilkan angka.
- [ ] Setelah DoD lolos, baru push ke branch baru + PR (bukan main).
