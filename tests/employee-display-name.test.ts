import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeDisplayField } from '../apps/backend-api/src/employee-routes.js'
import { buildApp } from '../apps/backend-api/src/app.js'

test('normalizeDisplayField: trim, kosong jadi null (reset ke bawaan)', () => {
  assert.equal(normalizeDisplayField(null, 60), null)
  assert.equal(normalizeDisplayField('', 60), null)
  assert.equal(normalizeDisplayField('   ', 60), null)
  assert.equal(normalizeDisplayField('  Kapten Konten  ', 60), 'Kapten Konten')
  assert.equal(normalizeDisplayField('Rangga', 60), 'Rangga')
})

test('normalizeDisplayField: batas panjang nama 60 dan deskripsi 200', () => {
  assert.equal(normalizeDisplayField('a'.repeat(60), 60), 'a'.repeat(60))
  assert.equal(normalizeDisplayField('b'.repeat(200), 200), 'b'.repeat(200))
  assert.throws(
    () => normalizeDisplayField('a'.repeat(61), 60),
    (error: unknown) => {
      const failure = error as { status?: number; code?: string }
      return failure.status === 400 && failure.code === 'DISPLAY_TOO_LONG'
    },
  )
  assert.throws(() => normalizeDisplayField('b'.repeat(201), 200))
})

// Smoke test tanpa database asli: tanpa token, endpoint rename harus menolak
// 401 sebelum menyentuh database (getActor memeriksa header lebih dulu).
test('PATCH /api/v1/employees/:id/display tanpa token ditolak 401', async () => {
  const dummyPool = {
    query: async () => {
      throw new Error('database tidak boleh disentuh pada test ini')
    },
  }
  const app = buildApp(dummyPool as never, { botToken: 'test-token', ownerId: '1' })
  try {
    const employeeId = '11111111-1111-4111-8111-111111111111'
    const projectId = '22222222-2222-4222-8222-222222222222'
    const unauthorized = await app.inject({
      method: 'PATCH',
      url: `/api/v1/employees/${employeeId}/display`,
      headers: { 'idempotency-key': 'test-display-1' },
      payload: { project_id: projectId, display_name: 'Nama Baru', display_description: null },
    })
    assert.equal(unauthorized.statusCode, 401)

    const invalid = await app.inject({
      method: 'PATCH',
      url: `/api/v1/employees/${employeeId}/display`,
      headers: { 'idempotency-key': 'test-display-2' },
      payload: { project_id: projectId, display_name: 'a'.repeat(61), display_description: null },
    })
    assert.equal(invalid.statusCode, 400)
  } finally {
    await app.close()
  }
})
