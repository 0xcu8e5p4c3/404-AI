import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import type pg from 'pg'
import { z } from 'zod'
import { sha256 } from './auth.js'
import { ApiError, transaction } from './database.js'

export type DriveSettings = {
  clientId?: string
  clientSecret?: string
  redirectUri: string
  readInbox?: boolean
  encryptionKey: Buffer
}

type ClientCredentials = {clientId:string;clientSecret:string;revision:string|null}
type StoredClient = {client_id:string;encrypted_secret:string;revision:string}
const scope = 'https://www.googleapis.com/auth/drive.file'
const tokens = z.object({ access_token: z.string().min(1), refresh_token: z.string().min(1).optional() })

function seal(value: string, key: Buffer, actor: string) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from(actor))
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url')
}

function open(value: string, key: Buffer, actor: string) {
  const bytes = Buffer.from(value, 'base64url')
  const cipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12))
  cipher.setAAD(Buffer.from(actor))
  cipher.setAuthTag(bytes.subarray(12, 28))
  return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString('utf8')
}

export class GoogleOAuth {
  constructor(private pool: pg.Pool, private settings: DriveSettings, private request = fetch) {}

  private async storedClient(client:pg.PoolClient,actor:string){
    const {rows}=await client.query<StoredClient>(`select client_id,encrypted_secret,revision
      from nexus.drive_client_credentials where actor_id=$1`,[actor])
    return rows[0]
  }

  private async credentials(client:pg.PoolClient,actor:string):Promise<ClientCredentials>{
    const stored=await this.storedClient(client,actor)
    if(stored)return {clientId:stored.client_id,clientSecret:open(stored.encrypted_secret,this.settings.encryptionKey,`client:${actor}`),
      revision:stored.revision}
    const {clientId,clientSecret}=this.settings
    if(clientId&&clientSecret)return {clientId,clientSecret,revision:null}
    throw new ApiError(409,'DRIVE_CLIENT_REQUIRED','Simpan Client ID dan Client Secret Google Drive di Profil.')
  }

  private async lockClient(client:pg.PoolClient,actor:string){
    await client.query("select pg_advisory_xact_lock(hashtextextended('drive-client:' || $1,0))",[actor])
  }

  private async statusFor(client:pg.PoolClient,actor:string,stored:StoredClient|undefined){
    const {rowCount}=await client.query(`select 1 from nexus.drive_connections
      where actor_id=$1 and client_revision is not distinct from $2::uuid`,[actor,stored?.revision??null])
    const enabled=Boolean(stored||(this.settings.clientId&&this.settings.clientSecret))
    return {enabled,connected:enabled&&Boolean(rowCount),profile_enabled:true,
      client_id:stored?.client_id??null,redirect_uri:this.settings.redirectUri}
  }

  status(actor:string){
    return transaction(this.pool,async client=>this.statusFor(client,actor,await this.storedClient(client,actor)),actor)
  }

  async saveClient(actor:string,clientId:string,clientSecret:string){
    return transaction(this.pool,async client=>{
      await client.query("set local lock_timeout='2s'")
      await this.lockClient(client,actor)
      const stored=await this.storedClient(client,actor)
      const aeadActor=`client:${actor}`
      let sameSecret=false
      if(stored?.client_id===clientId){
        try{sameSecret=open(stored.encrypted_secret,this.settings.encryptionKey,aeadActor)===clientSecret}
        catch{/* The Owner can replace credentials encrypted with an older key. */}
      }
      if(sameSecret)return this.statusFor(client,actor,stored)
      const encrypted=seal(clientSecret,this.settings.encryptionKey,aeadActor)
      const {rows}=await client.query<StoredClient>(`insert into nexus.drive_client_credentials(actor_id,client_id,encrypted_secret)
        values($1,$2,$3) on conflict(actor_id) do update set client_id=excluded.client_id,encrypted_secret=excluded.encrypted_secret,
        revision=excluded.revision returning client_id,encrypted_secret,revision`,[actor,clientId,encrypted])
      return this.statusFor(client,actor,rows[0])
    },actor)
  }

  async start(actor: string) {
    const state = randomBytes(32).toString('base64url')
    const verifier = randomBytes(32).toString('base64url')
    const credentials=await transaction(this.pool, async client => {
      const credentials=await this.credentials(client,actor)
      await client.query('delete from nexus.drive_oauth_states where expires_at <= now()')
      await client.query(
        "insert into nexus.drive_oauth_states(state_hash,actor_id,verifier,expires_at,client_revision) values ($1,$2,$3,now()+interval '10 minutes',$4)",
        [sha256(state), actor, seal(verifier, this.settings.encryptionKey, actor),credentials.revision],
      )
      return credentials
    }, actor)
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth')
    url.search = new URLSearchParams({
      client_id: credentials.clientId, redirect_uri: this.settings.redirectUri, response_type: 'code',
      scope: this.settings.readInbox ? scope + ' https://www.googleapis.com/auth/drive.readonly' : scope, access_type: 'offline', prompt: 'consent', state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
    }).toString()
    return url.href
  }

  async complete(state: string, code: string) {
    const { rows } = await this.pool.query<{ actor_id: string; verifier: string; client_revision:string|null }>(
      'delete from nexus.drive_oauth_states where state_hash=$1 and expires_at>now() returning actor_id,verifier,client_revision',
      [sha256(state)],
    )
    const item = rows[0]
    if (!item) throw new ApiError(400, 'DRIVE_STATE_INVALID', 'Mulai ulang koneksi Google Drive.')
    const actor=item.actor_id
    const credentials=await transaction(this.pool,client=>this.credentials(client,actor),actor)
    const changed=()=>new ApiError(409,'DRIVE_CLIENT_CHANGED','Kredensial berubah. Hubungkan ulang akun Google Drive.')
    if(credentials.revision!==item.client_revision)throw changed()
    const result = await this.exchange(credentials,{
      grant_type: 'authorization_code', code, redirect_uri: this.settings.redirectUri,
      code_verifier: open(item.verifier, this.settings.encryptionKey, actor),
    })
    if (!result.refresh_token) throw new ApiError(502, 'DRIVE_REFRESH_TOKEN_REQUIRED', 'Google tidak mengirim refresh token.')
    await transaction(this.pool,async client=>{
      await this.lockClient(client,actor)
      if((await this.credentials(client,actor)).revision!==credentials.revision)throw changed()
      await client.query(`insert into nexus.drive_connections(actor_id,encrypted_refresh_token,client_revision) values($1,$2,$3)
        on conflict(actor_id) do update set encrypted_refresh_token=excluded.encrypted_refresh_token,
          client_revision=excluded.client_revision,updated_at=now()`,
        [actor,seal(result.refresh_token!,this.settings.encryptionKey,actor),credentials.revision])
    },actor)
  }

  async access(actor: string) {
    const {credentials,encrypted}=await transaction(this.pool,async client=>{
      await this.lockClient(client,actor)
      const credentials=await this.credentials(client,actor)
      const {rows}=await client.query<{encrypted_refresh_token:string}>(`select encrypted_refresh_token
        from nexus.drive_connections where actor_id=$1 and client_revision is not distinct from $2::uuid`,[actor,credentials.revision])
      if(!rows[0])throw new ApiError(409,'DRIVE_NOT_CONNECTED','Hubungkan akun Google Drive Owner terlebih dahulu.')
      return {credentials,encrypted:rows[0].encrypted_refresh_token}
    },actor)
    const token = await this.exchange(credentials,{
      grant_type: 'refresh_token',
      refresh_token: open(encrypted, this.settings.encryptionKey, actor),
    })
    return token.access_token
  }

  private async exchange(credentials:ClientCredentials,input: Record<string, string>) {
    let response: Response
    try {
      response = await this.request('https://oauth2.googleapis.com/token', {
        method: 'POST', signal: AbortSignal.timeout(8000), redirect: 'error',
        body: new URLSearchParams({ ...input, client_id: credentials.clientId, client_secret: credentials.clientSecret }),
      })
    } catch {
      throw new ApiError(503, 'DRIVE_OAUTH_UNAVAILABLE', 'Layanan OAuth Google belum tersedia.')
    }
    if (!response.ok) {
      const body = await response.json().catch(() => null)
      if (body?.error === 'invalid_grant') throw new ApiError(409, 'DRIVE_REAUTHORIZE', 'Hubungkan ulang akun Google Drive.')
      throw new ApiError(502, 'DRIVE_OAUTH_FAILED', 'Google menolak pertukaran token.')
    }
    const parsed = tokens.safeParse(await response.json().catch(() => null))
    if (!parsed.success) throw new ApiError(502, 'DRIVE_OAUTH_FAILED', 'Respons token Google tidak valid.')
    return parsed.data
  }
}
