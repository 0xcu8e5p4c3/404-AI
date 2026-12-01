import { readdir, readFile } from 'node:fs/promises'
import { sha256 } from './auth.js'
import { createPool, transaction } from './database.js'

const url = process.env.MIGRATION_DATABASE_URL
if (!url) throw new Error('MIGRATION_DATABASE_URL diperlukan.')
const pool = createPool(url)

try {
  const dir = new URL('../../../../database/migrations/', import.meta.url)
  const files = (await readdir(dir)).filter(name => /^\d+_.+\.sql$/.test(name)).sort()
  await transaction(pool, async client => {
    await client.query("select pg_advisory_xact_lock(hashtextextended('nexus_schema_migrations', 0))")
    await client.query('create schema if not exists nexus_migration')
    await client.query(`create table if not exists nexus_migration.applied (
      filename text primary key, checksum text not null, applied_at timestamptz not null default now()
    )`)
    for (const name of files) {
      const sql = await readFile(new URL(name, dir), 'utf8')
      const checksum = sha256(sql)
      const { rows } = await client.query<{ checksum: string }>(
        'select checksum from nexus_migration.applied where filename=$1', [name],
      )
      if (rows[0]) {
        if (rows[0].checksum !== checksum) throw new Error(`Checksum migration berubah: ${name}`)
        continue
      }
      await client.query(sql)
      await client.query('insert into nexus_migration.applied (filename,checksum) values ($1,$2)', [name, checksum])
      console.log('Applied', name)
    }
  })
} catch (error) {
  console.error('Migration gagal:', (error as { code?: string }).code ?? (error as Error).message)
  process.exitCode = 1
} finally {
  await pool.end()
}
