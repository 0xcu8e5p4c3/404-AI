import assert from 'node:assert/strict'
import test from 'node:test'
import {
  backoffSeconds,
  cronMatches,
  DB_TO_API_STATUS,
  MAX_ORCHESTRATION_ATTEMPTS,
  nextRunAfter,
} from '../apps/backend-api/src/majelis-automation.js'

test('Majelis AI Phase 6: status job API memakai UPPERCASE sesuai rencana §6', () => {
  assert.equal(DB_TO_API_STATUS.queued, 'QUEUED')
  assert.equal(DB_TO_API_STATUS.running, 'RUNNING')
  assert.equal(DB_TO_API_STATUS.paused, 'PAUSED')
  assert.equal(DB_TO_API_STATUS.retrying, 'RETRYING')
  assert.equal(DB_TO_API_STATUS.review_required, 'REVIEW_REQUIRED')
  assert.equal(DB_TO_API_STATUS.completed, 'COMPLETED')
  assert.equal(DB_TO_API_STATUS.failed, 'FAILED')
  assert.equal(DB_TO_API_STATUS.cancelled, 'CANCELLED')
})

test('Majelis AI Phase 6: backoff eksponensial 10 * 2^attempt, max 3 attempt', () => {
  assert.equal(backoffSeconds(0), 10)
  assert.equal(backoffSeconds(1), 20)
  assert.equal(backoffSeconds(2), 40)
  assert.equal(MAX_ORCHESTRATION_ATTEMPTS, 3)
})

test('Majelis AI Phase 6: cron harian 07.00 WIB cocok pada waktunya, tidak pada jam lain', () => {
  // 2026-12-07 07:00 WIB = 2026-12-07 00:00 UTC.
  const onTime = new Date('2026-12-07T00:00:00Z')
  const offTime = new Date('2026-12-07T01:00:00Z')
  assert.equal(cronMatches('0 7 * * *', onTime, 'Asia/Jakarta'), true)
  assert.equal(cronMatches('0 7 * * *', offTime, 'Asia/Jakarta'), false)
})

test('Majelis AI Phase 6: cron mingguan Jumat 17.00 WIB (pola n8n WF-003)', () => {
  // 2026-12-11 adalah Jumat. 17.00 WIB = 10.00 UTC.
  const friday = new Date('2026-12-11T10:00:00Z')
  const thursday = new Date('2026-12-10T10:00:00Z')
  assert.equal(cronMatches('0 17 * * 5', friday, 'Asia/Jakarta'), true)
  assert.equal(cronMatches('0 17 * * 5', thursday, 'Asia/Jakarta'), false)
})

test('Majelis AI Phase 6: cron dengan langkah dan daftar', () => {
  const t = new Date('2026-12-07T00:30:00Z') // 07.30 WIB
  assert.equal(cronMatches('*/30 * * * *', t, 'Asia/Jakarta'), true)
  assert.equal(cronMatches('0,30 * * * *', t, 'Asia/Jakarta'), true)
  assert.equal(cronMatches('15 * * * *', t, 'Asia/Jakarta'), false)
})

test('Majelis AI Phase 6: cron tidak valid ditolak', () => {
  assert.throws(() => cronMatches('0 7 * *', new Date(), 'Asia/Jakarta'), /CRON_INVALID/)
  assert.throws(() => cronMatches('0 7 * * *', new Date(), 'Zona/Waktu-Tidak-Ada'), /Invalid time zone/i)
})

test('Majelis AI Phase 6: nextRunAfter menghitung jadwal berikutnya', () => {
  const from = new Date('2026-12-07T00:00:00Z') // Senin 07.00 WIB
  const next = nextRunAfter('0 7 * * *', 'Asia/Jakarta', from)
  assert.ok(next)
  // Jadwal harian 07.00 WIB berikutnya = Selasa 07.00 WIB = 2026-12-08 00.00 UTC.
  assert.equal(next?.toISOString(), '2026-12-08T00:00:00.000Z')
  const weekly = nextRunAfter('0 17 * * 5', 'Asia/Jakarta', from)
  assert.ok(weekly)
  assert.equal(weekly?.toISOString(), '2026-12-11T10:00:00.000Z')
})
