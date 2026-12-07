import { z } from 'zod'
import { ApiError } from './database.js'

const drive = 'https://www.googleapis.com/drive/v3'
const upload = 'https://www.googleapis.com/upload/drive/v3/files'
const fields = 'id,name,mimeType,parents,size,md5Checksum,webViewLink,appProperties'
const folderMime = 'application/vnd.google-apps.folder'
const chunkSize = 256 * 1024
const fileSchema = z.object({
  id: z.string(), name: z.string(), mimeType: z.string(), parents: z.array(z.string()).optional(),
  size: z.string().optional(), md5Checksum: z.string().optional(), webViewLink: z.url().optional(),
  appProperties: z.record(z.string(), z.string()).optional(),
})
type Metadata = z.infer<typeof fileSchema>
type Intent = { id: string; name: string; mimeType: string; parent?: string; marker: string }
const retryable = (status: number) => status === 429 || status >= 500
const failure = (code = 'DRIVE_UNAVAILABLE') => new ApiError(502, code, 'Operasi Google Drive gagal.')

export class GoogleDrive {
  constructor(private token: string, private request = fetch, private delay = (ms: number) =>
    new Promise<void>(resolve => setTimeout(resolve, ms))) {}

  private async send(url: string, init: RequestInit = {}, timeout = 8000) {
    init.signal?.throwIfAborted()
    try {
      return await this.request(url, {
        ...init, redirect: 'manual', signal: AbortSignal.any([AbortSignal.timeout(timeout), ...(init.signal ? [init.signal] : [])]),
        headers: { ...init.headers, Authorization: `Bearer ${this.token}` },
      })
    } catch {
      init.signal?.throwIfAborted()
      return new Response(null, { status: 503 })
    }
  }

  private async retry(url: string, init?: RequestInit, timeout?: number) {
    for (let attempt = 0; ; attempt++) {
      const response = await this.send(url, init, timeout)
      if (!retryable(response.status) || attempt === 2) return response
      await response.body?.cancel()
      const wait = Number(response.headers.get('retry-after')) * 1000
      await this.delay(Math.min(2000, Math.max(wait || 0, 100 * 2 ** attempt + Math.random() * 100)))
    }
  }

  private async metadata(response: Response) {
    const result = fileSchema.safeParse(await response.json().catch(() => null))
    if (!response.ok || !result.success) throw failure()
    return result.data
  }

  async generateId() {
    const result = await this.retry(`${drive}/files/generateIds?count=1&space=drive`)
    const parsed = z.object({ ids: z.array(z.string().min(1)).length(1) })
      .safeParse(await result.json().catch(() => null))
    if (!result.ok || !parsed.success) throw failure()
    return parsed.data.ids[0]
  }

  async get(id: string) {
    const result = await this.retry(`${drive}/files/${encodeURIComponent(id)}?fields=${fields}`)
    return result.status === 404 ? null : this.metadata(result)
  }

  async *listMp4(folderId: string, signal: AbortSignal) {
    if (!/^[A-Za-z0-9_-]{1,200}$/.test(folderId)) throw new Error('INVALID_DRIVE_FOLDER')
    const url = new URL(drive + '/files')
    url.search = new URLSearchParams({
      q: `'${folderId}' in parents and trashed = false and mimeType = 'video/mp4'`,
      fields: 'nextPageToken,files(id,name,mimeType,size,md5Checksum)',
      pageSize: '100', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true', orderBy: 'createdTime',
    }).toString()
    const pageSchema = z.object({ nextPageToken: z.string().optional(), files: z.array(fileSchema) })
    for (;;) {
      const response = await this.retry(url.href, { signal })
      if (!response.ok) throw failure('DRIVE_INBOX_UNAVAILABLE')
      const page = pageSchema.parse(await response.json())
      yield page.files
      if (!page.nextPageToken) break
      url.searchParams.set('pageToken', page.nextPageToken)
    }
  }

  async download(id: string, maxBytes: number, signal?: AbortSignal) {
    const response = await this.retry(`${drive}/files/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`, { signal }, 120_000)
    if (!response.ok || !response.body) throw failure()
    const reader = response.body.getReader()
    const chunks: Buffer[] = []
    let total = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) return Buffer.concat(chunks, total)
        total += value.length
        if (total > maxBytes) throw failure('DRIVE_SIZE_MISMATCH')
        chunks.push(Buffer.from(value))
      }
    } finally {
      await reader.cancel().catch(() => {})
    }
  }

  private body(intent: Intent) {
    return JSON.stringify({
      id: intent.id, name: intent.name, mimeType: intent.mimeType,
      parents: intent.parent ? [intent.parent] : undefined,
      appProperties: { nexus: intent.marker },
    })
  }

  private verify(file: Metadata, intent: Intent) {
    if (file.id !== intent.id || file.name !== intent.name || file.mimeType !== intent.mimeType ||
        (intent.parent && !file.parents?.includes(intent.parent)) || file.appProperties?.nexus !== intent.marker) {
      throw failure('DRIVE_METADATA_MISMATCH')
    }
    return file
  }

  async folder(intent: Omit<Intent, 'mimeType'>) {
    const data = { ...intent, mimeType: folderMime }
    const existing = await this.get(data.id)
    if (existing) return this.verify(existing, data)
    const response = await this.retry(`${drive}/files?fields=${fields}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: this.body(data),
    })
    if (response.ok) return this.verify(await this.metadata(response), data)
    const recovered = await this.get(data.id)
    if (!recovered) throw failure()
    return this.verify(recovered, data)
  }

  async file(intent: Intent, bytes: Buffer, md5: string, signal?: AbortSignal) {
    const verified = (file: Metadata) => {
      if (file.size !== String(bytes.length) || file.md5Checksum !== md5) throw failure('DRIVE_CHECKSUM_MISMATCH')
      return this.verify(file, intent)
    }
    const existing = await this.get(intent.id)
    if (existing) return verified(existing)
    const start = await this.retry(`${upload}?uploadType=resumable&fields=${fields}`, {
      method: 'POST', signal, body: this.body(intent), headers: {
        'Content-Type': 'application/json',
        'X-Upload-Content-Length': String(bytes.length), 'X-Upload-Content-Type': intent.mimeType,
      },
    })
    const location = start.headers.get('location')
    if (!start.ok || !location) {
      const recovered = await this.get(intent.id)
      if (recovered) return verified(recovered)
      throw failure()
    }
    const session = new URL(location)
    if (session.origin !== 'https://www.googleapis.com' || !session.pathname.startsWith('/upload/drive/')) {
      throw failure('DRIVE_SESSION_INVALID')
    }

    let offset = 0
    let stalls = 0
    while (offset < bytes.length) {
      const end = Math.min(offset + chunkSize, bytes.length)
      let response = await this.send(session.href, {
        method: 'PUT', signal,
        headers: {
          'Content-Type': intent.mimeType, 'Content-Length': String(end - offset),
          'Content-Range': `bytes ${offset}-${end - 1}/${bytes.length}`,
        },
        body: new Uint8Array(bytes.subarray(offset, end)),
      })
      if (retryable(response.status)) {
        await response.body?.cancel()
        response = await this.retry(session.href, {
          method: 'PUT', signal, headers: { 'Content-Length': '0', 'Content-Range': `bytes */${bytes.length}` },
        })
      }
      if (response.ok) return verified(await this.metadata(response))
      if (response.status !== 308) break
      const range = response.headers.get('range')
      const match = range && /^bytes=0-(\d+)$/.exec(range)
      if (range && !match) throw failure('DRIVE_RANGE_INVALID')
      const next = match ? Number(match[1]) + 1 : 0
      if (next < offset || next > end) throw failure('DRIVE_RANGE_INVALID')
      stalls = next === offset ? stalls + 1 : 0
      if (stalls >= 3) break
      offset = next
    }
    const recovered = await this.get(intent.id)
    if (recovered) return verified(recovered)
    throw failure('DRIVE_UPLOAD_INCOMPLETE')
  }

  async findFolder(name: string, parentId?: string): Promise<Metadata | null> {
    const escaped = name.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
    const parentClause = parentId ? ` and '${parentId}' in parents` : ''
    const url = new URL(drive + '/files')
    url.search = new URLSearchParams({
      q: `name = '${escaped}' and mimeType = '${folderMime}' and trashed = false${parentClause}`,
      fields: `files(${fields})`,
      pageSize: '1',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
    }).toString()
    const response = await this.retry(url.href)
    if (!response.ok) throw failure()
    const parsed = z.object({ files: z.array(fileSchema) }).safeParse(await response.json().catch(() => null))
    if (!parsed.success) throw failure()
    return parsed.data.files[0] ?? null
  }

  async listFolderFiles(folderId: string): Promise<Metadata[]> {
    if (!/^[A-Za-z0-9_-]{1,200}$/.test(folderId)) throw failure('INVALID_DRIVE_FOLDER')
    const url = new URL(drive + '/files')
    url.search = new URLSearchParams({
      q: `'${folderId}' in parents and trashed = false`,
      fields: `files(${fields})`,
      pageSize: '100',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
    }).toString()
    const response = await this.retry(url.href)
    if (!response.ok) throw failure()
    const parsed = z.object({ files: z.array(fileSchema) }).safeParse(await response.json().catch(() => null))
    if (!parsed.success) throw failure()
    return parsed.data.files
  }
}
