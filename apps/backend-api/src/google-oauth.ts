import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import type pg from 'pg'
import { z } from 'zod'
import { sha256 } from './auth.js'
import { ApiError, transaction } from './database.js'

export type DriveSettings = {
  clientId: string
  clientSecret: string
  redirectUri: string
  readInbox?: boolean
  encryptionKey: Buffer
}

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

  async start(actor: string) {
    const state = randomBytes(32).toString('base64url')
    const verifier = randomBytes(32).toString('base64url')
    await transaction(this.pool, async client => {
      await client.query('delete from nexus.drive_oauth_states where expires_at <= now()')
      await client.query(
        "insert into nexus.drive_oauth_states values ($1,$2,$3,now()+interval '10 minutes')",
        [sha256(state), actor, seal(verifier, this.settings.encryptionKey, actor)],
      )
    }, actor)
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth')
    url.search = new URLSearchParams({
      client_id: this.settings.clientId, redirect_uri: this.settings.redirectUri, response_type: 'code',
      scope: this.settings.readInbox ? scope + ' https://www.googleapis.com/auth/drive.readonly' : scope, access_type: 'offline', prompt: 'consent', state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
    }).toString()
    return url.href
  }

  async complete(state: string, code: string) {
    const { rows } = await this.pool.query<{ actor_id: string; verifier: string }>(
      'delete from nexus.drive_oauth_states where state_hash=$1 and expires_at>now() returning actor_id,verifier',
      [sha256(state)],
    )
    const item = rows[0]
    if (!item) throw new ApiError(400, 'DRIVE_STATE_INVALID', 'Mulai ulang koneksi Google Drive.')
    const result = await this.exchange({
      grant_type: 'authorization_code', code, redirect_uri: this.settings.redirectUri,
      code_verifier: open(item.verifier, this.settings.encryptionKey, item.actor_id),
    })
    if (!result.refresh_token) throw new ApiError(502, 'DRIVE_REFRESH_TOKEN_REQUIRED', 'Google tidak mengirim refresh token.')
    await transaction(this.pool, client => client.query(
      `insert into nexus.drive_connections (actor_id,encrypted_refresh_token) values ($1,$2)
       on conflict (actor_id) do update set encrypted_refresh_token=excluded.encrypted_refresh_token,updated_at=now()`,
      [item.actor_id, seal(result.refresh_token!, this.settings.encryptionKey, item.actor_id)],
    ), item.actor_id)
  }

  async access(actor: string) {
    const { rows } = await transaction(this.pool, client => client.query<{ encrypted_refresh_token: string }>(
      'select encrypted_refresh_token from nexus.drive_connections where actor_id=$1', [actor],
    ), actor)
    if (!rows[0]) throw new ApiError(409, 'DRIVE_NOT_CONNECTED', 'Hubungkan akun Google Drive Owner terlebih dahulu.')
    const token = await this.exchange({
      grant_type: 'refresh_token',
      refresh_token: open(rows[0].encrypted_refresh_token, this.settings.encryptionKey, actor),
    })
    return token.access_token
  }

  private async exchange(input: Record<string, string>) {
    let response: Response
    try {
      response = await this.request('https://oauth2.googleapis.com/token', {
        method: 'POST', signal: AbortSignal.timeout(8000), redirect: 'error',
        body: new URLSearchParams({ ...input, client_id: this.settings.clientId, client_secret: this.settings.clientSecret }),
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
