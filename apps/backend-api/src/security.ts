// Majelis AI — Phase 7: Security helpers.
// File BARU. Tujuan repo: apps/backend-api/src/security.ts
// Tanpa dependensi baru. Dipakai backend + worker (log redaction).
// Prinsip rencana §12: API key TIDAK PERNAH tampil di frontend,
// ditulis di log, dikirim ke agent yang tidak membutuhkan, disimpan
// di pesan chat, atau dikirim lewat prompt LLM.
import type { FastifyInstance } from 'fastify'

const SECRET_KEYS = [
  'api_key',
  'apikey',
  'token',
  'secret',
  'password',
  'authorization',
  'client_secret',
  'encryption_key',
  'bot_token',
  'access_token',
]

export function isSecretKey(key: string): boolean {
  const lower = key.toLowerCase()
  return SECRET_KEYS.some(secret => lower.includes(secret))
}

/** Masking untuk tampilan: hanya 4 karakter terakhir, sisanya '*'. */
export function maskSecret(value: string | null | undefined): string {
  if (!value) return ''
  if (value.length <= 4) return '****'
  return `${'*'.repeat(Math.min(12, value.length - 4))}${value.slice(-4)}`
}

/** Redaksi rekursif: semua field yang namanya mengandung secret key diganti '[REDACTED]'. */
export function redactSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactSecrets)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, entry]) => [
        key,
        isSecretKey(key) ? '[REDACTED]' : redactSecrets(entry),
      ]),
    )
  }
  return value
}

/** Header keamanan dasar tanpa helmet (tidak ada dependensi baru). */
export function registerSecurityHeaders(app: FastifyInstance): void {
  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('x-content-type-options', 'nosniff')
    reply.header('x-frame-options', 'DENY')
    reply.header('referrer-policy', 'no-referrer')
    reply.header('permissions-policy', 'camera=(), microphone=(), geolocation=()')
    // Mini App Telegram dimuat di dalam Telegram; CSP dibatasi ketat
    // dan TIDAK mengizinkan inline script dari sumber luar.
    reply.header(
      'content-security-policy',
      "default-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    )
    return payload
  })
}

/**
 * Validasi upload file (dipakai sebelum file diteruskan ke Drive /
 * worker). Menolak: ekstensi di luar allowlist, MIME tidak cocok,
 * ukuran 0 atau melebihi batas, dan nama file dengan path traversal.
 */
export const UPLOAD_LIMITS = {
  video: { extensions: ['mp4'], mimeTypes: ['video/mp4'], maxBytes: 256 * 1024 * 1024 },
  image: { extensions: ['png', 'jpg', 'jpeg'], mimeTypes: ['image/png', 'image/jpeg'], maxBytes: 10 * 1024 * 1024 },
  text: { extensions: ['txt', 'json'], mimeTypes: ['text/plain', 'application/json'], maxBytes: 5 * 1024 * 1024 },
} as const

export type UploadKind = keyof typeof UPLOAD_LIMITS

export function validateUpload(params: {
  kind: UploadKind
  fileName: string
  mimeType: string
  sizeBytes: number
}): { ok: true } | { ok: false; reason: string } {
  const limits = UPLOAD_LIMITS[params.kind]
  if (params.fileName.includes('/') || params.fileName.includes('\\') || params.fileName.includes('..')) {
    return { ok: false, reason: 'Nama file tidak boleh mengandung path.' }
  }
  const extension = params.fileName.split('.').pop()?.toLowerCase() ?? ''
  if (!(limits.extensions as readonly string[]).includes(extension)) {
    return { ok: false, reason: `Ekstensi .${extension} tidak diizinkan untuk ${params.kind}.` }
  }
  if (!(limits.mimeTypes as readonly string[]).includes(params.mimeType.toLowerCase())) {
    return { ok: false, reason: `MIME ${params.mimeType} tidak cocok untuk ${params.kind}.` }
  }
  if (params.sizeBytes <= 0 || params.sizeBytes > limits.maxBytes) {
    return { ok: false, reason: `Ukuran file harus 1–${limits.maxBytes} byte.` }
  }
  return { ok: true }
}
