// Majelis AI — Phase 6: Scheduler + Queue orkestrasi.
// File BARU. Tujuan repo: apps/backend-api/src/majelis-automation.ts
//
// Mengikuti pola RenderQueue (render-queue.ts) yang sudah bekerja:
// claim dengan `for update skip locked`, lease 90 detik + fencing
// token (randomUUID), heartbeat memperpanjang lease, settle dengan
// backoff eksponensial 10 * 2^attempt detik, max 3 attempt.
// Bedanya: queue ini untuk orchestration_jobs (Track A & B), bukan
// render_jobs. Render tetap memakai RenderQueue yang sudah ada.
import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import { ApiError, transaction } from './database.js'

export const MAJELIS_JOB_STATUSES = [
  'QUEUED',
  'RUNNING',
  'PAUSED',
  'RETRYING',
  'REVIEW_REQUIRED',
  'COMPLETED',
  'FAILED',
  'CANCELLED',
] as const
export type MajelisJobStatus = (typeof MAJELIS_JOB_STATUSES)[number]

/** Status DB (lowercase, sesuai migrasi 021) <-> status API (UPPERCASE, sesuai §6 rencana). */
export const DB_TO_API_STATUS: Record<string, MajelisJobStatus> = {
  queued: 'QUEUED',
  running: 'RUNNING',
  paused: 'PAUSED',
  retrying: 'RETRYING',
  review_required: 'REVIEW_REQUIRED',
  completed: 'COMPLETED',
  failed: 'FAILED',
  cancelled: 'CANCELLED',
}

export const MAX_ORCHESTRATION_ATTEMPTS = 3
const LEASE_SECONDS = 90

export type OrchestrationJobRow = {
  id: string
  project_id: string
  owner_id: string
  track: string
  objective: string
  status: string
  current_step: number
  pipeline_steps: string[]
  attempt: number
  lease_token: string | null
  lease_expires_at: string | null
  available_at: string | null
  next_retry_at: string | null
  created_at: string
  updated_at: string
}

export function backoffSeconds(attempt: number): number {
  // Sama seperti RenderQueue.settle: 10 * 2^attempt detik.
  return 10 * 2 ** Math.max(0, attempt)
}

/**
 * Cron 5-field (menit jam tanggal bulan hari-minggu) + zona waktu IANA.
 * Diimplementasikan tanpa dependensi baru: pencocokan dilakukan
 * terhadap waktu lokal zona jadwal via Intl.DateTimeFormat.
 * Mendukung `*`, daftar koma, rentang, dan langkah `\/n`.
 */
export function cronMatches(cron: string, when: Date, timeZone: string): boolean {
  const fields = cron.trim().split(/\s+/)
  if (fields.length !== 5) throw new Error(`CRON_INVALID: ekspresi cron harus 5 field, diterima: ${cron}`)
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    minute: 'numeric',
    hour: 'numeric',
    day: 'numeric',
    month: 'numeric',
    weekday: 'short',
    hourCycle: 'h23',
  }).formatToParts(when)
  const get = (type: string) => Number(parts.find(p => p.type === type)?.value ?? 0)
  const values = [get('minute'), get('hour'), get('day'), get('month'), ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.find(p => p.type === 'weekday')?.value ?? 'Sun')]
  const ranges: Array<[number, number]> = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 6]]
  return fields.every((field, i) => {
    const [min, max] = ranges[i]
    return field.split(',').some(token => {
      const [rangePart, stepPart] = token.split('/')
      const step = stepPart ? Number(stepPart) : 1
      if (!Number.isSafeInteger(step) || step < 1) return false
      if (rangePart === '*') {
        return (values[i] - min) % step === 0
      }
      const [startRaw, endRaw] = rangePart.split('-')
      const start = Number(startRaw)
      const end = endRaw !== undefined ? Number(endRaw) : start
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return false
      return values[i] >= start && values[i] <= end && (values[i] - start) % step === 0
    })
  })
}

/** Hitung next_run_at berikutnya (mencari ke depan maksimal 366 hari, per menit). */
export function nextRunAfter(cron: string, timeZone: string, from: Date): Date | null {
  const cursor = new Date(from.getTime() + 60_000)
  cursor.setSeconds(0, 0)
  for (let i = 0; i < 366 * 24 * 60; i++) {
    if (cronMatches(cron, cursor, timeZone)) return cursor
    cursor.setTime(cursor.getTime() + 60_000)
  }
  return null
}

export class OrchestrationQueue {
  constructor(private pool: pg.Pool, private actor: string) {}

  /** Claim satu job orkestrasi yang siap jalan (lease + fencing token). */
  async claim(): Promise<OrchestrationJobRow | null> {
    return transaction(this.pool, async client => {
      const { rows } = await client.query<OrchestrationJobRow>(
        `select j.* from nexus.orchestration_jobs j
         join nexus.projects p on p.id = j.project_id
         where p.archived_at is null and p.paused_at is null
           and ((j.status = 'queued' and (j.available_at is null or j.available_at <= now()))
             or (j.status = 'running' and j.lease_expires_at <= now())
             or (j.status = 'retrying' and j.next_retry_at <= now()))
         order by (j.attempt >= $1) desc, j.available_at nulls first, j.created_at
         limit 1 for update of j skip locked`,
        [MAX_ORCHESTRATION_ATTEMPTS],
      )
      const job = rows[0]
      if (!job) return null
      if (job.attempt >= MAX_ORCHESTRATION_ATTEMPTS) {
        await client.query(
          "update nexus.orchestration_jobs set status='failed', lease_token=null, lease_expires_at=null, updated_at=now() where id=$1",
          [job.id],
        )
        await client.query(
          "insert into nexus.notifications(project_id, event_type, resource_id) values ($1, 'orchestration.failed', $2)",
          [job.project_id, job.id],
        )
        return null
      }
      const token = randomUUID()
      const claimed = await client.query<OrchestrationJobRow>(
        `update nexus.orchestration_jobs
         set status='running', lease_token=$2, lease_expires_at=now() + interval '${LEASE_SECONDS} seconds',
             attempt=attempt+1, updated_at=now()
         where id=$1 returning *`,
        [job.id, token],
      )
      await client.query(
        `insert into nexus.majelis_job_attempts (project_id, job_id, attempt, state)
         values ($1, $2, $3, 'running')`,
        [job.project_id, job.id, claimed.rows[0].attempt],
      )
      return claimed.rows[0]
    }, this.actor)
  }

  async heartbeat(job: OrchestrationJobRow): Promise<void> {
    const result = await transaction(this.pool, client =>
      client.query(
        `update nexus.orchestration_jobs j
         set lease_expires_at=now() + interval '${LEASE_SECONDS} seconds', updated_at=now()
         where id=$1 and lease_token=$2 and status='running' and lease_expires_at > now()
           and exists (select 1 from nexus.projects p where p.id=j.project_id and p.archived_at is null and p.paused_at is null)`,
        [job.id, job.lease_token],
      ), this.actor)
    if (!result.rowCount) throw new ApiError(409, 'LEASE_LOST', 'Lease job orkestrasi sudah tidak aktif.')
  }

  async settle(
    job: OrchestrationJobRow,
    result: { ok: true } | { ok: false; errorCode: string; retryable: boolean },
  ): Promise<void> {
    await transaction(this.pool, async client => {
      // Penyempitan union dilakukan di sini (bukan via variabel `success`)
      // agar tsc dapat membuktikan `retryable`/`errorCode` hanya ada
      // pada varian { ok: false }.
      const state = result.ok
        ? 'completed'
        : result.retryable && job.attempt < MAX_ORCHESTRATION_ATTEMPTS
          ? 'retrying'
          : 'failed'
      const errorCode = result.ok ? null : result.errorCode
      const success = result.ok
      const changed = await client.query(
        `update nexus.orchestration_jobs
         set status=$3, lease_token=null, lease_expires_at=null,
             next_retry_at = case when $3='retrying' then now() + ($6 * interval '1 second') else null end,
             available_at = case when $3='retrying' then now() + ($6 * interval '1 second') else available_at end,
             updated_at=now()
         where id=$1 and lease_token=$2 and status='running' and lease_expires_at > now()`,
        [job.id, job.lease_token, state, null, null, state === 'retrying' ? backoffSeconds(job.attempt) : 0],
      )
      if (!changed.rowCount) throw new ApiError(409, 'LEASE_LOST', 'Lease job orkestrasi sudah tidak aktif.')
      await client.query(
        'update nexus.majelis_job_attempts set state=$3, error_code=$4, finished_at=now() where job_id=$1 and attempt=$2',
        [job.id, job.attempt, success ? 'completed' : 'failed', errorCode],
      )
      if (state !== 'retrying') {
        await client.query(
          'insert into nexus.notifications(project_id, event_type, resource_id) values ($1, $2, $3)',
          [job.project_id, `orchestration.${state}`, job.id],
        )
      }
    }, this.actor)
  }

  /** Pause / resume / cancel — hanya dari status yang diizinkan, dengan audit oleh pemanggil. */
  async transition(jobId: string, target: 'paused' | 'queued' | 'cancelled'): Promise<OrchestrationJobRow | null> {
    const allowed: Record<string, string[]> = {
      paused: ['queued', 'running', 'retrying'],
      queued: ['paused'],
      cancelled: ['queued', 'running', 'paused', 'retrying', 'review_required'],
    }
    const { rows } = await this.pool.query<OrchestrationJobRow>(
      `update nexus.orchestration_jobs
       set status=$2, lease_token=null, lease_expires_at=null, updated_at=now()
       where id=$1 and status = any($3::text[]) returning *`,
      [jobId, target, allowed[target]],
    )
    return rows[0] ?? null
  }
}

/** Ambil jadwal yang jatuh tempo dan buat orchestration_jobs untuknya (idempotent per jadwal+slot). */
export async function runDueSchedules(pool: pg.Pool, actor: string, now = new Date()): Promise<number> {
  return transaction(pool, async client => {
    const { rows } = await client.query<{
      id: string
      project_id: string
      track: string
      cron_expression: string
      time_zone: string
      payload: Record<string, unknown>
      next_run_at: string | null
    }>(
      `select * from nexus.majelis_schedules
       where enabled and next_run_at is not null and next_run_at <= $1
       order by next_run_at for update skip locked`,
      [now.toISOString()],
    )
    let created = 0
    for (const schedule of rows) {
      // Query sudah memfilter next_run_at is not null; guard ini hanya
      // untuk tsc (TS18047) bila baris lolos tanpa next_run_at.
      if (!schedule.next_run_at) continue
      const slot = schedule.next_run_at.slice(0, 16) // YYYY-MM-DDTHH:mm
      const objective =
        schedule.track === 'A'
          ? `Scheduled Track A ${slot}: ${(schedule.payload as { topic?: string }).topic ?? 'topik terjadwal'}`
          : `Scheduled Track B ${slot}: riset affiliate terjadwal`
      // Idempotensi per slot: objective deterministik per jadwal + slot.
      const existing = await client.query(
        'select id from nexus.orchestration_jobs where project_id=$1 and track=$2 and objective=$3',
        [schedule.project_id, schedule.track, objective],
      )
      if (existing.rowCount) continue
      await client.query(
        `insert into nexus.orchestration_jobs(project_id, owner_id, track, objective, status, current_step, pipeline_steps)
         values ($1, $2, $3, $4, 'queued', 0, $5::jsonb)`,
        [
          schedule.project_id,
          actor,
          schedule.track,
          objective,
          JSON.stringify(schedule.track === 'A' ? ['arya', 'danu', 'rangga', 'nara', 'bayu', 'tantra', 'gading', 'darma', 'surya'] : ['danu', 'baskara', 'kael', 'nara', 'bayu', 'tantra', 'gading', 'darma', 'surya']),
        ],
      )
      const next = nextRunAfter(schedule.cron_expression, schedule.time_zone, now)
      await client.query(
        'update nexus.majelis_schedules set last_run_at=now(), next_run_at=$2, updated_at=now() where id=$1',
        [schedule.id, next?.toISOString() ?? null],
      )
      created++
    }
    return created
  }, actor)
}

/**
 * Recovery: job 'running' yang lease-nya kedaluwarsa dan tidak punya
 * employee_run aktif dikembalikan ke 'retrying' (atau 'failed' bila
 * sudah mencapai max attempt), dengan backoff. Dipakai automation
 * worker setiap 10 detik. Deterministik, tanpa LLM.
 */
export async function reapExpiredLeases(pool: pg.Pool, actor: string): Promise<number> {
  return transaction(pool, async client => {
    const { rows } = await client.query<{ id: string; project_id: string; attempt: number }>(
      `select j.id, j.project_id, j.attempt from nexus.orchestration_jobs j
       where j.status = 'running' and j.lease_expires_at is not null and j.lease_expires_at <= now()
         and not exists (
           select 1 from nexus.employee_runs r
           where r.project_id = j.project_id and r.status in ('queued', 'running')
         )
       order by j.lease_expires_at for update of j skip locked`,
    )
    for (const job of rows) {
      const retryable = job.attempt < MAX_ORCHESTRATION_ATTEMPTS
      await client.query(
        `update nexus.orchestration_jobs
         set status=$2, lease_token=null, lease_expires_at=null,
             next_retry_at = case when $2='retrying' then now() + ($3 * interval '1 second') else null end,
             available_at = case when $2='retrying' then now() + ($3 * interval '1 second') else available_at end,
             updated_at=now()
         where id=$1`,
        [job.id, retryable ? 'retrying' : 'failed', retryable ? backoffSeconds(job.attempt) : 0],
      )
      await client.query(
        "insert into nexus.notifications(project_id, event_type, resource_id) values ($1, $2, $3)",
        [job.project_id, retryable ? 'orchestration.retrying' : 'orchestration.failed', job.id],
      )
    }
    return rows.length
  }, actor)
}
