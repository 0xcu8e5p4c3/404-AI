import { createHash } from 'node:crypto'
import type pg from 'pg'
import { z } from 'zod'
import { audit, projectForWrite, requireRow } from './core.js'
import { ApiError, transaction } from './database.js'
import { type GoogleDrive } from './google-drive.js'

const contentCategories = ['SCRIPT', 'STORYBOARD', 'AUDIO', 'SUBTITLE', 'DRAFT', 'FINAL', 'THUMBNAIL'] as const
const assetCategories = ['CHARACTERS', 'BACKGROUNDS', 'PROPS', 'ILLUSTRATIONS'] as const
const types: Readonly<Record<string, readonly string[]>> = {
  SCRIPT: ['text/plain', 'application/json'],
  STORYBOARD: ['text/plain', 'application/json'],
  AUDIO: ['audio/wav', 'audio/mpeg'],
  SUBTITLE: ['text/plain', 'application/x-subrip', 'text/x-ssa'],
  DRAFT: ['video/mp4'], FINAL: ['video/mp4'],
  THUMBNAIL: ['image/png', 'image/jpeg'],
  CHARACTERS: ['image/png', 'image/jpeg'], BACKGROUNDS: ['image/png', 'image/jpeg'],
  PROPS: ['image/png', 'image/jpeg'], ILLUSTRATIONS: ['image/png', 'image/jpeg'],
  REPORTS: ['text/plain', 'application/json'],
}
export const uploadQuery = z.strictObject({
  project_id: z.uuid(), channel_id: z.uuid(), content_id: z.uuid().optional(),
  category: z.enum([...contentCategories, ...assetCategories, 'REPORTS']),
  name: z.string().trim().min(1).max(200).refine(name => !/[\/\\\p{Cc}]/u.test(name) && !['.', '..'].includes(name)),
  mime_type: z.string().max(64),
}).refine(query => {
  const forContent = contentCategories.some(category => category === query.category)
  return forContent === Boolean(query.content_id) && types[query.category].includes(query.mime_type)
})

export type UploadQuery = z.infer<typeof uploadQuery>
type Artifact = { id: string; drive_id: string | null; verified_at: Date | null; fingerprint: string }
const publicColumns = `id, project_id, channel_id, content_id, category, name, mime_type, size_bytes,
  sha256, drive_id, parent_id, web_view_link, verified_at, created_at`

function validBytes(bytes: Buffer, mime: string) {
  if (!bytes.length) return false
  switch (mime) {
    case 'image/png': return bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
    case 'image/jpeg': return bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))
    case 'video/mp4': return bytes.toString('ascii', 4, 8) === 'ftyp'
    case 'audio/wav': return bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WAVE'
    case 'audio/mpeg': return bytes.toString('ascii', 0, 3) === 'ID3' ||
      (bytes.length >= 2 && bytes[0] === 255 && (bytes[1] & 224) === 224)
    default:
      try {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
        if (text.includes('\0')) return false
        if (mime === 'application/json') JSON.parse(text)
        return true
      } catch {
        return false
      }
  }
}

export class Storage {
  constructor(private pool: pg.Pool, private adapter: (actor: string) => Promise<GoogleDrive>) {}

  async lookup(actor: string, id: string) {
    return transaction(this.pool, client => requireRow(client,
      `select ${publicColumns} from nexus.file_artifacts where id=$1 and verified_at is not null`, [id]), actor)
  }

  async save(actor: string, input: UploadQuery, bytes: Buffer, key: string, requestId: string, authorize?: () => Promise<void>, signal?: AbortSignal) {
    if (!validBytes(bytes, input.mime_type)) throw new ApiError(400, 'INVALID_FILE', 'Isi berkas tidak sesuai tipe media.')
    const digest = createHash('sha256').update(bytes).digest('hex')
    const fingerprint = JSON.stringify({ ...input, digest })
    const artifact = await transaction(this.pool, async client => {
      await projectForWrite(client, input.project_id)
      await requireRow(client, 'select id from nexus.channels where project_id=$1 and id=$2', [input.project_id, input.channel_id])
      await client.query(
        `insert into nexus.file_artifacts
         (actor_id,project_id,channel_id,content_id,idempotency_key,fingerprint,name,mime_type,size_bytes,sha256,category)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) on conflict (actor_id,project_id,idempotency_key) do nothing`,
        [actor, input.project_id, input.channel_id, input.content_id, key, fingerprint,
          input.name, input.mime_type, bytes.length, digest, input.category],
      )
      const { rows } = await client.query<Artifact>(
        'select id,drive_id,verified_at,fingerprint from nexus.file_artifacts where actor_id=$1 and project_id=$2 and idempotency_key=$3',
        [actor, input.project_id, key],
      )
      if (rows[0].fingerprint !== fingerprint) throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'Kunci sudah digunakan untuk berkas atau metadata berbeda.')
      return rows[0]
    }, actor)
    if (artifact.verified_at) return this.lookup(actor, artifact.id)

    const attempt = await transaction(this.pool, client => requireRow(client,
      "insert into nexus.upload_attempts (project_id,artifact_id,state) values ($1,$2,'uploading') returning id",
      [input.project_id, artifact.id]), actor)
    try {
      const drive = await this.adapter(actor)
      await authorize?.()
      const parent = await this.path(drive, actor, input)
      const id = artifact.drive_id ?? await this.reserve(drive, actor, artifact.id, input.project_id)
      await authorize?.()
      const result = await drive.file({
        id, name: input.name, mimeType: input.mime_type, parent, marker: artifact.id,
      }, bytes, createHash('md5').update(bytes).digest('hex'), signal)

      await authorize?.()
      return await transaction(this.pool, async client => {
        const { rowCount } = await client.query(
          `update nexus.file_artifacts set verified_at=now(),parent_id=$2,web_view_link=$3
           where id=$1 and verified_at is null`, [artifact.id, parent, result.webViewLink],
        )
        if (rowCount) await audit(client, actor, input.project_id, 'media.upload_verified', artifact.id, requestId)
        await client.query("update nexus.upload_attempts set state='verified',finished_at=now() where id=$1", [attempt.id])
        return requireRow(client, `select ${publicColumns} from nexus.file_artifacts where id=$1`, [artifact.id])
      }, actor)
    } catch (error) {
      await transaction(this.pool, client => client.query(
        "update nexus.upload_attempts set state='failed',error_code=$2,finished_at=now() where id=$1 and state='uploading'",
        [attempt.id, error instanceof ApiError ? error.code : 'INTERNAL_ERROR'],
      ), actor).catch(() => {})
      throw error
    }
  }

  private async reserve(drive: GoogleDrive, actor: string, artifact: string, project: string) {
    const generated = await drive.generateId()
    return transaction(this.pool, async client => {
      await projectForWrite(client, project)
      const { rows } = await client.query<{ drive_id: string }>(
        'update nexus.file_artifacts set drive_id=coalesce(drive_id,$2) where id=$1 returning drive_id', [artifact, generated],
      )
      return rows[0].drive_id
    }, actor)
  }

  private async path(drive: GoogleDrive, actor: string, query: UploadQuery) {
    const path = ['NEXUS_AI_OFFICE', 'PROJECTS', query.project_id, query.channel_id]
    if (query.content_id) path.push('CONTENT', query.content_id)
    else if (query.category !== 'REPORTS') path.push('ASSETS')
    path.push(query.category)

    let parent: string | undefined
    for (const [index, name] of path.entries()) {
      const logical = path.slice(0, index + 1).join('/')
      const owner = index < 2
      const table = owner ? 'nexus.drive_owner_folders' : 'nexus.drive_folders'
      const column = owner ? 'actor_id' : 'project_id'
      const scope = owner ? actor : query.project_id
      const find = async (client: pg.PoolClient) => (await client.query<{ drive_id: string }>(
        `select drive_id from ${table} where ${column}=$1 and logical_path=$2`, [scope, logical],
      )).rows[0]?.drive_id

      let id = await transaction(this.pool, find, actor)
      if (!id) {
        const generated = await drive.generateId()
        id = await transaction(this.pool, async client => {
          await client.query(`insert into ${table} values ($1,$2,$3) on conflict do nothing`, [scope, logical, generated])
          return find(client)
        }, actor)
      }
      if (!id) throw new ApiError(503, 'DRIVE_FOLDER_UNAVAILABLE', 'Folder belum tersedia.')
      parent = (await drive.folder({
        id, name, parent, marker: createHash('sha256').update(`${actor}/${logical}`).digest('hex'),
      })).id
    }
    return parent!
  }
}
