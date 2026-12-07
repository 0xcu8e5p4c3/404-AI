# API Memory & Orkestrasi Majelis AI

Sumber: `apps/backend-api/src/orchestration-routes.ts`
(`registerOrchestration`), `apps/backend-api/src/auth.ts` (login).
Semua endpoint di bawah memakai base path `/api/v1` dan auth Bearer
token Owner (diperoleh dari `POST /api/v1/auth/telegram` dengan
`init_data` Telegram Mini App). Tanpa token yang valid, endpoint
mengembalikan 401.

## Core Memory

### GET `/api/v1/projects/:id/memory/core`

Membaca Core Memory project `:id`. Kalau belum pernah disimpan,
mengembalikan default kosong.

Contoh respons (fiktif):

```json
{
  "success": true,
  "data": {
    "project_id": "00000000-0000-0000-0000-000000000000",
    "owner_preferences": "Bahasa Indonesia natural, hook cepat di 3 detik pertama",
    "visual_style": "9:16 vertikal, kontras tinggi",
    "production_rules": "Wajib lolos QC Darma",
    "updated_at": "2026-12-07T12:00:00Z"
  },
  "meta": { "request_id": "req-1", "timestamp": "2026-12-07T12:00:00Z" },
  "error": null
}
```

### POST `/api/v1/projects/:id/memory/core`

Menyimpan (upsert) Core Memory. Body harus lolos `CoreMemorySchema`.
Audit: `memory.core_updated`.

```json
{
  "owner_preferences": "Bahasa Indonesia natural, hook cepat di 3 detik pertama",
  "visual_style": "9:16 vertikal, kontras tinggi",
  "production_rules": "Wajib lolos QC Darma"
}
```

## Room Memory

### GET `/api/v1/projects/:id/memory/rooms`

Daftar semua Room Memory project `:id`, diurutkan `room_key`.

Contoh respons (fiktif):

```json
{
  "success": true,
  "data": [
    {
      "project_id": "00000000-0000-0000-0000-000000000000",
      "room_key": "#track-a-animation",
      "context_summary": "Serial horor pendek, twist di detik ke-40.",
      "pinned_facts": ["Durasi tiap video 30-60 detik"],
      "updated_at": "2026-12-07T12:00:00Z"
    }
  ],
  "meta": { "request_id": "req-2", "timestamp": "2026-12-07T12:00:00Z" },
  "error": null
}
```

### POST `/api/v1/projects/:id/memory/rooms`

Menyimpan (upsert) satu Room Memory. Body harus lolos
`RoomMemorySchema`. Audit: `memory.room_updated`.

```json
{
  "room_key": "#track-a-animation",
  "context_summary": "Serial horor pendek, twist di detik ke-40.",
  "pinned_facts": ["Durasi tiap video 30-60 detik"]
}
```

## Orkestrasi

### GET `/api/v1/projects/:id/orchestrations`

25 job orkestrasi terakhir project `:id` (terbaru dulu), masing-masing
dengan `contracts` (array envelope dari `nexus.agent_contracts`,
diurutkan `step_index`, `created_at`; `[]` kalau belum ada).

### POST `/api/v1/projects/:id/orchestrate`

Memulai satu job orkestrasi. Body (`orchestrateInput`, strict):

```json
{
  "command": "Buat 5 video animasi horor tentang anak desa",
  "track": "A",
  "room_key": "#track-a-animation"
}
```

- `command`: string 1–3000 karakter, wajib.
- `track`: opsional, `"A"` atau `"B"`. Kalau tidak diisi, dideteksi
  dari command (kata tiktok/affiliate/produk/komisi/promosi/jualan/
  "track b" → B, lainnya → A).
- `room_key`: opsional, default `"#majelis-umum"`, 1–64 karakter.

Yang dilakukan server (dalam satu transaksi tulis):

1. `MuseOrchestrator.planJob(command, track)` → rencana
   (`track`, `objective`, `next_agent`, `pipeline_steps`,
   `deliverable_target`).
2. Memuat Core Memory dan Room Memory (`room_key` yang diminta)
   untuk konteks terisolasi langkah pertama.
3. Menyisipkan `nexus.orchestration_jobs` (status `'running'`,
   `current_step` 0).
4. Menyisipkan envelope perencanaan Muse ke `nexus.agent_contracts`
   (`step_index` 0, `agent_slug` `'muse'`, status `'completed'`).
5. Mencari employee `next_agent` yang `enabled`; kalau tidak ada,
   409 `AGENT_UNAVAILABLE`.
6. Mengaktifkan assignment employee itu, membuat task
   (`[Track A] <objective>`, status `queued`), conversation, dan
   `employee_runs` dengan `input.isolated` berisi Core Memory,
   Room Memory, `previousOutput` = rencana, dan
   `explicitContext: {job_id, track}` — tanpa riwayat percakapan.
7. Audit `orchestration.started`.

Contoh respons (fiktif, bentuk saja):

```json
{
  "success": true,
  "data": {
    "job": {
      "id": "00000000-0000-0000-0000-000000000000",
      "project_id": "00000000-0000-0000-0000-000000000000",
      "track": "A",
      "objective": "Buat 5 video animasi horor tentang anak desa",
      "status": "running",
      "current_step": 0,
      "pipeline_steps": ["arya", "danu", "rangga", "nara", "bayu", "tantra", "gading", "darma", "surya"]
    },
    "muse_envelope": {
      "job_id": "00000000-0000-0000-0000-000000000000",
      "track": "A",
      "agent": "Muse",
      "status": "completed",
      "input": { "command": "Buat 5 video animasi horor tentang anak desa", "room_key": "#track-a-animation" },
      "output": { "track": "A", "next_agent": "arya", "pipeline_steps": ["arya", "danu", "rangga", "nara", "bayu", "tantra", "gading", "darma", "surya"], "deliverable_target": "5 video animasi vertikal 1080x1920 30fps di Google Drive Track A" },
      "errors": [],
      "created_at": "2026-12-07T12:00:00Z"
    },
    "first_run": { "id": "00000000-0000-0000-0000-000000000000", "status": "queued" }
  },
  "meta": { "request_id": "req-3", "timestamp": "2026-12-07T12:00:00Z" },
  "error": null
}
```

Catatan: endpoint ini hanya men-dispatch **langkah pertama**.
Langkah berikutnya dijalankan `ai-worker` dari `employee_runs`
dan orkestrasi lanjutan (Track A/B runner, automation queue) ada di
`packages/agents/src/track-a-pipeline.ts`,
`packages/agents/src/track-b-pipeline.ts`, dan
`apps/backend-api/src/majelis-automation.ts` — bukan di endpoint ini.

## Endpoint terkait (di luar skill ini, disebut agar tidak dicari di sini)

- `POST /api/v1/auth/telegram` — login Mini App (`{init_data}`) →
  `{access_token, token_type: "Bearer", expires_at}`. Error yang
  dikenal: 401 `INVALID_TELEGRAM_DATA` ("Data login Telegram tidak
  valid."), 403 `OWNER_REQUIRED`, 409 `LOGIN_REPLAY`.
- `POST /api/v1/projects/:id/orchestrations/:jobId/pause|resume|cancel`
  — kontrol job (lihat `apps/backend-api/src/automation-routes.ts`).
