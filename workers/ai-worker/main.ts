import { decryptSecret, workerKeyAad } from '../../apps/backend-api/src/profile-secrets.js'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { assertScopedRole, createPool } from '../../apps/backend-api/src/database.js'
import { EmployeeEngine } from './engine.js'
import {
  isMuse2ApiConfigured,
  muse2ApiConfigFromEnv,
  muse2ApiProviderForWorker,
  type DraftProvider,
  type ProviderResolutionFailure,
} from './provider.js'

// Satu-satunya provider LLM: Muse2API (OpenAI-compatible). Endpoint dan
// model berasal dari MUSE2API_BASE_URL/MUSE2API_MODEL di environment AI
// worker. Pekerja bebas/dinamis tetap membawa API key-nya sendiri, tersimpan
// terenkripsi di nexus.employees dan didekripsi di sini dengan
// PROFILE_ENCRYPTION_KEY yang sama seperti backend. Tidak ada API key
// bersama dari environment dan tidak ada fallback antar-pekerja/provider:
// tanpa key pekerja fail-closed (NO_PROVIDER), dan tanpa konfigurasi
// Muse2API run fail-closed (PROVIDER_NOT_CONFIGURED).
const config = z.object({
  DATABASE_URL: z.url(),
  TELEGRAM_OWNER_ID: z.string().regex(/^[1-9]\d*$/),
  PROFILE_ENCRYPTION_KEY: z.string().regex(/^(?:[a-f0-9]{64})?$/i).optional(),
  MUSE2API_BASE_URL: z.string().trim().optional(),
  MUSE2API_MODEL: z.string().trim().optional(),
  AI_DAILY_CALL_LIMIT: z.coerce.number().int().nonnegative().default(0),
  AI_MONTHLY_CALL_LIMIT: z.coerce.number().int().nonnegative().default(0),
}).safeParse(process.env)

if (!config.success) {
  console.error('Konfigurasi AI worker tidak valid:', config.error.issues.map(issue => issue.path.join('.')).join(', '))
  process.exit(1)
}

const env = config.data
const muse2ApiConfig = muse2ApiConfigFromEnv(env)
if (!isMuse2ApiConfigured(muse2ApiConfig)) {
  console.error('MUSE2API_BASE_URL/MUSE2API_MODEL belum diatur dengan benar di AI worker; pemanggilan AI fail-closed.')
}
const pool = createPool(env.DATABASE_URL)
pool.on('error', () => console.error('Koneksi database AI worker terputus.'))
const stop = new AbortController()
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => stop.abort())

// Satu-satunya resolver provider: API key terenkripsi milik pekerja itu
// sendiri. Pekerja lama (12 peran tetap), pekerja terhapus, atau pekerja
// tanpa key tidak mendapat provider.
async function resolveWorkerProvider(
  actor: string,
  employeeId: string,
): Promise<DraftProvider | ProviderResolutionFailure | undefined> {
  if (!isMuse2ApiConfigured(muse2ApiConfig)) return { failureReason: 'PROVIDER_NOT_CONFIGURED' }
  if (!env.PROFILE_ENCRYPTION_KEY) return undefined
  const { rows } = await pool.query<{ api_key_ciphertext: string | null }>(
    'select api_key_ciphertext from nexus.employees where id=$1 and is_custom and enabled',
    [employeeId],
  )
  const ciphertext = rows[0]?.api_key_ciphertext
  if (!ciphertext) return undefined
  let apiKey: string
  try {
    apiKey = decryptSecret(ciphertext, env.PROFILE_ENCRYPTION_KEY, workerKeyAad(actor, employeeId))
  } catch {
    return undefined
  }
  return muse2ApiProviderForWorker(apiKey, muse2ApiConfig)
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
