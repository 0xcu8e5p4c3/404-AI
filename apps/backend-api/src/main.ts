import { z } from 'zod'
import { buildApp } from './app.js'
import { ApiError, assertScopedRole, createPool } from './database.js'
import { startWeeklyReportScheduler } from './weekly-report-routes.js'
import { embeddedAiWorkerEnabled, startAiWorkerLoop } from '../../../workers/ai-worker/runtime.js'

function optionalEnv(schema: z.ZodString) {
  return z.preprocess(value => (typeof value === 'string' && value.trim() === '' ? undefined : value), schema.optional())
}

const settings = z.object({
  DATABASE_URL: z.url().refine(value => /^postgres(ql)?:\/\//.test(value)),
  TELEGRAM_BOT_TOKEN: z.string().min(10),
  TELEGRAM_OWNER_ID: z.string().regex(/^[1-9]\d{0,15}$/),
  TELEGRAM_WEBHOOK_SECRET: optionalEnv(z.string().regex(/^[A-Za-z0-9_-]{16,256}$/)),
  TELEGRAM_MINI_APP_URL: optionalEnv(z.string().refine(value => URL.parse(value)?.protocol === 'https:')),
  PROFILE_ENCRYPTION_KEY: optionalEnv(z.string().regex(/^[a-f0-9]{64}$/i)),
  // AI worker tertanam: batas panggilan yang sama seperti worker mandiri.
  // Keduanya harus > 0 agar request benar-benar terkirim ke Muse2API;
  // 0 berarti fail-closed USAGE_LIMIT (diperingatkan keras di log start).
  AI_DAILY_CALL_LIMIT: z.coerce.number().int().nonnegative().default(0),
  AI_MONTHLY_CALL_LIMIT: z.coerce.number().int().nonnegative().default(0),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
}).safeParse(process.env)

if (!settings.success) {
  console.error('Konfigurasi tidak valid:', settings.error.issues.map(issue => issue.path.join('.')).join(', '))
  process.exit(1)
}

const config = settings.data
const pool = createPool(config.DATABASE_URL)
const app = buildApp(pool, {
  botToken: config.TELEGRAM_BOT_TOKEN,
  ownerId: config.TELEGRAM_OWNER_ID,
  logger: true,
  profileKey: config.PROFILE_ENCRYPTION_KEY,
  telegram: config.TELEGRAM_WEBHOOK_SECRET
    ? { secret: config.TELEGRAM_WEBHOOK_SECRET, miniAppUrl: config.TELEGRAM_MINI_APP_URL }
    : undefined,
})

pool.on('error', error => app.log.error({ code: (error as NodeJS.ErrnoException).code }, 'Database idle connection failed'))
let stopScheduler: (() => void) | undefined
let stopAiWorker: (() => Promise<void>) | undefined
app.addHook('onClose', async () => {
  stopScheduler?.()
  await stopAiWorker?.()
  await pool.end()
})

let stage = 'database'
try {
  await assertScopedRole(pool)
  stopScheduler = startWeeklyReportScheduler(pool, config.TELEGRAM_OWNER_ID)
  // AI worker tertanam di proses backend yang sama: deployment satu web
  // service (render.yaml) tidak punya proses worker terpisah, jadi tanpa
  // loop ini employee_runs dari dispatch chat antre selamanya dan tidak
  // ada request yang terkirim ke Muse2API. Matikan hanya bila menjalankan
  // `npm run worker:ai` terpisah (AI_WORKER_EMBEDDED=false); klaim run
  // skip locked + lease membuat keduanya aman jalan bersamaan.
  if (embeddedAiWorkerEnabled(process.env)) {
    const worker = startAiWorkerLoop({
      pool,
      ownerTelegramId: config.TELEGRAM_OWNER_ID,
      profileEncryptionKey: config.PROFILE_ENCRYPTION_KEY,
      budget: { daily: config.AI_DAILY_CALL_LIMIT, monthly: config.AI_MONTHLY_CALL_LIMIT },
    })
    stopAiWorker = worker.stop
  } else {
    app.log.warn('AI_WORKER_EMBEDDED=false: AI worker tertanam mati; pastikan `npm run worker:ai` berjalan terpisah, jika tidak chat tidak akan dibalas.')
  }
  stage = 'listen'
  await app.listen({ host: '0.0.0.0', port: config.PORT })
} catch (error) {
  const code = (error as NodeJS.ErrnoException).code ?? 'STARTUP_ERROR'
  const message =
    error instanceof ApiError
      ? error.message
      : stage === 'listen'
        ? 'Backend gagal membuka port HTTP.'
        : 'Backend gagal terhubung ke PostgreSQL.'
  app.log.error({ stage, code }, message)
  await app.close()
  process.exit(1)
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void app.close())
