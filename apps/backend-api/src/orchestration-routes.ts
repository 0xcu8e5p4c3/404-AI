import type { FastifyInstance } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { audit, projectForWrite, requireRow, taskEvent } from './core.js'
import { ApiError } from './database.js'
import { ownerHttp } from './owner-http.js'
import { MuseOrchestrator } from '../../../packages/agents/src/orchestrator.js'
import {
  AgentEnvelopeSchema,
  CoreMemorySchema,
  RoomMemorySchema,
} from '../../../packages/schemas/src/index.js'

const params = z.object({ id: z.uuid() })
const orchestrateInput = z.strictObject({
  command: z.string().trim().min(1).max(3000),
  track: z.enum(['A', 'B']).optional(),
  room_key: z.string().trim().min(1).max(64).default('#majelis-umum'),
})

export function registerOrchestration(app: FastifyInstance, pool: pg.Pool, ownerId: string) {
  const http = ownerHttp(pool, ownerId)
  const muse = new MuseOrchestrator()

  app.get('/api/v1/projects/:id/memory/core', request => {
    const { id } = params.parse(request.params)
    return http.read(request, async client => {
      await requireRow(client, 'select id from nexus.projects where id=$1', [id])
      const { rows } = await client.query(
        'select project_id, owner_preferences, visual_style, production_rules, updated_at from nexus.core_memory where project_id=$1',
        [id],
      )
      return rows[0] ?? {
        project_id: id,
        owner_preferences: '',
        visual_style: '',
        production_rules: '',
        updated_at: null,
      }
    })
  })

  app.post('/api/v1/projects/:id/memory/core', (request, reply) => {
    const { id } = params.parse(request.params)
    const input = CoreMemorySchema.parse(request.body)
    return http.write(request, reply, `memory.core.save:${id}`, input, async (client, actor) => {
      await projectForWrite(client, id)
      const row = await requireRow(
        client,
        `insert into nexus.core_memory(project_id, owner_preferences, visual_style, production_rules)
         values ($1, $2, $3, $4)
         on conflict (project_id) do update set
           owner_preferences = excluded.owner_preferences,
           visual_style = excluded.visual_style,
           production_rules = excluded.production_rules,
           updated_at = now()
         returning *`,
        [id, input.owner_preferences, input.visual_style, input.production_rules],
      )
      await audit(client, actor, id, 'memory.core_updated', id, request.id)
      return row
    }, 200)
  })

  app.get('/api/v1/projects/:id/memory/rooms', request => {
    const { id } = params.parse(request.params)
    return http.read(request, async client => {
      await requireRow(client, 'select id from nexus.projects where id=$1', [id])
      const { rows } = await client.query(
        'select project_id, room_key, context_summary, pinned_facts, updated_at from nexus.room_memory where project_id=$1 order by room_key',
        [id],
      )
      return rows
    })
  })

  app.post('/api/v1/projects/:id/memory/rooms', (request, reply) => {
    const { id } = params.parse(request.params)
    const input = RoomMemorySchema.parse(request.body)
    return http.write(request, reply, `memory.room.save:${id}:${input.room_key}`, input, async (client, actor) => {
      await projectForWrite(client, id)
      const row = await requireRow(
        client,
        `insert into nexus.room_memory(project_id, room_key, context_summary, pinned_facts)
         values ($1, $2, $3, $4::jsonb)
         on conflict (project_id, room_key) do update set
           context_summary = excluded.context_summary,
           pinned_facts = excluded.pinned_facts,
           updated_at = now()
         returning *`,
        [id, input.room_key, input.context_summary, JSON.stringify(input.pinned_facts)],
      )
      await audit(client, actor, id, 'memory.room_updated', id, request.id)
      return row
    }, 200)
  })

  app.get('/api/v1/projects/:id/orchestrations', request => {
    const { id } = params.parse(request.params)
    return http.read(request, async client => {
      await requireRow(client, 'select id from nexus.projects where id=$1', [id])
      const { rows } = await client.query(
        `select j.*, coalesce(
           (select json_agg(c.envelope order by c.step_index, c.created_at)
            from nexus.agent_contracts c where c.job_id = j.id), '[]'::json
         ) as contracts
         from nexus.orchestration_jobs j
         where j.project_id=$1
         order by j.created_at desc limit 25`,
        [id],
      )
      return rows
    })
  })

  app.post('/api/v1/projects/:id/orchestrate', (request, reply) => {
    const { id } = params.parse(request.params)
    const input = orchestrateInput.parse(request.body)
    return http.write(request, reply, `orchestrate.start:${id}`, input, async (client, actor) => {
      await projectForWrite(client, id)
      const plan = muse.planJob(input.command, input.track)

      // Load Core Memory & Room Memory for isolated sub-agent context
      const coreRow = (
        await client.query<{
          owner_preferences: string
          visual_style: string
          production_rules: string
        }>('select owner_preferences, visual_style, production_rules from nexus.core_memory where project_id=$1', [id])
      ).rows[0]

      const roomRow = (
        await client.query<{
          room_key: string
          context_summary: string
          pinned_facts: string[]
        }>('select room_key, context_summary, pinned_facts from nexus.room_memory where project_id=$1 and room_key=$2', [
          id,
          input.room_key,
        ])
      ).rows[0]

      const job = await requireRow(
        client,
        `insert into nexus.orchestration_jobs(project_id, owner_id, track, objective, status, current_step, pipeline_steps)
         values ($1, $2, $3, $4, 'running', 0, $5::jsonb) returning *`,
        [id, actor, plan.track, plan.objective, JSON.stringify(plan.pipeline_steps)],
      )

      const museEnvelope = AgentEnvelopeSchema.parse({
        job_id: job.id,
        track: plan.track,
        agent: 'Muse',
        status: 'completed',
        input: { command: input.command, room_key: input.room_key },
        output: plan,
        errors: [],
        created_at: new Date().toISOString(),
      })

      await client.query(
        `insert into nexus.agent_contracts(project_id, job_id, step_index, track, agent_slug, status, envelope)
         values ($1, $2, 0, $3, 'muse', 'completed', $4::jsonb)`,
        [id, job.id, plan.track, JSON.stringify(museEnvelope)],
      )

      // Dispatch ONLY the first step agent (plan.next_agent) with Context Isolation
      const nextEmployee = (
        await client.query<{ id: string; slug: string; name: string; role: string }>(
          `select e.id, e.slug, e.name, e.role from nexus.employees e
           where e.slug=$1 and e.enabled`,
          [plan.next_agent],
        )
      ).rows[0]

      if (!nextEmployee) {
        throw new ApiError(409, 'AGENT_UNAVAILABLE', `Agent ${plan.next_agent} belum aktif.`)
      }

      await client.query(
        `insert into nexus.employee_assignments(project_id, employee_id, enabled)
         values ($1, $2, true) on conflict (project_id, employee_id) do update set enabled=true`,
        [id, nextEmployee.id],
      )

      const task = await requireRow(
        client,
        `insert into nexus.tasks(project_id, title, description, status)
         values ($1, $2, $3, 'queued') returning *`,
        [id, `[Track ${plan.track}] ${plan.objective.slice(0, 90)}`, plan.deliverable_target],
      )

      const conversation = await requireRow(
        client,
        `insert into nexus.conversations(project_id, employee_id, user_id, title)
         values ($1, $2, $3, $4) returning id`,
        [id, nextEmployee.id, actor, `Track ${plan.track} · ${nextEmployee.name}`],
      )

      const run = await requireRow(
        client,
        `insert into nexus.employee_runs(project_id, task_id, employee_id, conversation_id, owner_id, input)
         values ($1, $2, $3, $4, $5, $6) returning id, status`,
        [
          id,
          task.id,
          nextEmployee.id,
          conversation.id,
          actor,
          {
            employee: nextEmployee,
            text: `Jalankan langkah pertama Track ${plan.track} untuk objektif: ${plan.objective}`,
            skills: [],
            history: [],
            purpose: 'orchestration',
            isolated: {
              coreMemory: coreRow ?? { owner_preferences: '', visual_style: '', production_rules: '' },
              roomMemory: roomRow ?? { room_key: input.room_key, context_summary: '', pinned_facts: [] },
              previousOutput: plan,
              explicitContext: { job_id: job.id, track: plan.track },
              requireJsonContract: true,
            },
          },
        ],
      )

      await taskEvent(client, actor, task, 'task.dispatched')
      await audit(client, actor, id, 'orchestration.started', job.id, request.id)

      return { job, muse_envelope: museEnvelope, first_run: run }
    })
  })
}
