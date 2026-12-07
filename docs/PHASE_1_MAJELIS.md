# PHASE 1 — Foundation & Rebranding (404-AI → Majelis AI)

## Ringkasan

Phase 1 mengubah identitas sistem **404-AI (Nexus AI Office)** menjadi **Majelis AI** — Autonomous Multi-Agent Content Production House dengan 12 AI Agent, koordinator utama **Muse**, dua divisi produksi independen (**Track A** & **Track B**), dan antarmuka Telegram Mini App bergaya **Grok Monochrome** (`#000000`, `#0A0A0A`, `#111111`, `#171717`, `#262626`, `#FFFFFF`, `#A3A3A3`).

## 12 Agent Majelis AI

| No | Slug | Nama | Peran | Tipe | API Key Env |
|----|------|------|-------|------|-------------|
| 1 | `muse` | Muse | Admin & Orchestrator | LLM | `API_KEY_MUSE_01` |
| 2 | `arya` | Arya | Production Planner | LLM | `API_KEY_MUSE_02` |
| 3 | `danu` | Danu | Market & Data Analyst | LLM | `API_KEY_MUSE_03` |
| 4 | `baskara` | Baskara | Business Strategist | LLM | `API_KEY_MUSE_04` |
| 5 | `rangga` | Rangga | Story & Script Writer | LLM | `API_KEY_MUSE_05` |
| 6 | `kael` | Kael | Hook & Affiliate Copywriter | LLM | `API_KEY_MUSE_06` |
| 7 | `nara` | Nara | Visual & Creative Director | LLM | `API_KEY_MUSE_07` |
| 8 | `bayu` | Bayu | Remotion Production Mapper | LLM | `API_KEY_MUSE_08` |
| 9 | `tantra` | Tantra | Render & Automation Engineer | Deterministic | — |
| 10 | `gading` | Gading | SEO & Metadata Specialist | LLM | `API_KEY_MUSE_09` |
| 11 | `darma` | Darma | Quality Control | LLM | `API_KEY_MUSE_10` |
| 12 | `surya` | Surya | Integration & Delivery Engineer | Deterministic | — |

## Perubahan yang Dilakukan

- **Konfigurasi 12 Agent:** `packages/agents/src/index.ts` & `packages/agents/package.json`
- **Migrasi Database:** `database/migrations/020_majelis_agents.sql` (menonaktifkan roster lama, upsert 12 agent Majelis AI, serta memperluas `profile_credentials` untuk `gemini` dan `api_key_muse_01`..`api_key_muse_10`)
- **Backend API:**
  - `apps/backend-api/src/employee-routes.ts` (endpoint `GET /api/v1/agents` & filter/urutan `GET /api/v1/employees`)
  - `apps/backend-api/src/office-routes.ts` (monitoring render `tantra`, status kanonik `ONLINE`/`THINKING`/`WORKING`/`REVIEWING`/`RENDERING`/`IDLE`/`ERROR`)
  - `apps/backend-api/src/profile-secrets.ts` (validasi provider `gemini` & `api_key_muse_01`..`10`)
  - `apps/backend-api/src/manual-tasks.ts` & `apps/backend-api/src/content-routes.ts` (pemetaan peran ke 12 agent baru)
- **Telegram Mini App:**
  - `apps/telegram-mini-app/index.html`, `src/main.tsx`, `src/style.css` (rebranding Majelis AI + Grok Monochrome UI + menu Dashboard, Majelis Chat, AI Agents, Track A, Track B, Pekerjaan, Skill, Profil)
  - `apps/telegram-mini-app/src/Chat.tsx` (3-Column Discord-style Chatroom)
  - `apps/telegram-mini-app/src/AgentsPanel.tsx` (Direktori 12 Agent + persona + status + kontrol penugasan)
  - `apps/telegram-mini-app/src/OfficeMap.tsx` (Denah Virtual Office 12 meja + papan `MAJELIS AI`)
  - `apps/telegram-mini-app/src/Profile.tsx`, `src/Calendar.tsx`, `src/ContentProduction.tsx`, `src/api.ts`

## Verifikasi

```powershell
npm.cmd run build
node --env-file-if-exists=.env --test dist/tests/*.test.js
```

Untuk menerapkan migrasi database saat PostgreSQL tersedia:

```powershell
npm.cmd run migrate
```
