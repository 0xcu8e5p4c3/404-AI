import pg, { type PoolClient } from 'pg'

export function createPool(connectionString: string) {
  return new pg.Pool({ connectionString, max: 5, connectionTimeoutMillis: 3000, statement_timeout: 5000 })
}

export async function transaction<T>(
  pool: pg.Pool,
  work: (client: PoolClient) => Promise<T>,
  actor?: string,
): Promise<T> {
  const client = await pool.connect()
  let discard = false
  try {
    await client.query('begin')
    if (actor) await client.query("select set_config('nexus.actor_id', $1, true)", [actor])
    const result = await work(client)
    await client.query('commit')
    return result
  } catch (error) {
    try {
      await client.query('rollback')
    } catch {
      discard = true
    }
    throw error
  } finally {
    client.release(discard)
  }
}

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
  }
}

export async function assertScopedRole(pool: pg.Pool) {
  const check = await pool.query<{ safe: boolean }>(`
    select not role.rolsuper and not role.rolbypassrls
      and pg_has_role(role.oid, 'nexus_api', 'USAGE')
      and not exists (
        select 1 from pg_class relation join pg_namespace schema on schema.oid = relation.relnamespace
        where schema.nspname = 'nexus' and relation.relrowsecurity
          and pg_has_role(role.oid, relation.relowner, 'MEMBER')
      ) as safe
    from pg_roles role where role.rolname = current_user
  `)
  if (!check.rows[0]?.safe) throw new Error('Unsafe database role')
}
