// Majelis AI — Phase 6: Automation worker.
// File BARU. Tujuan repo: workers/automation-worker/main.ts
// Daftarkan script di package.json (lihat APPLY.md langkah 7):
//   "worker:automation": "node --env-file-if-exists=.env dist/workers/automation-worker/main.js"
//
// Loop deterministik (tanpa LLM), mengikuti pola workers/ai-worker/main.ts:
// config divalidasi Zod, pool dibuat via createPool, assertScopedRole
// sebelum loop, berhenti bersih pada SIGTERM/SIGINT.
//
// Tugas worker ini HANYA dua hal:
//   1. runDueSchedules() — jadwal jatuh tempo -> orchestration_jobs
//      baru berstatus 'queued' (idempotent per jadwal + slot).
//   2. reapExpiredLeases() — job 'running' yang lease-nya kedaluwarsa
//      dan tidak punya employee_run aktif dikembalikan ke 'retrying'
//      dengan backoff, agar tidak macet selamanya.
//
// Worker ini TIDAK mengeksekusi langkah LLM dan TIDAK meng-claim job
// untuk dieksekusi sendiri: eksekusi langkah tetap lewat
// EmployeeEngine (ai-worker), agar budget, assignment, dan approval
// tetap satu jalur. OrchestrationQueue.claim/settle tetap tersedia
// untuk runner khusus di masa depan dan untuk test (lihat
// tests/majelis-phase6.test.ts).
import { z } from 'zod'
import { assertScopedRole, createPool } from '../../apps/backend-api/src/database.js'
import { reapExpiredLeases, runDueSchedules } from '../../apps/backend-api/src/majelis-automation.js'

const config = z
  .object({
    DATABASE_URL: z.url(),
    TELEGRAM_OWNER_ID: z.string().regex(/^[1-9]\d*$/),
  })
  .safeParse(process.env)

if (!config.success) {
  console.error(
    'Konfigurasi automation worker tidak valid:',
    config.error.issues.map(issue => issue.path.join('.')).join(', '),
  )
  process.exit(1)
}

const env = config.data
const pool = createPool(env.DATABASE_URL)
pool.on('error', () => console.error('Koneksi database automation worker terputus.'))
const stop = new AbortController()
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => stop.abort())

try {
  await assertScopedRole(pool)
  const { rows } = await pool.query<{ id: string }>('select id from nexus.users where telegram_id=$1', [
    env.TELEGRAM_OWNER_ID,
  ])
  if (!rows[0]) throw new Error('Owner belum login.')
  const actor = rows[0].id

  while (!stop.signal.aborted) {
    try {
      const created = await runDueSchedules(pool, actor)
      if (created > 0) console.log(`[automation] ${created} job terjadwal dibuat.`)
      const reaped = await reapExpiredLeases(pool, actor)
      if (reaped > 0) console.log(`[automation] ${reaped} job lease kedaluwarsa dikembalikan ke antrean.`)
    } catch (error) {
      console.error('[automation] error:', error instanceof Error ? error.message : error)
    }
    await new Promise(resolve => setTimeout(resolve, 10_000))
    if (stop.signal.aborted) break
  }
} finally {
  await pool.end()
}
