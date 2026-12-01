import { z } from 'zod'
import { buildApp } from './app.js'
import { createPool } from './database.js'

const settings = z.object({
  DATABASE_URL: z.url().refine(value => /^postgres(ql)?:\/\//.test(value)),
  TELEGRAM_BOT_TOKEN: z.string().min(10),
  TELEGRAM_OWNER_ID: z.string().regex(/^[1-9]\d{0,15}$/),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
}).safeParse(process.env)

if (!settings.success) {
  console.error('Konfigurasi tidak valid:', settings.error.issues.map(issue => issue.path.join('.')).join(', '))
  process.exit(1)
}

const config = settings.data
const driveVariables = ['DRIVE_CLIENT_ID', 'DRIVE_CLIENT_SECRET', 'DRIVE_REDIRECT_URI', 'DRIVE_ENCRYPTION_KEY']
const driveResult = z.object({
  DRIVE_CLIENT_ID: z.string().min(1),
  DRIVE_CLIENT_SECRET: z.string().min(1),
  DRIVE_REDIRECT_URI: z.url().refine(value => {
    const uri = new URL(value)
    return (uri.protocol === 'https:' || (uri.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(uri.hostname))) &&
      uri.pathname === '/api/v1/integrations/google-drive/callback' &&
      !uri.username && !uri.password && !uri.search && !uri.hash
  }),
  DRIVE_ENCRYPTION_KEY: z.string().regex(/^[a-fA-F0-9]{64}$/),
}).safeParse(process.env)
if (!driveResult.success && driveVariables.some(key => (process.env[key] ?? '') !== '')) {
  console.error('Konfigurasi Google Drive tidak lengkap atau tidak valid.')
  process.exit(1)
}
const drive = driveResult.success ? {
  clientId: driveResult.data.DRIVE_CLIENT_ID, clientSecret: driveResult.data.DRIVE_CLIENT_SECRET,
  redirectUri: driveResult.data.DRIVE_REDIRECT_URI, encryptionKey: Buffer.from(driveResult.data.DRIVE_ENCRYPTION_KEY, 'hex'),
} : undefined

const pool = createPool(config.DATABASE_URL)
const app = buildApp(pool, {
  botToken: config.TELEGRAM_BOT_TOKEN, ownerId: config.TELEGRAM_OWNER_ID, logger: true, drive,
})
pool.on('error', error => app.log.error({ code: (error as NodeJS.ErrnoException).code }, 'Database idle connection failed'))
app.addHook('onClose', async () => pool.end())

try {
  const check = await pool.query<{ safe: boolean }>(`
    select not role.rolsuper and not role.rolbypassrls
      and pg_has_role(role.oid, 'nexus_api', 'USAGE')
      and not exists (
        select 1 from pg_class relation join pg_namespace schema on schema.oid = relation.relnamespace
        where schema.nspname = 'nexus' and relation.relrowsecurity
          and pg_has_role(role.oid, relation.relowner, 'MEMBER')
      ) as safe
    from pg_roles role where role.rolname = current_user
  `)
  if (!check.rows[0]?.safe) throw new Error('Unsafe database role')
  await app.listen({ host: '0.0.0.0', port: config.PORT })
} catch (error) {
  app.log.error({ code: (error as NodeJS.ErrnoException).code }, 'Startup failed. Check database connectivity, migration, app role and port.')
  await app.close()
  process.exitCode = 1
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close().catch(() => { process.exitCode = 1 }))
}
