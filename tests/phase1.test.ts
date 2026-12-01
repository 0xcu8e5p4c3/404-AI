import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import test from 'node:test'
import { buildApp } from '../apps/backend-api/src/app.js'
import { verifyTelegram } from '../apps/backend-api/src/auth.js'
import { createPool, transaction } from '../apps/backend-api/src/database.js'

const botToken = 'fixture:local-telegram-token'
const clock = Math.floor(Date.now() / 1000)

function initData(id: number, time = clock) {
  const data = new URLSearchParams({
    user: JSON.stringify({ id }), query_id: randomUUID(), auth_date: String(time),
  })
  data.sort()
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest()
  data.set('hash', createHmac('sha256', secret).update(
    Array.from(data, ([key, value]) => `${key}=${value}`).join('\n'),
  ).digest('hex'))
  return data.toString()
}

test('Telegram: signature, freshness, duplicates and data tampering', () => {
  const valid = initData(12345)
  assert.equal(verifyTelegram(valid, botToken, clock).telegramId, '12345')
  assert.throws(() => verifyTelegram(valid, 'otherToken', clock))
  assert.throws(() => verifyTelegram(valid.replace('12345', '54321'), botToken, clock))
  assert.throws(() => verifyTelegram(valid + '&auth_date=' + clock, botToken, clock))
  assert.throws(() => verifyTelegram(initData(12345, clock - 301), botToken, clock))
  assert.throws(() => verifyTelegram(initData(12345, clock + 31), botToken, clock))
})

const dbUrl = process.env.TEST_DATABASE_URL
test('PostgreSQL: HTTP lifecycle, RLS, concurrent retry and restart persistence', {
  skip: dbUrl ? false : 'Set TEST_DATABASE_URL to a migrated disposable database with the restricted API role.',
}, async t => {
  const ownerId = String(Date.now())
  const alternateId = String(Date.now() + 100_000)
  let pool = createPool(dbUrl!)
  let app = buildApp(pool, { botToken, ownerId })
  const other = buildApp(pool, { botToken, ownerId: alternateId })
  t.after(async () => {
    await other.close()
    await app.close()
    await pool.end()
  })
  const init = initData(Number(ownerId))
  const login = await app.inject({ method: 'POST', url: '/api/v1/auth/telegram', payload: { init_data: init } })
  assert.equal(login.statusCode, 200, login.body)
  const token = login.json().data.access_token
  const actorQuery = await pool.query('select id from nexus.users where telegram_id=$1', [ownerId])
  const actor = actorQuery.rows[0].id
  assert.equal((await app.inject({ method: 'POST', url: '/api/v1/auth/telegram', payload: { init_data: init } })).statusCode, 409)
  const otherInit = initData(Number(alternateId))
  assert.equal((await app.inject({ method: 'POST', url: '/api/v1/auth/telegram', payload: { init_data: otherInit } })).statusCode, 403)
  const otherLogin = await other.inject({ method: 'POST', url: '/api/v1/auth/telegram', payload: { init_data: otherInit } })
  assert.equal(otherLogin.statusCode, 200)
  const bearer = { authorization: `Bearer ${token}` }
  const send = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object, key = randomUUID() as string) =>
    app.inject({ method, url, payload, headers: { ...bearer, 'idempotency-key': key } })

  assert.equal((await app.inject('/readyz')).statusCode, 200)
  assert.equal((await app.inject('/api/v1/projects')).statusCode, 401)
  const requests = await Promise.all([
    send('POST', '/api/v1/projects', { name: 'Studio Uji' }, 'replay'),
    send('POST', '/api/v1/projects', { name: 'Studio Uji' }, 'replay'),
  ])
  assert.equal(requests[0].statusCode, 201, requests[0].body)
  assert.equal(requests[1].statusCode, 201, requests[1].body)
  const project = requests[0].json().data.id
  assert.equal(requests[1].json().data.id, project)
  assert.equal((await send('POST', '/api/v1/projects', { name: 'Changed' }, 'replay')).statusCode, 409)
  assert.equal((await send('PATCH', `/api/v1/projects/${project}`, { name: 'Studio Indonesia' })).statusCode, 200)
  const channel = await send('POST', `/api/v1/projects/${project}/channels`, { name: 'Shorts' })
  assert.equal(channel.statusCode, 201, channel.body)
  assert.equal(channel.json().data.timezone, 'Asia/Jakarta')
  const project2 = (await send('POST', '/api/v1/projects', { name: 'Studio Kedua' })).json().data.id
  const firstPage = (await send('GET', '/api/v1/projects?limit=1')).json().data
  assert.equal(firstPage.items.length, 1)
  assert(firstPage.next_cursor)
  const secondPage = (await send('GET', '/api/v1/projects?limit=1&cursor=' + firstPage.next_cursor)).json().data
  assert.equal(secondPage.items.length, 1)
  assert.notEqual(firstPage.items[0].id, secondPage.items[0].id)
  const cross = await send('POST', '/api/v1/tasks', {
    project_id: project2, title: 'Invalid', channel_id: channel.json().data.id,
  })
  assert.equal(cross.statusCode, 400, cross.body)
  const created = await send('POST', '/api/v1/tasks', {
    project_id: project, title: 'Siapkan brief', channel_id: channel.json().data.id, priority: 50,
  })
  assert.equal(created.statusCode, 201, created.body)
  const task = created.json().data.id
  const path = `/api/v1/tasks/${task}`
  assert.equal((await other.inject({ url: path, headers: {
    authorization: `Bearer ${otherLogin.json().data.access_token}`,
  } })).statusCode, 404)
  assert.equal((await pool.query('select id from nexus.tasks where id=$1', [task])).rowCount, 0)
  assert.equal((await send('POST', path + '/retry', { version: 1 })).statusCode, 409)
  await transaction(pool, client => client.query(
    "update nexus.tasks set status='failed' where id=$1", [task]), actor)
  assert.equal((await send('POST', path + '/retry', { version: 1 })).json().data.status, 'queued')
  assert.equal((await send('POST', path + '/cancel', { version: 1 })).statusCode, 409)
  assert.equal((await send('POST', path + '/cancel', { version: 2 })).json().data.status, 'cancelled')
  await app.close()
  await pool.end()
  pool = createPool(dbUrl!)
  app = buildApp(pool, { botToken, ownerId })
  const persisted = await send('GET', path)
  assert.equal(persisted.statusCode, 200, persisted.body)
  assert.equal(persisted.json().data.events.items.length, 3)
  assert.equal(persisted.json().data.status, 'cancelled')
  assert.equal((await send('POST', `/api/v1/projects/${project}/archive`, {})).statusCode, 200)
  assert.equal((await send('POST', '/api/v1/tasks', { project_id: project, title: 'Archived' })).statusCode, 409)
})
