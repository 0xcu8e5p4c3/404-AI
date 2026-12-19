import { z } from 'zod'
import { assertScopedRole, createPool } from '../../apps/backend-api/src/database.js'
import { startAiWorkerLoop } from './runtime.js'

// AI worker mandiri (`npm run worker:ai`). Jalur default sekarang adalah
// AI worker tertanam di proses backend (satu web service); proses mandiri
// ini tetap didukung untuk yang ingin memisahkannya — dalam hal itu atur
// AI_WORKER_EMBEDDED=false di backend. Klaim run memakai skip locked +
// lease, jadi keduanya aman jalan bersamaan.
//
// Konfigurasi Muse2API (Base URL/API key/Model) per pekerja dari tab
// Pekerja, bukan environment. Env di sini hanya database, Owner, kunci
// dekripsi API key pekerja, dan batas panggilan.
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

try {
  await assertScopedRole(pool)
  const worker = startAiWorkerLoop({
    pool,
    ownerTelegramId: env.TELEGRAM_OWNER_ID,
    profileEncryptionKey: env.PROFILE_ENCRYPTION_KEY || undefined,
    budget: { daily: env.AI_DAILY_CALL_LIMIT, monthly: env.AI_MONTHLY_CALL_LIMIT },
  })
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => void worker.stop())
  await worker.done
} finally {
  await pool.end()
}
