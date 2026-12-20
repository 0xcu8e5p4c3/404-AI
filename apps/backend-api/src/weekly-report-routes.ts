import type { FastifyInstance } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { audit, projectForWrite, requireRow, taskEvent } from './core.js'
import { ApiError, transaction } from './database.js'
import { ownerHttp } from './owner-http.js'
import {
  buildWeeklyReportReminderPrompt,
  currentWeekStartDate,
  WeeklyPlatformSchema,
  WeeklyReportPayloadSchema,
} from '../../../packages/agents/src/weekly-report.js'

const params = z.object({ id: z.uuid() })
// Jadwal Report diatur Owner sendiri: setiap interval_days hari (1-30)
// pada jam tertentu. day_of_week kolom lama, tidak dipakai lagi.
export const scheduleInput = z.strictObject({
  enabled: z.boolean(),
  interval_days: z.coerce.number().int().min(1).max(30).default(7),
  day_of_week: z.coerce.number().int().min(0).max(6).default(5),
  run_hour: z.coerce.number().int().min(0).max(23),
  run_minute: z.coerce.number().int().min(0).max(59),
  timezone: z.string().trim().min(1).max(64).default('Asia/Jakarta').refine(value => {
    try {
      new Intl.DateTimeFormat('id', { timeZone: value })
      return true
    } catch {
      return false
    }
  }),
  target_agents: z.array(z.string().trim().min(1).max(40)).max(15),
})

export type WeeklyReportSummaryRow = {
  agent_slug: string
  platform: string
  week_start: string
  metrics: Record<string, number>
  revenue_usd: string | number
  created_at: string
}

/**
 * Ringkasan Report adalah keadaan TERKINI, bukan akumulasi: report baru
 * dari pekerja+platform yang sama MEMPERBARUI angka sebelumnya (AI memberi
 * data 5 lalu memperbarui jadi 6, tampil 6 — bukan 11). Jadi summary hanya
 * memakai report terbaru per (platform, agent_slug); pekerja berbeda pada
 * platform yang sama dijumlahkan nilai terbarunya masing-masing.
 */
export function summarizeWeeklyReports(rows: WeeklyReportSummaryRow[]): Record<string, number> {
  const latestByWorkerPlatform = new Map<string, WeeklyReportSummaryRow>()
  const newestFirst = [...rows].sort(
    (a, b) =>
      b.created_at.localeCompare(a.created_at) || b.week_start.localeCompare(a.week_start),
  )
  for (const row of newestFirst) {
    const key = `${row.platform}:${row.agent_slug}`
    if (!latestByWorkerPlatform.has(key)) latestByWorkerPlatform.set(key, row)
  }
  const summary: Record<string, number> = { total_reports: rows.length, revenue_usd: 0 }
  for (const row of latestByWorkerPlatform.values()) {
    summary.revenue_usd = Number((summary.revenue_usd + Number(row.revenue_usd || 0)).toFixed(2))
    for (const [k, v] of Object.entries(row.metrics ?? {})) {
      if (k === 'revenue_usd' || typeof v !== 'number') continue
      summary[k] = (summary[k] ?? 0) + v
    }
  }
  return summary
}

export async function dispatchWeeklyReminders(
  client: pg.PoolClient,
  actor: string,
  projectId: string,
  targetSlugs: string[],
  weekStart = currentWeekStartDate(),
) {
  const { rows: agents } = await client.query<{ id: string; slug: string; name: string; role: string }>(
    `select id, slug, name, role from nexus.employees
     where slug = any($1::text[]) and is_custom and enabled = true`,
    [targetSlugs],
  )

  const dispatched: Array<{ slug: string; name: string; run_id: string }> = []
  for (const agent of agents) {
    await client.query(
      `insert into nexus.employee_assignments(project_id, employee_id, enabled)
       values ($1, $2, true) on conflict (project_id, employee_id) do update set enabled=true`,
      [projectId, agent.id],
    )

    const existingConv = await client.query<{ id: string }>(
      `select id from nexus.conversations
       where project_id=$1 and employee_id=$2 and user_id=$3
       order by created_at desc limit 1`,
      [projectId, agent.id, actor],
    )

    const conversationId =
      existingConv.rows[0]?.id ??
      (
        await requireRow(
          client,
          'insert into nexus.conversations(project_id, employee_id, user_id, title) values ($1, $2, $3, $4) returning id',
          [projectId, agent.id, actor, `Grup Chat · ${agent.name}`],
        )
      ).id

    const promptText = buildWeeklyReportReminderPrompt(agent.name, weekStart)
    await client.query(
      "insert into nexus.messages(project_id, conversation_id, user_id, sender, body) values ($1, $2, $3, 'owner', $4)",
      [projectId, conversationId, actor, promptText],
    )

    const task = await requireRow(
      client,
      `insert into nexus.tasks(project_id, title, description, status)
       values ($1, $2, $3, 'queued') returning *`,
      [projectId, `Report · ${agent.name}`, `Pengingat Report minggu ${weekStart}`],
    )

    const run = await requireRow(
      client,
      `insert into nexus.employee_runs(project_id, task_id, employee_id, conversation_id, owner_id, input)
       values ($1, $2, $3, $4, $5, $6) returning id`,
      [
        projectId,
        task.id,
        agent.id,
        conversationId,
        actor,
        {
          employee: { slug: agent.slug, name: agent.name },
          text: promptText,
          skills: [],
          history: [],
          purpose: 'report',
        },
      ],
    )

    await taskEvent(client, actor, task, 'task.dispatched')
    dispatched.push({ slug: agent.slug, name: agent.name, run_id: run.id })
  }

  return dispatched
}

export function getLocalScheduleParts(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date)

  const weekdayStr = parts.find(p => p.type === 'weekday')?.value ?? 'Mon'
  const hour = Number(parts.find(p => p.type === 'hour')?.value ?? '0') % 24
  const minute = Number(parts.find(p => p.type === 'minute')?.value ?? '0')
  const weekdayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }
  return { dayOfWeek: weekdayMap[weekdayStr] ?? 1, hour, minute }
}

export type ReportScheduleDue = {
  interval_days: number
  run_hour: number
  run_minute: number
  timezone: string
  last_reminded_at: string | Date | null
}

/**
 * Jadwal Report jatuh tempo bila jam lokal sekarang sama dengan jam
 * terjadwal dan pengingat terakhir kosong atau sudah >= interval_days
 * hari yang lalu.
 */
export function isReportDue(schedule: ReportScheduleDue, now = new Date()): boolean {
  const local = getLocalScheduleParts(now, schedule.timezone)
  if (local.hour !== schedule.run_hour || local.minute !== schedule.run_minute) return false
  if (!schedule.last_reminded_at) return true
  const elapsedMs = now.getTime() - new Date(schedule.last_reminded_at).getTime()
  return elapsedMs >= schedule.interval_days * 24 * 3600 * 1000
}

export function registerWeeklyReports(app: FastifyInstance, pool: pg.Pool, ownerId: string) {
  const http = ownerHttp(pool, ownerId)

  app.get('/api/v1/projects/:id/weekly-reports', request => {
    const { id } = params.parse(request.params)
    const query = z.object({ platform: WeeklyPlatformSchema.optional() }).parse(request.query)
    return http.read(request, async client => {
      await requireRow(client, 'select id from nexus.projects where id=$1', [id])
      const { rows } = await client.query<{
        id: string
        agent_slug: string
        agent_name: string
        platform: 'adobe_stock' | 'yt_short' | 'fb_pro'
        week_start: string
        metrics: Record<string, number>
        revenue_usd: string
        notes: string
        created_at: string
      }>(
        `select id, agent_slug, agent_name, platform, week_start::text, metrics, revenue_usd::text, notes, created_at
         from nexus.weekly_reports
         where project_id=$1 and ($2::text is null or platform=$2)
         order by week_start desc, created_at desc limit 50`,
        [id, query.platform ?? null],
      )

      const summary = summarizeWeeklyReports(rows)

      return { platform: query.platform ?? 'all', summary, items: rows }
    })
  })

  app.post('/api/v1/projects/:id/weekly-reports', (request, reply) => {
    const { id } = params.parse(request.params)
    const body = z
      .object({
        agent_slug: z.string().trim().min(1).max(40),
        agent_name: z.string().trim().min(1).max(80),
        report: WeeklyReportPayloadSchema,
      })
      .parse(request.body)

    return http.write(request, reply, `report.create:${id}`, body, async (client, actor) => {
      await projectForWrite(client, id)
      const emp = await client.query<{ id: string; name: string }>(
        'select id, name from nexus.employees where slug=$1',
        [body.agent_slug],
      )
      const row = await requireRow(
        client,
        `insert into nexus.weekly_reports(
           project_id, employee_id, agent_slug, agent_name, platform, week_start, metrics, revenue_usd, notes
         ) values ($1, $2, $3, $4, $5, $6::date, $7::jsonb, $8, $9) returning *`,
        [
          id,
          emp.rows[0]?.id ?? null,
          body.agent_slug,
          emp.rows[0]?.name ?? body.agent_name,
          body.report.platform,
          body.report.week_start ?? currentWeekStartDate(),
          JSON.stringify(body.report.metrics),
          body.report.metrics.revenue_usd,
          body.report.notes ?? '',
        ],
      )
      await audit(client, actor, id, 'report.recorded', row.id, request.id)
      return row
    })
  })

  app.get('/api/v1/projects/:id/weekly-reports/schedule', request => {
    const { id } = params.parse(request.params)
    return http.read(request, async client => {
      await requireRow(client, 'select id from nexus.projects where id=$1', [id])
      const { rows } = await client.query(
        `select project_id, enabled, interval_days, day_of_week, run_hour, run_minute, timezone, target_agents, last_reminded_at, updated_at
         from nexus.weekly_report_schedules where project_id=$1`,
        [id],
      )
      return (
        rows[0] ?? {
          project_id: id,
          enabled: false,
          interval_days: 7,
          day_of_week: 5,
          run_hour: 18,
          run_minute: 0,
          timezone: 'Asia/Jakarta',
          target_agents: [],
          last_reminded_at: null,
          updated_at: null,
        }
      )
    })
  })

  app.post('/api/v1/projects/:id/weekly-reports/schedule', (request, reply) => {
    const { id } = params.parse(request.params)
    const input = scheduleInput.parse(request.body)
    return http.write(request, reply, `report.schedule:${id}`, input, async (client, actor) => {
      await projectForWrite(client, id)
      const row = await requireRow(
        client,
        `insert into nexus.weekly_report_schedules(
           project_id, enabled, interval_days, day_of_week, run_hour, run_minute, timezone, target_agents, updated_at
         ) values ($1, $2, $3, $4, $5, $6, $7, $8::text[], now())
         on conflict (project_id) do update set
           enabled = excluded.enabled,
           interval_days = excluded.interval_days,
           day_of_week = excluded.day_of_week,
           run_hour = excluded.run_hour,
           run_minute = excluded.run_minute,
           timezone = excluded.timezone,
           target_agents = excluded.target_agents,
           updated_at = now()
         returning *`,
        [id, input.enabled, input.interval_days, input.day_of_week, input.run_hour, input.run_minute, input.timezone, input.target_agents],
      )
      await audit(client, actor, id, 'report.schedule_saved', id, request.id)
      return row
    }, 200)
  })

  app.delete('/api/v1/projects/:id/weekly-reports/schedule', (request, reply) => {
    const { id } = params.parse(request.params)
    return http.write(request, reply, `report.schedule_delete:${id}`, {}, async (client, actor) => {
      await projectForWrite(client, id)
      // Idempoten: belum ada jadwal pun hapus tetap berhasil; setelah
      // terhapus scheduler tidak lagi menemukan jadwal untuk dipicu.
      await client.query('delete from nexus.weekly_report_schedules where project_id=$1', [id])
      await audit(client, actor, id, 'report.schedule_deleted', id, request.id)
      return { deleted: true }
    }, 200)
  })

  app.post('/api/v1/projects/:id/weekly-reports/remind', (request, reply) => {
    const { id } = params.parse(request.params)
    const body = z
      .strictObject({
        target_agents: z.array(z.string().trim().min(1).max(40)).max(15).optional(),
      })
      .parse(request.body ?? {})

    return http.write(request, reply, `report.remind:${id}`, body, async (client, actor) => {
      await projectForWrite(client, id)
      let targets = body.target_agents
      if (!targets) {
        const sched = await client.query<{ target_agents: string[] }>(
          'select target_agents from nexus.weekly_report_schedules where project_id=$1',
          [id],
        )
        targets = sched.rows[0]?.target_agents ?? []
      }
      const dispatched = await dispatchWeeklyReminders(client, actor, id, targets)
      if (!dispatched.length) {
        throw new ApiError(409, 'NO_AGENTS_TARGETED', 'Belum ada pekerja yang dipilih untuk diminta laporan. Tambah pekerja dulu di tab Pekerja.')
      }
      await client.query(
        `insert into nexus.weekly_report_schedules(project_id, last_reminded_at, updated_at)
         values ($1, now(), now())
         on conflict (project_id) do update set last_reminded_at = now(), updated_at = now()`,
        [id],
      )
      await audit(client, actor, id, 'report.reminded', id, request.id)
      return { dispatched }
    })
  })
}

export function startWeeklyReportScheduler(pool: pg.Pool, ownerId: string) {
  const tick = async () => {
    try {
      const userRes = await pool.query<{ id: string }>('select id from nexus.users where telegram_id=$1', [ownerId])
      const actor = userRes.rows[0]?.id
      if (!actor) return

      const { rows } = await pool.query<{
        project_id: string
        interval_days: number
        run_hour: number
        run_minute: number
        timezone: string
        target_agents: string[]
        last_reminded_at: string | null
      }>(
        `select s.project_id, s.interval_days, s.run_hour, s.run_minute, s.timezone, s.target_agents, s.last_reminded_at
         from nexus.weekly_report_schedules s
         join nexus.projects p on p.id = s.project_id
         where s.enabled = true and p.archived_at is null and p.paused_at is null`,
      )

      const now = new Date()
      for (const sched of rows) {
        if (!sched.target_agents.length) continue
        if (isReportDue(sched, now)) {
          await transaction(
            pool,
            async client => {
              await dispatchWeeklyReminders(client, actor, sched.project_id, sched.target_agents)
              await client.query('update nexus.weekly_report_schedules set last_reminded_at=now(), updated_at=now() where project_id=$1', [
                sched.project_id,
              ])
            },
            actor,
          )
        }
      }
    } catch {
      // Ignore transient scheduler tick errors
    }
  }

  const timer = setInterval(() => void tick(), 60_000)
  timer.unref()
  return () => clearInterval(timer)
}
