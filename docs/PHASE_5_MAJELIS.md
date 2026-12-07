# PHASE 5 — Track B Pipeline (Majelis AI)

## Status

**Diterapkan ke salinan lokal 2026-12-07; Gate 1 build LOLOS, Gate 3 test LOLOS (6 test Phase 5, tanpa regresi). Smoke test DB dan API nyata belum terbukti — lihat `APPLY.md` §6 (serah terima ke pengguna). Belum di-push.**
Lihat `APPLY.md` untuk urutan apply dan rencana test yang wajib lolos
sebelum push.

## Yang sudah ada dari Phase 1–4 (dipertahankan, bukan dibangun ulang)

- `packages/agents/src/track-b-pipeline.ts` — pipeline lengkap
  Muse → Danu → Baskara → Kael → Nara → Bayu → Tantra → Gading →
  Darma → Surya, dengan `AgentEnvelope` tervalidasi di tiap langkah.
- `packages/agents/src/product-research.ts` —
  `MockTikTokAffiliateAdapter` (label `MOCK DATA`) + `scoreProductCandidate`
  (komisi max 40, volume max 35, rating, penalti kompetisi) + `rankProducts`.
- `apps/backend-api/src/track-b-routes.ts` — endpoint riset
  (`POST /track-b/research`) dan produce (`POST /track-b/produce`,
  dispatch Danu sebagai langkah pertama).
- `apps/telegram-mini-app/src/TrackBPanel.tsx` — riset, ranking produk,
  riwayat batch Track B.
- `packages/remotion-templates/src/index.ts` — template `AffiliateVertical`
  (1080×1920, 30fps, hook 3 detik + CTA).
- `workers/drive-worker/surya.ts` + `apps/backend-api/src/majelis-drive.ts`
  — delivery Drive Track B + verifikasi 6 file.

## Yang ditambahkan Phase 5 (di set ini)

| File (set ini) | Tujuan repo | Isi |
|---|---|---|
| `packages/schemas/src/track-b.ts` | `packages/schemas/src/track-b.ts` | Zod: `ProductCandidate`, `RankedProduct`, `ProductSelection`, `ProductResearchFile` (dengan `data_source` jujur), `TrackBScriptFile`, `TrackBMetadataFile`, `TRACK_B_DELIVERABLE_NAMES` |
| `packages/agents/src/tiktok-adapter.ts` | `packages/agents/src/tiktok-adapter.ts` | `TikTokAffiliateApiAdapter` (fail closed, tanpa kredensial melempar `TIKTOK_API_UNAVAILABLE`) + `resolveResearchAdapter` (mock bila kredensial kosong) |
| `packages/agents/src/track-b-deliverables.ts` | `packages/agents/src/track-b-deliverables.ts` | `evaluateQcGate`, `buildProductResearchFile`, `buildScriptText`, `buildMetadataFiles`, `buildTrackBDeliverableFiles` (6 file, melempar `QC_REJECTED` bila Darma REVISI) |
| `packages/agents/src/track-b-runner.ts` | `packages/agents/src/track-b-runner.ts` | `advanceTrackBJob` — memajukan job Track B langkah demi langkah setelah approval, menyimpan `agent_contract`, menangani Darma LULUS/REVISI |
| `apps/backend-api/src/track-b-routes.phase5.patch.md` | (instruksi patch) | Cara wiring adapter + QC gate + advancer ke `track-b-routes.ts` tanpa mengganti file |
| `tests/majelis-phase5.test.ts` | `tests/majelis-phase5.test.ts` | 6 test: mock label, API fail closed, QC gate, deliverable 6 file, pipeline end-to-end mock |

## Alur Track B (final)

```
Kriteria Produk → Muse → Danu (riset) → Baskara (seleksi + risiko)
→ Kael (hook 3 detik + CTA) → Nara (visual) → Bayu (RemotionProps,
  template AffiliateVertical, dilarang menulis React/Three.js)
→ Tantra (render deterministik) → Gading (metadata/caption)
→ Darma (QC: LULUS / REVISI + alasan + bukti)
→ [LULUS] Surya (Drive Track B YYYY/MM-DD/Product_Name, 6 file,
  verifikasi + notifikasi Telegram)
→ [REVISI] status review_required, TIDAK ada upload
```

## Prasyarat yang masih kurang (bukan klaim selesai)

- Integrasi TikTok Affiliate API nyata belum terverifikasi (tidak ada
  kredensial di set ini; mock tetap default).
- Wiring `advanceTrackBJob` ke alur approval employee_run masih
  berupa patch manual (lihat file `.patch.md`) — belum ada di repo.
- Render nyata Tantra (Remotion CLI + FFmpeg + TTS) dan upload Surya
  belum diuji end-to-end di lingkungan ini (dilarang eksekusi).

## Definition of Done

- [ ] `npm run build` lolos (APPLY.md § Test langkah 1).
- [ ] `npm test` — 6 test Phase 5 lolos, tanpa regresi test Phase 1–4.
- [ ] Smoke test: riset Track B mengembalikan `source: "MOCK DATA"`,
      produce membuat job, Darma REVISI menghentikan delivery.
- [ ] Setelah DoD di atas lolos, baru push ke branch baru + PR (bukan main).
