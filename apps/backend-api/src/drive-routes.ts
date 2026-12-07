import type { FastifyInstance } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { getActor } from './auth.js'
import { ApiError } from './database.js'
import { GoogleDrive } from './google-drive.js'
import { GoogleOAuth, type DriveSettings } from './google-oauth.js'
import { buildMajelisDriveSegments, TRACK_A_EXPECTED_FILES, TRACK_B_EXPECTED_FILES } from './majelis-drive.js'
import { Storage, uploadQuery } from './storage.js'

declare module 'fastify' {
  interface FastifyRequest { driveActor: string }
}

const MAX_UPLOAD_BYTES = 16 * 1024 * 1024

export function registerDrive(app: FastifyInstance, pool: pg.Pool, ownerId: string, settings?: DriveSettings, request = fetch) {
  const oauth = settings && new GoogleOAuth(pool, settings, request)
  const requireOAuth = () => {
    if (!oauth) throw new ApiError(503, 'DRIVE_DISABLED', 'Integrasi Google Drive belum dikonfigurasi.')
    return oauth
  }
  const storage = new Storage(pool, async actor => new GoogleDrive(await requireOAuth().access(actor), request))
  const envelope = (id: string, data: unknown) => ({
    success: true, data, meta: { request_id: id, timestamp: new Date().toISOString() }, error: null,
  })

  async function profileOperation<T>(work:()=>Promise<T>){
    try{return await work()}
    catch(error){
      const {code}=error as {code?:string}
      if(code==='42P01'||code==='42703'){
        throw new ApiError(503,'DRIVE_PROFILE_MIGRATION_REQUIRED','Aktifkan migrasi 019 di database server.')
      }
      if(code==='55P03'||code==='57014'){
        throw new ApiError(503,'DRIVE_PROFILE_BUSY','Database sedang sibuk. Coba simpan lagi.')
      }
      throw error
    }
  }

  app.register(async routes => {
    routes.decorateRequest('driveActor', '')
    routes.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_, bytes, done) => done(null, bytes))
    routes.get('/api/v1/integrations/google-drive', async (request, reply) => {
      const actor = await getActor(pool, request.headers.authorization, ownerId)
      reply.header('Cache-Control', 'no-store')
      return envelope(request.id,oauth?await profileOperation(()=>oauth.status(actor)):{
        enabled:false,connected:false,profile_enabled:false,client_id:null,redirect_uri:null,
      })
    })
    routes.post('/api/v1/integrations/google-drive/client',{
      config:{rateLimit:{max:10,timeWindow:'1 minute'}},
    },async(request,reply)=>{
      const actor=await getActor(pool,request.headers.authorization,ownerId)
      const input=z.strictObject({
        client_id:z.string().trim().min(8).max(240).regex(/^[A-Za-z0-9_.-]+$/),
        client_secret:z.string().trim().min(8).max(512).regex(/^[\x21-\x7e]+$/),
      }).parse(request.body)
      reply.header('Cache-Control','no-store')
      const connection=requireOAuth()
      return envelope(request.id,await profileOperation(()=>connection.saveClient(actor,input.client_id,input.client_secret)))
    })
    routes.post('/api/v1/integrations/google-drive/authorize', {
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    }, async (request, reply) => {
      const actor = await getActor(pool, request.headers.authorization, ownerId)
      reply.header('Cache-Control', 'no-store')
      return envelope(request.id, { authorization_url: await requireOAuth().start(actor) })
    })
    routes.get('/api/v1/integrations/google-drive/callback', async (request, reply) => {
      reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer')
      const query = z.object({
        state: z.string().regex(/^[\w-]{43}$/),
        code: z.string().min(1).max(2048).optional(),
        error: z.string().optional(),
      }).parse(request.query)
      if (query.error || !query.code) throw new ApiError(400, 'DRIVE_CONSENT_DENIED', 'Persetujuan Google Drive tidak selesai.')
      await requireOAuth().complete(query.state, query.code)
      return envelope(request.id, { connected: true })
    })
    routes.post('/api/v1/media/upload', {
      bodyLimit: MAX_UPLOAD_BYTES, config: { rateLimit: { max: 12, timeWindow: '1 minute' } },
      onRequest: async request => {
        request.driveActor = await getActor(pool, request.headers.authorization, ownerId)
        requireOAuth()
      },
    }, async (request, reply) => {
      const { driveActor: actor } = request
      const input = uploadQuery.parse(request.query)
      const key = z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/).parse(request.headers['idempotency-key'])
      if (!Buffer.isBuffer(request.body)) throw new ApiError(415, 'INVALID_FILE_TYPE', 'Gunakan application/octet-stream.')
      const result = await storage.save(actor, input, request.body, key, request.id)
      return reply.code(201).send(envelope(request.id, result))
    })
    routes.get('/api/v1/integrations/google-drive/majelis-structure', async request => {
      const actor = await getActor(pool, request.headers.authorization, ownerId)
      const query = z.object({
        track: z.enum(['A', 'B']).default('A'),
        date: z.iso.date().default(new Date().toISOString().slice(0, 10)),
        leaf: z.string().trim().min(1).max(80).optional(),
      }).parse(request.query)
      const leafName = query.leaf ?? (query.track === 'A' ? 'Video_01' : 'Product_Name')
      const segments = buildMajelisDriveSegments({ track: query.track, date: query.date, leafName })
      const driveStatus = oauth ? await profileOperation(() => oauth.status(actor)) : { connected: false }
      return envelope(request.id, {
        track: query.track,
        connected: driveStatus.connected,
        segments,
        path: segments.join('/'),
        expected_files: query.track === 'A' ? TRACK_A_EXPECTED_FILES : TRACK_B_EXPECTED_FILES,
      })
    })
    routes.get('/api/v1/media/:id', async request => {
      const actor = await getActor(pool, request.headers.authorization, ownerId)
      const { id } = z.object({ id: z.uuid() }).parse(request.params)
      return envelope(request.id, await storage.lookup(actor, id))
    })
  })
}
