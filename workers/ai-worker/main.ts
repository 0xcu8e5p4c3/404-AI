import { readProfileSecret } from '../../apps/backend-api/src/profile-secrets.js'
import { MAJELIS_AGENT_BY_SLUG } from '../../packages/agents/src/index.js'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { assertScopedRole, createPool } from '../../apps/backend-api/src/database.js'
import { EmployeeEngine } from './engine.js'
import { MUSE_DEFAULT_MODEL, museProviderForAgent, type DraftProvider } from './provider.js'

// Satu-satunya provider LLM: Muse AI (Meta Model API).
// Provider lama Gemini, OpenRouter, dan Anthropic (Claude) sudah dihapus.
// KOREKSI ISOLASI KEY: tidak ada lagi satu key Muse bersama
// (MUSE_API_KEY / MODEL_API_KEY / profile secret 'muse' sudah dihapus).
// Setiap peran LLM memakai key terisolasinya sendiri:
//   Muse=API_KEY_MUSE_01, Arya=02, Danu=03, Baskara=04, Rangga=05,
//   Kael=06, Nara=07, Bayu=08, Gading=09, Darma=10
// (lihat packages/agents/src/index.ts). Model boleh sama untuk semua
// peran (muse-spark-1.3) — itu nama model, bukan key. Tanpa key peran itu,
// worker fail-closed (provider undefined → NO_PROVIDER → review manual),
// BUKAN fallback ke key peran lain.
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

// Satu-satunya resolver provider. Hanya key peran itu sendiri yang dipakai:
// profile secret terisolasi (api_key_muse_01..10) atau env terisolasi
// (API_KEY_MUSE_01..10). Peran deterministic (Tantra, Surya), peran tidak
// dikenal, dan peran lama (Manager dll, sudah dinonaktifkan) tidak mendapat
// provider. Tidak ada key bersama dan tidak ada fallback antar-peran.
async function resolveIsolatedAgentProvider(actor: string, slugOrRole: string): Promise<DraftProvider | undefined> {
  const meta = MAJELIS_AGENT_BY_SLUG.get(slugOrRole.toLowerCase())
  if (!meta || meta.type === 'deterministic' || !meta.credentialProvider || !meta.apiKeyEnv) return undefined

  const isolatedKey =
    (await readProfileSecret(
      pool,
      actor,
      meta.credentialProvider as Parameters<typeof readProfileSecret>[2],
      env.PROFILE_ENCRYPTION_KEY,
    ).catch(() => undefined)) ?? process.env[meta.apiKeyEnv]

  return museProviderForAgent(meta, isolatedKey, env.MUSE_MODEL)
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
      // Tidak ada lagi defaultDraft bersama: provider default EmployeeEngine
      // adalah undefined, jadi task tanpa key peran itu masuk NO_PROVIDER.
      const engine = new EmployeeEngine(
        pool,
        actor,
        { daily: env.AI_DAILY_CALL_LIMIT, monthly: env.AI_MONTHLY_CALL_LIMIT },
        undefined,
        slugOrRole => resolveIsolatedAgentProvider(actor, slugOrRole),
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
