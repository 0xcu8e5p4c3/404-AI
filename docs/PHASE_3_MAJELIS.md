# PHASE 3 — Track A Pipeline (AI Animation Content Factory)

## Ringkasan

Phase 3 mengimplementasikan pipeline produksi **Track A** untuk menghasilkan **5 video animasi vertikal berbeda** (9:16, 1080×1920, 30 FPS, 30–60 detik) dari satu topik harian pemilik.

## Pipeline Track A

```
Topic Input → Muse → Arya → Danu → Rangga (5 cerita berbeda)
  → [Video_01 .. Video_05]: Nara → Bayu → Tantra (Render) → Gading → Darma (QC) → Surya (Delivery)
```

## Komponen yang Ditambahkan / Diubah

1. **Remotion Templates (`packages/remotion-templates/src/index.ts`)**
   - Registry template statis: `StoryVertical`, `HorrorVertical`, `EduFactVertical`, `AffiliateVertical`.
   - `mapToSceneDocument()` memetakan `RemotionPropsJSON` dari Bayu menjadi `SceneDocument` tervalidasi (`1080x1920`, `30 FPS`, `900–1800 frame`, watermark `"Majelis AI"`).
   - `video/composition.tsx` diperbarui default watermark-nya menjadi `"Majelis AI"`.

2. **Track A Pipeline Engine (`packages/agents/src/track-a-pipeline.ts`)**
   - `runTrackAPipeline()` mengeksekusi orkestrasi 5 video dari satu topik dengan Context Isolation di setiap langkah LLM dan validasi `AgentEnvelopeSchema` untuk seluruh pertukaran data.
   - Tantra dan Surya berjalan deterministik tanpa LLM (dengan adapter mock yang diberi label `[MOCK DATA]` jika FFmpeg/Drive belum dikonfigurasi pada mode uji).

3. **Backend API & Telegram Mini App**
   - `apps/backend-api/src/track-a-routes.ts`: Endpoint `GET /api/v1/projects/:id/track-a/batches` dan `POST /api/v1/projects/:id/track-a/produce`.
   - `apps/telegram-mini-app/src/TrackAPanel.tsx`: Panel interaktif untuk input topik harian, memilih template Remotion, dan memantau riwayat batch Track A.

## Verifikasi

```powershell
npm.cmd run build
node --env-file-if-exists=.env --test dist/tests/*.test.js
```
