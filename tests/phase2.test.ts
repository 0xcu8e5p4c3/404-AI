import assert from 'node:assert/strict'
import { createHash, createHmac, randomUUID } from 'node:crypto'
import test from 'node:test'
import { buildApp } from '../apps/backend-api/src/app.js'
import { createPool } from '../apps/backend-api/src/database.js'
import { GoogleDrive } from '../apps/backend-api/src/google-drive.js'

test('Drive upload resumes at the confirmed offset after an ambiguous chunk', async () => {
  const size = 300_000
  const ranges: string[] = []
  const bytes = Buffer.alloc(size, 42)
  const md5 = createHash('md5').update(bytes).digest('hex')
  const adapter = new GoogleDrive('fixture', async (url, options) => {
    const path = new URL(String(url)).pathname
    if (options?.method === 'GET' || !options?.method) return new Response(null, { status: 404 })
    if (options.method === 'POST') return new Response(null, {
      headers: { location: 'https://www.googleapis.com/upload/drive/v3/files?upload_id=fixture' },
    })
    assert.equal(path, '/upload/drive/v3/files')
    const range = new Headers(options?.headers).get('Content-Range')!
    ranges.push(range)
    if (ranges.length === 1) throw new Error('disconnected after writing')
    if (ranges.length === 2) return new Response(null, { status: 308, headers: { range: 'bytes=0-262143' } })
    return Response.json({
      id: 'file1', name: 'clip.mp4', mimeType: 'video/mp4', parents: ['folder1'],
      size: String(size), md5Checksum: md5, appProperties: { nexus: 'artifact1' },
    })
  }, async () => {})
  await adapter.file({ id: 'file1', name: 'clip.mp4', mimeType: 'video/mp4', parent: 'folder1', marker: 'artifact1' }, bytes, md5)
  assert.deepEqual(ranges, ['bytes 0-262143/300000', 'bytes */300000', 'bytes 262144-299999/300000'])
})

const dbUrl = process.env.TEST_DATABASE_URL
test('Drive OAuth and media routes with real PostgreSQL and a simulated Google API', {
  skip: dbUrl ? false : 'Set TEST_DATABASE_URL to the migrated test database.',
}, async t => {
  const pool = createPool(dbUrl!)
  const ownerId = String(BigInt(Date.now()) * 1000n + BigInt(process.pid % 1000))
  const botToken = 'fixture:phase2-telegram-token'
  let generated = 0
  const drivePrefix = randomUUID()
  let chunkWrites = 0
  let challenge: string | null
  let expectedClient='fixture'
  let expectedSecret='fixture'
  const files = new Map<string, Record<string, unknown>>()
  const app = buildApp(pool, {
    ownerId, botToken,
    drive: {
      clientId: 'fixture', clientSecret: 'fixture',
      redirectUri: 'https://example.test/api/v1/integrations/google-drive/callback',
      encryptionKey: Buffer.alloc(32, 42),
    },
    driveFetch: async (raw, options) => {
      const url = new URL(String(raw))
      const method = options?.method ?? 'GET'
      if (url.host === 'oauth2.googleapis.com') {
        const body = options?.body as URLSearchParams
        assert.equal(body.get('client_id'),expectedClient)
        assert.equal(body.get('client_secret'),expectedSecret)
        if (body.get('grant_type') === 'authorization_code') {
          assert.equal(createHash('sha256').update(body.get('code_verifier')!).digest('base64url'), challenge)
          return Response.json({ access_token: 'access', refresh_token: 'refresh-fixture' })
        }
        assert.equal(body.get('refresh_token'), 'refresh-fixture')
        return Response.json({ access_token: 'access' })
      }
      if (url.pathname.endsWith('/generateIds')) return Response.json({ ids: [`${drivePrefix}-${++generated}`] })
      if (method === 'GET') {
        const item = files.get(url.pathname.split('/').at(-1)!)
        return item ? Response.json(item) : new Response(null, { status: 404 })
      }
      if (method === 'POST') {
        const data = JSON.parse(String(options?.body))
        if (url.searchParams.has('uploadType')) {
          files.set('pending-session', data)
          return new Response(null, { headers: {
            location: 'https://www.googleapis.com/upload/drive/v3/files?upload_id=fixture',
          } })
        }
        assert(!files.has(data.id))
        files.set(data.id, data)
        return Response.json(data)
      }
      assert.equal(method, 'PUT')
      chunkWrites++
      const intent = files.get('pending-session')!
      const bytes = Buffer.from(options?.body as Uint8Array)
      const data = {
        ...intent, size: String(bytes.length), md5Checksum: createHash('md5').update(bytes).digest('hex'),
        webViewLink: 'https://drive.google.com/file/d/fixture/view',
      }
      files.set(String(intent.id), data)
      return Response.json({ ...data, md5Checksum: 'invalid-first-response' })
    },
  })
  t.after(async () => { await app.close(); await pool.end() })

  const data = new URLSearchParams({
    auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: Number(ownerId) }), query_id: randomUUID(),
  })
  data.sort()
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest()
  data.set('hash', createHmac('sha256', secret).update(
    Array.from(data, ([key, value]) => `${key}=${value}`).join('\n'),
  ).digest('hex'))
  const login = await app.inject({ method: 'POST', url: '/api/v1/auth/telegram', payload: { init_data: data.toString() } })
  assert.equal(login.statusCode, 200, login.body)
  const auth = { authorization: `Bearer ${login.json().data.access_token}` }
  const post = (url: string, payload?: object) => app.inject({
    method: 'POST', url, payload, headers: { ...auth, 'idempotency-key': randomUUID() },
  })
  const driveStatus = async () => (await app.inject({url:'/api/v1/integrations/google-drive',headers:auth})).json().data
  assert.equal((await driveStatus()).connected,false)
  const authorization = await post('/api/v1/integrations/google-drive/authorize')
  assert.equal(authorization.statusCode, 200, authorization.body)
  const url = new URL(authorization.json().data.authorization_url)
  assert.equal(url.searchParams.get('scope'), 'https://www.googleapis.com/auth/drive.file')
  challenge = url.searchParams.get('code_challenge')
  const callback = `/api/v1/integrations/google-drive/callback?code=fixture&state=${url.searchParams.get('state')}`
  assert.equal((await app.inject(callback)).statusCode, 200)
  assert.equal((await driveStatus()).connected,true)
  assert.equal((await app.inject(callback)).json().error.code, 'DRIVE_STATE_INVALID')
  const stale=(await post('/api/v1/integrations/google-drive/authorize')).json().data.authorization_url
  const clientPath='/api/v1/integrations/google-drive/client'
  assert.equal((await app.inject({method:'POST',url:clientPath,payload:{client_id:'fixture-client',client_secret:'fixture-secret'}})).statusCode,401)
  expectedClient='fixture-client.apps.googleusercontent.com'
  expectedSecret='fixture-profile-secret'
  const credentials={client_id:expectedClient,client_secret:expectedSecret}
  const saved=await post(clientPath,credentials)
  assert.equal(saved.statusCode,200,saved.body)
  assert.equal(saved.json().data.client_id,expectedClient)
  assert(!saved.body.includes(expectedSecret))
  assert.equal((await driveStatus()).connected,false)
  const {rows:[owner]}=await pool.query<{id:string}>('select id from nexus.users where telegram_id=$1',[ownerId])
  const holder=await pool.connect()
  try{
    await holder.query('begin')
    await holder.query("select pg_advisory_xact_lock(hashtextextended('drive-client:' || $1,0))",[owner.id])
    const blocked=await post(clientPath,credentials)
    assert.equal(blocked.statusCode,503,blocked.body)
    assert.equal(blocked.json().error.code,'DRIVE_PROFILE_BUSY')
  }finally{
    await holder.query('rollback')
    holder.release()
  }
  const callbackFor=(authUrl:string)=>`/api/v1/integrations/google-drive/callback?code=fixture&state=${new URL(authUrl).searchParams.get('state')}`
  assert.equal((await app.inject(callbackFor(stale))).json().error.code,'DRIVE_CLIENT_CHANGED')
  const newAuthorization=new URL((await post('/api/v1/integrations/google-drive/authorize')).json().data.authorization_url)
  assert.equal(newAuthorization.searchParams.get('client_id'),expectedClient)
  challenge=newAuthorization.searchParams.get('code_challenge')
  assert.equal((await app.inject(callbackFor(newAuthorization.href))).statusCode,200)
  assert.equal((await post(clientPath,credentials)).json().data.connected,true)
  assert.equal((await driveStatus()).connected,true)
  const project = (await post('/api/v1/projects', { name: 'Drive Project' })).json().data.id
  const channel = (await post(`/api/v1/projects/${project}/channels`, { name: 'Drive Channel' })).json().data.id
  const query = new URLSearchParams({
    project_id: project, channel_id: channel, category: 'REPORTS', name: 'report.txt', mime_type: 'text/plain',
  })
  const upload = (payload: string) => app.inject({
    method: 'POST', url: `/api/v1/media/upload?${query}`,
    headers: { ...auth, 'idempotency-key': 'same-upload', 'content-type': 'application/octet-stream' },
    payload: Buffer.from(payload),
  })
  assert.equal((await upload('Fixture report')).json().error.code, 'DRIVE_CHECKSUM_MISMATCH')
  const retry = await upload('Fixture report')
  assert.equal(retry.statusCode, 201, retry.body)
  assert.equal(chunkWrites, 1)
  const record = retry.json().data
  assert.equal((await upload('different report')).statusCode, 409)
  const lookup = await app.inject({ url: `/api/v1/media/${record.id}`, headers: auth })
  assert.equal(lookup.statusCode, 200, lookup.body)
  assert.equal(lookup.json().data.drive_id, record.drive_id)
  assert.equal((await app.inject(`/api/v1/media/${record.id}`)).statusCode, 401)
})
