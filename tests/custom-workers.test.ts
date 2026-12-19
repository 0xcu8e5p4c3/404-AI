import assert from 'node:assert/strict'
import test from 'node:test'
import {
  MAX_WORKERS,
  pickDeskSlot,
  workerCreateInput,
  workerPatchInput,
} from '../apps/backend-api/src/workers-routes.js'
import { decryptSecret, encryptSecret, workerKeyAad } from '../apps/backend-api/src/profile-secrets.js'
import { buildApp } from '../apps/backend-api/src/app.js'

test('Add pekerja: nama, deskripsi, dan API key wajib dengan batas panjang', () => {
  const valid = workerCreateInput.parse({
    name: '  Kapten Konten  ',
    description: 'Mengurus laporan penjualan',
    api_key: 'fixture-key-123',
  })
  assert.equal(valid.name, 'Kapten Konten')

  assert.throws(() => workerCreateInput.parse({ description: 'x', api_key: 'fixture-key-123' }))
  assert.throws(() => workerCreateInput.parse({ name: 'x', api_key: 'fixture-key-123' }))
  assert.throws(() => workerCreateInput.parse({ name: 'x', description: 'y' }))
  assert.throws(() =>
    workerCreateInput.parse({ name: 'a'.repeat(61), description: 'y', api_key: 'fixture-key-123' }),
  )
  assert.throws(() =>
    workerCreateInput.parse({ name: 'x', description: 'b'.repeat(201), api_key: 'fixture-key-123' }),
  )
  assert.throws(() => workerCreateInput.parse({ name: 'x', description: 'y', api_key: 'pendek' }))
  assert.throws(() =>
    workerCreateInput.parse({ name: 'x', description: 'y', api_key: 'k'.repeat(501) }),
  )
  // Tidak ada persona yang bisa diatur dari Mini App.
  assert.throws(() =>
    workerCreateInput.parse({
      name: 'x',
      description: 'y',
      api_key: 'fixture-key-123',
      persona: 'Anda adalah...',
    }),
  )
})

test('Edit pekerja: minimal satu perubahan, batas sama seperti add', () => {
  assert.deepEqual(workerPatchInput.parse({ name: 'Nama Baru' }), { name: 'Nama Baru' })
  assert.throws(() => workerPatchInput.parse({}))
  assert.throws(() => workerPatchInput.parse({ api_key: 'pendek' }))
})

test('Slot meja: bebas terendah 1..15, penuh setelah 15 pekerja', () => {
  assert.equal(MAX_WORKERS, 15)
  assert.equal(pickDeskSlot([]), 1)
  assert.equal(pickDeskSlot([1, 2, 4]), 3)
  assert.equal(pickDeskSlot([2, 3]), 1)
  assert.equal(pickDeskSlot(Array.from({ length: 15 }, (_, i) => i + 1)), null)
  assert.equal(pickDeskSlot(Array.from({ length: 14 }, (_, i) => i + 1)), 15)
})

test('API key pekerja terenkripsi AES-256-GCM terikat ke pekerja itu', () => {
  const keyHex = 'a'.repeat(64)
  const actor = '11111111-1111-4111-8111-111111111111'
  const workerId = '22222222-2222-4222-8222-222222222222'
  const ciphertext = encryptSecret('fixture-key-123', keyHex, workerKeyAad(actor, workerId))
  assert.notEqual(ciphertext, 'fixture-key-123')
  assert.equal(decryptSecret(ciphertext, keyHex, workerKeyAad(actor, workerId)), 'fixture-key-123')
  // Ciphertext pekerja lain tidak bisa dibuka dengan AAD pekerja ini.
  assert.throws(() =>
    decryptSecret(ciphertext, keyHex, workerKeyAad(actor, '33333333-3333-4333-8333-333333333333')),
  )
})

// Smoke test tanpa database asli: tanpa token, endpoint pekerja harus
// menolak 401 sebelum menyentuh database (getActor memeriksa header dulu).
test('Endpoint pekerja tanpa token ditolak 401, input tidak valid 400', async () => {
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
    const workerId = '11111111-1111-4111-8111-111111111111'

    const create = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/workers`,
      headers: { 'idempotency-key': 'test-worker-1' },
      payload: { name: 'Kapten', description: 'Deskripsi', api_key: 'fixture-key-123' },
    })
    assert.equal(create.statusCode, 401)

    const patch = await app.inject({
      method: 'PATCH',
      url: `/api/v1/workers/${workerId}`,
      headers: { 'idempotency-key': 'test-worker-2' },
      payload: { name: 'Nama Baru' },
    })
    assert.equal(patch.statusCode, 401)

    const remove = await app.inject({
      method: 'DELETE',
      url: `/api/v1/workers/${workerId}`,
      headers: { 'idempotency-key': 'test-worker-3' },
    })
    assert.equal(remove.statusCode, 401)

    const invalid = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/workers`,
      headers: { 'idempotency-key': 'test-worker-4' },
      payload: { name: 'Kapten', description: 'Deskripsi' },
    })
    assert.equal(invalid.statusCode, 400)
  } finally {
    await app.close()
  }
})
