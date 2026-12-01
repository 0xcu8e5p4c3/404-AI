import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type pg from 'pg'
import { ApiError, transaction } from './database.js'

const maxAge = 300
const sessionSeconds = 8 * 60 * 60

export function sha256(value: string) {
  return createHash('sha256').update(value).digest('hex')
}

export function verifyTelegram(initData: string, botToken: string, now = Math.floor(Date.now() / 1000)) {
  const params = new URLSearchParams(initData)
  const entries = [...params]
  const hash = params.get('hash') ?? ''
  const issuedAt = Number(params.get('auth_date'))
  const invalid = () => new ApiError(401, 'INVALID_TELEGRAM_DATA', 'Data login Telegram tidak valid.')
  if (new Set(params.keys()).size !== entries.length || !/^[a-f\d]{64}$/.test(hash) ||
      !Number.isSafeInteger(issuedAt) || issuedAt < now - maxAge || issuedAt > now + 30) throw invalid()
  params.delete('hash')
  params.sort()
  const check = [...params].map(([key, value]) => `${key}=${value}`).join('\n')
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest()
  const expected = createHmac('sha256', secret).update(check).digest()
  if (!timingSafeEqual(expected, Buffer.from(hash, 'hex'))) throw invalid()

  let user: { id?: unknown } | null
  try {
    user = JSON.parse(params.get('user') ?? 'null')
  } catch {
    throw invalid()
  }
  if (typeof user?.id !== 'number' || !Number.isSafeInteger(user.id) || user.id < 1) throw invalid()
  return { telegramId: String(user.id), proof: hash, expiresAt: new Date((issuedAt + maxAge + 1) * 1000) }
}

export async function exchangeTelegram(pool: pg.Pool, initData: string, botToken: string, ownerId: string) {
  const identity = verifyTelegram(initData, botToken)
  if (identity.telegramId !== ownerId) throw new ApiError(403, 'OWNER_REQUIRED', 'Akun Telegram tidak diizinkan.')
  const token = randomBytes(32).toString('base64url')
  const expiresAt = new Date(Date.now() + sessionSeconds * 1000)
  await transaction(pool, async client => {
    await client.query('delete from nexus.telegram_logins where expires_at < now()')
    await client.query('delete from nexus.user_sessions where expires_at < now()')
    const inserted = await client.query(
      'insert into nexus.telegram_logins values ($1, $2) on conflict do nothing',
      [identity.proof, identity.expiresAt],
    )
    if (!inserted.rowCount) throw new ApiError(409, 'LOGIN_REPLAY', 'Buka ulang Mini App untuk memperoleh data login baru.')
    await client.query('insert into nexus.users (telegram_id) values ($1) on conflict do nothing', [ownerId])
    await client.query(
      `insert into nexus.user_sessions (token_hash, user_id, expires_at)
       select $1, id, $2 from nexus.users where telegram_id = $3`,
      [sha256(token), expiresAt, ownerId],
    )
  })
  return { access_token: token, token_type: 'Bearer', expires_at: expiresAt }
}

export async function getActor(pool: pg.Pool, authorization: string | undefined, ownerId: string) {
  const token = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(authorization ?? '')?.[1]
  const invalid = () => new ApiError(401, 'UNAUTHORIZED', 'Sesi tidak valid atau sudah kedaluwarsa.')
  if (!token) throw invalid()
  const { rows } = await pool.query<{ user_id: string }>(
    `select s.user_id from nexus.user_sessions s join nexus.users u on u.id = s.user_id
     where s.token_hash = $1 and s.expires_at > now() and u.telegram_id = $2`,
    [sha256(token), ownerId],
  )
  if (!rows[0]) throw invalid()
  return rows[0].user_id
}
