---
name: majelis-ai-memory
description: Bekerja dengan sistem Memory Majelis AI (Core Memory dan Room Memory) di repo 404-AI — membaca/menulis memory proyek, menjalankan orkestrasi Muse dengan context isolation dan JSON Contract Zod, atau mengerjakan agent Majelis dan pipeline Track A / Track B. Pakai skill ini setiap kali tugas menyentuh memory, orkestrasi, atau agent Majelis AI.
---

# Majelis AI Memory

Skill ini menjelaskan sistem Memory Majelis AI (Phase 2) di repo **404-AI**
(`https://github.com/0xcu8e5p4c3/404-AI`) dan cara memakainya dengan benar.
Proyek ini tampil dengan identitas **404 AI** (branding tampilan saja);
sistem 12 agent, folder Drive, watermark, dan pipeline tetap bernama Majelis AI
di dalam kode.

> Interpretasi: "memory" di sini adalah sistem Memory Majelis AI
> (Core Memory + Room Memory) beserta pengetahuan proyek yang dibutuhkan
> untuk memakainya. Skill ini tidak berisi secret apa pun.

## Kapan memakai skill ini

- Membaca, menulis, atau memperbaiki Core Memory / Room Memory suatu project.
- Menjalankan atau men-debug orkestrasi Muse (`POST /orchestrate`).
- Menambah/mengubah agent, output contract, atau langkah pipeline Track A/B.
- Menjawab pertanyaan tentang apa yang "diingat" sistem tentang Owner,
  gaya visual, aturan produksi, atau konteks sebuah kanal/room.

## Gambaran sistem

```
Owner → Mini App (MemoryPanel) ─┐
                                 ├→ nexus.core_memory (1 baris / project)
Muse (orkestrator) ── planJob ──►├→ nexus.room_memory (1 baris / project + room_key)
                                 ├→ nexus.orchestration_jobs (1 baris / job)
Agent LLM ── JSON Contract ─────►└→ nexus.agent_contracts (1 baris / langkah agent)
```

- **Penyimpanan terstruktur = Supabase (PostgreSQL)**, skema `nexus`.
  Memory, job orkestrasi, dan kontrak agent hidup di sana.
- **File/media = Google Drive**, bukan database. DB hanya menyimpan
  referensi Drive (file ID, parent, nama, MIME, ukuran, checksum,
  `webViewLink`, status verified). Supabase Storage tidak dipakai untuk media.
- **Satu-satunya provider LLM = Muse AI** (Meta Model API,
  `https://api.meta.ai/v1/chat/completions`, model `muse-spark-1.3`).
  Gemini, OpenRouter, dan Anthropic (Claude) sudah dihapus.

## Core Memory vs Room Memory

| | Core Memory | Room Memory |
|---|---|---|
| Tabel | `nexus.core_memory` | `nexus.room_memory` |
| Cakupan | 1 baris per `project_id` (PK) | 1 baris per `(project_id, room_key)` |
| Field | `owner_preferences`, `visual_style`, `production_rules` (semua `text`, default `''`) | `room_key` (1–64 karakter), `context_summary`, `pinned_facts` (`jsonb` array string) |
| Batas (Zod) | preferensi ≤4000, gaya ≤2000, aturan ≤4000 karakter | ringkasan ≤6000, fakta ≤25 item, tiap fakta ≤500 karakter |
| Dibaca oleh | Setiap agent, di setiap langkah, sebagai bagian konteks terisolasi | Agent yang bekerja di room itu saja |
| Ditulis oleh | Owner via Mini App / API | Owner via Mini App / API |

- Core Memory = hal yang **selalu benar** untuk project itu: preferensi
  Owner, gaya visual, aturan produksi. Contoh isi fiktif:
  `owner_preferences: "Bahasa Indonesia natural, hook cepat di 3 detik pertama"`.
- Room Memory = konteks **satu kanal/ruang kerja**. Room key yang dipakai
  Mini App (`MemoryPanel.tsx`): `#majelis-umum` (default),
  `#track-a-animation`, `#track-b-affiliate`, `#qc-darma`.
  `room_key` lain (1–64 karakter) valid di API, tapi Mini App hanya
  menawarkan empat di atas.
- Keduanya punya `updated_at`. Upsert memakai
  `ON CONFLICT ... DO UPDATE` (lihat `orchestration-routes.ts`).
- RLS: kedua tabel (dan `orchestration_jobs`, `agent_contracts`)
  memakai `nexus.has_project(project_id)` untuk baca dan
  `nexus.has_project(project_id, true)` untuk tulis, dengan grant ke
  `nexus_api`. Jangan bypass RLS.

Detail skema + contoh isi: `references/memory-schema.md`.

## Orkestrasi Muse + Context Isolation

`packages/agents/src/orchestrator.ts` — `MuseOrchestrator`:

1. **`planJob(command, forcedTrack?)`** — Muse mengklasifikasi Track A
   atau B dari perintah (`detectTrackFromCommand`: kata
   tiktok/affiliate/produk/komisi/promosi/jualan/track b → B, lainnya → A).
   Hasilnya: `track`, `objective`, `next_agent` (langkah pertama saja),
   `pipeline_steps`, `deliverable_target`. Muse **tidak pernah**
   men-dispatch semua agent sekaligus; hanya langkah pertama yang
   diantrekan.
2. **`buildIsolatedAgentInput()`** — inilah inti skill ini. Setiap agent
   hanya menerima:
   - Core Memory + Room Memory (room yang diminta),
   - output langkah sebelumnya (`previousOutput`),
   - konteks eksplisit (`explicitContext`: `job_id`, `track`),
   - persona + Output Contract agent itu, dan skill instructions.
   - **Riwayat percakapan penuh TIDAK PERNAH dikirim** (`history: []`).
3. **`executeAgentStep()`** — memanggil provider LLM agent itu, lalu
   memvalidasi teks balasan dengan `validateAgentOutput()` (Zod).
   Output valid → envelope `completed`; tidak valid → `failed` +
   daftar error. Agent deterministic (`tantra`, `surya`) **ditolak**
   di sini: mereka tidak boleh dipanggil lewat LLM.

### JSON Contract

- Semua komunikasi antar-agent memakai `AgentEnvelopeSchema`
  (`job_id`, `track`, `agent`, `status`, `input`, `output`, `errors`,
  `created_at`). Status envelope: `queued`, `running`, `completed`,
  `failed`, `review_required`.
- Setiap agent LLM punya schema output sendiri di
  `packages/schemas/src/index.ts` (mis. `ProductionPlanSchema` untuk
  Arya, `QCReportSchema` untuk Darma). Balasan LLM **harus** JSON valid
  sesuai schema itu, tanpa teks tambahan atau markdown — prompt
  isolation memerintahkan demikian.
- Jangan mengarang data harga, tren, komisi, atau hasil QC.
  Data yang tidak tersedia diberi label `MOCK DATA` (lihat
  `MarketResearchSchema.products[].source`, default `"MOCK DATA"`).

## 12 Agent

| # | Agent | Peran | Tipe | Key Muse | Output Contract |
|---|---|---|---|---|---|
| 1 | Muse | Admin & Orchestrator | LLM | `API_KEY_MUSE_01` | OrchestrationDirectiveJSON |
| 2 | Arya | Production Planner | LLM | `API_KEY_MUSE_02` | ProductionPlanJSON |
| 3 | Danu | Market & Data Analyst | LLM | `API_KEY_MUSE_03` | MarketResearchJSON |
| 4 | Baskara | Business Strategist | LLM | `API_KEY_MUSE_04` | BusinessRiskReportJSON |
| 5 | Rangga | Story & Script Writer | LLM | `API_KEY_MUSE_05` | StoryScriptJSON |
| 6 | Kael | Hook & Affiliate Copywriter | LLM | `API_KEY_MUSE_06` | AffiliateScriptJSON |
| 7 | Nara | Visual & Creative Director | LLM | `API_KEY_MUSE_07` | VisualProductionJSON |
| 8 | Bayu | Remotion Production Mapper | LLM | `API_KEY_MUSE_08` | RemotionPropsJSON |
| 9 | Tantra | Render & Automation Engineer | deterministic | — | RenderArtifactJSON |
| 10 | Gading | SEO & Metadata Specialist | LLM | `API_KEY_MUSE_09` | MetadataCaptionJSON |
| 11 | Darma | Quality Control | LLM | `API_KEY_MUSE_10` | QCReportJSON |
| 12 | Surya | Integration & Delivery Engineer | deterministic | — | DeliveryReportJSON |

- **Satu peran = satu key.** Model boleh sama (`muse-spark-1.3`), tapi
  key tidak boleh dibagi. Key peran disimpan terenkripsi di Profil
  (`api_key_muse_01`..`10`) atau sebagai env worker.
- Tanpa key peran itu, provider fail-closed (`undefined` → `NO_PROVIDER`
  → review manual). **Tidak ada fallback** ke key peran lain, dan tidak
  ada key Muse bersama.
- Drive Shorts memakai key Gading (`API_KEY_MUSE_09`) untuk judul/caption.
- ElevenLabs adalah TTS (suara), bukan LLM — dipertahankan, bukan
  provider LLM.

Detail agent: `references/agents.md`.

## Track A / Track B (ringkas)

- **Track A — AI Animation:** 5 video vertikal berbeda dari 1 topik
  (9:16, 1080×1920, 30 FPS, 30–60 detik). Pipeline:
  Muse → Arya → Danu → Rangga → Nara → Bayu → Tantra → Gading →
  Darma → Surya → Google Drive → notifikasi Telegram.
  Target deliverable: `5 video animasi vertikal 1080x1920 30fps di
  Google Drive Track A`.
- **Track B — TikTok Affiliate:** riset produk → analisis → seleksi →
  video promosi. Pipeline:
  Muse → Danu → Baskara → Kael → Nara → Bayu → Tantra → Gading →
  Darma → Surya → Google Drive → notifikasi Telegram.
  Target deliverable: `1 video promosi TikTok Affiliate lolos QC di
  Google Drive Track B`.
- Drive: `Majelis AI/Track A - AI Animation/YYYY/MM-DD/Video_01..05`
  dan `Majelis AI/Track B - TikTok Affiliate/YYYY/MM-DD/Product_Name/`
  (berisi `video.mp4`, `thumbnail.png`, `caption.txt`,
  `product_research.json`, `script.txt`, `metadata.json`).

Alur lengkap: `references/workflows.md`.

## API

Base: `/api/v1/projects/:id` (auth: Bearer token Owner dari login
Telegram Mini App; lihat `apps/backend-api/src/auth.ts`).

| Method | Endpoint | Kegunaan |
|---|---|---|
| GET | `/memory/core` | Baca Core Memory (kosong → default `''`) |
| POST | `/memory/core` | Simpan Core Memory (body = `CoreMemorySchema`) |
| GET | `/memory/rooms` | Daftar Room Memory project (urut `room_key`) |
| POST | `/memory/rooms` | Simpan Room Memory (body = `RoomMemorySchema`) |
| GET | `/orchestrations` | 25 job orkestrasi terakhir + kontraknya |
| POST | `/orchestrate` | Mulai job: `{command, track?, room_key?}` |

`POST /orchestrate`: `command` 1–3000 karakter, `track` opsional
(`A`/`B`, kalau tidak diisi dideteksi dari command), `room_key`
default `#majelis-umum`. Respons: `{job, muse_envelope, first_run}`.
Job dibuat dengan status `running`, `current_step` 0, lalu hanya
langkah pertama di-dispatch sebagai `employee_runs` untuk diproses
`ai-worker`.

Detail endpoint + contoh: `references/api.md`.

## Mini App

`apps/telegram-mini-app/src/MemoryPanel.tsx` — panel Memory di Mini App
(muncul setelah login Owner). Menampilkan Core Memory (3 textarea)
dan Room Memory (pilih room → ringkasan + fakta, 1 baris per fakta),
lalu menyimpan lewat endpoint di atas. Panel ini membaca/menulis
memory, bukan chat.

## Aturan keamanan (jangan dilanggar)

- **API key TIDAK PERNAH** tampil di frontend, ditulis di log, dikirim
  ke agent yang tidak membutuhkan, dimasukkan ke pesan chat, atau
  dimasukkan ke prompt LLM. Key hanya dipakai sebagai Bearer token
  ke `https://api.meta.ai/v1`.
- Satu key per peran; tanpa fallback; tanpa key bersama.
- Jangan mengubah RLS, `nexus_api`, atau `assertScopedRole` tanpa
  alasan yang jelas dan migrasi yang menyertainya.
- Jangan mengarang data tren/harga/komisi/QC. Kalau datanya tidak ada,
  beri label `MOCK DATA` atau kembalikan error yang jujur.
- Jangan menulis secret ke file, ke skill ini, atau ke chat.

## Cara memakai skill ini (langkah kerja)

1. **Baca memory dulu.** Sebelum merencanakan apa pun untuk sebuah
   project, baca Core Memory dan Room Memory yang relevan
   (`GET /memory/core`, `GET /memory/rooms`) — atau buka
   `references/memory-schema.md` untuk bentuk datanya. Jangan berasumsi
   preferensi Owner.
2. **Rencanakan sebagai Muse.** Tentukan Track A atau B dari perintah,
   tulis objective satu kalimat, dan tentukan `next_agent` (langkah
   pertama pipeline saja). Jangan dispatch semua agent sekaligus.
3. **Jalankan satu langkah agent.** Bangun input terisolasi
   (`buildIsolatedAgentInput`): Core + Room Memory, output langkah
   sebelumnya, konteks eksplisit — tanpa riwayat penuh. Validasi output
   dengan schema Zod agent itu; kalau gagal, catat error-nya, jangan
   lanjutkan dengan data yang tidak tervalidasi.
4. **Tulis hasilnya kembali ke memory.** Fakta baru yang tahan lama
   (preferensi, keputusan, fakta kanal) masuk ke Core/Room Memory
   lewat `POST /memory/core` / `/memory/rooms`; hasil langkah masuk
   ke `agent_contracts` sebagai envelope. Memory yang tidak ditulis
   kembali akan hilang dari konteks langkah berikutnya.
5. **Periksa sebelum selesai.** Pastikan: output tiap langkah
   tervalidasi Zod, agent deterministic tidak dipanggil lewat LLM,
   key yang dipakai adalah key peran itu sendiri, dan tidak ada secret
   yang bocor ke log/chat/prompt.

## File sumber (baca kalau perlu detail)

- `database/migrations/021_orchestration_memory.sql` — tabel + RLS
- `packages/schemas/src/index.ts` — Zod contracts + memory schemas
- `packages/agents/src/orchestrator.ts` — MuseOrchestrator, isolation
- `packages/agents/src/index.ts` — 12 agent + pemetaan key
- `apps/backend-api/src/orchestration-routes.ts` — endpoint memory/orchestrate
- `apps/telegram-mini-app/src/MemoryPanel.tsx` — UI memory
- `workers/ai-worker/provider.ts` — `MuseProvider`, Meta Model API
- `workers/ai-worker/main.ts` — resolusi key per peran (fail-closed)
- `docs/PHASE_2_MAJELIS.md` — dokumentasi Phase 2
