import { z } from 'zod'
import { buildApp } from './app.js'
import { ApiError, assertScopedRole, createPool } from './database.js'

function optionalEnv(schema: z.ZodString) {
  return z.preprocess(value => typeof value === 'string' && value.trim() === '' ? undefined : value, schema.optional())
}

const settings = z.object({
  DATABASE_URL: z.url().refine(value => /^postgres(ql)?:\/\//.test(value)),
  TELEGRAM_BOT_TOKEN: z.string().min(10),
  TELEGRAM_OWNER_ID: z.string().regex(/^[1-9]\d{0,15}$/),
  N8N_CALENDAR_TOKEN: optionalEnv(z.string().min(32)),
  N8N_CALENDAR_PROJECT_ID: optionalEnv(z.string().uuid()),
  N8N_CALENDAR_CHANNEL_ID: optionalEnv(z.string().uuid()),
  N8N_REPORT_TOKEN: optionalEnv(z.string().min(32)),
  MAJELIS_SCHEDULER_TOKEN: optionalEnv(z.string().min(32)),
  TELEGRAM_WEBHOOK_SECRET: optionalEnv(z.string().regex(/^[A-Za-z0-9_-]{16,256}$/)),
  TELEGRAM_MINI_APP_URL: optionalEnv(z.string().refine(value => URL.parse(value)?.protocol === 'https:')),
  PROFILE_ENCRYPTION_KEY: optionalEnv(z.string().regex(/^[a-f0-9]{64}$/i)),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
}).safeParse(process.env)

if (!settings.success) {
  console.error('Konfigurasi tidak valid:', settings.error.issues.map(issue => issue.path.join('.')).join(', '))
  process.exit(1)
}

const config = settings.data
const calendarOptions=[config.N8N_CALENDAR_TOKEN,config.N8N_CALENDAR_PROJECT_ID,config.N8N_CALENDAR_CHANNEL_ID]
if(calendarOptions.some(Boolean)&&!calendarOptions.every(Boolean)){
  console.error('Isi N8N_CALENDAR_TOKEN, N8N_CALENDAR_PROJECT_ID, dan N8N_CALENDAR_CHANNEL_ID untuk workflow kalender.')
  process.exit(1)
}
const calendarAutomation=config.N8N_CALENDAR_TOKEN?{token:config.N8N_CALENDAR_TOKEN,
  projectId:config.N8N_CALENDAR_PROJECT_ID!,channelId:config.N8N_CALENDAR_CHANNEL_ID!}:undefined
const driveVariables = ['DRIVE_CLIENT_ID', 'DRIVE_CLIENT_SECRET', 'DRIVE_REDIRECT_URI', 'DRIVE_ENCRYPTION_KEY']
const driveEnabled = driveVariables.some(key => Boolean(process.env[key]?.trim()))
const driveResult = driveEnabled ? z.object({
  DRIVE_CLIENT_ID: z.string().trim().optional(),
  DRIVE_CLIENT_SECRET: z.string().trim().optional(),
  DRIVE_REDIRECT_URI: z.string().refine(value => {
    const uri = URL.parse(value)
    if (!uri) return false
    return (uri.protocol === 'https:' || (uri.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(uri.hostname))) &&
      uri.pathname === '/api/v1/integrations/google-drive/callback' &&
      !uri.username && !uri.password && !uri.search && !uri.hash
  }),
  DRIVE_ENCRYPTION_KEY: z.string().regex(/^[a-fA-F0-9]{64}$/),
}).refine(env=>Boolean(env.DRIVE_CLIENT_ID)===Boolean(env.DRIVE_CLIENT_SECRET),{
  path:['DRIVE_CLIENT_ID','DRIVE_CLIENT_SECRET'],message:'Isi kedua kredensial atau kosongkan keduanya.',
}).safeParse(process.env) : undefined
if (driveResult && !driveResult.success) {
  console.error('Konfigurasi Google Drive tidak lengkap atau tidak valid:', driveResult.error.issues.map(issue => issue.path.join('.')).join(', '))
  process.exit(1)
}
const drive = driveResult?.success ? {
  readInbox: process.env.DRIVE_SHORT_INBOX_ENABLED === 'true',
  clientId: driveResult.data.DRIVE_CLIENT_ID, clientSecret: driveResult.data.DRIVE_CLIENT_SECRET,
  redirectUri: driveResult.data.DRIVE_REDIRECT_URI, encryptionKey: Buffer.from(driveResult.data.DRIVE_ENCRYPTION_KEY, 'hex'),
} : undefined

const pool = createPool(config.DATABASE_URL)
const app = buildApp(pool, {
  botToken: config.TELEGRAM_BOT_TOKEN, ownerId: config.TELEGRAM_OWNER_ID, logger: true, drive, workflowToken:config.N8N_REPORT_TOKEN, schedulerToken:config.MAJELIS_SCHEDULER_TOKEN, calendarAutomation, profileKey:config.PROFILE_ENCRYPTION_KEY,
  telegram: config.TELEGRAM_WEBHOOK_SECRET ? {secret:config.TELEGRAM_WEBHOOK_SECRET,miniAppUrl:config.TELEGRAM_MINI_APP_URL} : undefined,
})
pool.on('error', error => app.log.error({ code: (error as NodeJS.ErrnoException).code }, 'Database idle connection failed'))
app.addHook('onClose', async () => pool.end())

let stage = 'database'
try {
  await assertScopedRole(pool)
  stage = 'listen'
  await app.listen({ host: '0.0.0.0', port: config.PORT })
} catch (error) {
  const code = (error as NodeJS.ErrnoException).code ?? 'STARTUP_ERROR'
  const message = error instanceof ApiError ? error.message :
    stage === 'listen' ? 'Backend gagal membuka port HTTP.' : 'Backend gagal terhubung ke PostgreSQL.'
  app.log.error({ stage, code }, message)
  await app.close()
  process.exitCode = 1
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close().catch(() => { process.exitCode = 1 }))
}
