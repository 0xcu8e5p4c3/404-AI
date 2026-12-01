import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { sceneSchema } from '../../../video/scene.js'
import { getActor } from './auth.js'
import { audit, idempotent, projectForWrite, requireRow } from './core.js'
import { ApiError, transaction } from './database.js'

const uuid = z.uuid()
const short = z.string().trim().min(1).max(160)
const normalized = short.transform(value => value.toLowerCase())
const tags = z.array(normalized).max(32).transform(values => [...new Set(values)].sort())
const category = z.enum(['CHARACTERS','BACKGROUNDS','PROPS','ILLUSTRATIONS'])
const scope = z.object({ project_id: uuid, channel_id: uuid })
const search = scope.extend({
  category, style: normalized, tags, context: normalized,
  aspect_ratio: z.number().positive().max(10).optional(),
}).strict()
const source = z.object({
  license: short, provider: short.optional(), model: short.optional(), prompt: z.string().max(5000).optional(),
}).strict()
const version = z.object({
  artifact_id: uuid, width: z.number().int().min(1).max(8192), height: z.number().int().min(1).max(8192), source,
})
const asset = search.omit({ aspect_ratio: true }).extend({ name: short, canonical: z.boolean().default(false), ...version.shape })
const render = scope.extend({ content_id: uuid, scene: sceneSchema, script_approved: z.literal(true) }).strict()
const header = z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/)
const envelope = (request: FastifyRequest, data: unknown) => ({
  success: true, data, meta: { request_id: request.id, timestamp: new Date().toISOString() }, error: null,
})
type Writer = (client: pg.PoolClient, actor: string) => Promise<unknown>

export function registerProduction(app: FastifyInstance, pool: pg.Pool, ownerId: string) {
  const auth = (request: FastifyRequest) => getActor(pool, request.headers.authorization, ownerId)
  async function write(request: FastifyRequest, reply: FastifyReply, operation: string, input: unknown, fn: Writer) {
    const actor = await auth(request)
    const key = header.parse(request.headers['idempotency-key'])
    const data = await transaction(pool, client => idempotent(client, actor, operation, key, input, () => fn(client, actor)), actor)
    return reply.code(201).send(envelope(request, data))
  }
  async function verifiedImage(client: pg.PoolClient, artifact: string, project: string, channel: string, expectedCategory: string) {
    return requireRow(client,
      `select id from nexus.file_artifacts where id=$1 and project_id=$2 and channel_id=$3 and category=$4
       and verified_at is not null and mime_type in ('image/png','image/jpeg') and size_bytes<=8388608`,
      [artifact, project, channel, expectedCategory],
    )
  }

  app.post('/api/v1/assets', (request, reply) => {
    const input = asset.parse(request.body)
    return write(request, reply, `asset.create:${input.project_id}`, input, async (client, actor) => {
      await projectForWrite(client, input.project_id)
      await verifiedImage(client, input.artifact_id, input.project_id, input.channel_id, input.category)
      const row = await requireRow(client,
        `insert into nexus.media_assets(project_id,channel_id,name,category,style,tags,context,canonical)
         values($1,$2,$3,$4,$5,$6,$7,$8) returning *`,
        [input.project_id,input.channel_id,input.name,input.category,input.style,input.tags,input.context,input.canonical],
      )
      await client.query(
        'insert into nexus.asset_versions values($1,$2,1,$3,$4,$5,$6,now())',
        [input.project_id,row.id,input.artifact_id,input.width,input.height,input.source],
      )
      await audit(client, actor, input.project_id, 'asset.created', row.id, request.id)
      return { ...row, version: 1, artifact_id: input.artifact_id }
    })
  })
  app.post('/api/v1/assets/:id/versions', (request, reply) => {
    const { id } = z.object({ id: uuid }).parse(request.params)
    const input = version.strict().parse(request.body)
    return write(request, reply, `asset.version:${id}`, input, async (client, actor) => {
      const { rows } = await client.query<{project_id:string;channel_id:string;category:string}>(
        'select project_id,channel_id,category from nexus.media_assets where id=$1',[id],
      )
      const item = rows[0]
      if (!item) throw new ApiError(404,'NOT_FOUND','Aset tidak ditemukan.')
      await projectForWrite(client,item.project_id)
      await verifiedImage(client,input.artifact_id,item.project_id,item.channel_id,item.category)
      const result = await client.query(
        `insert into nexus.asset_versions(project_id,asset_id,version,artifact_id,width,height,source)
         select $1,$2,coalesce(max(version),0)+1,$3,$4,$5,$6 from nexus.asset_versions where asset_id=$2 returning *`,
        [item.project_id,id,input.artifact_id,input.width,input.height,input.source],
      )
      await audit(client,actor,item.project_id,'asset.version_approved',id,request.id)
      return result.rows[0]
    })
  })
  app.post('/api/v1/assets/match', (request, reply) => {
    const input = search.parse(request.body)
    return write(request, reply, `asset.match:${input.project_id}`, input, async (client, actor) => {
      await projectForWrite(client,input.project_id)
      await requireRow(client,'select id from nexus.channels where project_id=$1 and id=$2',[input.project_id,input.channel_id])
      const { rows } = await client.query(
        `select a.id asset_id,v.version,v.artifact_id,f.sha256,cardinality(a.tags) score
         from nexus.media_assets a
         join lateral (select * from nexus.asset_versions where asset_id=a.id order by version desc limit 1) v on true
         join nexus.file_artifacts f on f.id=v.artifact_id
         where a.project_id=$1 and a.channel_id=$2 and a.category=$3 and a.style=$4 and a.context=$5 and a.tags @> $6::text[]
         and ($7::float is null or abs(v.width::float/v.height-$7)/$7<=0.1)
         order by a.canonical desc,cardinality(a.tags)-cardinality($6::text[]),a.id limit 1`,
        [input.project_id,input.channel_id,input.category,input.style,input.context,input.tags,input.aspect_ratio],
      )
      if (rows[0]) {
        await audit(client,actor,input.project_id,'asset.reuse_exact',rows[0].asset_id,request.id)
        return { decision: 'reuse_exact', candidate: rows[0] }
      }
      const job = await requireRow(client,
        'insert into nexus.asset_generation_requests(project_id,channel_id,requirements) values($1,$2,$3) returning *',
        [input.project_id,input.channel_id,input],
      )
      await audit(client,actor,input.project_id,'asset.generation_review',job.id,request.id)
      return { decision: 'generate_no_candidate', request: job }
    })
  })
  app.get('/api/v1/assets/:id', async request => {
    const actor = await auth(request)
    const { id } = z.object({ id: uuid }).parse(request.params)
    const result = await transaction(pool,async client => {
      const item = await requireRow(client,'select * from nexus.media_assets where id=$1',[id])
      const {rows} = await client.query(
        'select * from nexus.asset_versions where asset_id=$1 order by version desc limit 100',[id])
      const uses = await client.query<{count:string}>('select count(*) from nexus.asset_usage where asset_id=$1',[id])
      return {...item,versions:rows,usage_count:Number(uses.rows[0].count)}
    },actor)
    return envelope(request,result)
  })
  app.post('/api/v1/assets/generation-requests/:id/decision', (request,reply) => {
    const { id } = z.object({id:uuid}).parse(request.params)
    const input = z.discriminatedUnion('decision',[
      z.strictObject({decision:z.literal('fulfilled'),asset_id:uuid}),
      z.strictObject({decision:z.literal('rejected')}),
    ]).parse(request.body)
    return write(request,reply,`asset.generation.decision:${id}`,input,async (client,actor) => {
      const {rows} = await client.query<{project_id:string;channel_id:string;requirements:z.infer<typeof search>}>(
        'select project_id,channel_id,requirements from nexus.asset_generation_requests where id=$1',[id])
      const job = rows[0]
      if (!job) throw new ApiError(404,'NOT_FOUND','Permintaan aset tidak ditemukan.')
      await projectForWrite(client,job.project_id)
      if (input.decision === 'fulfilled') {
        const matches = await client.query(
          `select 1 from nexus.media_assets where id=$1 and project_id=$2 and channel_id=$3
           and category=$4 and style=$5 and context=$6 and tags @> $7::text[]`,
          [input.asset_id,job.project_id,job.channel_id,job.requirements.category,job.requirements.style,
            job.requirements.context,job.requirements.tags])
        if (!matches.rowCount) throw new ApiError(400,'ASSET_REQUIREMENTS_MISMATCH','Aset harus memenuhi konteks permintaan.')
      }
      const updated = await client.query(
        `update nexus.asset_generation_requests set state=$2,output_asset_id=$3
         where id=$1 and state='awaiting_review' returning id,state,output_asset_id`,
        [id,input.decision,input.decision==='fulfilled'?input.asset_id:null])
      if (!updated.rowCount) throw new ApiError(409,'ALREADY_DECIDED','Permintaan sudah diputuskan.')
      await audit(client,actor,job.project_id,`asset.generation.${input.decision}`,id,request.id)
      return updated.rows[0]
    })
  })
  app.post('/api/v1/render-jobs', (request, reply) => {
    const input = render.parse(request.body)
    return write(request, reply, `render.create:${input.project_id}`, input, async (client, actor) => {
      await projectForWrite(client,input.project_id)
      await requireRow(client,'select id from nexus.channels where project_id=$1 and id=$2',[input.project_id,input.channel_id])
      const content = await client.query('select id from nexus.content_items where id=$1 and project_id=$2 and channel_id=$3',
        [input.content_id,input.project_id,input.channel_id])
      if (content.rowCount) {
        const approved=await client.query(`select 1 from nexus.script_versions s join nexus.content_items i on i.id=s.content_id
          where s.content_id=$1 and s.content_revision=i.revision and s.approved_at is not null and s.scene=$2::jsonb
          and s.version=(select max(version) from nexus.script_versions where content_id=$1)`,[input.content_id,input.scene])
        if(!approved.rowCount)throw new ApiError(409,'SCRIPT_APPROVAL_REQUIRED','Gunakan snapshot naskah terbaru yang telah disetujui.')
      }
      const result = await client.query(
        `insert into nexus.render_jobs(project_id,channel_id,content_id,manifest)
         values($1,$2,$3,$4) returning id,project_id,channel_id,content_id,state,progress,created_at`,
        [input.project_id,input.channel_id,input.content_id,input.scene],
      )
      const job = result.rows[0]
      for (const scene of input.scene.scenes) {
        const refs = [
          ...scene.props.map(p=>({ref:p.media,categories:['PROPS','ILLUSTRATIONS']})),
          ...(scene.character ? [{ref:scene.character.media,categories:['CHARACTERS']}] : []),
          ...(typeof scene.background === 'string' ? [] : [{ref:scene.background,categories:['BACKGROUNDS']}]),
        ]
        for (const {ref,categories} of refs) {
          const found = await client.query(
            `select 1 from nexus.asset_versions v join nexus.media_assets a on a.id=v.asset_id
             join nexus.file_artifacts f on f.id=v.artifact_id
             where v.project_id=$1 and a.channel_id=$2 and v.asset_id=$3 and v.version=$4
             and f.id=$5 and f.sha256=$6 and f.verified_at is not null and a.category=any($7::text[])`,
            [input.project_id,input.channel_id,ref.assetId,ref.version,ref.artifactId,ref.sha256,categories],
          )
          if (!found.rowCount) throw new ApiError(400,'INVALID_ASSET_VERSION','Versi aset tidak sesuai dengan channel atau checksum.')
          await client.query('insert into nexus.asset_usage values($1,$2,$3,$4,$5) on conflict do nothing',
            [input.project_id,job.id,ref.assetId,ref.version,scene.id])
        }
      }
      await audit(client,actor,input.project_id,'render.queued',job.id,request.id)
      return job
    })
  })
  app.post('/api/v1/render-jobs/:id/retry', (request,reply) => {
    const {id} = z.object({id:uuid}).parse(request.params)
    return write(request,reply,`render.retry:${id}`,{},async (client,actor) => {
      const job = await requireRow(client,'select id,project_id,state as status from nexus.render_jobs where id=$1',[id])
      await projectForWrite(client,job.project_id)
      if (job.status!=='failed') throw new ApiError(409,'RENDER_NOT_FAILED','Hanya render gagal dapat diulang secara manual.')
      const retry = await requireRow(client,
        `insert into nexus.render_jobs(project_id,channel_id,content_id,manifest,retry_of)
         select project_id,channel_id,content_id,manifest,id from nexus.render_jobs where id=$1
         returning id,project_id,channel_id,content_id,retry_of,state,progress,created_at`,[id])
      await client.query(
        `insert into nexus.asset_usage(project_id,render_job_id,asset_id,version,scene_id)
         select project_id,$2,asset_id,version,scene_id from nexus.asset_usage where render_job_id=$1`,[id,retry.id])
      await audit(client,actor,job.project_id,'render.retry',retry.id,request.id)
      return retry
    })
  })
  app.get('/api/v1/projects/:id/notifications', async request => {
    const actor = await auth(request)
    const {id} = z.object({id:uuid}).parse(request.params)
    return envelope(request,await transaction(pool,async client => {
      await requireRow(client,'select id from nexus.projects where id=$1',[id])
      const {rows} = await client.query(
        'select * from nexus.notifications where project_id=$1 order by created_at desc,id desc limit 50',[id])
      return rows
    },actor))
  })
  app.get('/api/v1/render-jobs/:id', async request => {
    const actor = await auth(request)
    const { id } = z.object({ id: uuid }).parse(request.params)
    return envelope(request,await transaction(pool,async client => {
      const job = await requireRow(client,
        `select id,project_id,channel_id,content_id,retry_of,state,progress,manifest,result,error_code,created_at,updated_at
         from nexus.render_jobs where id=$1`,[id])
      const {rows} = await client.query(
        `select attempt,worker_version,state,error_code,started_at,finished_at
         from nexus.render_attempts where job_id=$1 order by attempt`,[id])
      return {...job,attempts:rows}
    },actor))
  })
}
