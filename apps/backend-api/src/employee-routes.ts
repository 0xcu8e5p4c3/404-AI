import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { getActor } from './auth.js'
import { audit, idempotent, projectForWrite, requireRow, taskEvent } from './core.js'
import { ApiError, transaction } from './database.js'
import { MAJELIS_AGENT_BY_SLUG, MAJELIS_AGENTS } from '../../../packages/agents/src/index.js'

const majelisSlugs = MAJELIS_AGENTS.map(agent => agent.slug)

const uuid = z.uuid()
const params = z.object({ id: uuid })
const project = z.object({ project_id: uuid })
const name = z.string().trim().min(1).max(120)
const instructions = z.string().trim().min(1).max(5000)
const idempotency = z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/)
const displayInput = project.extend({
  display_name: z.string().max(60).nullable(),
  display_description: z.string().max(200).nullable(),
}).strict()

/**
 * Normalisasi nama/deskripsi tampilan pekerja.
 * display_name/display_description hanya tampilan aplikasi (daftar pekerja,
 * nameplate 3D, log chat) — bukan konfigurasi AI. Slug, persona, API key
 * per peran, dan input dispatch tidak terpengaruh. String kosong setelah
 * trim berarti reset ke nama/deskripsi bawaan (null).
 */
export function normalizeDisplayField(value: string | null, maxLength: number): string | null {
  if (value === null) return null
  const trimmed = value.trim()
  if (!trimmed) return null
  if (trimmed.length > maxLength) {
    throw new ApiError(400, 'DISPLAY_TOO_LONG', `Teks tampilan maksimal ${maxLength} karakter.`)
  }
  return trimmed
}
const envelope = (request: FastifyRequest, data: unknown) => ({
  success: true, data, meta: { request_id: request.id, timestamp: new Date().toISOString() }, error: null,
})
type Command = (client: pg.PoolClient, actor: string) => Promise<unknown>

export function registerEmployees(app: FastifyInstance, pool: pg.Pool, ownerId: string) {
  const actorFor = (request: FastifyRequest) => getActor(pool, request.headers.authorization, ownerId)
  async function write(request: FastifyRequest, reply: FastifyReply, action: string, input: unknown, work: Command, status = 201) {
    const actor = await actorFor(request)
    const key = idempotency.parse(request.headers['idempotency-key'])
    const data = await transaction(pool, client => idempotent(client, actor, action, key, input, () => work(client, actor)), actor)
    return reply.code(status).send(envelope(request, data))
  }
  async function read(request: FastifyRequest, work: Command) {
    const actor = await actorFor(request)
    return envelope(request,await transaction(pool,client => work(client,actor),actor))
  }
  app.get('/api/v1/agents', async request => {
    await actorFor(request)
    return envelope(request, MAJELIS_AGENTS.map(agent => ({
      id: agent.id,
      slug: agent.slug,
      name: agent.name,
      role: agent.role,
      type: agent.type,
      api_key_env: agent.apiKeyEnv,
      credential_provider: agent.credentialProvider,
      tracks: agent.tracks,
      output_contract: agent.outputContract,
      persona: agent.persona,
      responsibilities: agent.responsibilities,
      sort_order: agent.sortOrder,
    })))
  })
  app.get('/api/v1/employees', request => {
    const { project_id } = project.parse(request.query)
    return read(request, async client => {
      await requireRow(client,'select id from nexus.projects where id=$1',[project_id])
      const { rows } = await client.query<{
        id:string;slug:string;name:string;role:string;display_name:string|null;display_description:string|null
        default_name:string;default_role:string;enabled:boolean;assigned:boolean;permissions:string[]
      }>(
        `select e.id,e.slug,coalesce(e.display_name,e.name) name,coalesce(e.display_description,e.role) role,
         e.display_name,e.display_description,e.name default_name,e.role default_role,
         e.enabled,coalesce(a.enabled,false) assigned,
         coalesce(a.permissions,array[]::text[]) permissions
         from nexus.employees e left join nexus.employee_assignments a on a.employee_id=e.id and a.project_id=$1
         where e.slug = any($2::text[])
         order by array_position($2::text[], e.slug)`,[project_id, majelisSlugs])
      return rows.map(row => {
        const meta = MAJELIS_AGENT_BY_SLUG.get(row.slug)
        return {
          ...row,
          type: meta?.type ?? 'llm',
          tracks: meta?.tracks ?? ['SHARED'],
          output_contract: meta?.outputContract ?? 'JSON',
          persona: meta?.persona ?? '',
          responsibilities: meta?.responsibilities ?? [],
          api_key_env: meta?.apiKeyEnv ?? null,
          sort_order: meta?.sortOrder ?? 99,
        }
      })
    })
  })
  app.post('/api/v1/employees/:id/assignment', (request,reply) => {
    const { id } = params.parse(request.params)
    const input = project.extend({ enabled:z.boolean() }).strict().parse(request.body)
    return write(request,reply,`employee.assignment:${id}:${input.project_id}`,input,async (client,actor) => {
      await projectForWrite(client,input.project_id)
      await requireRow(client,'select id from nexus.employees where id=$1 and enabled',[id])
      await client.query(
        `insert into nexus.employee_assignments(project_id,employee_id,enabled) values($1,$2,$3)
         on conflict(project_id,employee_id) do update set enabled=excluded.enabled`,[input.project_id,id,input.enabled])
      await audit(client,actor,input.project_id,'employee.assignment',id,request.id)
      return { ...input,employee_id:id }
    })
  })
  // Rename nama & deskripsi tampilan pekerja. Hanya tampilan aplikasi yang
  // disimpan di database; konfigurasi AI (slug, persona, API key, peran)
  // tidak berubah. Kirim null / string kosong untuk reset ke bawaan.
  app.patch('/api/v1/employees/:id/display', (request,reply) => {
    const { id } = params.parse(request.params)
    const input = displayInput.parse(request.body)
    const displayName = normalizeDisplayField(input.display_name, 60)
    const displayDescription = normalizeDisplayField(input.display_description, 200)
    const normalized = { project_id: input.project_id, display_name: displayName, display_description: displayDescription }
    return write(request,reply,`employee.display:${id}:${input.project_id}`,normalized,async (client,actor) => {
      await projectForWrite(client,input.project_id)
      const updated = await client.query<{
        id:string;slug:string;name:string;role:string;display_name:string|null;display_description:string|null
        default_name:string;default_role:string
      }>(
        `update nexus.employees set display_name=$2,display_description=$3
         where id=$1 and slug = any($4::text[])
         returning id,slug,coalesce(display_name,name) name,coalesce(display_description,role) role,
           display_name,display_description,name default_name,role default_role`,
        [id,displayName,displayDescription,majelisSlugs])
      if (!updated.rows[0]) throw new ApiError(404,'NOT_FOUND','Pekerja tidak ditemukan.')
      await audit(client,actor,input.project_id,'employee.display_updated',id,request.id)
      return updated.rows[0]
    },200)
  })
  app.post('/api/v1/skills', (request,reply) => {
    const input = project.extend({name,instructions}).strict().parse(request.body)
    return write(request,reply,`skill.create:${input.project_id}`,input,async (client,actor) => {
      await projectForWrite(client,input.project_id)
      const skill = await requireRow(client,'insert into nexus.skills(project_id,name) values($1,$2) returning *',
        [input.project_id,input.name])
      await client.query('insert into nexus.skill_versions(project_id,skill_id,version,instructions) values($1,$2,1,$3)',
        [input.project_id,skill.id,input.instructions])
      await audit(client,actor,input.project_id,'skill.created',skill.id,request.id)
      return { ...skill,version:1 }
    })
  })
  app.post('/api/v1/skills/:id/versions', (request,reply) => {
    const { id } = params.parse(request.params)
    const input = z.object({ instructions }).strict().parse(request.body)
    return write(request,reply,`skill.version:${id}`,input,async (client,actor) => {
      const skill = await requireRow(client,'select * from nexus.skills where id=$1',[id])
      await projectForWrite(client,skill.project_id)
      const { rows } = await client.query(
        `insert into nexus.skill_versions(project_id,skill_id,version,instructions)
         select $1,$2,coalesce(max(version),0)+1,$3 from nexus.skill_versions where skill_id=$2
         returning project_id,skill_id,version,created_at`,[skill.project_id,id,input.instructions])
      await audit(client,actor,skill.project_id,'skill.version_created',id,request.id)
      return rows[0]
    })
  })
  app.post('/api/v1/employees/:id/skills', (request,reply) => {
    const { id } = params.parse(request.params)
    const input = project.extend({skill_id:uuid,version:z.number().int().positive()}).strict().parse(request.body)
    return write(request,reply,`employee.skill:${id}:${input.project_id}`,input,async (client,actor) => {
      await projectForWrite(client,input.project_id)
      await client.query(
        `insert into nexus.skill_assignments values($1,$2,$3,$4)
         on conflict(project_id,employee_id,skill_id) do update set version=excluded.version`,
        [input.project_id,id,input.skill_id,input.version])
      await audit(client,actor,input.project_id,'employee.skill_assigned',id,request.id)
      return { ...input,employee_id:id }
    })
  })
  app.post('/api/v1/conversations', (request,reply) => {
    const input = project.extend({employee_id:uuid,title:name}).strict().parse(request.body)
    return write(request,reply,`conversation.create:${input.project_id}`,input,async (client,actor) => {
      await projectForWrite(client,input.project_id)
      const assignment = await client.query(
        'select 1 from nexus.employee_assignments where project_id=$1 and employee_id=$2 and enabled',[input.project_id,input.employee_id])
      if (!assignment.rowCount) throw new ApiError(409,'EMPLOYEE_DISABLED','Aktifkan penugasan pekerja untuk project ini.')
      return requireRow(client,
        'insert into nexus.conversations(project_id,employee_id,user_id,title) values($1,$2,$3,$4) returning *',
        [input.project_id,input.employee_id,actor,input.title])
    })
  })
  app.get('/api/v1/projects/:id/conversation-log',request=>{
    const {id}=params.parse(request.params)
    return read(request,async(client,actor)=>{
      await requireRow(client,'select id from nexus.projects where id=$1',[id])
      return (await client.query(
        `select m.id,m.sender,m.body,m.created_at,c.id conversation_id,c.title,coalesce(e.display_name,e.name) worker_name,e.slug,
          r.input->>'purpose' purpose
        from nexus.messages m join nexus.conversations c on c.id=m.conversation_id and c.user_id=$2
        join nexus.employees e on e.id=c.employee_id
        left join lateral (select input from nexus.employee_runs where conversation_id=c.id order by created_at,id limit 1) r on true
        where m.project_id=$1 and m.user_id=$2 order by m.created_at desc,m.id desc limit 80`,[id,actor])).rows.reverse()
    })
  })
  app.get('/api/v1/conversations/:id', request => {
    const { id } = params.parse(request.params)
    return read(request,async client => {
      const conversation = await requireRow(client,'select * from nexus.conversations where id=$1',[id])
      const { rows } = await client.query(
        `select id,sender,body,created_at from nexus.messages
         where conversation_id=$1 order by created_at desc,id desc limit 50`,[id])
      return {...conversation,messages:rows.reverse()}
    })
  })
  app.post('/api/v1/conversations/:id/messages', (request,reply) => {
    const { id } = params.parse(request.params)
    const input = z.union([
      z.strictObject({task_id:uuid,text:instructions}),
      z.strictObject({mode:z.literal('chat'),text:instructions}),
    ]).parse(request.body)
    const isChat = 'mode' in input
    return write(request,reply,`dispatcher.send:${id}`,input,async (client,actor) => {
      const context = await client.query<{project_id:string;employee_id:string}>(
        'select project_id,employee_id from nexus.conversations where id=$1',[id])
      const conversation = context.rows[0]
      if (!conversation) throw new ApiError(404,'NOT_FOUND','Percakapan tidak ditemukan.')
      await projectForWrite(client,conversation.project_id)
      // Input AI tetap memakai name/role asli (konfigurasi AI). Rename
      // display_name/display_description hanya mengubah tampilan aplikasi.
      const worker = await client.query<{name:string;role:string}>(
        `select e.name,e.role from nexus.employees e join nexus.employee_assignments a on e.id=a.employee_id
         where a.project_id=$1 and e.id=$2 and e.enabled and a.enabled and 'draft'=any(a.permissions)`,
        [conversation.project_id,conversation.employee_id])
      if (!worker.rows[0]) throw new ApiError(409,'EMPLOYEE_DISABLED','Penugasan pekerja tidak aktif.')
      if(isChat){
        const pending=await client.query(
          "select 1 from nexus.employee_runs where conversation_id=$1 and status in ('queued','running')",[id])
        if(pending.rowCount)throw new ApiError(409,'CHAT_BUSY','Tunggu jawaban untuk pesan sebelumnya.')
      }
      const task = isChat ? await requireRow(client,
        "insert into nexus.tasks(project_id,title,status) values($1,$2,'queued') returning *",
        [conversation.project_id,`Percakapan · ${worker.rows[0].name}`]) :
        (await client.query<Awaited<ReturnType<typeof requireRow>>>(
          `update nexus.tasks set status='queued',version=version+1,updated_at=now()
           where id=$1 and project_id=$2 and manual_employee_id is null and status in ('pending','assigned') returning *`,[input.task_id,conversation.project_id])).rows[0]
      if (!task) throw new ApiError(409,'TASK_NOT_DISPATCHABLE','Task harus berasal dari project ini dan siap ditugaskan.')
      const history = await client.query(
        `select sender,left(body,1500) body from nexus.messages where conversation_id=$1
         order by created_at desc,id desc limit 6`,[id])
      const skills = await client.query(
        `select v.skill_id,v.version,v.instructions from nexus.skill_assignments a
         join nexus.skill_versions v on v.project_id=a.project_id and v.skill_id=a.skill_id and v.version=a.version
         where a.project_id=$1 and a.employee_id=$2 order by v.skill_id limit 5`,
        [conversation.project_id,conversation.employee_id])
      await client.query(
        "insert into nexus.messages(project_id,conversation_id,user_id,sender,body) values($1,$2,$3,'owner',$4)",
        [conversation.project_id,id,actor,input.text])
      const run = await requireRow(client,
        `insert into nexus.employee_runs(project_id,task_id,employee_id,conversation_id,owner_id,input)
         values($1,$2,$3,$4,$5,$6) returning id,project_id,status`,
        [conversation.project_id,task.id,conversation.employee_id,id,actor,
          { employee:worker.rows[0], skills:skills.rows, history:history.rows.reverse(), text:input.text, ...(isChat ? {purpose: 'chat'} : {}) }])
      await taskEvent(client,actor,task,'task.dispatched')
      await audit(client,actor,conversation.project_id,'employee.dispatched',run.id,request.id)
      return run
    })
  })
  app.get('/api/v1/employee-runs/:id', request => {
    const { id } = params.parse(request.params)
    return read(request,async client => {
      const run = await requireRow(client,
        `select id,project_id,task_id,employee_id,status,output,review_reason,created_at,updated_at
         from nexus.employee_runs where id=$1 and owner_id=nexus.actor()`,[id])
      const { rows } = await client.query('select id,state,decided_at from nexus.approval_requests where run_id=$1',[id])
      return {...run,approval:rows[0] ?? null}
    })
  })
  app.post('/api/v1/approvals/:id/decision', (request,reply) => {
    const { id } = params.parse(request.params)
    const input = z.object({
      decision:z.enum(['approved','rejected']), reason:z.string().trim().max(1000).default(''),
      manual_output:instructions.optional(),
    }).strict().parse(request.body)
    return write(request,reply,`approval.decision:${id}`,input,async (client,actor) => {
      return decideEmployeeApproval(client,actor,id,input,request.id)
    })
  })
}

export async function decideEmployeeApproval(client:pg.PoolClient,actor:string,id:string,
  input:{decision:'approved'|'rejected';reason:string;manual_output?:string},requestId:string,calendarDecision=false){
  const result = await client.query<{id:string;project_id:string;run_id:string;task_id:string;output:string|null;conversation_id:string;purpose:string|null}>(
    `select a.id,a.project_id,a.run_id,r.task_id,r.output,r.conversation_id,r.input->>'purpose' purpose from nexus.approval_requests a
     join nexus.employee_runs r on r.id=a.run_id where a.id=$1 and r.owner_id=nexus.actor()`,[id])
  const item = result.rows[0]
  if (!item) throw new ApiError(404,'NOT_FOUND','Persetujuan tidak ditemukan.')
  if(!calendarDecision && ['schedule_item','schedule_week'].includes(item.purpose??'')){
    throw new ApiError(409,'CALENDAR_DECISION_REQUIRED','Putuskan usulan ini melalui kalender.')
  }
  await projectForWrite(client,item.project_id)
  if (input.manual_output && (item.output || input.decision !== 'approved')) {
    throw new ApiError(400,'MANUAL_OUTPUT_INVALID','Output manual hanya untuk persetujuan tanpa draft.')
  }
  if (input.decision === 'approved' && !item.output && !input.manual_output) {
    throw new ApiError(400,'OUTPUT_REQUIRED','Sertakan output manual untuk pekerjaan yang tidak memiliki draft.')
  }
  const changed = await client.query(
    "update nexus.approval_requests set state=$2,decided_at=now() where id=$1 and state='pending'",[id,input.decision])
  if (!changed.rowCount) throw new ApiError(409,'ALREADY_DECIDED','Persetujuan sudah diputuskan.')
  const state = input.decision === 'approved' ? 'completed' : 'cancelled'
  await client.query("update nexus.employee_runs set status=$2,output=coalesce(output,$3),updated_at=now() where id=$1",
    [item.run_id,state,input.manual_output])
  const task = await requireRow(client,
    `update nexus.tasks set status=$2,version=version+1,updated_at=now()
     where id=$1 and status='awaiting_approval' returning *`,[item.task_id,state])
  await client.query(
    'insert into nexus.approval_events(project_id,approval_id,actor_id,decision,reason) values($1,$2,$3,$4,$5)',
    [item.project_id,id,actor,input.decision,input.reason])
  await taskEvent(client,actor,task,`approval.${input.decision}`)
  await audit(client,actor,item.project_id,`approval.${input.decision}`,id,requestId)
  return { id,state:input.decision }
}
