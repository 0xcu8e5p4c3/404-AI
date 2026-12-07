# PHASE 2 — AI Orchestration

## Ringkasan

Phase 2 mengimplementasikan mesin orkestrasi **Muse**, **JSON Contract** tervalidasi berbasis Zod, **Context Isolation**, integrasi **Muse AI (Meta Model API, muse-spark-1.3)** — satu-satunya provider LLM — serta isolasi API key per-agent (`API_KEY_MUSE_01` s/d `API_KEY_MUSE_10`), dan sistem **Persistent Memory** (**Core Memory** + **Room Memory**).

## Komponen yang Ditambahkan / Diubah

1. **JSON Contracts (`packages/schemas/src/index.ts`)**
   - `AgentEnvelopeSchema` sesuai kontrak komunikasi antar-agent (`job_id`, `track`, `agent`, `status`, `input`, `output`, `errors`, `created_at`).
   - Schema output tervalidasi untuk setiap agent LLM: `OrchestrationDirectiveSchema` (Muse), `ProductionPlanSchema` (Arya), `MarketResearchSchema` (Danu), `BusinessRiskReportSchema` (Baskara), `StoryScriptSchema` (Rangga), `AffiliateScriptSchema` (Kael), `VisualProductionSchema` (Nara), `RemotionPropsSchema` (Bayu), `MetadataCaptionSchema` (Gading), `QCReportSchema` (Darma).
   - `CoreMemorySchema`, `RoomMemorySchema`, dan helper `validateAgentOutput()`.

2. **Muse Orchestrator & Context Isolation (`packages/agents/src/orchestrator.ts`)**
   - `MuseOrchestrator.planJob()` mengklasifikasikan Track A / Track B dan hanya menjadwalkan langkah pertama (`next_agent`), tidak mengirim seluruh tugas ke semua agent sekaligus.
   - `buildIsolatedAgentInput()` memastikan sub-agent hanya menerima Core Memory, Room Memory, persona agent, output langkah sebelumnya, dan konteks eksplisit — tanpa riwayat percakapan penuh.
   - `MuseOrchestrator.executeAgentStep()` memvalidasi output LLM terhadap Zod schema dan menolak agent deterministik (`tantra`, `surya`).

3. **Muse Provider & Isolated Credentials (`workers/ai-worker/`)**
   - `workers/ai-worker/provider.ts`: Menambahkan `MuseProvider` (Meta Model API, `https://api.meta.ai/v1/chat/completions`, model `muse-spark-1.3`), mode prompt Context Isolation, dan memperbarui `routeProvider()` untuk 10 agent LLM. Provider lama Gemini, OpenRouter, dan Anthropic (Claude) sudah dihapus.
   - `workers/ai-worker/engine.ts` & `workers/ai-worker/main.ts`: Hanya Muse AI, dengan SATU KEY PER PERAN: resolusi API key terisolasi per agent (`api_key_muse_01`..`10` / env `API_KEY_MUSE_01`..`10`, tanpa key bersama). Tanpa key peran itu, provider fail-closed tanpa fallback ke key peran lain.

4. **Database Migration, Backend API & Mini App**
   - `database/migrations/021_orchestration_memory.sql`: Tabel `nexus.core_memory`, `nexus.room_memory`, `nexus.orchestration_jobs`, dan `nexus.agent_contracts` dengan RLS.
   - `apps/backend-api/src/orchestration-routes.ts`: Endpoint `/api/v1/projects/:id/memory/core`, `/api/v1/projects/:id/memory/rooms`, `/api/v1/projects/:id/orchestrate`, dan `/api/v1/projects/:id/orchestrations`.
   - `apps/telegram-mini-app/src/MemoryPanel.tsx`: Antarmuka manajemen Core Memory dan Room Memory di Mini App.

## Verifikasi

```powershell
npm.cmd run build
node --env-file-if-exists=.env --test dist/tests/*.test.js
```
