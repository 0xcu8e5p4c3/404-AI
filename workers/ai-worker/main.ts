import { readOpenRouterModel, readProfileSecret } from '../../apps/backend-api/src/profile-secrets.js'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { assertScopedRole, createPool, transaction } from '../../apps/backend-api/src/database.js'
import { EmployeeEngine } from './engine.js'
import { AnthropicProvider, OpenRouterProvider } from './provider.js'

const config = z.object({
  DATABASE_URL:z.url(), TELEGRAM_OWNER_ID:z.string().regex(/^[1-9]\d*$/),
  PROFILE_ENCRYPTION_KEY: z.string().regex(/^(?:[a-f0-9]{64})?$/i).optional(),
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
  if ((env.AI_PROVIDER === 'anthropic' && key && !model) || (model && !key && !env.PROFILE_ENCRYPTION_KEY)) {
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
  const actor = rows[0].id
  const defaultModel = env.AI_PROVIDER === 'anthropic' ? env.ANTHROPIC_MODEL : env.OPENROUTER_MODEL
  const fallback = env.AI_PROVIDER === 'anthropic' ? env.ANTHROPIC_API_KEY : env.OPENROUTER_API_KEY
  while (!stop.signal.aborted) {
    try {
      const model = env.AI_PROVIDER === 'openrouter'
        ? (await transaction(pool,client=>readOpenRouterModel(client,actor),actor)) ?? defaultModel
        : defaultModel
      const key = model ? await readProfileSecret(pool,actor,env.AI_PROVIDER,env.PROFILE_ENCRYPTION_KEY) ?? fallback : undefined
      const draft = key && model ? (env.AI_PROVIDER === 'anthropic'
        ? new AnthropicProvider(model,key) : new OpenRouterProvider(model,key)) : undefined
      const engine = new EmployeeEngine(pool,actor,{daily:env.AI_DAILY_CALL_LIMIT,monthly:env.AI_MONTHLY_CALL_LIMIT},draft)
      if (await engine.processOne(stop.signal)) continue
    } catch {
      console.error('AI worker gagal memproses antrean. Mencoba kembali.')
    }
    await delay(3000,undefined,{signal:stop.signal}).catch(()=>{})
  }
} finally {
  await pool.end()
}
