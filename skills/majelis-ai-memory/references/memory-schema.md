# Skema Memory Majelis AI

Sumber: `database/migrations/021_orchestration_memory.sql` (tabel + RLS),
`packages/schemas/src/index.ts` (`CoreMemorySchema`, `RoomMemorySchema`,
`AgentEnvelopeSchema`), `apps/backend-api/src/orchestration-routes.ts`
(upsert). Semua nama tabel, kolom, dan batas di bawah diambil dari file
tersebut — jangan mengubahnya tanpa migrasi.

## Core Memory — `nexus.core_memory`

Satu baris per project. Primary key: `project_id` (FK ke
`nexus.projects`).

| Kolom | Tipe | Keterangan |
|---|---|---|
| `project_id` | uuid PK | Project pemilik memory |
| `owner_preferences` | text, default `''` | Preferensi Owner (Zod: ≤4000 karakter) |
| `visual_style` | text, default `''` | Gaya visual (Zod: ≤2000 karakter) |
| `production_rules` | text, default `''` | Aturan produksi (Zod: ≤4000 karakter) |
| `updated_at` | timestamptz, default `now()` | Terakhir diubah |

Zod (`CoreMemorySchema`):

```ts
{
  owner_preferences: string, // max 4000, default ''
  visual_style: string,      // max 2000, default ''
  production_rules: string,  // max 4000, default ''
}
```

Contoh isi (fiktif — ini contoh, bukan data pengguna):

```json
{
  "project_id": "00000000-0000-0000-0000-000000000000",
  "owner_preferences": "Bahasa Indonesia natural, hook cepat di 3 detik pertama",
  "visual_style": "9:16 vertikal, kontras tinggi, subtitle bersih di tengah",
  "production_rules": "Dilarang klaim medis tanpa bukti; wajib lolos QC Darma",
  "updated_at": "2026-12-07T12:00:00Z"
}
```

GET yang belum pernah disimpan mengembalikan default kosong
(`owner_preferences: ''`, dst., `updated_at: null`). POST memakai upsert
`ON CONFLICT (project_id) DO UPDATE` dan mencatat audit
`memory.core_updated`.

## Room Memory — `nexus.room_memory`

Satu baris per pasangan project + room. Primary key:
`(project_id, room_key)`.

| Kolom | Tipe | Keterangan |
|---|---|---|
| `project_id` | uuid, FK `nexus.projects` | Project pemilik memory |
| `room_key` | text, 1–64 karakter | Kunci kanal/ruang kerja |
| `context_summary` | text, default `''` | Ringkasan konteks room (Zod: ≤6000 karakter) |
| `pinned_facts` | jsonb, default `[]` | Fakta tersemat, array string (Zod: ≤25 item, tiap item ≤500 karakter) |
| `updated_at` | timestamptz, default `now()` | Terakhir diubah |

Zod (`RoomMemorySchema`):

```ts
{
  room_key: string,        // trim, 1-64 karakter
  context_summary: string, // max 6000, default ''
  pinned_facts: string[],  // max 25, tiap item max 500, default []
}
```

Room key yang dipakai Mini App (`MemoryPanel.tsx`):

- `#majelis-umum` — default, dipakai `POST /orchestrate` kalau
  `room_key` tidak diisi.
- `#track-a-animation`
- `#track-b-affiliate`
- `#qc-darma`

`room_key` lain sepanjang 1–64 karakter valid di API, tapi Mini App
hanya menawarkan empat di atas.

Contoh isi (fiktif):

```json
{
  "project_id": "00000000-0000-0000-0000-000000000000",
  "room_key": "#track-a-animation",
  "context_summary": "Serial horor pendek: tokoh utama anak desa, suasana malam, twist di detik ke-40.",
  "pinned_facts": [
    "Durasi tiap video 30-60 detik",
    "Watermark Majelis AI di setiap video"
  ],
  "updated_at": "2026-12-07T12:00:00Z"
}
```

POST memakai upsert `ON CONFLICT (project_id, room_key) DO UPDATE`
dan mencatat audit `memory.room_updated`.

## Orchestration Jobs — `nexus.orchestration_jobs`

| Kolom | Tipe | Keterangan |
|---|---|---|
| `id` | uuid PK, default `gen_random_uuid()` | ID job |
| `project_id` | uuid, FK `nexus.projects` | Project |
| `owner_id` | uuid, FK `nexus.users` | Owner |
| `track` | text, check `('A', 'B')` | Track A atau B |
| `objective` | text | Perintah Owner (satu kalimat) |
| `status` | text, default `'queued'` | `queued`, `running`, `paused`, `retrying`, `review_required`, `completed`, `failed`, `cancelled` |
| `current_step` | integer, default `0` | Indeks langkah aktif |
| `pipeline_steps` | jsonb, default `[]` | Daftar slug agent pipeline (lihat `references/workflows.md`) |
| `created_at` / `updated_at` | timestamptz | Waktu job |

`POST /orchestrate` membuat job dengan status `'running'`,
`current_step` 0, dan `pipeline_steps` dari `planJob()`.

## Agent Contracts — `nexus.agent_contracts`

Satu baris per langkah agent dalam satu job.

| Kolom | Tipe | Keterangan |
|---|---|---|
| `id` | uuid PK, default `gen_random_uuid()` | ID kontrak |
| `project_id` | uuid, FK `nexus.projects` | Project |
| `job_id` | uuid, FK `nexus.orchestration_jobs` | Job |
| `step_index` | integer | Urutan langkah (0 = envelope perencanaan Muse) |
| `track` | text, check `('A', 'B', 'SHARED')` | Track langkah itu |
| `agent_slug` | text | Slug agent (`muse`, `arya`, …) |
| `status` | text | `queued`, `running`, `completed`, `failed`, `review_required` |
| `envelope` | jsonb | Isi `AgentEnvelopeSchema` (lihat bawah) |
| `created_at` | timestamptz | Waktu langkah |

## Agent Envelope — `AgentEnvelopeSchema`

Dipakai untuk semua komunikasi antar-agent dan disimpan di
`agent_contracts.envelope`.

```ts
{
  job_id: string,        // min 1
  track: 'A' | 'B' | 'SHARED',
  agent: string,         // nama agent, mis. "Muse", "Arya"
  status: 'queued' | 'running' | 'completed' | 'failed' | 'review_required',
  input: Record<string, unknown>,   // input langkah (objek)
  output: Record<string, unknown>,  // output tervalidasi Zod (objek)
  errors: string[],                  // kosong kalau sukses
  created_at: string,                // ISO timestamp
}
```

Aturan:

- `output` HARUS objek hasil validasi Zod terhadap schema output
  agent itu. Kalau validasi gagal, `status: 'failed'`,
  `output: {}` dan `errors` berisi pesan issue Zod
  (`path: message`).
- Agent tanpa schema di `AGENT_OUTPUT_SCHEMAS` (yaitu agent
  deterministic — `tantra`, `surya`) tidak divalidasi lewat
  `validateAgentOutput`; mereka memang tidak boleh dipanggil lewat LLM.
- `step_index` 0 selalu envelope perencanaan Muse
  (`agent: 'Muse'`, `agent_slug: 'muse'`, `status: 'completed'`,
  `output` = hasil `planJob()`).

## RLS (semua 4 tabel)

Migrasi 021 mengaktifkan RLS di keempat tabel dengan kebijakan yang
sama:

- Baca: `nexus.has_project(project_id)`
- Tulis: `nexus.has_project(project_id, true)` (baca + tulis, dengan
  `WITH CHECK` yang sama)
- Grant ke `nexus_api`: `select, insert, update`

Jangan bypass RLS dan jangan menjalankan query memory sebagai role
yang bisa bypass RLS — `assertScopedRole` di backend menolak startup
kalau role runtime bisa bypass RLS.
