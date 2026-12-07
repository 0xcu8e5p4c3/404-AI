import assert from 'node:assert/strict'
import test from 'node:test'
import { maskSecret, redactSecrets, validateUpload } from '../apps/backend-api/src/security.js'
import { verifyTelegram } from '../apps/backend-api/src/auth.js'
import { ApiError } from '../apps/backend-api/src/database.js'
import { evaluateQcGate } from '../packages/agents/src/track-b-deliverables.js'

test('Majelis AI Phase 7: maskSecret tidak pernah membocorkan key utuh', () => {
  assert.equal(maskSecret('sk-ant-abcdefghijklmnopqrstuvwxyz'), '************wxyz')
  assert.equal(maskSecret('abc'), '****')
  assert.equal(maskSecret(''), '')
  assert.equal(maskSecret(undefined), '')
})

test('Majelis AI Phase 7: redactSecrets menyembunyikan semua field secret di log', () => {
  const redacted = redactSecrets({
    provider: 'gemini',
    api_key: 'AIzaSy-RAHASIA',
    nested: { access_token: 'ya29.RAHASIA', model: 'gemini-2.5-flash' },
    safe: 'visible',
  }) as Record<string, unknown>
  assert.equal(redacted.api_key, '[REDACTED]')
  assert.equal((redacted.nested as Record<string, unknown>).access_token, '[REDACTED]')
  assert.equal((redacted.nested as Record<string, unknown>).model, 'gemini-2.5-flash')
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
