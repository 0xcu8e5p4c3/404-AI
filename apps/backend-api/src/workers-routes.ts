import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { sha256 } from './auth.js'
import { audit, projectForWrite } from './core.js'
import { ApiError } from './database.js'
import { ownerHttp } from './owner-http.js'
import { encryptSecret, workerKeyAad } from './profile-secrets.js'

// Pekerja bebas/dinamis: Owner add pekerja dengan nama + deskripsi +
// konfigurasi Muse2API pekerja itu sendiri (Base URL + API key + Model,
// diinput per pekerja — bukan environment global). Nama/deskripsi hanya
// tampilan aplikasi — tidak ada persona dan tidak memengaruhi agent.
// Maksimal 15 pekerja aktif, masing-masing menempati satu slot meja tetap
// (1..15) di Virtual Office. Kantor mulai kosong; setiap add memunculkan
// satu pekerja.
export const MAX_WORKERS = 15

// Base URL Muse2API pekerja: URL http/https valid tanpa credential di
// dalam URL. Disimpan apa adanya setelah trim; normalisasi /v1 (tepat satu
// kali) dilakukan AI worker saat pemanggilan.
const baseUrlInput = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine(value => {
    try {
      const url = new URL(value)
      return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password
    } catch {
      return false
    }
  }, { message: 'Base URL harus URL http/https yang valid tanpa credential di dalam URL.' })

const modelInput = z.string().trim().min(1).max(200)
const apiKeyInput = z.string().trim().min(8).max(500).regex(/^[\x21-\x7e]+$/)

export const workerCreateInput = z.strictObject({
  name: z.string().trim().min(1).max(60),
  description: z.string().trim().min(1).max(200),
  base_url: baseUrlInput,
  api_key: apiKeyInput,
  model: modelInput,
})

export const workerPatchInput = z
  .strictObject({
    name: z.string().trim().min(1).max(60).optional(),
    description: z.string().trim().min(1).max(200).optional(),
    base_url: baseUrlInput.optional(),
    api_key: apiKeyInput.optional(),
    model: modelInput.optional(),
  })
  .refine(
    input =>
      input.name !== undefined ||
      input.description !== undefined ||
      input.base_url !== undefined ||
      input.api_key !== undefined ||
      input.model !== undefined,
    {
      message: 'Tidak ada perubahan.',
    },
  )

/** Slot meja bebas terendah (1..15), atau null bila kantor penuh. */
export function pickDeskSlot(usedSlots: number[]): number | null {
  const used = new Set(usedSlots)
  for (let slot = 1; slot <= MAX_WORKERS; slot++) {
    if (!used.has(slot)) return slot
  }
  return null
}

const params = z.object({ id: z.uuid() })

type WorkerRow = {
  id: string
  slug: string
  name: string
  role: string
  desk_slot: number | null
  has_api_key: boolean
  // Base URL + Model bukan secret: boleh dikembalikan untuk form edit.
  // API key tidak pernah dikembalikan, hanya has_api_key.
  base_url: string | null
  model: string | null
  enabled: boolean
}

export const workerView = (row: WorkerRow) => ({
  id: row.id,
  slug: row.slug,
  name: row.name,
  role: row.role,
  desk_slot: row.desk_slot,
  has_api_key: row.has_api_key,
  base_url: row.base_url,
  model: row.model,
  enabled: row.enabled,
  assigned: true,
})

export function registerWorkers(app: FastifyInstance, pool: pg.Pool, ownerId: string, profileKey?: string) {
  const http = ownerHttp(pool, ownerId)

  const requireEncryptionKey = () => {
    if (!profileKey) {
      throw new ApiError(503, 'PROFILE_STORAGE_DISABLED', 'Atur PROFILE_ENCRYPTION_KEY di backend.')
    }
    return profileKey
  }

  // Project pemilik pekerja (dari assignment) untuk audit + projectForWrite.
  const workerProject = async (client: pg.PoolClient, workerId: string) => {
    const { rows } = await client.query<{ project_id: string }>(
      `select a.project_id from nexus.employee_assignments a
       join nexus.employees e on e.id = a.employee_id
       where a.employee_id = $1 and e.is_custom
       order by a.enabled desc limit 1`,
      [workerId],
    )
    if (!rows[0]) throw new ApiError(404, 'NOT_FOUND', 'Pekerja tidak ditemukan.')
    return rows[0].project_id
  }

  app.post('/api/v1/projects/:id/workers', (request, reply) => {
    const { id: projectId } = params.parse(request.params)
    const input = workerCreateInput.parse(request.body)
    const key = requireEncryptionKey()
    // API key tidak masuk fingerprint idempotency apa adanya — cukup hash-nya.
    const fingerprintInput = { ...input, api_key: sha256(input.api_key) }
    return http.write(request, reply, `worker.create:${projectId}`, fingerprintInput, async (client, actor) => {
      await projectForWrite(client, projectId)
      // Kunci baris pekerja custom aktif supaya dua add bersamaan tidak
      // berebut slot meja yang sama / melewati batas 15.
      const { rows: active } = await client.query<{ desk_slot: number | null }>(
        'select desk_slot from nexus.employees where is_custom and enabled for update',
      )
      if (active.length >= MAX_WORKERS) {
        throw new ApiError(409, 'WORKER_LIMIT', `Maksimal ${MAX_WORKERS} pekerja. Hapus pekerja lain dulu.`)
      }
      const deskSlot = pickDeskSlot(active.map(row => row.desk_slot).filter((slot): slot is number => slot !== null))
      if (deskSlot === null) {
        throw new ApiError(409, 'WORKER_LIMIT', `Maksimal ${MAX_WORKERS} pekerja. Hapus pekerja lain dulu.`)
      }
      const workerId = randomUUID()
      const slug = `worker-${workerId.slice(0, 8)}`
      const ciphertext = encryptSecret(input.api_key, key, workerKeyAad(actor, workerId))
      const { rows } = await client.query<WorkerRow>(
        `insert into nexus.employees
           (id, slug, name, role, enabled, agent_type, sort_order, is_majelis, is_custom, desk_slot, api_key_ciphertext, base_url, model)
         values ($1, $2, $3, $4, true, 'llm', $5, false, true, $5, $6, $7, $8)
         returning id, slug, name, role, desk_slot, api_key_ciphertext is not null as has_api_key, base_url, model, enabled`,
        [workerId, slug, input.name, input.description, deskSlot, ciphertext, input.base_url, input.model],
      )
      await client.query(
        `insert into nexus.employee_assignments(project_id, employee_id, enabled, permissions)
         values ($1, $2, true, array['draft']::text[])
         on conflict (project_id, employee_id) do update set enabled = true`,
        [projectId, workerId],
      )
      await audit(client, actor, projectId, 'worker.created', workerId, request.id)
      return workerView(rows[0])
    })
  })

  app.patch('/api/v1/workers/:id', (request, reply) => {
    const { id } = params.parse(request.params)
    const input = workerPatchInput.parse(request.body)
    if (input.api_key !== undefined) requireEncryptionKey()
    const fingerprintInput = {
      ...input,
      api_key: input.api_key === undefined ? undefined : sha256(input.api_key),
    }
    return http.write(request, reply, `worker.update:${id}`, fingerprintInput, async (client, actor) => {
      const projectId = await workerProject(client, id)
      await projectForWrite(client, projectId)
      const { rows } = await client.query<WorkerRow>(
        `update nexus.employees set
           name = coalesce($2, name),
           role = coalesce($3, role),
           api_key_ciphertext = coalesce($4, api_key_ciphertext),
           base_url = coalesce($5, base_url),
           model = coalesce($6, model)
         where id = $1 and is_custom and enabled
         returning id, slug, name, role, desk_slot, api_key_ciphertext is not null as has_api_key, base_url, model, enabled`,
        [
          id,
          input.name ?? null,
          input.description ?? null,
          input.api_key === undefined ? null : encryptSecret(input.api_key, profileKey!, workerKeyAad(actor, id)),
          input.base_url ?? null,
          input.model ?? null,
        ],
      )
      if (!rows[0]) throw new ApiError(404, 'NOT_FOUND', 'Pekerja tidak ditemukan.')
      await audit(client, actor, projectId, 'worker.updated', id, request.id)
      return workerView(rows[0])
    }, 200)
  })

  // Soft-delete: pekerja hilang dari kantor, slot meja bebas lagi, API key
  // dihapus, tapi riwayat chat/report tetap tersimpan.
  app.delete('/api/v1/workers/:id', (request, reply) => {
    const { id } = params.parse(request.params)
    return http.write(request, reply, `worker.delete:${id}`, {}, async (client, actor) => {
      const projectId = await workerProject(client, id)
      await projectForWrite(client, projectId)
      const { rows } = await client.query<{ id: string }>(
        `update nexus.employees
         set enabled = false, desk_slot = null, api_key_ciphertext = null
         where id = $1 and is_custom and enabled
         returning id`,
        [id],
      )
      if (!rows[0]) throw new ApiError(404, 'NOT_FOUND', 'Pekerja tidak ditemukan.')
      await client.query(
        'update nexus.employee_assignments set enabled = false where employee_id = $1',
        [id],
      )
      await audit(client, actor, projectId, 'worker.deleted', id, request.id)
      return { id, deleted: true }
    }, 200)
  })
}
