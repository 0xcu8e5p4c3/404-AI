import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { assertScopedRole, createPool } from '../../apps/backend-api/src/database.js'
import { EmployeeEngine } from './engine.js'
import { AnthropicProvider, OpenRouterProvider } from './provider.js'

const config = z.object({
  DATABASE_URL:z.url(), TELEGRAM_OWNER_ID:z.string().regex(/^[1-9]\d*$/),
  AI_PROVIDER: z.enum(['openrouter', 'anthropic']).default('openrouter'),
  OPENROUTER_API_KEY: z.string().trim().optional(),
  OPENROUTER_MODEL: z.string().trim().optional(),
  ANTHROPIC_API_KEY: z.string().trim().optional(),
  ANTHROPIC_MODEL: z.string().trim().optional(),
  AI_DAILY_CALL_LIMIT:z.coerce.number().int().nonnegative().default(0),
  AI_MONTHLY_CALL_LIMIT:z.coerce.number().int().nonnegative().default(0),
}).superRefine((env, ctx) => {
  const selected = env.AI_PROVIDER === 'openrouter' ? 'OPENROUTER' : 'ANTHROPIC'
  const key = env[`${selected}_API_KEY`]
  const model = env[`${selected}_MODEL`]
  if (Boolean(key) !== Boolean(model)) {
    ctx.addIssue({ code: 'custom', path: [key ? `${selected}_MODEL` : `${selected}_API_KEY`],
      message: 'Isi API key dan model untuk provider yang dipilih.' })
  }
}).safeParse(process.env)
if (!config.success) {
  console.error('Konfigurasi AI worker tidak valid:',config.error.issues.map(issue=>issue.path.join('.')).join(', '))
  process.exit(1)
}
const env = config.data
const pool = createPool(env.DATABASE_URL)
pool.on('error',() => console.error('Koneksi database AI worker terputus.'))
const stop = new AbortController()
for (const signal of ['SIGTERM','SIGINT'] as const) process.once(signal,()=>stop.abort())

try {
  await assertScopedRole(pool)
  const { rows } = await pool.query<{id:string}>('select id from nexus.users where telegram_id=$1',[env.TELEGRAM_OWNER_ID])
  if (!rows[0]) throw new Error('Owner belum login.')
  const draft = env.AI_PROVIDER === 'anthropic'
    ? env.ANTHROPIC_API_KEY && env.ANTHROPIC_MODEL
      ? new AnthropicProvider(env.ANTHROPIC_MODEL, env.ANTHROPIC_API_KEY) : undefined
    : env.OPENROUTER_API_KEY && env.OPENROUTER_MODEL
      ? new OpenRouterProvider(env.OPENROUTER_MODEL, env.OPENROUTER_API_KEY) : undefined
  const engine = new EmployeeEngine(pool,rows[0].id,{daily:env.AI_DAILY_CALL_LIMIT,monthly:env.AI_MONTHLY_CALL_LIMIT},draft)
  while (!stop.signal.aborted) {
    try {
      if (await engine.processOne(stop.signal)) continue
    } catch {
      console.error('AI worker gagal memproses antrean. Mencoba kembali.')
    }
    await delay(3000,undefined,{signal:stop.signal}).catch(()=>{})
  }
} finally {
  await pool.end()
}
