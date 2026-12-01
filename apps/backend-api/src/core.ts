import type { PoolClient } from 'pg'
import { sha256 } from './auth.js'
import { ApiError } from './database.js'

type RecordRow = { id: string; project_id: string; status: string; archived_at: Date | null }

export async function requireRow(client: PoolClient, sql: string, args: unknown[]) {
  const { rows } = await client.query<RecordRow>(sql, args)
  if (!rows[0]) throw new ApiError(404, 'NOT_FOUND', 'Data tidak ditemukan.')
  return rows[0]
}

export async function projectForWrite(client: PoolClient, id: string) {
  const project = await requireRow(client,
    'select * from nexus.projects where id = $1 and nexus.has_project(id, true) for update', [id])
  if (project.archived_at) throw new ApiError(409, 'PROJECT_ARCHIVED', 'Project sudah diarsipkan.')
  return project
}

export async function audit(client: PoolClient, actor: string, project: string, action: string, resource: string, requestId: string) {
  await client.query(
    'insert into nexus.audit_logs (actor_id, project_id, action, resource_id, request_id) values ($1,$2,$3,$4,$5)',
    [actor, project, action, resource, requestId],
  )
}

export async function taskEvent(client: PoolClient, actor: string, task: RecordRow, event: string) {
  await client.query(
    'insert into nexus.task_events (actor_id, project_id, task_id, event_type, data) values ($1,$2,$3,$4,$5)',
    [actor, task.project_id, task.id, event, { status: task.status }],
  )
}

export async function idempotent(
  client: PoolClient, actor: string, operation: string, key: string,
  input: unknown, work: () => Promise<unknown>,
) {
  const fingerprint = sha256(JSON.stringify(input))
  await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [JSON.stringify([actor, operation, key])])
  const { rows } = await client.query<{ fingerprint: string; response: unknown }>(
    'select fingerprint, response from nexus.idempotency_keys where actor_id=$1 and operation=$2 and key=$3',
    [actor, operation, key],
  )
  if (rows[0]) {
    if (rows[0].fingerprint !== fingerprint) throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'Kunci sudah digunakan untuk data berbeda.')
    return rows[0].response
  }
  const result = await work()
  await client.query(
    'insert into nexus.idempotency_keys (actor_id, operation, key, fingerprint, response) values ($1,$2,$3,$4,$5)',
    [actor, operation, key, fingerprint, result],
  )
  return result
}

export async function page<T extends { id: string }>(
  client: PoolClient, sql: string, args: unknown[], limit: number,
) {
  const { rows } = await client.query<T>(sql, [...args, limit + 1])
  const items = rows.slice(0, limit)
  return { items, next_cursor: rows.length > limit ? items.at(-1)?.id : null }
}
