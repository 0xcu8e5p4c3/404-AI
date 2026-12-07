// Majelis AI — Phase 6: Automation & Queue routes.
// File BARU. Tujuan repo: apps/backend-api/src/automation-routes.ts
// Didaftarkan di app.ts: registerAutomation(app, pool, settings.ownerId)
// mengikuti pola registerOperations / registerTrackB yang sudah ada.
//
// Endpoint (semua owner-only via ownerHttp, Idempotency-Key wajib
// untuk write — lihat owner-http.ts):
//   GET    /api/v1/projects/:id/schedules
//   POST   /api/v1/projects/:id/schedules
//   PATCH  /api/v1/projects/:id/schedules/:scheduleId
//   DELETE /api/v1/projects/:id/schedules/:scheduleId
//   GET    /api/v1/projects/:id/queue
//   POST   /api/v1/projects/:id/orchestrations/:jobId/pause
//   POST   /api/v1/projects/:id/orchestrations/:jobId/resume
//   POST   /api/v1/projects/:id/orchestrations/:jobId/cancel
//   GET    /api/v1/projects/:id/monitoring
//   POST   /api/v1/internal/automation/run-due   (token scheduler, lihat §6)
import { timingSafeEqual } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { audit, projectForWrite, requireRow } from './core.js'
import { ApiError } from './database.js'
import { ownerHttp } from './owner-http.js'
import {
  backoffSeconds,
  cronMatches,
  DB_TO_API_STATUS,
  nextRunAfter,
  OrchestrationQueue,
  runDueSchedules,
} from './majelis-automation.js'

const params = z.object({ id: z.uuid() })
const scheduleParams = z.object({ id: z.uuid(), scheduleId: z.uuid() })
const jobParams = z.object({ id: z.uuid(), jobId: z.uuid() })

const scheduleInput = z.strictObject({
  track: z.enum(['A', 'B']),
  name: z.string().trim().min(1).max(120),
  cron_expression: z
    .string()
    .trim()
    .refine(v => v.split(/\s+/).length === 5, 'cron_expression harus 5 field (menit jam tanggal bulan hari).'),
  time_zone: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .default('Asia/Jakarta')
    .refine(value => {
      try {
        new Intl.DateTimeFormat('id', { timeZone: value })
        return true
      } catch {
        return false
      }
    }),
  payload: z.record(z.string(), z.unknown()).default({}),
  enabled: z.boolean().default(true),
})

export function registerAutomation(app: FastifyInstance, pool: pg.Pool, ownerId: string, schedulerToken?: string) {
  const http = ownerHttp(pool, ownerId)

  app.get('/api/v1/projects/:id/schedules', request => {
    const { id } = params.parse(request.params)
    return http.read(request, async client => {
      await requireRow(client, 'select id from nexus.projects where id=$1', [id])
      const { rows } = await client.query(
        'select * from nexus.majelis_schedules where project_id=$1 order by track, next_run_at nulls last',
        [id],
      )
      return rows
    })
  })

  app.post('/api/v1/projects/:id/schedules', (request, reply) => {
    const { id } = params.parse(request.params)
    const input = scheduleInput.parse(request.body)
    // Validasi cron terhadap zona waktu jadwal (gagal cepat, bukan saat jalan).
    cronMatches(input.cron_expression, new Date(), input.time_zone)
    const nextRun = nextRunAfter(input.cron_expression, input.time_zone, new Date())
    return http.write(request, reply, `schedule.create:${id}`, input, async (client, actor) => {
      await projectForWrite(client, id)
      const row = await requireRow(
        client,
        `insert into nexus.majelis_schedules(project_id, track, name, cron_expression, time_zone, payload, enabled, next_run_at)
         values ($1,$2,$3,$4,$5,$6::jsonb,$7,$8) returning *`,
        [id, input.track, input.name, input.cron_expression, input.time_zone, JSON.stringify(input.payload), input.enabled, nextRun?.toISOString() ?? null],
      )
      await audit(client, actor, id, 'schedule.created', row.id, request.id)
      return row
    }, 201)
  })

  app.patch('/api/v1/projects/:id/schedules/:scheduleId', (request, reply) => {
    const { id, scheduleId } = scheduleParams.parse(request.params)
    const input = scheduleInput.partial().parse(request.body)
    return http.write(request, reply, `schedule.update:${scheduleId}`, input, async (client, actor) => {
      await projectForWrite(client, id)
      const { rows: currentRows } = await client.query<{
        track: string
        name: string
        cron_expression: string
        time_zone: string
        payload: Record<string, unknown>
        enabled: boolean
        next_run_at: string | null
      }>('select * from nexus.majelis_schedules where id=$1 and project_id=$2', [scheduleId, id])
      const current = currentRows[0]
      if (!current) throw new ApiError(404, 'NOT_FOUND', 'Data tidak ditemukan.')
      const merged = { ...current, ...input }
      const nextRun: string | null =
        input.cron_expression || input.time_zone
          ? nextRunAfter(merged.cron_expression, merged.time_zone, new Date())?.toISOString() ?? null
          : merged.next_run_at
      const row = await requireRow(
        client,
        `update nexus.majelis_schedules
         set track=$3, name=$4, cron_expression=$5, time_zone=$6, payload=$7::jsonb,
             enabled=$8, next_run_at=$9, updated_at=now()
         where id=$1 and project_id=$2 returning *`,
        [scheduleId, id, merged.track, merged.name, merged.cron_expression, merged.time_zone, JSON.stringify(merged.payload ?? {}), merged.enabled, nextRun],
      )
      await audit(client, actor, id, 'schedule.updated', scheduleId, request.id)
      return row
    }, 200)
  })

  app.delete('/api/v1/projects/:id/schedules/:scheduleId', (request, reply) => {
    const { id, scheduleId } = scheduleParams.parse(request.params)
    return http.write(request, reply, `schedule.delete:${scheduleId}`, {}, async (client, actor) => {
      await projectForWrite(client, id)
      const row = await requireRow(
        client,
        'delete from nexus.majelis_schedules where id=$1 and project_id=$2 returning *',
        [scheduleId, id],
      )
      await audit(client, actor, id, 'schedule.deleted', scheduleId, request.id)
      return row
    }, 200)
  })

  app.get('/api/v1/projects/:id/queue', request => {
    const { id } = params.parse(request.params)
    return http.read(request, async client => {
      await requireRow(client, 'select id from nexus.projects where id=$1', [id])
      const { rows } = await client.query(
        `select j.*, coalesce(
           (select json_agg(c.envelope order by c.step_index, c.created_at)
            from nexus.agent_contracts c where c.job_id = j.id), '[]'::json
         ) as contracts
         from nexus.orchestration_jobs j
         where j.project_id=$1 order by j.created_at desc limit 25`,
        [id],
      )
      return rows.map(row => ({
        ...row,
        status_api: DB_TO_API_STATUS[row.status] ?? row.status,
        next_retry_in_seconds: row.next_retry_at
          ? Math.max(0, Math.round((new Date(row.next_retry_at).getTime() - Date.now()) / 1000))
          : null,
        backoff_seconds: backoffSeconds(row.attempt ?? 0),
      }))
    })
  })

  for (const [action, target] of [
    ['pause', 'paused'],
    ['resume', 'queued'],
    ['cancel', 'cancelled'],
  ] as const) {
    app.post(`/api/v1/projects/:id/orchestrations/:jobId/${action}`, (request, reply) => {
      const { id, jobId } = jobParams.parse(request.params)
      return http.write(request, reply, `orchestration.${action}:${jobId}`, {}, async (client, actor) => {
        await projectForWrite(client, id)
        const queue = new OrchestrationQueue(pool, actor)
        const job = await queue.transition(jobId, target)
        if (!job) throw new ApiError(409, 'INVALID_TRANSITION', `Job tidak dapat di-${action} dari status saat ini.`)
        await audit(client, actor, id, `orchestration.${action}`, jobId, request.id)
        return job
      }, 200)
    })
  }

  app.get('/api/v1/projects/:id/monitoring', request => {
    const { id } = params.parse(request.params)
    return http.read(request, async client => {
      await requireRow(client, 'select id from nexus.projects where id=$1', [id])
      const { rows } = await client.query(
        `select
          (select jsonb_object_agg(status, count) from (select status, count(*)::int as count from nexus.orchestration_jobs where project_id=$1 group by status) s) as jobs_by_status,
          (select count(*)::int from nexus.orchestration_jobs where project_id=$1 and status in ('queued','running','retrying')) as jobs_active,
          (select count(*)::int from nexus.orchestration_jobs where project_id=$1 and status='review_required') as jobs_review_required,
          (select count(*)::int from nexus.orchestration_jobs where project_id=$1 and status='failed' and updated_at >= now() - interval '24 hours') as jobs_failed_24h,
          (select count(*)::int from nexus.render_jobs where project_id=$1 and state='verified' and updated_at >= now() - interval '24 hours') as renders_verified_24h,
          (select count(*)::int from nexus.majelis_schedules where project_id=$1 and enabled) as schedules_enabled,
          (select min(next_run_at) from nexus.majelis_schedules where project_id=$1 and enabled) as next_scheduled_run,
          (select count(*)::int from nexus.ai_usage where project_id=$1 and created_at >= date_trunc('day', now(), 'UTC')) as ai_calls_today`,
        [id],
      )
      return { project_id: id, generated_at: new Date().toISOString(), ...rows[0] }
    })
  })

  // Dipanggil n8n / cron eksternal setiap menit. Bukan owner session:
  // memakai bearer token khusus MAJELIS_SCHEDULER_TOKEN (timing-safe).
  app.post('/api/v1/internal/automation/run-due', async (request, reply) => {
    const secret = Buffer.from(schedulerToken ?? '')
    const supplied = Buffer.from(request.headers.authorization ?? '')
    const expected = Buffer.from(`Bearer ${secret.toString()}`)
    if (!secret.length || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      throw new ApiError(401, 'UNAUTHORIZED', 'Credential scheduler tidak valid.')
    }
    const actor = (
      await pool.query<{ id: string }>('select id from nexus.users where telegram_id=$1', [ownerId])
    ).rows[0]?.id
    if (!actor) throw new ApiError(409, 'OWNER_REQUIRED', 'Owner belum login.')
    const created = await runDueSchedules(pool, actor)
    return reply.send({ success: true, data: { jobs_created: created }, error: null })
  })
}
