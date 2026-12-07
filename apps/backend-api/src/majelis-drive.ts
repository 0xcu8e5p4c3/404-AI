import { createHash } from 'node:crypto'
import type { GoogleDrive } from './google-drive.js'

export const TRACK_A_EXPECTED_FILES = ['video.mp4', 'thumbnail.png', 'caption.txt', 'metadata.json'] as const
export const TRACK_B_EXPECTED_FILES = [
  'video.mp4',
  'thumbnail.png',
  'caption.txt',
  'product_research.json',
  'script.txt',
  'metadata.json',
] as const

export function sanitizeDriveSegment(value: string): string {
  return value
    .trim()
    .replace(/[\\/:*?"<>|\s]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80) || 'Untitled'
}

export function buildMajelisDriveSegments(params: {
  track: 'A' | 'B'
  date: string
  leafName: string
}): string[] {
  const [year, month, day] = params.date.split('-')
  const dateFolder = `${month}-${day}`
  const trackFolder = params.track === 'A' ? 'Track A - AI Animation' : 'Track B - TikTok Affiliate'
  return ['Majelis AI', trackFolder, year, dateFolder, sanitizeDriveSegment(params.leafName)]
}

export async function ensureDrivePath(
  drive: GoogleDrive,
  segments: string[],
  rootParentId?: string,
) {
  let parentId = rootParentId
  let currentFolder: { id: string; name: string; webViewLink?: string } | null = null

  for (const segment of segments) {
    const existing = await drive.findFolder(segment, parentId)
    if (existing) {
      currentFolder = existing
      parentId = existing.id
      continue
    }
    const id = await drive.generateId()
    const created = await drive.folder({
      id,
      name: segment,
      parent: parentId,
      marker: `majelis:${segment}`,
    })
    currentFolder = created
    parentId = created.id
  }

  if (!currentFolder) {
    throw new Error('DRIVE_PATH_EMPTY')
  }
  return currentFolder
}

export async function uploadAndVerifyDeliverables(params: {
  drive: GoogleDrive
  folderId: string
  files: Array<{ name: string; mimeType: string; bytes: Buffer }>
  expectedNames: readonly string[]
  signal?: AbortSignal
}) {
  const uploaded: Array<{ name: string; id: string; size: number; webViewLink?: string }> = []

  for (const item of params.files) {
    const id = await params.drive.generateId()
    const md5 = createHash('md5').update(item.bytes).digest('hex')
    const saved = await params.drive.file(
      {
        id,
        name: item.name,
        mimeType: item.mimeType,
        parent: params.folderId,
        marker: `majelis:${item.name}`,
      },
      item.bytes,
      md5,
      params.signal,
    )
    uploaded.push({
      name: saved.name,
      id: saved.id,
      size: Number(saved.size ?? item.bytes.length),
      webViewLink: saved.webViewLink,
    })
  }

  return verifyDriveDeliverables(params.drive, params.folderId, params.expectedNames)
}

export async function verifyDriveDeliverables(
  drive: GoogleDrive,
  folderId: string,
  expectedNames: readonly string[],
) {
  const remoteFiles = await drive.listFolderFiles(folderId)
  const validByName = new Map(
    remoteFiles
      .filter(f => Number(f.size ?? '0') > 0)
      .map(f => [f.name, f]),
  )

  const missing = expectedNames.filter(name => !validByName.has(name))
  return {
    verified: missing.length === 0,
    missing,
    files: remoteFiles.map(f => ({
      name: f.name,
      id: f.id,
      size: Number(f.size ?? '0'),
      webViewLink: f.webViewLink,
    })),
  }
}
