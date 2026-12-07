import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { GoogleDrive } from '../apps/backend-api/src/google-drive.js'
import {
  buildMajelisDriveSegments,
  TRACK_A_EXPECTED_FILES,
  verifyDriveDeliverables,
} from '../apps/backend-api/src/majelis-drive.js'
import { deliverToDriveAndNotify } from '../workers/drive-worker/surya.js'

test('Majelis AI Phase 4: Drive folder segments match Track A and Track B specification', () => {
  assert.deepEqual(
    buildMajelisDriveSegments({ track: 'A', date: '2026-12-07', leafName: 'Video_01' }),
    ['Majelis AI', 'Track A - AI Animation', '2026', '12-07', 'Video_01'],
  )
  assert.deepEqual(
    buildMajelisDriveSegments({ track: 'B', date: '2026-12-07', leafName: 'Serum Vitamin C / Promo!' }),
    ['Majelis AI', 'Track B - TikTok Affiliate', '2026', '12-07', 'Serum_Vitamin_C_Promo!'],
  )
})

test('Majelis AI Phase 4: Surya uploads, verifies Track A deliverables, and notifies Telegram', async () => {
  const folderMime = 'application/vnd.google-apps.folder'
  const items = new Map<string, {
    id: string
    name: string
    mimeType: string
    parents?: string[]
    size?: string
    md5Checksum?: string
    webViewLink?: string
    appProperties?: Record<string, string>
  }>()
  let idSeq = 0
  let telegramText = ''

  const driveFetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    const method = init?.method ?? 'GET'

    if (url.pathname === '/drive/v3/files/generateIds') {
      idSeq++
      return Response.json({ ids: [`drv_${idSeq}`] })
    }

    if (url.pathname === '/drive/v3/files' && method === 'GET') {
      const q = url.searchParams.get('q') ?? ''
      if (q.includes(`mimeType = '${folderMime}'`)) {
        const nameMatch = /name = '([^']+)'/.exec(q)
        const parentMatch = /'([^']+)' in parents/.exec(q)
        const found = [...items.values()].filter(
          item =>
            item.mimeType === folderMime &&
            (!nameMatch || item.name === nameMatch[1]) &&
            (!parentMatch || item.parents?.includes(parentMatch[1])),
        )
        return Response.json({ files: found })
      }
      const parentMatch = /'([^']+)' in parents/.exec(q)
      const listed = [...items.values()].filter(
        item => !parentMatch || item.parents?.includes(parentMatch[1]),
      )
      return Response.json({ files: listed })
    }

    if (url.pathname.startsWith('/drive/v3/files/') && method === 'GET') {
      const id = decodeURIComponent(url.pathname.split('/').pop()!)
      const item = items.get(id)
      if (!item) return new Response(null, { status: 404 })
      return Response.json(item)
    }

    if (url.pathname === '/drive/v3/files' && method === 'POST') {
      const body = JSON.parse(String(init?.body))
      const created = {
        ...body,
        webViewLink: `https://drive.google.com/drive/folders/${body.id}`,
      }
      items.set(body.id, created)
      return Response.json(created)
    }

    if (url.pathname === '/upload/drive/v3/files' && method === 'POST') {
      const body = JSON.parse(String(init?.body))
      items.set(body.id, {
        ...body,
        webViewLink: `https://drive.google.com/file/d/${body.id}/view`,
      })
      return new Response(null, {
        status: 200,
        headers: { location: `https://www.googleapis.com/upload/drive/v3/session/${body.id}` },
      })
    }

    if (url.pathname.startsWith('/upload/drive/v3/session/') && method === 'PUT') {
      const id = url.pathname.split('/').pop()!
      const bytes = Buffer.from(init?.body as Uint8Array)
      const md5 = createHash('md5').update(bytes).digest('hex')
      const existing = items.get(id)!
      const updated = { ...existing, size: String(bytes.length), md5Checksum: md5 }
      items.set(id, updated)
      return Response.json(updated)
    }

    return new Response(null, { status: 404 })
  }

  const telegramFetch: typeof fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body))
    telegramText = body.text
    return Response.json({ ok: true })
  }

  const drive = new GoogleDrive('test-token', driveFetch, async () => {})
  const report = await deliverToDriveAndNotify(drive, {
    track: 'A',
    date: '2026-12-07',
    leafName: 'Video_01',
    title: 'Misteri Laut Dalam #1',
    files: [
      { name: 'video.mp4', mimeType: 'video/mp4', bytes: Buffer.from('mp4-bytes') },
      { name: 'thumbnail.png', mimeType: 'image/png', bytes: Buffer.from('png-bytes') },
      { name: 'caption.txt', mimeType: 'text/plain', bytes: Buffer.from('Caption video #1') },
      { name: 'metadata.json', mimeType: 'application/json', bytes: Buffer.from('{"title":"Test"}') },
    ],
    telegram: {
      botToken: 'bot-token',
      ownerId: '123456',
      fetchImpl: telegramFetch,
    },
  })

  assert.equal(report.agent, 'Surya')
  assert.equal(report.driveFolder, 'Majelis AI/Track A - AI Animation/2026/12-07/Video_01')
  assert.equal(report.verified, true)
  assert.deepEqual(report.missing, [])
  assert.equal(report.uploadedFiles.length, 4)
  assert.equal(report.telegramSent, true)
  assert.ok(telegramText.includes('Track A Selesai'))
  assert.ok(telegramText.includes('https://drive.google.com/drive/folders/'))

  // Also test missing-file detection
  const partialCheck = await verifyDriveDeliverables(drive, report.folderId, [
    ...TRACK_A_EXPECTED_FILES,
    'extra_required.txt',
  ])
  assert.equal(partialCheck.verified, false)
  assert.deepEqual(partialCheck.missing, ['extra_required.txt'])
})
