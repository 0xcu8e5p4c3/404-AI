import { readProfileSecret } from '../../apps/backend-api/src/profile-secrets.js'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, mkdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { ApiError, assertScopedRole, createPool, transaction } from '../../apps/backend-api/src/database.js'
import { GoogleDrive } from '../../apps/backend-api/src/google-drive.js'
import { GoogleOAuth } from '../../apps/backend-api/src/google-oauth.js'
import { RenderQueue, type RenderJob } from '../../apps/backend-api/src/render-queue.js'
import { Storage, type UploadQuery } from '../../apps/backend-api/src/storage.js'
import { sceneSchema } from '../../video/scene.js'
import { produce } from './produce.js'

const config = z.object({
  DATABASE_URL: z.url(), TELEGRAM_OWNER_ID: z.string().regex(/^[1-9]\d*$/),
  DRIVE_CLIENT_ID: z.string().trim().optional(), DRIVE_CLIENT_SECRET: z.string().trim().optional(), DRIVE_REDIRECT_URI: z.url(),
  DRIVE_ENCRYPTION_KEY: z.string().regex(/^[0-9a-f]{64}$/i), ELEVENLABS_API_KEY: z.string().optional(),
  PROFILE_ENCRYPTION_KEY: z.string().regex(/^(?:[a-f0-9]{64})?$/i).optional(),
  VOICE_MONTHLY_CHARACTER_LIMIT: z.coerce.number().int().nonnegative().default(0),
  ELEVENLABS_MODEL: z.string().default('eleven_flash_v2_5'),
}).safeParse(process.env)
if (!config.success) {
  console.error('Konfigurasi worker belum lengkap:', config.error.issues.map(issue => issue.path.join('.')).join(', '))
  process.exit(1)
}
const env = config.data
const pool = createPool(env.DATABASE_URL)
pool.on('error', () => console.error('Koneksi database worker terputus.'))
const oauth = new GoogleOAuth(pool, {
  clientId: env.DRIVE_CLIENT_ID, clientSecret: env.DRIVE_CLIENT_SECRET, redirectUri: env.DRIVE_REDIRECT_URI,
  encryptionKey: Buffer.from(env.DRIVE_ENCRYPTION_KEY, 'hex'),
})
const stop = new AbortController()
for (const signal of ['SIGINT','SIGTERM'] as const) process.once(signal, () => stop.abort())

async function processJob(job: RenderJob, queue: RenderQueue, actor: string) {
  const root = await mkdtemp(join(tmpdir(), 'nexus-render-'))
  const lease = new AbortController()
  const signal = AbortSignal.any([stop.signal, lease.signal, AbortSignal.timeout(900_000)])
  let progress = 0
  let pulse: Promise<void> | undefined
  const timer = setInterval(() => {
    if (!pulse) pulse = queue.heartbeat(job,progress).catch(() => lease.abort()).finally(() => { pulse = undefined })
  }, 15_000)
  try {
    const document = sceneSchema.parse(job.manifest)
    const drive = new GoogleDrive(await oauth.access(actor))
    const storage = new Storage(pool, async () => new GoogleDrive(await oauth.access(actor)))
    const assets: Record<string,string> = {}
    await mkdir(join(root,'public'))
    for (const scene of document.scenes) {
      const refs = [...scene.props.map(p => p.media), ...(scene.character ? [scene.character.media] : []),
        ...(typeof scene.background === 'string' ? [] : [scene.background])]
      for (const ref of refs) {
        if (assets[ref.artifactId]) continue
        signal.throwIfAborted()
        const { rows } = await transaction(pool, client => client.query<{
          drive_id: string; size_bytes: number; mime_type: string; sha256: string
        }>(
          `select drive_id,size_bytes,mime_type,sha256 from nexus.file_artifacts
           where id=$1 and project_id=$2 and channel_id=$3 and verified_at is not null`,
          [ref.artifactId,job.project_id,job.channel_id],
        ),actor)
        const item = rows[0]
        if (!item || item.size_bytes > 8 * 1024 * 1024 || item.sha256 !== ref.sha256) throw new Error('ASSET_MISSING')
        const bytes = await drive.download(item.drive_id,item.size_bytes,signal)
        if (bytes.length !== item.size_bytes || createHash('sha256').update(bytes).digest('hex') !== ref.sha256) {
          throw new Error('ASSET_CHECKSUM_FAILED')
        }
        const name = `${ref.artifactId}.${item.mime_type === 'image/png' ? 'png' : 'jpg'}`
        await writeFile(join(root,'public',name),bytes)
        assets[ref.artifactId] = name
      }
    }
    const elevenKey = await readProfileSecret(pool,actor,'elevenlabs',env.PROFILE_ENCRYPTION_KEY) ?? env.ELEVENLABS_API_KEY
    if (!elevenKey) throw new Error('VOICE_KEY_REQUIRED')
    const media = await produce({ document,root,assets,elevenKey,model:env.ELEVENLABS_MODEL,signal,
      notify: value => { progress = value }, authorize: async scene => {
        await queue.heartbeat(job,progress)
        await transaction(pool,async client=>{
          const guard=await client.query(
            'select id from nexus.projects where id=$1 and paused_at is null and archived_at is null for update',[job.project_id])
          if(!guard.rowCount)throw new Error('PROJECT_NOT_ACTIVE')
          const {rows}=await client.query<{total:string}>(
            `select coalesce(sum(characters),0)::text total from nexus.voice_usage
             where project_id=$1 and created_at>=date_trunc('month',now(),'UTC')`,[job.project_id])
          const count=[...scene.narration].length
          if(Number(rows[0].total)+count>env.VOICE_MONTHLY_CHARACTER_LIMIT)throw new Error('VOICE_USAGE_LIMIT')
          await client.query(
            `insert into nexus.voice_usage(project_id,render_job_id,attempt,scene_id,characters) values($1,$2,$3,$4,$5)`,
            [job.project_id,job.id,job.attempt,scene.id,count])
        },actor)
      } })
    const output = [
      ['FINAL','video/mp4','final.mp4',media.video], ['AUDIO','audio/wav','voice.wav',media.audio],
      ['SUBTITLE','application/x-subrip','subtitle.srt',media.srt], ['SUBTITLE','text/x-ssa','subtitle.ass',media.ass],
    ] as const
    const artifacts: unknown[] = []
    for (const [category,mime_type,name,path] of output) {
      signal.throwIfAborted()
      await queue.heartbeat(job,progress)
      if ((await stat(path)).size > 256 * 1024 * 1024) throw new Error('OUTPUT_TOO_LARGE')
      const input: UploadQuery = {
        category,mime_type,name:`${job.id}-${job.attempt}-${name}`,
        project_id:job.project_id,channel_id:job.channel_id,content_id:job.content_id,
      }
      artifacts.push(await storage.save(actor,input,await readFile(path),`render:${job.id}:${job.attempt}:${name}`,job.id,
        async () => { signal.throwIfAborted(); await queue.heartbeat(job,progress) },signal))
      progress += 3
    }
    signal.throwIfAborted()
    await queue.settle(job,{artifacts,qc:media.qc})
    console.log('Render verified',job.id)
  } catch (error) {
    const permanent = ['NARRATION_TOO_LONG','QC_FAILED','INVALID_ALIGNMENT','VOICE_REJECTED','OUTPUT_TOO_LARGE',
      'VOICE_USAGE_LIMIT','VOICE_KEY_REQUIRED','ASSET_MISSING','ASSET_CHECKSUM_FAILED','DRIVE_NOT_CONNECTED','DRIVE_REAUTHORIZE']
    const raw = error instanceof ApiError ? error.code : error instanceof Error ? error.message : ''
    const code = permanent.includes(raw) ? raw : 'RENDER_UNAVAILABLE'
    await queue.settle(job,{errorCode:code,retry:!permanent.includes(code)}).catch(() => {})
    console.error('Render halted',job.id,code)
  } finally {
    clearInterval(timer)
    await pulse
    await rm(root,{recursive:true,force:true})
  }
}

try {
  await assertScopedRole(pool)
  const { rows } = await pool.query<{id:string}>('select id from nexus.users where telegram_id=$1',[env.TELEGRAM_OWNER_ID])
  if (!rows[0]) throw new Error('Owner belum melakukan login Telegram.')
  const actor = rows[0].id
  const queue = new RenderQueue(pool,actor)
  while (!stop.signal.aborted) {
    try {
      const job = await queue.claim('0.3.0')
      if (job) {
        await processJob(job,queue,actor)
        continue
      }
    } catch {
      console.error('Polling render gagal. Mencoba kembali.')
    }
    await delay(3000,undefined,{signal:stop.signal}).catch(() => {})
  }
} finally {
  await pool.end()
}
