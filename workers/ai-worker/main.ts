import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { assertScopedRole, createPool } from '../../apps/backend-api/src/database.js'
import { EmployeeEngine } from './engine.js'
import { OllamaProvider } from './provider.js'

const config = z.object({
  DATABASE_URL:z.url(), TELEGRAM_OWNER_ID:z.string().regex(/^[1-9]\d*$/),
  OLLAMA_MODEL:z.string().min(1).optional(),
  OLLAMA_URL:z.url().default('http://127.0.0.1:11434').transform(url => new URL(url)).refine(url =>
    url.protocol==='http:' && ['127.0.0.1','localhost','[::1]'].includes(url.hostname) && !url.username && !url.password),
  AI_DAILY_CALL_LIMIT:z.coerce.number().int().nonnegative().default(0),
  AI_MONTHLY_CALL_LIMIT:z.coerce.number().int().nonnegative().default(0),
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
  const draft = env.OLLAMA_MODEL ? new OllamaProvider(env.OLLAMA_MODEL,env.OLLAMA_URL) : undefined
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
