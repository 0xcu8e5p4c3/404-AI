import { readOpenRouterModel, readProfileSecret } from '../../apps/backend-api/src/profile-secrets.js'
import { MAJELIS_AGENT_BY_SLUG } from '../../packages/agents/src/index.js'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { assertScopedRole, createPool, transaction } from '../../apps/backend-api/src/database.js'
import { EmployeeEngine } from './engine.js'
import { AnthropicProvider, GeminiProvider, OpenRouterProvider, type DraftProvider } from './provider.js'

const config = z.object({
  DATABASE_URL: z.url(),
  TELEGRAM_OWNER_ID: z.string().regex(/^[1-9]\d*$/),
  PROFILE_ENCRYPTION_KEY: z.string().regex(/^(?:[a-f0-9]{64})?$/i).optional(),
  AI_PROVIDER: z.enum(['gemini', 'openrouter', 'anthropic']).default('gemini'),
  GEMINI_API_KEY: z.string().trim().optional(),
  GEMINI_MODEL: z.string().trim().default('gemini-2.5-flash'),
  OPENROUTER_API_KEY: z.string().trim().optional(),
  OPENROUTER_MODEL: z.string().trim().optional(),
  ANTHROPIC_API_KEY: z.string().trim().optional(),
  ANTHROPIC_MODEL: z.string().trim().optional(),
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

function makeProvider(name: 'gemini' | 'openrouter' | 'anthropic', model: string, apiKey: string): DraftProvider {
  if (name === 'gemini') return new GeminiProvider(model, apiKey)
  if (name === 'anthropic') return new AnthropicProvider(model, apiKey)
  return new OpenRouterProvider(model, apiKey)
}

async function resolveDefaultProvider(actor: string): Promise<DraftProvider | undefined> {
  const openRouterModel =
    (await transaction(pool, client => readOpenRouterModel(client, actor), actor).catch(() => undefined)) ??
    env.OPENROUTER_MODEL

  const candidates: Array<{ name: 'gemini' | 'openrouter' | 'anthropic'; model?: string; envKey?: string }> = [
    { name: 'gemini', model: env.GEMINI_MODEL, envKey: env.GEMINI_API_KEY },
    { name: 'openrouter', model: openRouterModel, envKey: env.OPENROUTER_API_KEY },
    { name: 'anthropic', model: env.ANTHROPIC_MODEL, envKey: env.ANTHROPIC_API_KEY },
  ]
  // Prioritize configured AI_PROVIDER first, then fall back to others
  candidates.sort((a, b) => (a.name === env.AI_PROVIDER ? -1 : b.name === env.AI_PROVIDER ? 1 : 0))

  for (const candidate of candidates) {
    if (!candidate.model) continue
    const key =
      (await readProfileSecret(pool, actor, candidate.name, env.PROFILE_ENCRYPTION_KEY).catch(() => undefined)) ??
      candidate.envKey
    if (key) return makeProvider(candidate.name, candidate.model, key)
  }
  return undefined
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
      return new GeminiProvider(env.GEMINI_MODEL, isolatedKey)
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
