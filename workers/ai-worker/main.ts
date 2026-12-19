import { decryptSecret, workerKeyAad } from '../../apps/backend-api/src/profile-secrets.js'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { assertScopedRole, createPool } from '../../apps/backend-api/src/database.js'
import { EmployeeEngine } from './engine.js'
import { MUSE_DEFAULT_MODEL, museProviderForWorker, type DraftProvider } from './provider.js'

// Satu-satunya provider LLM: Muse AI (Meta Model API).
// Pekerja bebas/dinamis: setiap pekerja yang di-add Owner membawa API
// key-nya sendiri, tersimpan terenkripsi di nexus.employees dan didekripsi
// di sini dengan PROFILE_ENCRYPTION_KEY yang sama seperti backend.
// Tidak ada lagi pemetaan key per peran tetap, tidak ada key bersama, dan
// tidak ada fallback antar-pekerja: tanpa key, worker fail-closed
// (provider undefined → NO_PROVIDER → review manual).
const config = z.object({
  DATABASE_URL: z.url(),
  TELEGRAM_OWNER_ID: z.string().regex(/^[1-9]\d*$/),
  PROFILE_ENCRYPTION_KEY: z.string().regex(/^(?:[a-f0-9]{64})?$/i).optional(),
  MUSE_MODEL: z.string().trim().default(MUSE_DEFAULT_MODEL),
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

// Satu-satunya resolver provider: API key terenkripsi milik pekerja itu
// sendiri. Pekerja lama (12 peran tetap), pekerja terhapus, atau pekerja
// tanpa key tidak mendapat provider.
async function resolveWorkerProvider(actor: string, employeeId: string): Promise<DraftProvider | undefined> {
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
  return museProviderForWorker(apiKey, env.MUSE_MODEL)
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
