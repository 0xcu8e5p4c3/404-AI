import {setTimeout as delay} from 'node:timers/promises'
import {z} from 'zod'
import {assertScopedRole,createPool} from '../../apps/backend-api/src/database.js'
import {GoogleDrive} from '../../apps/backend-api/src/google-drive.js'
import {GoogleOAuth} from '../../apps/backend-api/src/google-oauth.js'
import {readProfileSecret} from '../../apps/backend-api/src/profile-secrets.js'
import {MuseProvider} from '../ai-worker/provider.js'
import {DriveShortEngine,museModel} from './engine.js'
import {transcribeShort} from './transcribe.js'

const bool=z.enum(['true','false']).transform(value=>value==='true')
const result=z.object({
  DATABASE_URL:z.url(),TELEGRAM_OWNER_ID:z.string().regex(/^[1-9]\d*$/),
  DRIVE_SHORT_INBOX_ENABLED:z.literal('true'),
  DRIVE_SHORT_PROJECT_ID:z.uuid(),DRIVE_SHORT_CHANNEL_ID:z.uuid(),
  DRIVE_SHORT_FOLDER_ID:z.string().regex(/^[A-Za-z0-9_-]{1,200}$/),
  DRIVE_SHORT_ACCOUNT_IDS:z.string().transform(value=>[...new Set(value.split(',').map(id=>id.trim()))])
    .pipe(z.array(z.uuid()).min(1).max(20)),
  DRIVE_SHORT_YOUTUBE_MADE_FOR_KIDS:bool.optional(),DRIVE_SHORT_YOUTUBE_SYNTHETIC_MEDIA:bool.optional(),
  DRIVE_CLIENT_ID:z.string().trim().optional(),DRIVE_CLIENT_SECRET:z.string().trim().optional(),DRIVE_REDIRECT_URI:z.url(),
  DRIVE_ENCRYPTION_KEY:z.string().regex(/^[a-f0-9]{64}$/i),
  DRIVE_SHORT_MUSE_MODEL:museModel.default('muse-spark-1.3'),
  // Drive Shorts memakai key GADING saja (API_KEY_MUSE_09 / profile
  // secret 'api_key_muse_09'): pekerjaan LLM di sini adalah menyusun
  // judul, caption, dan metadata dari transkrip — itu tugas Gading,
  // SEO & Metadata Specialist. Tidak ada key bersama.
  API_KEY_MUSE_09:z.string().trim().optional(),
  PROFILE_ENCRYPTION_KEY:z.string().regex(/^(?:[a-f0-9]{64})?$/i).optional(),
  WHISPER_CLI:z.string().min(1).default('whisper-cli'),WHISPER_MODEL_PATH:z.string().min(1),
}).safeParse(process.env)
if(!result.success){
  console.error('Konfigurasi Drive Shorts belum lengkap:',result.error.issues.map(issue=>issue.path.join('.')).join(', '))
  process.exit(1)
}
const env=result.data
const pool=createPool(env.DATABASE_URL)
const stop=new AbortController()
pool.on('error',()=>console.error('Koneksi database worker Drive Shorts terputus.'))
for(const signal of ['SIGINT','SIGTERM'] as const)process.once(signal,()=>stop.abort())
try{
  await assertScopedRole(pool)
  const {rows}=await pool.query<{id:string}>('select id from nexus.users where telegram_id=$1',[env.TELEGRAM_OWNER_ID])
  if(!rows[0])throw new Error('Owner belum login.')
  const actor=rows[0].id
  const oauth=new GoogleOAuth(pool,{clientId:env.DRIVE_CLIENT_ID,clientSecret:env.DRIVE_CLIENT_SECRET,
    redirectUri:env.DRIVE_REDIRECT_URI,encryptionKey:Buffer.from(env.DRIVE_ENCRYPTION_KEY,'hex')})
  const kids=env.DRIVE_SHORT_YOUTUBE_MADE_FOR_KIDS
  const synthetic=env.DRIVE_SHORT_YOUTUBE_SYNTHETIC_MEDIA
  const engine=new DriveShortEngine(pool,actor,{project:env.DRIVE_SHORT_PROJECT_ID,
    channel:env.DRIVE_SHORT_CHANNEL_ID,folder:env.DRIVE_SHORT_FOLDER_ID,accounts:env.DRIVE_SHORT_ACCOUNT_IDS,
    youtube:kids!==undefined&&synthetic!==undefined?{madeForKids:kids,syntheticMedia:synthetic}:undefined},
    async()=>new GoogleDrive(await oauth.access(actor)),{
      transcribe:(video,signal)=>transcribeShort(video,env.WHISPER_CLI,env.WHISPER_MODEL_PATH,signal),
      provider:async()=>{
        const key=await readProfileSecret(pool,actor,'api_key_muse_09',env.PROFILE_ENCRYPTION_KEY||undefined)??env.API_KEY_MUSE_09
        if(!key)throw new Error('MUSE_KEY_REQUIRED')
        return new MuseProvider(env.DRIVE_SHORT_MUSE_MODEL,key)
      },
    })
  let nextScan=0
  while(!stop.signal.aborted){
    if(Date.now()>=nextScan){
      nextScan=Date.now()+60_000
      try{await engine.scan(stop.signal)}
      catch(error){
        if(!stop.signal.aborted)console.error('Scan Drive Shorts gagal:',error instanceof Error?error.message:'UNKNOWN')
      }
    }
    try{if(await engine.once(stop.signal))continue}
    catch(error){
      if(!stop.signal.aborted)console.error('Antrean Drive Shorts gagal:',error instanceof Error?error.message:'UNKNOWN')
    }
    await delay(5000,undefined,{signal:stop.signal}).catch(()=>{})
  }
}finally{await pool.end()}
