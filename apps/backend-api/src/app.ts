import Fastify, { LogController, type FastifyReply, type FastifyRequest } from 'fastify'
import rateLimit from '@fastify/rate-limit'
import websocket from '@fastify/websocket'
import type pg from 'pg'
import { z } from 'zod'
import { exchangeTelegram, getActor } from './auth.js'
import { audit, idempotent, page, projectForWrite, requireRow } from './core.js'
import { ApiError, transaction } from './database.js'
import { registerEmployees } from './employee-routes.js'
import { registerGroupChat } from './group-chat-routes.js'
import { registerOffice, type TelegramSettings } from './office-routes.js'
import { registerOfficeStatic } from './office-static.js'
import { registerProfile } from './profile-routes.js'
import { registerWeeklyReports } from './weekly-report-routes.js'
import { registerWorkers } from './workers-routes.js'

const uuid = z.uuid()
const params = z.object({ id: uuid })
const name = z.string().trim().min(1).max(120)
const project = z.strictObject({ name })
const pagination = z.object({ cursor: uuid.optional(), limit: z.coerce.number().int().min(1).max(100).default(20) })
const keyHeader = z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/)

type Settings = {
  botToken: string
  ownerId: string
  logger?: boolean
  telegram?: TelegramSettings
  profileKey?: string
  githubFetch?: typeof fetch
}
type Work = (client: pg.PoolClient, actor: string) => Promise<unknown>

function output(request: FastifyRequest, data: unknown, error: unknown = null) {
  return { success: error === null, data, meta: { request_id: request.id, timestamp: new Date().toISOString() }, error }
}

export function buildApp(pool: pg.Pool, settings: Settings) {
  const app = Fastify({
    logger: settings.logger ?? false,
    bodyLimit: 32 * 1024,
    logController: new LogController({ disableRequestLogging: true }),
  })
  app.addHook('onResponse', async (request, reply) => {
    request.log.info({ method: request.method, route: request.routeOptions.url, status: reply.statusCode }, 'Request completed')
  })
  app.register(rateLimit, { max: 120, timeWindow: '1 minute' })

  const read = async (request: FastifyRequest, work: Work) => {
    const actor = await getActor(pool, request.headers.authorization, settings.ownerId)
    return output(request, await transaction(pool, client => work(client, actor), actor))
  }
  const write = async (
    request: FastifyRequest,
    reply: FastifyReply,
    status: number,
    operation: string,
    input: unknown,
    work: Work,
  ) => {
    const actor = await getActor(pool, request.headers.authorization, settings.ownerId)
    const key = keyHeader.parse(request.headers['idempotency-key'])
    const result = await transaction(
      pool,
      client => idempotent(client, actor, operation, key, input, () => work(client, actor)),
      actor,
    )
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
  app.setNotFoundHandler((request, reply) =>
    reply.code(404).send(output(request, null, { code: 'NOT_FOUND', message: 'Endpoint tidak ditemukan.' })),
  )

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
    return read(request, client =>
      page(client, 'select * from nexus.projects where ($1::uuid is null or id > $1) order by id limit $2', [cursor], limit),
    )
  })
  app.post('/api/v1/projects', (request, reply) => {
    const input = project.parse(request.body)
    return write(request, reply, 201, 'project.create', input, async (client, actor) => {
      const row = await requireRow(
        client,
        'insert into nexus.projects (name, created_by) values ($1,$2) returning *',
        [input.name, actor],
      )
      await client.query("insert into nexus.project_members values ($1,$2,'owner')", [row.id, actor])
      await audit(client, actor, row.id, 'project.created', row.id, request.id)
      return row
    })
  })
  app.patch('/api/v1/projects/:id', (request, reply) => {
    const { id } = params.parse(request.params)
    const input = project.parse(request.body)
    return write(request, reply, 200, `project.rename:${id}`, input, async (client, actor) => {
      await projectForWrite(client, id)
      const row = await requireRow(
        client,
        'update nexus.projects set name=$2, updated_at=now() where id=$1 returning *',
        [id, input.name],
      )
      await audit(client, actor, id, 'project.renamed', id, request.id)
      return row
    })
  })

  registerOfficeStatic(app)
  app.register(websocket, { options: { maxPayload: 1024 } })
  app.register(async office => registerOffice(office, pool, settings.ownerId, settings.telegram))
  registerEmployees(app, pool, settings.ownerId)
  registerGroupChat(app, pool, settings.ownerId)
  registerProfile(app, pool, settings.ownerId, settings.profileKey, settings.githubFetch)
  registerWeeklyReports(app, pool, settings.ownerId)
  registerWorkers(app, pool, settings.ownerId, settings.profileKey)
  return app
}
