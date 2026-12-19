import assert from 'node:assert/strict'
import test from 'node:test'
import {
  MAX_WORKERS,
  pickDeskSlot,
  workerCreateInput,
  workerPatchInput,
  workerView,
} from '../apps/backend-api/src/workers-routes.js'
import { decryptSecret, encryptSecret, workerKeyAad } from '../apps/backend-api/src/profile-secrets.js'
import { buildApp } from '../apps/backend-api/src/app.js'

const validWorker = {
  name: 'Kapten Konten',
  description: 'Mengurus laporan penjualan',
  base_url: 'https://your-muse2api-domain.com',
  api_key: 'fixture-key-123',
  model: 'your-model-name',
}

test('Add pekerja: nama, deskripsi, Base URL, API key, dan Model wajib dengan batas panjang', () => {
  const valid = workerCreateInput.parse({
    ...validWorker,
    name: '  Kapten Konten  ',
    base_url: '  https://your-muse2api-domain.com/v1  ',
    model: '  your-model-name  ',
  })
  assert.equal(valid.name, 'Kapten Konten')
  // Base URL/Model disimpan setelah trim, apa adanya (normalisasi /v1
  // dilakukan AI worker saat pemanggilan, tepat satu kali).
  assert.equal(valid.base_url, 'https://your-muse2api-domain.com/v1')
  assert.equal(valid.model, 'your-model-name')

  for (const field of ['name', 'description', 'base_url', 'api_key', 'model'] as const) {
    const missing: Record<string, string> = { ...validWorker }
    delete missing[field]
    assert.throws(() => workerCreateInput.parse(missing), `tanpa ${field}`)
  }
  assert.throws(() => workerCreateInput.parse({ ...validWorker, name: 'a'.repeat(61) }))
  assert.throws(() => workerCreateInput.parse({ ...validWorker, description: 'b'.repeat(201) }))
  assert.throws(() => workerCreateInput.parse({ ...validWorker, api_key: 'pendek' }))
  assert.throws(() => workerCreateInput.parse({ ...validWorker, api_key: 'k'.repeat(501) }))
  assert.throws(() => workerCreateInput.parse({ ...validWorker, model: '' }))
  assert.throws(() => workerCreateInput.parse({ ...validWorker, model: 'm'.repeat(201) }))
  // Tidak ada persona yang bisa diatur dari Mini App.
  assert.throws(() => workerCreateInput.parse({ ...validWorker, persona: 'Anda adalah...' }))
})

test('Base URL pekerja: hanya URL http/https valid tanpa credential di URL', () => {
  for (const base_url of [
    'https://your-muse2api-domain.com',
    'https://your-muse2api-domain.com/v1',
    'http://localhost:8080',
  ]) {
    assert.equal(workerCreateInput.parse({ ...validWorker, base_url }).base_url, base_url)
  }
  for (const base_url of [
    '',
    'bukan-url',
    'your-muse2api-domain.com',
    'ftp://your-muse2api-domain.com',
    'https://user:pass@your-muse2api-domain.com',
    `https://your-muse2api-domain.com/${'a'.repeat(500)}`,
  ]) {
    assert.throws(() => workerCreateInput.parse({ ...validWorker, base_url }), base_url)
  }
})

test('Edit pekerja: minimal satu perubahan, Base URL/Model bisa dilengkapi pekerja lama', () => {
  assert.deepEqual(workerPatchInput.parse({ name: 'Nama Baru' }), { name: 'Nama Baru' })
  // Pekerja lama tanpa Base URL/Model melengkapinya lewat Edit.
  assert.deepEqual(
    workerPatchInput.parse({ base_url: 'https://your-muse2api-domain.com', model: 'your-model-name' }),
    { base_url: 'https://your-muse2api-domain.com', model: 'your-model-name' },
  )
  assert.throws(() => workerPatchInput.parse({}))
  assert.throws(() => workerPatchInput.parse({ api_key: 'pendek' }))
  assert.throws(() => workerPatchInput.parse({ base_url: 'bukan-url' }))
  assert.throws(() => workerPatchInput.parse({ base_url: 'https://user:pass@domain.example' }))
  assert.throws(() => workerPatchInput.parse({ model: '' }))
  assert.throws(() => workerPatchInput.parse({ model: 'm'.repeat(201) }))
})

test('Tampilan pekerja: Base URL/Model dikembalikan, API key tidak pernah', () => {
  const view = workerView({
    id: '22222222-2222-4222-8222-222222222222',
    slug: 'worker-22222222',
    name: 'Kapten Konten',
    role: 'Mengurus laporan penjualan',
    desk_slot: 1,
    has_api_key: true,
    base_url: 'https://your-muse2api-domain.com',
    model: 'your-model-name',
    enabled: true,
  })
  assert.equal(view.base_url, 'https://your-muse2api-domain.com')
  assert.equal(view.model, 'your-model-name')
  assert.equal(view.has_api_key, true)
  assert.equal('api_key' in view, false)
  assert.equal('api_key_ciphertext' in view, false)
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
      payload: { ...validWorker },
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

    const invalidBaseUrl = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/workers`,
      headers: { 'idempotency-key': 'test-worker-5' },
      payload: { ...validWorker, base_url: 'bukan-url' },
    })
    assert.equal(invalidBaseUrl.statusCode, 400)
  } finally {
    await app.close()
  }
})
