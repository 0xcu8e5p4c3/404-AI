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
