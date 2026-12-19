import assert from 'node:assert/strict'
import test from 'node:test'
import {
  embeddedAiWorkerEnabled,
  resolveWorkerProvider,
  startAiWorkerLoop,
} from '../workers/ai-worker/runtime.js'

// Regresi yang diperbaiki: deployment satu web service (render.yaml)
// hanya menjalankan backend API, proses AI worker tidak pernah jalan,
// employee_runs antre selamanya, dan request tidak pernah sampai ke
// Muse2API. Loop AI worker sekarang tertanam di proses backend.

test('AI worker tertanam aktif secara default, mati hanya bila dimatikan eksplisit', () => {
  assert.equal(embeddedAiWorkerEnabled({}), true)
  assert.equal(embeddedAiWorkerEnabled({ AI_WORKER_EMBEDDED: '' }), true)
  assert.equal(embeddedAiWorkerEnabled({ AI_WORKER_EMBEDDED: 'true' }), true)
  assert.equal(embeddedAiWorkerEnabled({ AI_WORKER_EMBEDDED: 'false' }), false)
  assert.equal(embeddedAiWorkerEnabled({ AI_WORKER_EMBEDDED: ' FALSE ' }), false)
  assert.equal(embeddedAiWorkerEnabled({ AI_WORKER_EMBEDDED: '0' }), false)
  assert.equal(embeddedAiWorkerEnabled({ AI_WORKER_EMBEDDED: 'off' }), false)
})

test('Loop AI worker tertanam memproses run antre lalu berhenti rapi', async () => {
  const logs: string[] = []
  let processed = 0
  const worker = startAiWorkerLoop({
    // Pool tidak disentuh: resolveActor/processOne di-inject untuk test.
    pool: {} as never,
    ownerTelegramId: '123',
    profileEncryptionKey: 'a'.repeat(64),
    budget: { daily: 10, monthly: 100 },
    pollMs: 1,
    log: message => logs.push(message),
    errorLog: message => logs.push(message),
    resolveActor: async () => 'actor-1',
    processOne: async actor => {
      assert.equal(actor, 'actor-1')
      processed += 1
      // Dua run antre diproses berurutan, lalu antrean kosong.
      return processed <= 2
    },
  })
  // Tunggu sampai run antre benar-benar diproses (bukan tidur tetap).
  const deadline = Date.now() + 5000
  while (processed < 2 && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  await worker.stop()
  await worker.done
  assert.ok(processed >= 2, `run antre harus diproses, processed=${processed}`)
  assert.ok(logs.some(line => line.includes('[ai-worker] loop dimulai')))
  assert.ok(logs.some(line => line.includes('[ai-worker] loop berhenti')))
})

test('Loop menunggu Owner login, bukan mematikan proses backend', async () => {
  const logs: string[] = []
  let attempts = 0
  const worker = startAiWorkerLoop({
    pool: {} as never,
    ownerTelegramId: '123',
    profileEncryptionKey: 'a'.repeat(64),
    budget: { daily: 10, monthly: 100 },
    pollMs: 1,
    log: message => logs.push(message),
    errorLog: message => logs.push(message),
    resolveActor: async () => (++attempts >= 3 ? 'actor-1' : null),
    processOne: async () => false,
  })
  const deadline = Date.now() + 5000
  while (attempts < 3 && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  await worker.stop()
  assert.ok(attempts >= 3)
  assert.ok(logs.some(line => line.includes('menunggu Owner login')))
})

test('Budget 0 dan PROFILE_ENCRYPTION_KEY kosong diperingatkan keras di log start', async () => {
  const logs: string[] = []
  const worker = startAiWorkerLoop({
    pool: {} as never,
    ownerTelegramId: '123',
    budget: { daily: 0, monthly: 0 },
    pollMs: 1,
    log: message => logs.push(message),
    errorLog: message => logs.push(message),
    resolveActor: async () => 'actor-1',
    processOne: async () => false,
  })
  await worker.stop()
  assert.ok(logs.some(line => line.includes('AI_DAILY_CALL_LIMIT') && line.includes('USAGE_LIMIT')))
  assert.ok(logs.some(line => line.includes('PROFILE_ENCRYPTION_KEY belum diatur')))
})

test('Resolver pekerja belum lengkap fail-closed sebelum fetch, dengan log alasan', async () => {
  const errors: string[] = []
  const pool = {
    query: async () => ({
      rows: [{ api_key_ciphertext: null, base_url: null, model: null }],
    }),
  }
  const resolution = await resolveWorkerProvider(
    pool as never,
    'actor-1',
    'employee-1',
    'a'.repeat(64),
    message => errors.push(message),
  )
  assert.deepEqual(resolution, { failureReason: 'PROVIDER_NOT_CONFIGURED' })
  assert.ok(errors.some(line => line.includes('sebelum request') && line.includes('PROVIDER_NOT_CONFIGURED')))
})

test('Resolver tanpa PROFILE_ENCRYPTION_KEY gagal sebelum fetch, bukan diam-diam', async () => {
  const errors: string[] = []
  const pool = {
    query: async () => ({
      rows: [
        {
          api_key_ciphertext: 'ciphertext',
          base_url: 'https://tunnel.example',
          model: 'muse-spark-1.3-contributor',
        },
      ],
    }),
  }
  const resolution = await resolveWorkerProvider(pool as never, 'actor-1', 'employee-1', undefined, message =>
    errors.push(message),
  )
  assert.equal(resolution, undefined)
  assert.ok(errors.some(line => line.includes('PROFILE_ENCRYPTION_KEY')))
  assert.ok(!errors.join('\n').includes('ciphertext'))
})
