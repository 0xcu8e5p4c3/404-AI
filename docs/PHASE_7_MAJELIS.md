# PHASE 7 — Production Hardening (Majelis AI)

## Status

**Diterapkan ke salinan lokal 2026-12-07; Gate 1 build LOLOS, Gate 3 test LOLOS (5 test Phase 7, tanpa regresi), smoke tanpa-DB lolos sebagian (healthz 200, security headers, run-due 401). Backup drill dan smoke DB belum terbukti — lihat `APPLY.md` §6. Belum di-push.**
Lihat `APPLY.md` untuk urutan apply dan rencana test yang wajib lolos
sebelum push. Lihat juga `docs/SECURITY_CHECKLIST.md` dan
`docs/BACKUP_RECOVERY.md`.

## Yang sudah ada (dipertahankan, bukan diganti)

- `verifyTelegram` (`auth.ts`): validasi HMAC `initData`, `auth_date`
  max 300 detik, anti-replay via `telegram_logins`.
- `getActor` + owner-only (`TELEGRAM_OWNER_ID`): sesi Bearer 8 jam,
  token di-hash SHA-256.
- `profile-secrets.ts`: AES-256-GCM + AAD per actor/provider untuk
  API key profil (termasuk `API_KEY_MUSE_01..10`, migrasi 020).
- Rate limiting global 120/menit (`app.ts`), auth 10/menit.
- `idempotent` + `audit` + `taskEvent` (`core.ts`).
- RLS + role `nexus_api` tanpa bypass (`database.ts` `assertScopedRole`).
- Health `/healthz`, readiness `/readyz`.

## Yang ditambahkan Phase 7 (di set ini)

| File (set ini) | Tujuan repo | Isi |
|---|---|---|
| `apps/backend-api/src/security.ts` | `apps/backend-api/src/security.ts` | `maskSecret`, `redactSecrets`, `registerSecurityHeaders` (nosniff, DENY frame, CSP ketat — tanpa dependensi baru), `validateUpload` (allowlist ekstensi/MIME/ukuran) |
| `database/migrations/023_majelis_hardening.sql` | `database/migrations/023_majelis_hardening.sql` | Indeks monitoring/audit; tanpa perubahan skema bisnis |
| `tests/majelis-phase7.test.ts` | `tests/majelis-phase7.test.ts` | 5 test: masking, redaksi log, validasi upload, `verifyTelegram` menolak data palsu, QC gate sebagai penahan terakhir |
| `docs/SECURITY_CHECKLIST.md` | `docs/SECURITY_CHECKLIST.md` | Checklist keamanan pra-produksi (wajib dicentang satu per satu) |
| `docs/BACKUP_RECOVERY.md` | `docs/BACKUP_RECOVERY.md` | Prosedur backup/restore PostgreSQL + RLS + Drive, RTO/RPO, drill |
| `.env.example.majelis-additions.txt` | (tambahan `.env.example`) | Hanya nama env baru Phase 5–7, tanpa nilai asli |

## Yang SENGAJA tidak ditambahkan

- Dependensi baru (mis. helmet): header keamanan diimplementasikan
  sebagai hook Fastify agar `package.json` / `package-lock.json`
  tidak berubah di fase ini.
- Perubahan `package.json` selain satu script worker (lihat APPLY.md
  langkah 7) — script itu pun hanya penambahan, bukan perubahan
  dependensi.

## Aturan keamanan yang ditegakkan kode

1. API key tidak pernah tampil di frontend, log, chat, atau prompt LLM
   (`maskSecret` / `redactSecrets`; test Phase 7 membuktikannya).
2. Upload divalidasi sebelum diteruskan ke Drive/worker
   (video mp4 max 256 MiB, gambar max 10 MiB, teks max 5 MiB).
3. QC Darma adalah penahan terakhir: `REVISI` -> tidak ada upload
   (test Phase 5 + Phase 7).
4. Job recovery: lease + backoff + `reapExpiredLeases` (Phase 6).
5. Semua write owner-only + `Idempotency-Key` + audit log.

## Definition of Done

- [ ] `npm run build` + `npm test` lolos (5 test Phase 7, tanpa regresi).
- [ ] Checklist `docs/SECURITY_CHECKLIST.md` tercentang penuh.
- [ ] Backup + restore teruji di database disposable (lihat
      `docs/BACKUP_RECOVERY.md` § Drill).
- [ ] Smoke test keamanan (APPLY.md § Test langkah 4) lolos.
- [ ] Setelah DoD lolos, baru push ke branch baru + PR (bukan main).
