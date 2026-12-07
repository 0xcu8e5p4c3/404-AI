import { readProfileSecret } from '../../apps/backend-api/src/profile-secrets.js'
import { MAJELIS_AGENT_BY_SLUG } from '../../packages/agents/src/index.js'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { assertScopedRole, createPool } from '../../apps/backend-api/src/database.js'
import { EmployeeEngine } from './engine.js'
import { MUSE_DEFAULT_MODEL, MuseProvider, type DraftProvider } from './provider.js'

// Satu-satunya provider LLM: Muse AI (Meta Model API).
// MUSE_API_KEY adalah key utama; MODEL_API_KEY diterima sebagai alias env.
// Provider lama Gemini, OpenRouter, dan Anthropic (Claude) sudah dihapus —
// tidak ada fallback ke provider lain. Tanpa key, worker fail-closed
// (tidak ada provider) dan task masuk review manual.
const config = z.object({
  DATABASE_URL: z.url(),
  TELEGRAM_OWNER_ID: z.string().regex(/^[1-9]\d*$/),
  PROFILE_ENCRYPTION_KEY: z.string().regex(/^(?:[a-f0-9]{64})?$/i).optional(),
  MUSE_API_KEY: z.string().trim().optional(),
  MODEL_API_KEY: z.string().trim().optional(),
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

async function resolveDefaultProvider(actor: string): Promise<DraftProvider | undefined> {
  const key =
    (await readProfileSecret(pool, actor, 'muse', env.PROFILE_ENCRYPTION_KEY).catch(() => undefined)) ??
    env.MUSE_API_KEY ??
    env.MODEL_API_KEY
  if (!key) return undefined
  return new MuseProvider(env.MUSE_MODEL, key)
}

async function resolveIsolatedAgentProvider(actor: string, slugOrRole: string): Promise<DraftProvider | undefined> {
  const meta = MAJELIS_AGENT_BY_SLUG.get(slugOrRole.toLowerCase())
  if (meta?.type === 'deterministic') return undefined

  if (meta?.credentialProvider && meta.apiKeyEnv) {
    const isolatedKey =
      (await readProfileSecret(
        pool,
        actor,
        meta.credentialProvider as Parameters<typeof readProfileSecret>[2],
        env.PROFILE_ENCRYPTION_KEY,
      ).catch(() => undefined)) ?? process.env[meta.apiKeyEnv]

    if (isolatedKey) {
      return new MuseProvider(env.MUSE_MODEL, isolatedKey)
    }
  }
  return resolveDefaultProvider(actor)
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
      const defaultDraft = await resolveDefaultProvider(actor)
      const engine = new EmployeeEngine(
        pool,
        actor,
        { daily: env.AI_DAILY_CALL_LIMIT, monthly: env.AI_MONTHLY_CALL_LIMIT },
        defaultDraft,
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
