import { decryptSecret, workerKeyAad } from '../../apps/backend-api/src/profile-secrets.js'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { assertScopedRole, createPool } from '../../apps/backend-api/src/database.js'
import { EmployeeEngine } from './engine.js'
import {
  isMuse2ApiConfigured,
  muse2ApiProviderForWorker,
  type DraftProvider,
  type ProviderResolutionFailure,
} from './provider.js'

// Satu-satunya provider LLM: Muse2API (OpenAI-compatible). Base URL, API
// key, dan Model adalah konfigurasi masing-masing pekerja bebas/dinamis,
// diinput Owner per pekerja di tab Pekerja dan disimpan di nexus.employees
// (API key terenkripsi, didekripsi di sini dengan PROFILE_ENCRYPTION_KEY
// yang sama seperti backend). Tidak ada konfigurasi bersama dari
// environment dan tidak ada fallback antar-pekerja/provider/env: pekerja
// yang Base URL/Model/API key-nya belum lengkap fail-closed
// (PROVIDER_NOT_CONFIGURED).
const config = z.object({
  DATABASE_URL: z.url(),
  TELEGRAM_OWNER_ID: z.string().regex(/^[1-9]\d*$/),
  PROFILE_ENCRYPTION_KEY: z.string().regex(/^(?:[a-f0-9]{64})?$/i).optional(),
  AI_DAILY_CALL_LIMIT: z.coerce.number().int().nonnegative().default(0),
  AI_MONTHLY_CALL_LIMIT: z.coerce.number().int().nonnegative().default(0),
}).safeParse(process.env)

if (!config.success) {
  console.error('Konfigurasi AI worker tidak valid:', config.error.issues.map(issue => issue.path.join('.')).join(', '))
  process.exit(1)
}

const env = config.data
const pool = createPool(env.DATABASE_URL)
pool.on('error', () => console.error('Koneksi database AI worker terputus.'))
const stop = new AbortController()
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => stop.abort())

// Satu-satunya resolver provider: Base URL + API key terenkripsi + Model
// milik pekerja itu sendiri. Pekerja lama (12 peran tetap) atau pekerja
// terhapus tidak mendapat provider. Pekerja bebas yang konfigurasinya
// belum lengkap (mis. ditambah sebelum Base URL/Model per pekerja ada)
// fail-closed PROVIDER_NOT_CONFIGURED — Owner melengkapinya di tab
// Pekerja; tidak ada fallback ke environment atau pekerja lain.
async function resolveWorkerProvider(
  actor: string,
  employeeId: string,
): Promise<DraftProvider | ProviderResolutionFailure | undefined> {
  const { rows } = await pool.query<{
    api_key_ciphertext: string | null
    base_url: string | null
    model: string | null
  }>(
    'select api_key_ciphertext, base_url, model from nexus.employees where id=$1 and is_custom and enabled',
    [employeeId],
  )
  const worker = rows[0]
  if (!worker) return undefined
  const workerConfig = { baseUrl: worker.base_url ?? undefined, model: worker.model ?? undefined }
  if (!worker.api_key_ciphertext || !isMuse2ApiConfigured(workerConfig)) {
    return { failureReason: 'PROVIDER_NOT_CONFIGURED' }
  }
  if (!env.PROFILE_ENCRYPTION_KEY) return undefined
  let apiKey: string
  try {
    apiKey = decryptSecret(worker.api_key_ciphertext, env.PROFILE_ENCRYPTION_KEY, workerKeyAad(actor, employeeId))
  } catch {
    return undefined
  }
  return muse2ApiProviderForWorker(apiKey, workerConfig)
}

try {
  await assertScopedRole(pool)
  const { rows } = await pool.query<{ id: string }>('select id from nexus.users where telegram_id=$1', [
    env.TELEGRAM_OWNER_ID,
  ])
  if (!rows[0]) throw new Error('Owner belum login.')
  const actor = rows[0].id

  while (!stop.signal.aborted) {
    try {
      const engine = new EmployeeEngine(
        pool,
        actor,
        { daily: env.AI_DAILY_CALL_LIMIT, monthly: env.AI_MONTHLY_CALL_LIMIT },
        employeeId => resolveWorkerProvider(actor, employeeId),
      )
      if (await engine.processOne(stop.signal)) continue
    } catch {
      console.error('AI worker gagal memproses antrean. Mencoba kembali.')
    }
    await delay(3000, undefined, { signal: stop.signal }).catch(() => {})
  }
} finally {
  await pool.end()
}
