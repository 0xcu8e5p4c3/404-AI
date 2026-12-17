import { z } from 'zod'

export const WeeklyPlatformSchema = z.enum(['adobe_stock', 'yt_short', 'fb_pro'])
export type WeeklyPlatform = z.infer<typeof WeeklyPlatformSchema>

export const AdobeStockMetricsSchema = z.object({
  uploaded: z.coerce.number().int().nonnegative().default(0),
  pending_review: z.coerce.number().int().nonnegative().default(0),
  accepted: z.coerce.number().int().nonnegative().default(0),
  rejected: z.coerce.number().int().nonnegative().default(0),
  revenue_usd: z.coerce.number().nonnegative().default(0),
})

export const YouTubeShortMetricsSchema = z.object({
  videos_uploaded: z.coerce.number().int().nonnegative().default(0),
  views: z.coerce.number().int().nonnegative().default(0),
  watch_hours: z.coerce.number().nonnegative().default(0),
  subscribers_gained: z.coerce.number().int().default(0),
  revenue_usd: z.coerce.number().nonnegative().default(0),
})

export const FbProMetricsSchema = z.object({
  posts_uploaded: z.coerce.number().int().nonnegative().default(0),
  reach: z.coerce.number().int().nonnegative().default(0),
  engagement: z.coerce.number().int().nonnegative().default(0),
  followers_gained: z.coerce.number().int().default(0),
  revenue_usd: z.coerce.number().nonnegative().default(0),
})

export const WeeklyReportPayloadSchema = z.discriminatedUnion('platform', [
  z.object({
    type: z.literal('weekly_report').optional(),
    platform: z.literal('adobe_stock'),
    week_start: z.iso.date().optional(),
    metrics: AdobeStockMetricsSchema,
    notes: z.string().max(1000).default(''),
  }),
  z.object({
    type: z.literal('weekly_report').optional(),
    platform: z.literal('yt_short'),
    week_start: z.iso.date().optional(),
    metrics: YouTubeShortMetricsSchema,
    notes: z.string().max(1000).default(''),
  }),
  z.object({
    type: z.literal('weekly_report').optional(),
    platform: z.literal('fb_pro'),
    week_start: z.iso.date().optional(),
    metrics: FbProMetricsSchema,
    notes: z.string().max(1000).default(''),
  }),
])

export type WeeklyReportPayload = z.infer<typeof WeeklyReportPayloadSchema>

export function currentWeekStartDate(now = new Date()): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  const day = d.getUTCDay()
  const diff = day === 0 ? -6 : 1 - day
  d.setUTCDate(d.getUTCDate() + diff)
  return d.toISOString().slice(0, 10)
}

/**
 * Extracts one or more validated WeeklyReportPayload objects from an AI chat reply.
 * Supports raw JSON, JSON inside markdown ```json fences, or an array of reports.
 */
export function extractWeeklyReportsFromText(rawText: string): WeeklyReportPayload[] {
  const candidates: string[] = []
  const fencedRegex = /```(?:json)?\s*([\s\S]*?)```/gi
  let match: RegExpExecArray | null
  while ((match = fencedRegex.exec(rawText)) !== null) {
    if (match[1]?.trim()) candidates.push(match[1].trim())
  }

  const trimmed = rawText.trim()
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    candidates.push(trimmed)
  } else {
    const firstBrace = trimmed.indexOf('{')
    const lastBrace = trimmed.lastIndexOf('}')
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      candidates.push(trimmed.slice(firstBrace, lastBrace + 1))
    }
  }

  const results: WeeklyReportPayload[] = []
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate)
      const list = Array.isArray(parsed) ? parsed : [parsed]
      for (const item of list) {
        if (!item || typeof item !== 'object') continue
        // Only treat as weekly report if it has a valid platform AND metrics object
        const check = WeeklyReportPayloadSchema.safeParse(item)
        if (check.success) {
          results.push(check.data)
        }
      }
      if (results.length > 0) return results
    } catch {
      // Ignore non-JSON fragments
    }
  }
  return results
}

export function buildWeeklyReportReminderPrompt(agentName: string, weekStart: string): string {
  return [
    `Halo ${agentName}, waktunya Weekly Report untuk minggu mulai ${weekStart}.`,
    `Silakan kirim laporan mingguan Anda di Grup Chat dalam format JSON berikut (pilih platform sesuai peran Anda: "adobe_stock", "yt_short", atau "fb_pro"):`,
    `{"type":"weekly_report","platform":"adobe_stock","week_start":"${weekStart}","metrics":{"uploaded":0,"pending_review":0,"accepted":0,"rejected":0,"revenue_usd":0},"notes":"Ringkasan minggu ini"}`,
    `Untuk yt_short gunakan metrics: {"videos_uploaded":0,"views":0,"watch_hours":0,"subscribers_gained":0,"revenue_usd":0}.`,
    `Untuk fb_pro gunakan metrics: {"posts_uploaded":0,"reach":0,"engagement":0,"followers_gained":0,"revenue_usd":0}.`,
  ].join('\n')
}
