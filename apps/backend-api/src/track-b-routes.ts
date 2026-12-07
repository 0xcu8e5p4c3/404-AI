import type { FastifyInstance } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { audit, projectForWrite, requireRow, taskEvent } from './core.js'
import { ApiError } from './database.js'
import { ownerHttp } from './owner-http.js'
import { MuseOrchestrator } from '../../../packages/agents/src/orchestrator.js'
import { MockTikTokAffiliateAdapter, rankProducts } from '../../../packages/agents/src/product-research.js'
import { resolveResearchAdapter } from '../../../packages/agents/src/tiktok-adapter.js'
import { AgentEnvelopeSchema } from '../../../packages/schemas/src/index.js'

const params = z.object({ id: z.uuid() })
const criteriaSchema = z.strictObject({
  category: z.string().trim().max(120).optional(),
  min_commission_rate: z.coerce.number().min(0).max(1).optional(),
  max_price_idr: z.coerce.number().nonnegative().optional(),
  min_sales_volume: z.coerce.number().int().nonnegative().optional(),
  voice_id: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/).default('default_voice'),
  target_date: z.iso.date().optional(),
})

export function registerTrackB(app: FastifyInstance, pool: pg.Pool, ownerId: string) {
  const http = ownerHttp(pool, ownerId)
  const muse = new MuseOrchestrator()
  const researchAdapter = resolveResearchAdapter({
    baseUrl: process.env.TIKTOK_AFFILIATE_API_BASE_URL,
    accessToken: process.env.TIKTOK_AFFILIATE_ACCESS_TOKEN,
    mock: new MockTikTokAffiliateAdapter(),
  })

  app.post('/api/v1/projects/:id/track-b/research', (request, reply) => {
    const { id } = params.parse(request.params)
    const input = criteriaSchema.parse(request.body ?? {})
    return http.read(request, async client => {
      await requireRow(client, 'select id from nexus.projects where id=$1', [id])
      const candidates = await researchAdapter.search(input)
      return {
        source: researchAdapter.source,
        ranked_products: rankProducts(candidates),
      }
    }).then(data => reply.code(200).send(data))
  })

  app.get('/api/v1/projects/:id/track-b/batches', request => {
    const { id } = params.parse(request.params)
    return http.read(request, async client => {
      await requireRow(client, 'select id from nexus.projects where id=$1', [id])
      const { rows } = await client.query(
        `select j.*, coalesce(
           (select json_agg(c.envelope order by c.step_index, c.created_at)
            from nexus.agent_contracts c where c.job_id = j.id), '[]'::json
         ) as contracts
         from nexus.orchestration_jobs j
         where j.project_id=$1 and j.track='B'
         order by j.created_at desc limit 20`,
        [id],
      )
      return rows
    })
  })

  app.post('/api/v1/projects/:id/track-b/produce', (request, reply) => {
    const { id } = params.parse(request.params)
    const input = criteriaSchema.parse(request.body ?? {})
    const targetDate = input.target_date ?? new Date().toISOString().slice(0, 10)

    return http.write(request, reply, `track-b.produce:${id}`, { ...input, targetDate }, async (client, actor) => {
      await projectForWrite(client, id)
      const candidates = rankProducts(await researchAdapter.search(input))
      const objective = `Riset & Produksi TikTok Affiliate (${input.category || 'Semua Kategori'})`
      const plan = muse.planJob(objective, 'B')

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
        }>("select room_key, context_summary, pinned_facts from nexus.room_memory where project_id=$1 and room_key='#track-b-affiliate'", [id])
      ).rows[0]

      const job = await requireRow(
        client,
        `insert into nexus.orchestration_jobs(project_id, owner_id, track, objective, status, current_step, pipeline_steps)
         values ($1, $2, 'B', $3, 'running', 0, $4::jsonb) returning *`,
        [id, actor, objective, JSON.stringify(plan.pipeline_steps)],
      )

      const museEnvelope = AgentEnvelopeSchema.parse({
        job_id: job.id,
        track: 'B',
        agent: 'Muse',
        status: 'completed',
        input: { criteria: input, target_date: targetDate },
        output: { ...plan, data_source: researchAdapter.source, candidate_count: candidates.length },
        errors: [],
        created_at: new Date().toISOString(),
      })

      await client.query(
        `insert into nexus.agent_contracts(project_id, job_id, step_index, track, agent_slug, status, envelope)
         values ($1, $2, 0, 'B', 'muse', 'completed', $3::jsonb)`,
        [id, job.id, JSON.stringify(museEnvelope)],
      )

      const danu = (
        await client.query<{ id: string; slug: string; name: string; role: string }>(
          "select id, slug, name, role from nexus.employees where slug='danu' and enabled",
        )
      ).rows[0]

      if (!danu) {
        throw new ApiError(409, 'AGENT_UNAVAILABLE', 'Agent Danu belum aktif.')
      }

      await client.query(
        `insert into nexus.employee_assignments(project_id, employee_id, enabled)
         values ($1, $2, true) on conflict (project_id, employee_id) do update set enabled=true`,
        [id, danu.id],
      )

      const task = await requireRow(
        client,
        `insert into nexus.tasks(project_id, title, description, status)
         values ($1, $2, $3, 'queued') returning *`,
        [id, `[Track B · Affiliate] ${objective.slice(0, 80)}`, `Target: ${targetDate} · Source: ${researchAdapter.source}`],
      )

      const conversation = await requireRow(
        client,
        `insert into nexus.conversations(project_id, employee_id, user_id, title)
         values ($1, $2, $3, $4) returning id`,
        [id, danu.id, actor, `Track B · ${targetDate}`],
      )

      const run = await requireRow(
        client,
        `insert into nexus.employee_runs(project_id, task_id, employee_id, conversation_id, owner_id, input)
         values ($1, $2, $3, $4, $5, $6) returning id, status`,
        [
          id,
          task.id,
          danu.id,
          conversation.id,
          actor,
          {
            employee: danu,
            text: `Analisis kandidat produk TikTok Affiliate berikut dan hasilkan MarketResearchJSON.`,
            skills: [],
            history: [],
            purpose: 'orchestration',
            isolated: {
              coreMemory: coreRow ?? { owner_preferences: '', visual_style: '', production_rules: '' },
              roomMemory: roomRow ?? { room_key: '#track-b-affiliate', context_summary: '', pinned_facts: [] },
              previousOutput: { candidates },
              explicitContext: { job_id: job.id, track: 'B', target_date: targetDate, voice_id: input.voice_id },
              requireJsonContract: true,
            },
          },
        ],
      )

      await taskEvent(client, actor, task, 'task.dispatched')
      await audit(client, actor, id, 'track_b.dispatched', job.id, request.id)

      return { job, muse_envelope: museEnvelope, candidates, first_run: run }
    })
  })
}
