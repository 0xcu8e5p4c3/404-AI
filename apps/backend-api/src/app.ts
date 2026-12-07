import { registerManualTasks } from './manual-tasks.js'
import { registerAutomation } from './automation-routes.js'
import { registerSecurityHeaders } from './security.js'
import { registerProfile } from './profile-routes.js'
import { registerOrchestration } from './orchestration-routes.js'
import { registerTrackA } from './track-a-routes.js'
import { registerTrackB } from './track-b-routes.js'
import { registerSkills } from './skills-routes.js'
import { registerOfficeStatic } from './office-static.js'
import Fastify, { LogController, type FastifyReply, type FastifyRequest } from 'fastify'
import rateLimit from '@fastify/rate-limit'
import websocket from '@fastify/websocket'
import type pg from 'pg'
import { z } from 'zod'
import { exchangeTelegram, getActor } from './auth.js'
import { audit, idempotent, page, projectForWrite, requireRow, taskEvent } from './core.js'
import { ApiError, transaction } from './database.js'
import { registerDrive } from './drive-routes.js'
import { registerProduction } from './production-routes.js'
import { registerOffice, type TelegramSettings } from './office-routes.js'
import { registerContent, type CalendarAutomation } from './content-routes.js'
import { registerPublishing } from './publishing-routes.js'
import { registerOperations } from './operations-routes.js'
import { registerEmployees } from './employee-routes.js'
import type { DriveSettings } from './google-oauth.js'

const uuid = z.uuid()
const params = z.object({ id: uuid })
const name = z.string().trim().min(1).max(120)
const project = z.strictObject({ name })
const channel = z.strictObject({
  name,
  timezone: z.string().trim().min(1).max(64).default('Asia/Jakarta').refine(value => {
    try {
      new Intl.DateTimeFormat('id', { timeZone: value })
      return true
    } catch {
      return false
    }
  }),
})
const task = z.strictObject({
  project_id: uuid,
  channel_id: uuid.nullable().default(null),
  title: name,
  description: z.string().trim().max(4000).default(''),
  priority: z.number().int().min(0).max(100).default(0),
})
const pagination = z.object({ cursor: uuid.optional(), limit: z.coerce.number().int().min(1).max(100).default(20) })
const taskQuery = pagination.extend({ project_id: uuid })
const actionBody = z.strictObject({ version: z.number().int().min(1) })
const keyHeader = z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/)

type Settings = { botToken: string; ownerId: string; logger?: boolean; drive?: DriveSettings; driveFetch?: typeof fetch; telegram?: TelegramSettings; workflowToken?: string; schedulerToken?: string; calendarAutomation?: CalendarAutomation; profileKey?: string; githubFetch?: typeof fetch }
type Work = (client: pg.PoolClient, actor: string) => Promise<unknown>

function output(request: FastifyRequest, data: unknown, error: unknown = null) {
  return { success: error === null, data, meta: { request_id: request.id, timestamp: new Date().toISOString() }, error }
}

export function buildApp(pool: pg.Pool, settings: Settings) {
  const app = Fastify({ logger: settings.logger ?? false, bodyLimit: 32 * 1024, logController: new LogController({ disableRequestLogging: true }) })
  app.addHook('onResponse', async (request, reply) => {
    request.log.info({ method: request.method, route: request.routeOptions.url, status: reply.statusCode }, 'Request completed')
  })
  app.register(rateLimit, { max: 120, timeWindow: '1 minute' })

  const read = async (request: FastifyRequest, work: Work) => {
    const actor = await getActor(pool, request.headers.authorization, settings.ownerId)
    return output(request, await transaction(pool, client => work(client, actor), actor))
  }
  const write = async (
    request: FastifyRequest, reply: FastifyReply, status: number, operation: string, input: unknown, work: Work,
  ) => {
    const actor = await getActor(pool, request.headers.authorization, settings.ownerId)
    const key = keyHeader.parse(request.headers['idempotency-key'])
    const result = await transaction(pool, client =>
      idempotent(client, actor, operation, key, input, () => work(client, actor)), actor)
    return reply.code(status).send(output(request, result))
  }

  app.setErrorHandler((error, request, reply) => {
    const dbError = error as { code?: string; statusCode?: number }
    let failure = new ApiError(500, 'INTERNAL_ERROR', 'Terjadi kesalahan internal.')
    if (error instanceof ApiError) failure = error
    else if (error instanceof z.ZodError) failure = new ApiError(400, 'VALIDATION_ERROR', 'Input tidak valid.')
    else if (dbError.code === '23505') failure = new ApiError(409, 'CONFLICT', 'Data dengan identitas tersebut sudah ada.')
    else if (dbError.code === '23503') failure = new ApiError(400, 'INVALID_REFERENCE', 'Referensi data tidak valid.')
    else if (dbError.statusCode && dbError.statusCode >= 400 && dbError.statusCode < 500) {
      failure = new ApiError(dbError.statusCode, 'REQUEST_REJECTED', 'Permintaan ditolak.')
    }
    if (failure.status >= 500) request.log.error({ code: dbError.code }, 'Request failed')
    return reply.code(failure.status).send(output(request, null, { code: failure.code, message: failure.message }))
  })
  app.setNotFoundHandler((request, reply) => reply.code(404).send(
    output(request, null, { code: 'NOT_FOUND', message: 'Endpoint tidak ditemukan.' }),
  ))

  app.get('/healthz', async request => output(request, { status: 'ok' }))
  app.get('/readyz', async request => {
    try {
      await pool.query('select 1 from nexus.projects limit 0')
      return output(request, { status: 'ready' })
    } catch {
      throw new ApiError(503, 'DATABASE_UNAVAILABLE', 'Database belum siap.')
    }
  })
  app.post('/api/v1/auth/telegram', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async request => {
    const { init_data } = z.strictObject({ init_data: z.string().min(1).max(8192) }).parse(request.body)
    return output(request, await exchangeTelegram(pool, init_data, settings.botToken, settings.ownerId))
  })

  app.get('/api/v1/projects', request => {
    const { cursor, limit } = pagination.parse(request.query)
    return read(request, client => page(client,
      'select * from nexus.projects where ($1::uuid is null or id > $1) order by id limit $2', [cursor], limit))
  })
  app.post('/api/v1/projects', (request, reply) => {
    const input = project.parse(request.body)
    return write(request, reply, 201, 'project.create', input, async (client, actor) => {
      const row = await requireRow(client,
        'insert into nexus.projects (name, created_by) values ($1,$2) returning *', [input.name, actor])
      await client.query("insert into nexus.project_members values ($1,$2,'owner')", [row.id, actor])
      await audit(client, actor, row.id, 'project.created', row.id, request.id)
      return row
    })
  })
  app.get('/api/v1/projects/:id', request => {
    const { id } = params.parse(request.params)
    return read(request, client => requireRow(client, 'select * from nexus.projects where id=$1', [id]))
  })
  app.patch('/api/v1/projects/:id', (request, reply) => {
    const { id } = params.parse(request.params)
    const input = project.parse(request.body)
    return write(request, reply, 200, `project.update:${id}`, input, async (client, actor) => {
      await projectForWrite(client, id)
      const row = await requireRow(client,
        'update nexus.projects set name=$2, updated_at=now() where id=$1 returning *', [id, input.name])
      await audit(client, actor, id, 'project.updated', id, request.id)
      return row
    })
  })
  app.post('/api/v1/projects/:id/archive', (request, reply) => {
    const { id } = params.parse(request.params)
    return write(request, reply, 200, `project.archive:${id}`, {}, async (client, actor) => {
      await projectForWrite(client, id)
      const row = await requireRow(client,
        'update nexus.projects set archived_at=now(), updated_at=now() where id=$1 returning *', [id])
      await audit(client, actor, id, 'project.archived', id, request.id)
      return row
    })
  })
  app.get('/api/v1/projects/:id/channels', request => {
    const { id } = params.parse(request.params)
    const { cursor, limit } = pagination.parse(request.query)
    return read(request, async client => {
      await requireRow(client, 'select id from nexus.projects where id=$1', [id])
      return page(client,
        'select * from nexus.channels where project_id=$1 and ($2::uuid is null or id > $2) order by id limit $3',
        [id, cursor], limit)
    })
  })
  app.post('/api/v1/projects/:id/channels', (request, reply) => {
    const { id } = params.parse(request.params)
    const input = channel.parse(request.body)
    return write(request, reply, 201, `channel.create:${id}`, input, async (client, actor) => {
      await projectForWrite(client, id)
      const row = await requireRow(client,
        'insert into nexus.channels (project_id,name,timezone) values ($1,$2,$3) returning *',
        [id, input.name, input.timezone])
      await audit(client, actor, id, 'channel.created', row.id, request.id)
      return row
    })
  })
  app.get('/api/v1/tasks', request => {
    const { project_id, cursor, limit } = taskQuery.parse(request.query)
    return read(request, async client => {
      await requireRow(client, 'select id from nexus.projects where id=$1', [project_id])
      return page(client,
        'select * from nexus.tasks where project_id=$1 and ($2::uuid is null or id > $2) order by id limit $3',
        [project_id, cursor], limit)
    })
  })
  app.post('/api/v1/tasks', (request, reply) => {
    const input = task.parse(request.body)
    return write(request, reply, 201, `task.create:${input.project_id}`, input, async (client, actor) => {
      await projectForWrite(client, input.project_id)
      const row = await requireRow(client,
        'insert into nexus.tasks (project_id,channel_id,title,description,priority) values ($1,$2,$3,$4,$5) returning *',
        [input.project_id, input.channel_id, input.title, input.description, input.priority])
      await taskEvent(client, actor, row, 'task.created')
      await audit(client, actor, row.project_id, 'task.created', row.id, request.id)
      return row
    })
  })
  app.get('/api/v1/tasks/:id', request => {
    const { id } = params.parse(request.params)
    const { cursor, limit } = pagination.parse(request.query)
    return read(request, async client => {
      const row = await requireRow(client, 'select * from nexus.tasks where id=$1', [id])
      const events = await page(client,
        'select * from nexus.task_events where task_id=$1 and ($2::uuid is null or id > $2) order by id limit $3',
        [id, cursor], limit)
      return { ...row, events }
    })
  })
  for (const action of ['retry', 'cancel'] as const) {
    app.post(`/api/v1/tasks/:id/${action}`, (request, reply) => {
      const { id } = params.parse(request.params)
      const { version } = actionBody.parse(request.body)
      return write(request, reply, 200, `task.${action}:${id}`, { version }, async (client, actor) => {
        const task = await requireRow(client, 'select * from nexus.tasks where id=$1', [id])
        await projectForWrite(client, task.project_id)
        const dispatched = await client.query("select 1 from nexus.employee_runs where task_id=$1", [id])
        if (dispatched.rowCount) throw new ApiError(409, 'DISPATCHED_TASK', 'Gunakan alur review untuk task yang sudah ditugaskan.')
        const allowed = action === 'retry' ? ['failed'] : ['pending', 'assigned', 'queued', 'awaiting_approval']
        const target = action === 'retry' ? 'queued' : 'cancelled'
        const { rows } = await client.query<typeof task>(
          `update nexus.tasks set status=$4, version=version+1, updated_at=now()
           where id=$1 and version=$2 and status=any($3::text[]) returning *`,
          [id, version, allowed, target])
        if (!rows[0]) throw new ApiError(409, 'INVALID_TRANSITION', 'Status atau versi task sudah berubah.')
        const event = action === 'retry' ? 'task.retried' : 'task.cancelled'
        await taskEvent(client, actor, rows[0], event)
        await audit(client, actor, task.project_id, event, id, request.id)
        return rows[0]
      })
    })
  }
  registerOfficeStatic(app)
  registerDrive(app, pool, settings.ownerId, settings.drive, settings.driveFetch)
  registerProduction(app, pool, settings.ownerId)
  registerContent(app, pool, settings.ownerId, settings.calendarAutomation)
  registerPublishing(app, pool, settings.ownerId)
  registerOperations(app, pool, settings.ownerId, settings.workflowToken)
  registerSecurityHeaders(app)
  registerAutomation(app, pool, settings.ownerId, settings.schedulerToken)
  app.register(websocket,{options:{maxPayload:1024}})
  app.register(async office=>registerOffice(office,pool,settings.ownerId,settings.telegram))
  registerEmployees(app, pool, settings.ownerId)
  registerManualTasks(app, pool, settings.ownerId)
  registerProfile(app,pool,settings.ownerId,settings.profileKey,settings.githubFetch)
  registerOrchestration(app, pool, settings.ownerId)
  registerTrackA(app, pool, settings.ownerId)
  registerTrackB(app, pool, settings.ownerId)
  registerSkills(app, pool, settings.ownerId, settings.githubFetch ?? fetch)
  return app
}
