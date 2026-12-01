import { randomUUID } from 'node:crypto'
import type pg from 'pg'
import type { SceneDocument } from '../../../video/scene.js'
import { ApiError, transaction } from './database.js'

export type RenderJob = {
  id: string; project_id: string; channel_id: string; content_id: string; attempt: number
  lease_token: string; manifest: SceneDocument
}
const maxAttempts = 3
const expired = () => new ApiError(409, 'LEASE_LOST', 'Lease render sudah tidak aktif.')

export class RenderQueue {
  constructor(private pool: pg.Pool, private actor: string) {}

  async claim(workerVersion: string) {
    return transaction(this.pool, async client => {
      const result = await client.query<RenderJob>(
        `select job.* from nexus.render_jobs job join nexus.projects p on p.id=job.project_id
         where p.archived_at is null and p.paused_at is null and
           ((job.state='queued' and job.available_at<=now()) or (job.state='running' and job.lease_expires_at<=now()))
         order by (job.attempt >= $1) desc, job.available_at, job.created_at
         limit 1 for update of job skip locked`, [maxAttempts],
      )
      const job = result.rows[0]
      if (!job) return null
      if (job.lease_token) await client.query(
        `update nexus.render_attempts set state='expired',error_code='LEASE_EXPIRED',finished_at=now()
         where job_id=$1 and attempt=$2 and state='running'`, [job.id, job.attempt],
      )
      if (job.attempt >= maxAttempts) {
        await client.query(
          `update nexus.render_jobs set state='failed',error_code='LEASE_EXPIRED',
           lease_token=null,lease_expires_at=null,updated_at=now() where id=$1`, [job.id],
        )
        await client.query(
          "insert into nexus.notifications(project_id,event_type,resource_id) values($1,'render.failed',$2)",[job.project_id,job.id])
        return null
      }
      const token = randomUUID()
      const claimed = await client.query<RenderJob>(
        `update nexus.render_jobs set state='running',lease_token=$2,lease_expires_at=now()+interval '90 seconds',
         attempt=attempt+1,progress=0,error_code=null,updated_at=now() where id=$1 returning *`, [job.id, token],
      )
      await client.query(
        `insert into nexus.render_attempts (project_id,job_id,attempt,worker_version,state)
         values ($1,$2,$3,$4,'running')`, [job.project_id, job.id, claimed.rows[0].attempt, workerVersion],
      )
      return claimed.rows[0]
    }, this.actor)
  }

  async heartbeat(job: RenderJob, progress: number) {
    const result = await transaction(this.pool, client => client.query(
      `update nexus.render_jobs j set progress=greatest(progress,$3),lease_expires_at=now()+interval '90 seconds',updated_at=now()
       where id=$1 and lease_token=$2 and state='running' and lease_expires_at>now()
       and exists (select 1 from nexus.projects p where p.id=j.project_id and p.archived_at is null and p.paused_at is null)`,
      [job.id, job.lease_token, Math.min(99, Math.max(0, Math.round(progress)))],
    ), this.actor)
    if (!result.rowCount) throw expired()
  }

  async settle(job: RenderJob, result: { artifacts: unknown; qc: unknown } | { errorCode: string; retry: boolean }) {
    await transaction(this.pool, async client => {
      const success = 'artifacts' in result
      const state = success ? 'verified' : result.retry && job.attempt < maxAttempts ? 'queued' : 'failed'
      const error = success ? null : result.errorCode
      const changed = await client.query(
        `update nexus.render_jobs set state=$3,result=$4,error_code=$5,progress=case when $3='verified' then 100 else progress end,
         lease_token=null,lease_expires_at=null,available_at=now()+$6*interval '1 second',updated_at=now()
         where id=$1 and lease_token=$2 and state='running' and lease_expires_at>now()
         and ($3<>'verified' or exists (select 1 from nexus.projects p where p.id=render_jobs.project_id and p.archived_at is null and p.paused_at is null))`,
        [job.id, job.lease_token, state, success ? result : null, error, 10 * 2 ** job.attempt],
      )
      if (!changed.rowCount) throw expired()
      await client.query(
        `update nexus.render_attempts set state=$3,error_code=$4,finished_at=now() where job_id=$1 and attempt=$2`,
        [job.id, job.attempt, success ? 'verified' : 'failed', error],
      )
      if (state !== 'queued') await client.query(
        'insert into nexus.notifications(project_id,event_type,resource_id) values($1,$2,$3)',
        [job.project_id,`render.${state}`,job.id],
      )
    }, this.actor)
  }
}
