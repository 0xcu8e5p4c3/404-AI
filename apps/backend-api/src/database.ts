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
  const check = await pool.query<{ migrated: boolean; safe: boolean }>(`
    select api.oid is not null and exists (
      select 1 from pg_class relation join pg_namespace schema on schema.oid = relation.relnamespace
      where schema.nspname = 'nexus' and relation.relname = 'projects' and relation.relkind = 'r'
    ) as migrated,
      not role.rolsuper and not role.rolbypassrls
      and pg_has_role(role.oid, api.oid, 'USAGE')
      and not exists (
        select 1 from pg_class relation join pg_namespace schema on schema.oid = relation.relnamespace
        where schema.nspname = 'nexus' and relation.relrowsecurity
          and pg_has_role(role.oid, relation.relowner, 'MEMBER')
      ) as safe
    from pg_roles role left join pg_roles api on api.rolname = 'nexus_api'
    where role.rolname = current_user
  `)
  if (!check.rows[0]?.migrated) {
    throw new ApiError(500, 'DB_MIGRATION_REQUIRED', 'Jalankan npm run migrate pada database yang sama.')
  }
  if (!check.rows[0].safe) {
    throw new ApiError(500, 'DB_RUNTIME_ROLE_REQUIRED', 'DATABASE_URL harus memakai role aplikasi seperti nexus_app dengan grant nexus_api.')
  }
}
