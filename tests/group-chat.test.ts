import assert from 'node:assert/strict'
import test from 'node:test'
import {
  groupChatInput,
  parseGroupMentions,
  resolveGroupTargets,
} from '../apps/backend-api/src/group-chat-routes.js'
import { buildApp } from '../apps/backend-api/src/app.js'

const workers = [
  { id: 'w1', name: 'Budi' },
  { id: 'w2', name: 'Kapten Konten' },
  { id: 'w3', name: 'Budiman' },
  { id: 'w4', name: 'Sari' },
]

test('Mention grup: tanpa mention semua pekerja aktif membalas', () => {
  assert.deepEqual(parseGroupMentions('Halo semua, laporan hari ini bagaimana?', workers), [])
  assert.deepEqual(
    resolveGroupTargets('Halo semua, laporan hari ini bagaimana?', workers).map(w => w.id),
    ['w1', 'w2', 'w3', 'w4'],
  )
})

test('Mention grup: @satu nama hanya pekerja itu yang membalas', () => {
  assert.deepEqual(parseGroupMentions('@Sari tolong cek stok ya', workers).map(w => w.id), ['w4'])
  assert.deepEqual(resolveGroupTargets('@Sari tolong cek stok ya', workers).map(w => w.id), ['w4'])
})

test('Mention grup: nama berspasi dan nama terpanjang didahulukan', () => {
  assert.deepEqual(
    parseGroupMentions('@Kapten Konten buat caption, @Budiman cek harga', workers).map(w => w.id),
    ['w2', 'w3'],
  )
  // @Budi mengenai Budi saja, bukan Budiman.
  assert.deepEqual(parseGroupMentions('@Budi hadir?', workers).map(w => w.id), ['w1'])
})

test('Mention grup: case-insensitive, duplikat dan nama tak dikenal diabaikan', () => {
  assert.deepEqual(parseGroupMentions('@sari @SARI @OrangAsing halo', workers).map(w => w.id), ['w4'])
  // Mention tidak dikenal saja = tidak ada mention valid, semua membalas.
  assert.deepEqual(
    resolveGroupTargets('@OrangAsing halo', workers).map(w => w.id),
    ['w1', 'w2', 'w3', 'w4'],
  )
})

test('Input grup: text wajib dan dibatasi panjangnya', () => {
  assert.equal(groupChatInput.parse({ text: '  halo grup  ' }).text, 'halo grup')
  assert.throws(() => groupChatInput.parse({ text: '   ' }))
  assert.throws(() => groupChatInput.parse({}))
  assert.throws(() => groupChatInput.parse({ text: 'a'.repeat(5001) }))
})

// Smoke test tanpa database asli: tanpa token, endpoint grup harus menolak
// 401 sebelum menyentuh database (getActor memeriksa header dulu).
test('Endpoint grup chat tanpa token ditolak 401, text kosong 400', async () => {
  const dummyPool = {
    query: async () => {
      throw new Error('database tidak boleh disentuh pada test ini')
    },
  }
  const app = buildApp(dummyPool as never, {
    botToken: 'test-token',
    ownerId: '1',
    profileKey: 'a'.repeat(64),
  })
  try {
    const projectId = '22222222-2222-4222-8222-222222222222'

    const list = await app.inject({
      method: 'GET',
      url: `/api/v1/projects/${projectId}/group-chat/messages`,
    })
    assert.equal(list.statusCode, 401)

    const send = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/group-chat/messages`,
      headers: { 'idempotency-key': 'test-group-1' },
      payload: { text: 'Halo grup' },
    })
    assert.equal(send.statusCode, 401)

    const empty = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/group-chat/messages`,
      headers: { 'idempotency-key': 'test-group-2' },
      payload: { text: '   ' },
    })
    assert.equal(empty.statusCode, 400)
  } finally {
    await app.close()
  }
})
