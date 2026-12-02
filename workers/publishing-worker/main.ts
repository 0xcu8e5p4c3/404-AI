import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { assertScopedRole,createPool } from '../../apps/backend-api/src/database.js'
import { GoogleDrive } from '../../apps/backend-api/src/google-drive.js'
import { GoogleOAuth } from '../../apps/backend-api/src/google-oauth.js'
import { PublishingEngine } from './engine.js'
import { Platforms } from './platforms.js'

const settings=z.object({
  DATABASE_URL:z.url(),TELEGRAM_OWNER_ID:z.string().regex(/^[1-9]\d*$/),
  DRIVE_CLIENT_ID:z.string().trim().optional(),DRIVE_CLIENT_SECRET:z.string().trim().optional(),DRIVE_REDIRECT_URI:z.url(),
  DRIVE_ENCRYPTION_KEY:z.string().regex(/^[0-9a-f]{64}$/i),
  META_GRAPH_VERSION:z.string().regex(/^v\d{2}\.\d$/).default('v24.0'),
  PUBLISHING_ENABLED:z.literal('true'),
  PUBLISHING_ACCOUNT_TOKENS:z.string().transform(value=>{
    try{return JSON.parse(value) as unknown}catch{return null}
  }).pipe(z.record(z.string().regex(/^(youtube|instagram|facebook):[A-Za-z0-9_-]+$/),z.string().min(10))),
}).safeParse(process.env)
if(!settings.success){
  console.error('Worker publikasi memerlukan aktivasi eksplisit dan konfigurasi akun yang valid.')
  process.exit(1)
}
const env=settings.data
const pool=createPool(env.DATABASE_URL)
pool.on('error',()=>console.error('Koneksi database publishing worker terputus.'))
const stop=new AbortController()
for(const signal of ['SIGINT','SIGTERM'] as const)process.once(signal,()=>stop.abort())
try{
  await assertScopedRole(pool)
  const {rows}=await pool.query<{id:string}>('select id from nexus.users where telegram_id=$1',[env.TELEGRAM_OWNER_ID])
  if(!rows[0])throw new Error('Owner belum login.')
  const actor=rows[0].id
  const oauth=new GoogleOAuth(pool,{clientId:env.DRIVE_CLIENT_ID,clientSecret:env.DRIVE_CLIENT_SECRET,
    redirectUri:env.DRIVE_REDIRECT_URI,encryptionKey:Buffer.from(env.DRIVE_ENCRYPTION_KEY,'hex')})
  const queue=new PublishingEngine(pool,actor,new Platforms(env.META_GRAPH_VERSION),
    async()=>new GoogleDrive(await oauth.access(actor)),(platform,account)=>env.PUBLISHING_ACCOUNT_TOKENS[`${platform}:${account}`])
  while(!stop.signal.aborted){
    try{if(await queue.once(stop.signal))continue}
    catch{console.error('Polling publikasi gagal. Mencoba kembali.')}
    await delay(5000,undefined,{signal:stop.signal}).catch(()=>{})
  }
}finally{await pool.end()}
