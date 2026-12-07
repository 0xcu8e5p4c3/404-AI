import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import test from 'node:test'
import { buildApp } from '../apps/backend-api/src/app.js'
import { createPool } from '../apps/backend-api/src/database.js'
import { maskSecret, redactSecrets, validateUpload } from '../apps/backend-api/src/security.js'
import { verifyTelegram } from '../apps/backend-api/src/auth.js'
import { ApiError } from '../apps/backend-api/src/database.js'
import { evaluateQcGate } from '../packages/agents/src/track-b-deliverables.js'

test('Majelis AI Phase 7: /office/ boleh di-frame Telegram Web, /healthz tetap DENY', async t => {
  // Server Fastify asli (bukan unit fungsi) agar hook onSend
  // registerSecurityHeaders benar-benar teruji. Pool dummy: tidak ada
  // query DB untuk /healthz dan /office/, jadi koneksi tak pernah dibuka.
  const pool = createPool('postgresql://127.0.0.1:1/dummy')
  const app = buildApp(pool, { botToken: 'fixture:frame-test-token', ownerId: '12345' })
  t.after(async () => {
    await app.close()
    await pool.end()
  })

  const office = await app.inject('/office/')
  assert.equal(office.statusCode, 200, office.body.slice(0, 200))
  // Telegram Web/Desktop memuat Mini App di iframe: X-Frame-Options
  // DENY di sini akan memblokirnya. Header itu tidak boleh ada.
  assert.equal(office.headers['x-frame-options'], undefined)
  const officeCsp = String(office.headers['content-security-policy'] ?? '')
  assert.match(officeCsp, /frame-ancestors[^;]*web\.telegram\.org/)
  assert.match(officeCsp, /frame-ancestors[^;]*webk\.telegram\.org/)
  assert.match(officeCsp, /frame-ancestors[^;]*weba\.telegram\.org/)
  assert.doesNotMatch(officeCsp, /frame-ancestors 'none'/)

  // Aset /office/ juga tidak boleh DENY.
  const assets = readdirSync('dist/office/assets').filter(name => name.endsWith('.css'))
  assert.ok(assets.length > 0, 'dist/office/assets harus ada (jalankan npm run build dulu)')
  const asset = await app.inject(`/office/assets/${assets[0]}`)
  assert.equal(asset.statusCode, 200)
  assert.equal(asset.headers['x-frame-options'], undefined)
  assert.match(String(asset.headers['content-security-policy'] ?? ''), /frame-ancestors[^;]*web\.telegram\.org/)

  // Route lain (API/health) tetap keras: DENY + frame-ancestors 'none'.
  const health = await app.inject('/healthz')
  assert.equal(health.statusCode, 200)
  assert.equal(health.headers['x-frame-options'], 'DENY')
  assert.match(String(health.headers['content-security-policy'] ?? ''), /frame-ancestors 'none'/)
  const missing = await app.inject('/api/v1/tidak-ada')
  assert.equal(missing.statusCode, 404)
  assert.equal(missing.headers['x-frame-options'], 'DENY')
})

test('Majelis AI Phase 7: maskSecret tidak pernah membocorkan key utuh', () => {
  assert.equal(maskSecret('sk-ant-abcdefghijklmnopqrstuvwxyz'), '************wxyz')
  assert.equal(maskSecret('abc'), '****')
  assert.equal(maskSecret(''), '')
  assert.equal(maskSecret(undefined), '')
})

test('Majelis AI Phase 7: redactSecrets menyembunyikan semua field secret di log', () => {
  const redacted = redactSecrets({
    provider: 'muse',
    api_key: 'MUSE-RAHASIA',
    nested: { access_token: 'muse-RAHASIA', model: 'muse-spark-1.3' },
    safe: 'visible',
  }) as Record<string, unknown>
  assert.equal(redacted.api_key, '[REDACTED]')
  assert.equal((redacted.nested as Record<string, unknown>).access_token, '[REDACTED]')
  assert.equal((redacted.nested as Record<string, unknown>).model, 'muse-spark-1.3')
  assert.equal(redacted.safe, 'visible')
})

test('Majelis AI Phase 7: validateUpload menolak path traversal, MIME salah, dan file raksasa', () => {
  assert.equal(validateUpload({ kind: 'video', fileName: '../video.mp4', mimeType: 'video/mp4', sizeBytes: 100 }).ok, false)
  assert.equal(validateUpload({ kind: 'video', fileName: 'video.mp4', mimeType: 'video/avi', sizeBytes: 100 }).ok, false)
  assert.equal(validateUpload({ kind: 'video', fileName: 'video.mp4', mimeType: 'video/mp4', sizeBytes: 300 * 1024 * 1024 }).ok, false)
  assert.equal(validateUpload({ kind: 'video', fileName: 'video.mp4', mimeType: 'video/mp4', sizeBytes: 0 }).ok, false)
  assert.equal(validateUpload({ kind: 'video', fileName: 'video.mp4', mimeType: 'video/mp4', sizeBytes: 1024 }).ok, true)
  assert.equal(validateUpload({ kind: 'image', fileName: 'thumb.png', mimeType: 'image/png', sizeBytes: 1024 }).ok, true)
  assert.equal(validateUpload({ kind: 'text', fileName: 'metadata.json', mimeType: 'application/json', sizeBytes: 1024 }).ok, true)
})

test('Majelis AI Phase 7: verifyTelegram menolak initData palsu / kedaluwarsa', () => {
  // Bot token fixture — BUKAN token asli.
  const botToken = 'fixture:local-telegram-token'
  // ApiError menyimpan kode di properti `code`, bukan di `message`
  // (message berbahasa Indonesia) — jadi assert terhadap regex
  // /INVALID_TELEGRAM_DATA/ pada message selalu gagal. Periksa code.
  const isInvalidTelegramData = (error: unknown) =>
    error instanceof ApiError && error.code === 'INVALID_TELEGRAM_DATA' && error.status === 401
  assert.throws(() => verifyTelegram('user=%7B%22id%22%3A12345%7D&auth_date=1&hash=00', botToken), isInvalidTelegramData)
  assert.throws(() => verifyTelegram('', botToken), isInvalidTelegramData)
})

test('Majelis AI Phase 7: QC gate Phase 5 tetap menjadi penahan terakhir sebelum delivery', () => {
  const gate = evaluateQcGate({
    decision: 'REVISI',
    checks: {
      script_match: true, audio_quality: true, subtitle_sync: true, visual_quality: true,
      duration_valid: true, metadata_valid: true, claims_compliant: false,
    },
    reasons: ['Klaim tidak patuh.'],
    evidence: ['Caption menyebut klaim tanpa bukti.'],
  })
  assert.equal(gate.allowed, false)
})
