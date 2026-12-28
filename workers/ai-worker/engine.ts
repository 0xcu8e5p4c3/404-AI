import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import { taskEvent } from '../../apps/backend-api/src/core.js'
import { transaction } from '../../apps/backend-api/src/database.js'
import { ProviderError, type Draft, type DraftProvider, type Input, type ProviderResolutionFailure } from './provider.js'
import { currentWeekStartDate, extractWeeklyReportsFromText } from '../../packages/agents/src/weekly-report.js'

type Run = {
  id: string; project_id: string; task_id: string; employee_id: string; conversation_id: string;
  owner_id: string; input: Input; lease_token: string; status: 'queued' | 'running'
}
type Budget = { daily: number; monthly: number }

export class EmployeeEngine {
  constructor(
    private pool: pg.Pool,
    private actor: string,
    private budget: Budget,
    private resolveWorkerProvider?: (
      employeeId: string,
      client: pg.PoolClient,
    ) => Promise<DraftProvider | ProviderResolutionFailure | undefined>,
  ) {}

  async processOne(signal: AbortSignal) {
    const work = await transaction(this.pool, async client => {
      // Klaim run tertua langsung dari antrean. Query lama mengunci baris
      // project dulu (skip locked) sebelum mengambil run; bila baris itu
      // terkunci transaksi lain, antrean tidak pernah terambil tanpa jejak.
      // Mengunci baris run-nya saja cukup untuk mencegah request ganda.
      const {rows:runs} = await client.query<Run>(
        `select r.* from nexus.employee_runs r
         join nexus.projects p on p.id = r.project_id
         where r.owner_id=$1 and p.archived_at is null and p.paused_at is null
           and (r.status='queued' or (r.status='running' and r.lease_expires_at<=now()))
         order by r.created_at,r.id limit 1 for update of r skip locked`,[this.actor])
      const run = runs[0]
      if (!run) return null
      console.log(`[ai-worker] run terambil purpose=${run.input.purpose ?? 'draft'} run=${run.id} status=${run.status}`)
      if (run.status === 'running') {
        await client.query("update nexus.ai_usage set state='failed' where run_id=$1 and state='reserved'",[run.id])
        await this.review(client,run,null,'WORKER_INTERRUPTED')
        return {done:true} as const
      }
      const assignment = await client.query(
        `select 1 from nexus.employee_assignments a join nexus.employees e on e.id=a.employee_id
         where a.project_id=$1 and a.employee_id=$2 and a.enabled and e.enabled and 'draft'=any(a.permissions)`,
        [run.project_id,run.employee_id])
      // Provider dari API key pekerja itu sendiri; tanpa key fail-closed.
      // Konfigurasi Muse2API yang belum lengkap juga fail-closed dengan
      // alasan khusus, tanpa fallback ke provider/key lain.
      const resolution = assignment.rowCount && this.resolveWorkerProvider
        ? await this.resolveWorkerProvider(run.employee_id, client)
        : undefined
      const provider = resolution && 'draft' in resolution ? resolution : undefined
      const resolutionFailure = resolution && 'failureReason' in resolution ? resolution : undefined
      let reason = !assignment.rowCount
        ? 'EMPLOYEE_DISABLED'
        : resolutionFailure
          ? resolutionFailure.failureReason
          : 'NO_PROVIDER'
      if (provider) {
        const { rows:usage } = await client.query<{daily:number;monthly:number}>(
          `select count(*) filter(where created_at>=date_trunc('day',now(),'UTC'))::int daily,
           count(*)::int monthly from nexus.ai_usage where project_id=$1 and created_at>=date_trunc('month',now(),'UTC')`,
          [run.project_id])
        if (usage[0].daily < this.budget.daily && usage[0].monthly < this.budget.monthly) {
          const token = randomUUID()
          // Lease 300 detik: aman di atas timeout request Muse2API
          // (120 detik) plus satu retry transien cepat, agar run tidak
          // dianggap terputus selagi agent masih memproses jawaban.
          await client.query(
            `update nexus.employee_runs set status='running',lease_token=$2,lease_expires_at=now()+interval '300 seconds',
             updated_at=now() where id=$1`,[run.id,token])
          const task = await client.query<{id:string;project_id:string;status:string;archived_at:null}>(
            "update nexus.tasks set status='in_progress',version=version+1,updated_at=now() where id=$1 and status='queued' returning *",[run.task_id])
          if (!task.rows[0]) throw new Error('TASK_STATE_MISMATCH')
          await taskEvent(client,this.actor,task.rows[0],'task.started')
          await client.query(
            "insert into nexus.ai_usage(project_id,run_id,provider,model,state) values($1,$2,$3,$4,'reserved')",
            [run.project_id,run.id,provider.name,provider.model])
          return {done:false,run:{...run,lease_token:token},provider} as const
        }
        reason = 'USAGE_LIMIT'
      }
      // Kegagalan sebelum fetch ke Muse2API: catat alasannya agar jelas
      // request berhenti di sini, bukan di provider. Tanpa API key.
      console.error(
        `[ai-worker] run gagal sebelum request purpose=${run.input.purpose ?? 'draft'} run=${run.id} alasan=${reason}` +
          (reason === 'USAGE_LIMIT'
            ? ` budget_harian=${this.budget.daily} budget_bulanan=${this.budget.monthly} (keduanya harus > 0)`
            : ''),
      )
      await this.review(client,run,null,reason)
      return {done:true} as const
    },this.actor)
    if (!work) return false
    if (work.done) return true

    let draft: Draft | null = null
    let failureReason = 'PROVIDER_UNAVAILABLE'
    try {
      // conversation_id run adalah ID percakapan persisten aplikasi;
      // provider mengirimnya sebagai field `user` agar Side Chat Muse
      // yang sama dipakai ulang untuk percakapan ini.
      draft = await work.provider.draft({ ...work.run.input, conversation_id: work.run.conversation_id }, signal)
    } catch (error) {
      // Provider sudah melakukan retry terbatas untuk error transien.
      // Simpan hanya kode alasan aman; jangan log API key/detail upstream.
      if (error instanceof ProviderError) failureReason = error.reason
      console.error('Pemanggilan AI gagal:', failureReason)
    }
    await transaction(this.pool,async client => {
      await client.query('select id from nexus.projects where id=$1 for update',[work.run.project_id])
      const active = await client.query(
        "select 1 from nexus.employee_runs where id=$1 and lease_token=$2 and status='running' and lease_expires_at>now() for update",
        [work.run.id,work.run.lease_token])
      if (!active.rowCount) return
      await client.query(
        'update nexus.ai_usage set state=$2,input_tokens=$3,output_tokens=$4 where run_id=$1',
        [work.run.id,draft?'completed':'failed',draft?.inputTokens,draft?.outputTokens])
      await this.review(client,work.run,draft?.text ?? null,draft ? null : failureReason)
    },this.actor)
    return true
  }

  private async review(client: pg.PoolClient, run: Run, draft: string | null, reason: string | null) {
    const isChat=run.input.purpose==='chat'||run.input.purpose==='report'||run.input.purpose==='group'
    const status=isChat?(draft?'completed':'failed'):'awaiting_approval'
    await client.query(
      `update nexus.employee_runs set status=$4,output=$2,review_reason=$3,
       lease_token=null,lease_expires_at=null,updated_at=now() where id=$1`,[run.id,draft,reason,status])
    const task = await client.query<{id:string;project_id:string;status:string;archived_at:null}>(
      `update nexus.tasks set status=$2,version=version+1,updated_at=now()
       where id=$1 and status in ('queued','in_progress') returning *`,[run.task_id,status])
    if (!task.rows[0]) throw new Error('TASK_STATE_MISMATCH')
    await taskEvent(client,this.actor,task.rows[0],`task.${status}`)
    if (draft && run.input.purpose === 'group') {
      // Balasan grup masuk timeline grup bersama, bukan chat pribadi.
      await client.query(
        "insert into nexus.group_chat_messages(project_id,sender,worker_id,body) values($1,'worker',$2,$3)",
        [run.project_id, run.employee_id, draft],
      )
    } else if (draft) {
      const msg = await client.query<{ id: string }>(
        "insert into nexus.messages(project_id,conversation_id,user_id,sender,body) values($1,$2,$3,'employee',$4) returning id",
        [run.project_id, run.conversation_id, this.actor, draft],
      )
      const reports = extractWeeklyReportsFromText(draft)
      if (reports.length > 0) {
        const agentSlug = (run.input.employee.slug ?? run.input.employee.name).toLowerCase()
        const agentName = run.input.employee.name
        const fallbackWeek = currentWeekStartDate()
        for (const report of reports) {
          await client.query(
            `insert into nexus.weekly_reports(
               project_id, employee_id, agent_slug, agent_name, platform, week_start, metrics, revenue_usd, notes, source_message_id
             ) values ($1, $2, $3, $4, $5, $6::date, $7::jsonb, $8, $9, $10)`,
            [
              run.project_id,
              run.employee_id,
              agentSlug,
              agentName,
              report.platform,
              report.week_start ?? fallbackWeek,
              JSON.stringify(report.metrics),
              report.metrics.revenue_usd,
              report.notes ?? '',
              msg.rows[0]?.id ?? null,
            ],
          )
        }
      }
    }
    if (!isChat) await client.query('insert into nexus.approval_requests(project_id,run_id) values($1,$2)',[run.project_id,run.id])
    // Log tahapan tanpa API key dan tanpa isi pesan/jawaban.
    if (draft) {
      console.log(`[ai-worker] jawaban tersimpan purpose=${run.input.purpose ?? 'draft'} run=${run.id} panjang=${draft.length}`)
    } else if (reason) {
      console.error(`[ai-worker] run gagal purpose=${run.input.purpose ?? 'draft'} run=${run.id} alasan=${reason}`)
    }
  }
}
