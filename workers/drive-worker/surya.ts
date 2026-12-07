import type { GoogleDrive } from '../../apps/backend-api/src/google-drive.js'
import {
  buildMajelisDriveSegments,
  ensureDrivePath,
  TRACK_A_EXPECTED_FILES,
  TRACK_B_EXPECTED_FILES,
  uploadAndVerifyDeliverables,
} from '../../apps/backend-api/src/majelis-drive.js'

export type DeliveryInput = {
  track: 'A' | 'B'
  date: string
  leafName: string
  title: string
  files: Array<{ name: string; mimeType: string; bytes: Buffer }>
  telegram?: {
    botToken: string
    ownerId: string
    fetchImpl?: typeof fetch
  }
  rootParentId?: string
  signal?: AbortSignal
}

export async function sendTelegramDeliveryNotification(params: {
  botToken: string
  ownerId: string
  text: string
  fetchImpl?: typeof fetch
  signal?: AbortSignal
}) {
  const fetcher = params.fetchImpl ?? fetch
  const response = await fetcher(`https://api.telegram.org/bot${params.botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: params.signal ?? AbortSignal.timeout(10_000),
    body: JSON.stringify({
      chat_id: params.ownerId,
      text: params.text,
      disable_web_page_preview: true,
    }),
  })
  return response.ok
}

/**
 * Surya — Integration & Delivery Engineer (Deterministic, NO LLM).
 * Ensures Track A / Track B folder hierarchy, uploads deliverables, verifies files, and notifies Telegram.
 */
export async function deliverToDriveAndNotify(drive: GoogleDrive, input: DeliveryInput) {
  const segments = buildMajelisDriveSegments({
    track: input.track,
    date: input.date,
    leafName: input.leafName,
  })
  const drivePath = segments.join('/')
  const folder = await ensureDrivePath(drive, segments, input.rootParentId)
  const expectedNames = input.track === 'A' ? TRACK_A_EXPECTED_FILES : TRACK_B_EXPECTED_FILES

  const verification = await uploadAndVerifyDeliverables({
    drive,
    folderId: folder.id,
    files: input.files,
    expectedNames,
    signal: input.signal,
  })

  const messageLines = [
    verification.verified
      ? `✅ Majelis AI — Track ${input.track} Selesai`
      : `⚠️ Majelis AI — Track ${input.track} Upload Belum Lengkap`,
    `Judul: ${input.title}`,
    `Folder: ${drivePath}`,
    folder.webViewLink ? `Link Drive: ${folder.webViewLink}` : `Folder ID: ${folder.id}`,
    verification.verified
      ? `File terverifikasi (${verification.files.length}): ${verification.files.map(f => f.name).join(', ')}`
      : `File belum lengkap: ${verification.missing.join(', ')}`,
  ]
  const notificationText = messageLines.join('\n')

  let telegramSent = false
  if (input.telegram?.botToken && input.telegram?.ownerId) {
    telegramSent = await sendTelegramDeliveryNotification({
      botToken: input.telegram.botToken,
      ownerId: input.telegram.ownerId,
      text: notificationText,
      fetchImpl: input.telegram.fetchImpl,
      signal: input.signal,
    }).catch(() => false)
  }

  return {
    agent: 'Surya' as const,
    track: input.track,
    driveFolder: drivePath,
    folderId: folder.id,
    folderLink: folder.webViewLink ?? null,
    verified: verification.verified,
    missing: verification.missing,
    uploadedFiles: verification.files,
    telegramSent,
    notificationText,
  }
}
