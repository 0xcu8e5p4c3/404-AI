# 12 Agent Majelis AI

Sumber: `packages/agents/src/index.ts` (`MAJELIS_AGENTS`,
`MAJELIS_AGENT_BY_SLUG`), `packages/schemas/src/index.ts`
(`AGENT_OUTPUT_SCHEMAS`), `workers/ai-worker/provider.ts`
(`MuseProvider`, `museProviderForAgent`).

## Daftar agent

| # | Slug | Nama | Peran | Tipe | Key Muse | Credential provider | Output Contract (Zod schema) |
|---|---|---|---|---|---|---|---|
| 1 | `muse` | Muse | Admin & Orchestrator | LLM | `API_KEY_MUSE_01` | `api_key_muse_01` | OrchestrationDirectiveJSON (`OrchestrationDirectiveSchema`) |
| 2 | `arya` | Arya | Production Planner | LLM | `API_KEY_MUSE_02` | `api_key_muse_02` | ProductionPlanJSON (`ProductionPlanSchema`) |
| 3 | `danu` | Danu | Market & Data Analyst | LLM | `API_KEY_MUSE_03` | `api_key_muse_03` | MarketResearchJSON (`MarketResearchSchema`) |
| 4 | `baskara` | Baskara | Business Strategist | LLM | `API_KEY_MUSE_04` | `api_key_muse_04` | BusinessRiskReportJSON (`BusinessRiskReportSchema`) |
| 5 | `rangga` | Rangga | Story & Script Writer | LLM | `API_KEY_MUSE_05` | `api_key_muse_05` | StoryScriptJSON (`StoryScriptSchema`) |
| 6 | `kael` | Kael | Hook & Affiliate Copywriter | LLM | `API_KEY_MUSE_06` | `api_key_muse_06` | AffiliateScriptJSON (`AffiliateScriptSchema`) |
| 7 | `nara` | Nara | Visual & Creative Director | LLM | `API_KEY_MUSE_07` | `api_key_muse_07` | VisualProductionJSON (`VisualProductionSchema`) |
| 8 | `bayu` | Bayu | Remotion Production Mapper | LLM | `API_KEY_MUSE_08` | `api_key_muse_08` | RemotionPropsJSON (`RemotionPropsSchema`) |
| 9 | `tantra` | Tantra | Render & Automation Engineer | deterministic | — | — | RenderArtifactJSON |
| 10 | `gading` | Gading | SEO & Metadata Specialist | LLM | `API_KEY_MUSE_09` | `api_key_muse_09` | MetadataCaptionJSON (`MetadataCaptionSchema`) |
| 11 | `darma` | Darma | Quality Control | LLM | `API_KEY_MUSE_10` | `api_key_muse_10` | QCReportJSON (`QCReportSchema`) |
| 12 | `surya` | Surya | Integration & Delivery Engineer | deterministic | — | — | DeliveryReportJSON |

Track di `MAJELIS_AGENTS`: Muse `SHARED`; Arya `A`; Danu `A, B`;
Baskara `B`; Rangga `A`; Kael `B`; Nara `A, B`; Bayu `A, B`;
Tantra `A, B`; Gading `A, B`; Darma `A, B`; Surya `A, B`.

## Tipe agent

- **LLM (10 agent):** dipanggil lewat `MuseProvider` dengan key
  terisolasi perannya. Output wajib JSON valid sesuai schema di atas.
- **Deterministic (2 agent):** Tantra (render/automation, Node.js +
  Remotion CLI + FFmpeg + TTS) dan Surya (integrasi Google Drive +
  notifikasi Telegram). Keduanya **tidak memakai LLM dan tidak punya
  key**. `MuseOrchestrator.executeAgentStep()` menolak memanggil
  mereka lewat LLM, dan `museProviderForAgent()` mengembalikan
  `undefined` untuk mereka.

## Provider LLM — Muse AI

- Satu-satunya provider: `MuseProvider` (`workers/ai-worker/provider.ts`).
- Endpoint: `POST https://api.meta.ai/v1/chat/completions`
  (Meta Model API, OpenAI-compatible Chat Completions).
- Model: `muse-spark-1.3` (`MUSE_DEFAULT_MODEL`, env `MUSE_MODEL`).
- Auth: `Authorization: Bearer <key-peran-itu>`.
- Body: `{model, stream: false, max_tokens: 1600, messages: [{system}, ...]}`.
- Respons: `{choices: [{finish_reason: 'stop', message: {content}}],
  usage: {prompt_tokens, completion_tokens}}`. `finish_reason` selain
  `'stop'` ditolak.
- Provider lama Gemini, OpenRouter, Anthropic (Claude) sudah dihapus.
- ElevenLabs adalah TTS, bukan LLM.

## Satu key per peran (aturan yang paling sering salah)

- Model boleh sama untuk semua peran (`muse-spark-1.3`), tapi **key
  tidak boleh dibagi**: Muse=01, Arya=02, Danu=03, Baskara=04,
  Rangga=05, Kael=06, Nara=07, Bayu=08, Gading=09, Darma=10.
- Key disimpan terenkripsi di Profil (`api_key_muse_01`..`10`) atau
  sebagai env worker (`API_KEY_MUSE_01`..`10`).
- Tanpa key peran itu → provider `undefined` → `NO_PROVIDER` →
  task masuk review manual. **Tidak ada fallback** ke key peran lain
  dan tidak ada key Muse bersama (env `MUSE_API_KEY` / `MODEL_API_KEY`
  dan profile secret `muse` sudah dihapus).
- Drive Shorts memakai key Gading (`API_KEY_MUSE_09`) untuk
  judul/caption, karena itu tugas Gading.

## Output contract per agent (ringkas)

- **Muse** (`OrchestrationDirectiveSchema`): `track` (A/B),
  `objective`, `next_agent` (`arya` | `danu` — langkah pertama
  pipeline), `pipeline_steps` (min 1), `deliverable_target`,
  `notes` (default `''`).
- **Arya** (`ProductionPlanSchema`): `track`, `video_count` (1–10),
  `stages[]` (`step`, `agent`, `deliverable`, `definition_of_done`),
  `priority` (`low`/`normal`/`high`, default `normal`).
- **Danu** (`MarketResearchSchema`): `track`, `keywords[]` (min 1),
  `trends[]`, `products[]` (tiap produk: `product_id`, `name`,
  `price`, `commission_rate`, `sales_volume`, `score` 0–100,
  `source` default `"MOCK DATA"`), `summary`.
- **Baskara** (`BusinessRiskReportSchema`): `selected_product_id`,
  `selected_product_name`, `margin_assessment`, `risks[]`,
  `claim_guidelines[]` (min 1), `feasible` (boolean).
- **Rangga** (`StoryScriptSchema`): `stories[]` (tiap cerita:
  `index` 1–5, `title`, `duration_seconds` 30–60, `hook`,
  `narration`, `cta` default `''`).
- **Kael** (`AffiliateScriptSchema`): `product_name`, `hook_3s`,
  `body_copy`, `cta`, `duration_seconds` 15–60,
  `verified_claims_only` (harus `true`).
- **Nara** (`VisualProductionSchema`): `visual_style`,
  `aspect_ratio` (`9:16`), `scenes[]` (`scene_id`,
  `duration_seconds`, `camera`, `lighting`, `image_prompt`,
  `subtitle_text`), `thumbnail_prompt`.
- **Bayu** (`RemotionPropsSchema`): `template`, `width` (1080),
  `height` (1920), `fps` (30), `watermark` (default `"Majelis AI"`),
  `scenes[]` (`id`, `durationFrames`, `narration`, `background`
  default `#0A0A0A`).
- **Gading** (`MetadataCaptionSchema`): `title` (≤150),
  `description`, `caption` (≤2200), `hashtags[]` (min 1),
  `platforms[]` (`youtube_shorts`, `facebook_reels`,
  `instagram_reels`, `tiktok`, min 1).
- **Darma** (`QCReportSchema`): `decision` (`LULUS` | `REVISI`),
  `checks` (7 boolean: `script_match`, `audio_quality`,
  `subtitle_sync`, `visual_quality`, `duration_valid`,
  `metadata_valid`, `claims_compliant`), `reasons[]` (min 1),
  `evidence[]` (min 1).
- **Tantra / Surya:** tidak ada schema Zod LLM; output mereka
  adalah artefak deterministik (`RenderArtifactJSON` /
  `DeliveryReportJSON`).

Aturan umum: jangan mengarang data harga, tren, komisi, atau hasil
QC. Data produk yang belum terverifikasi diberi `source: "MOCK DATA"`.
