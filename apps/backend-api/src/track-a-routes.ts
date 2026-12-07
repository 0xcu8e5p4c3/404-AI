import type { FastifyInstance } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { audit, projectForWrite, requireRow, taskEvent } from './core.js'
import { ApiError } from './database.js'
import { ownerHttp } from './owner-http.js'
import { MuseOrchestrator } from '../../../packages/agents/src/orchestrator.js'
import { AgentEnvelopeSchema } from '../../../packages/schemas/src/index.js'

const params = z.object({ id: z.uuid() })
const produceInput = z.strictObject({
  topic: z.string().trim().min(2).max(1000),
  video_count: z.coerce.number().int().min(1).max(5).default(5),
  template: z.enum(['StoryVertical', 'HorrorVertical', 'EduFactVertical']).default('StoryVertical'),
  voice_id: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/).default('default_voice'),
  target_date: z.iso.date().optional(),
  // Gaya animasi opsional dari skill GitHub yang terpasang (nexus.agent_skills,
  // track 'A'). Hanya brief konteks untuk Nara/Bayu — renderer tetap Remotion.
  animation_skill: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(64).optional(),
})

export function registerTrackA(app: FastifyInstance, pool: pg.Pool, ownerId: string) {
  const http = ownerHttp(pool, ownerId)
  const muse = new MuseOrchestrator()

  app.get('/api/v1/projects/:id/track-a/batches', request => {
    const { id } = params.parse(request.params)
    return http.read(request, async client => {
      await requireRow(client, 'select id from nexus.projects where id=$1', [id])
      const { rows } = await client.query(
        `select j.*, coalesce(
           (select json_agg(c.envelope order by c.step_index, c.created_at)
            from nexus.agent_contracts c where c.job_id = j.id), '[]'::json
         ) as contracts
         from nexus.orchestration_jobs j
         where j.project_id=$1 and j.track='A'
         order by j.created_at desc limit 20`,
        [id],
      )
      return rows
    })
  })

  app.post('/api/v1/projects/:id/track-a/produce', (request, reply) => {
    const { id } = params.parse(request.params)
    const input = produceInput.parse(request.body)
    const targetDate = input.target_date ?? new Date().toISOString().slice(0, 10)

    return http.write(request, reply, `track-a.produce:${id}`, { ...input, targetDate }, async (client, actor) => {
      await projectForWrite(client, id)
      // Validasi gaya animasi: harus skill terpasang (track A, status installed).
      const skillRow = input.animation_skill
        ? (
          await client.query<{ name: string; description: string | null }>(
            "select name, description from nexus.agent_skills where project_id=$1 and track='A' and name=$2 and status='installed'",
            [id, input.animation_skill],
          )
        ).rows[0]
        : null
      if (input.animation_skill && !skillRow) {
        throw new ApiError(404, 'SKILL_NOT_FOUND', `Skill animasi "${input.animation_skill}" tidak ditemukan atau tidak aktif.`)
      }
      const plan = muse.planJob(input.topic, 'A')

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
        }>("select room_key, context_summary, pinned_facts from nexus.room_memory where project_id=$1 and room_key='#track-a-animation'", [id])
      ).rows[0]

      const job = await requireRow(
        client,
        `insert into nexus.orchestration_jobs(project_id, owner_id, track, objective, status, current_step, pipeline_steps)
         values ($1, $2, 'A', $3, 'running', 0, $4::jsonb) returning *`,
        [id, actor, input.topic, JSON.stringify(plan.pipeline_steps)],
      )

      const museEnvelope = AgentEnvelopeSchema.parse({
        job_id: job.id,
        track: 'A',
        agent: 'Muse',
        status: 'completed',
        input: {
          topic: input.topic,
          video_count: input.video_count,
          template: input.template,
          voice_id: input.voice_id,
          target_date: targetDate,
          animation_skill: input.animation_skill ?? null,
        },
        output: plan,
        errors: [],
        created_at: new Date().toISOString(),
      })

      await client.query(
        `insert into nexus.agent_contracts(project_id, job_id, step_index, track, agent_slug, status, envelope)
         values ($1, $2, 0, 'A', 'muse', 'completed', $3::jsonb)`,
        [id, job.id, JSON.stringify(museEnvelope)],
      )

      const arya = (
        await client.query<{ id: string; slug: string; name: string; role: string }>(
          "select id, slug, name, role from nexus.employees where slug='arya' and enabled",
        )
      ).rows[0]

      if (!arya) {
        throw new ApiError(409, 'AGENT_UNAVAILABLE', 'Agent Arya belum aktif.')
      }

      await client.query(
        `insert into nexus.employee_assignments(project_id, employee_id, enabled)
         values ($1, $2, true) on conflict (project_id, employee_id) do update set enabled=true`,
        [id, arya.id],
      )

      const task = await requireRow(
        client,
        `insert into nexus.tasks(project_id, title, description, status)
         values ($1, $2, $3, 'queued') returning *`,
        [
          id,
          `[Track A · ${input.video_count} Video] ${input.topic.slice(0, 80)}`,
          `Template: ${input.template} · Target: ${targetDate} · 1080x1920 30fps` +
            (skillRow ? ` · Gaya animasi: ${skillRow.name}` : ''),
        ],
      )

      const conversation = await requireRow(
        client,
        `insert into nexus.conversations(project_id, employee_id, user_id, title)
         values ($1, $2, $3, $4) returning id`,
        [id, arya.id, actor, `Track A · ${targetDate}`],
      )

      const run = await requireRow(
        client,
        `insert into nexus.employee_runs(project_id, task_id, employee_id, conversation_id, owner_id, input)
         values ($1, $2, $3, $4, $5, $6) returning id, status`,
        [
          id,
          task.id,
          arya.id,
          conversation.id,
          actor,
          {
            employee: arya,
            text: `Susun ProductionPlanJSON untuk ${input.video_count} video animasi berbeda bertopik: ${input.topic}.` +
              (skillRow
                ? ` Gaya animasi yang dipilih: ${skillRow.name} — ${skillRow.description ?? ''}. Jadikan gaya ini acuan visual Nara/Bayu; renderer tetap Remotion.`
                : ''),
            skills: [],
            history: [],
            purpose: 'orchestration',
            isolated: {
              coreMemory: coreRow ?? { owner_preferences: '', visual_style: '', production_rules: '' },
              roomMemory: roomRow ?? { room_key: '#track-a-animation', context_summary: '', pinned_facts: [] },
              previousOutput: plan,
              explicitContext: {
                job_id: job.id,
                track: 'A',
                video_count: input.video_count,
                template: input.template,
                voice_id: input.voice_id,
                target_date: targetDate,
                animation_skill: input.animation_skill ?? null,
              },
              requireJsonContract: true,
            },
          },
        ],
      )

      await taskEvent(client, actor, task, 'task.dispatched')
      await audit(client, actor, id, 'track_a.dispatched', job.id, request.id)

      return { job, muse_envelope: museEnvelope, first_run: run }
    })
  })
}
