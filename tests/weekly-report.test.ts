import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildWeeklyReportReminderPrompt,
  extractWeeklyReportsFromText,
} from '../packages/agents/src/weekly-report.js'
import { buildApp } from '../apps/backend-api/src/app.js'
import {
  getLocalScheduleParts,
  isReportDue,
  scheduleInput,
  summarizeWeeklyReports,
} from '../apps/backend-api/src/weekly-report-routes.js'

test('Report: extracts Adobe Stock, YT Short, and FB Pro JSON from AI chat messages', () => {
  const adobeReply = `Berikut laporan Adobe Stock minggu ini:\n\`\`\`json\n{"type":"weekly_report","platform":"adobe_stock","week_start":"2026-12-14","metrics":{"uploaded":45,"pending_review":12,"accepted":30,"rejected":3,"revenue_usd":64.5},"notes":"30 aset disetujui"}\n\`\`\``
  const adobe = extractWeeklyReportsFromText(adobeReply)
  assert.equal(adobe.length, 1)
  assert.equal(adobe[0].platform, 'adobe_stock')
  if (adobe[0].platform === 'adobe_stock') {
    assert.equal(adobe[0].metrics.uploaded, 45)
    assert.equal(adobe[0].metrics.pending_review, 12)
    assert.equal(adobe[0].metrics.accepted, 30)
    assert.equal(adobe[0].metrics.revenue_usd, 64.5)
  }

  const multiReply = JSON.stringify([
    {
      platform: 'yt_short',
      week_start: '2026-12-14',
      metrics: { videos_uploaded: 14, views: 85000, watch_hours: 410.5, subscribers_gained: 320, revenue_usd: 42.1 },
    },
    {
      platform: 'fb_pro',
      week_start: '2026-12-14',
      metrics: { posts_uploaded: 10, reach: 120000, engagement: 8400, followers_gained: 210, revenue_usd: 28.75 },
    },
  ])
  const multi = extractWeeklyReportsFromText(multiReply)
  assert.equal(multi.length, 2)
  assert.equal(multi[0].platform, 'yt_short')
  assert.equal(multi[1].platform, 'fb_pro')
})

test('Report: ignores normal chat text without valid report JSON', () => {
  assert.deepEqual(extractWeeklyReportsFromText('Halo Owner, saya siap bekerja hari ini!'), [])
  assert.deepEqual(extractWeeklyReportsFromText('{"platform":"unknown","metrics":{}}'), [])
})

test('Report: reminder prompt and Asia/Jakarta local schedule helper', () => {
  const prompt = buildWeeklyReportReminderPrompt('Gading', '2026-12-14')
  assert.ok(prompt.includes('Gading'))
  assert.ok(prompt.includes('adobe_stock'))
  assert.ok(prompt.includes('yt_short'))
  assert.ok(prompt.includes('fb_pro'))

  // 2026-12-18 11:00 UTC == 2026-12-18 18:00 Asia/Jakarta (Friday = 5)
  const parts = getLocalScheduleParts(new Date('2026-12-18T11:00:00Z'), 'Asia/Jakarta')
  assert.equal(parts.dayOfWeek, 5)
  assert.equal(parts.hour, 18)
  assert.equal(parts.minute, 0)
})

test('Report: interval_days divalidasi 1-30 dan jadwal jatuh tempo per interval', () => {
  const base = { enabled: true, run_hour: 18, run_minute: 0, timezone: 'Asia/Jakarta', target_agents: [] }
  assert.equal(scheduleInput.parse({ ...base, interval_days: 1 }).interval_days, 1)
  assert.equal(scheduleInput.parse({ ...base, interval_days: 30 }).interval_days, 30)
  assert.equal(scheduleInput.parse(base).interval_days, 7)
  assert.throws(() => scheduleInput.parse({ ...base, interval_days: 0 }))
  assert.throws(() => scheduleInput.parse({ ...base, interval_days: 31 }))

  // 2026-12-18 18:00 Asia/Jakarta == 11:00 UTC.
  const now = new Date('2026-12-18T11:00:00Z')
  const schedule = {
    interval_days: 1, run_hour: 18, run_minute: 0, timezone: 'Asia/Jakarta', last_reminded_at: null,
  }
  assert.equal(isReportDue(schedule, now), true)
  // Jam belum sama -> belum jatuh tempo.
  assert.equal(isReportDue({ ...schedule, run_hour: 9 }, now), false)
  // Interval 7 hari, terakhir diingatkan 3 hari lalu -> belum.
  assert.equal(
    isReportDue({ ...schedule, interval_days: 7, last_reminded_at: '2026-12-15T11:00:00Z' }, now),
    false,
  )
  // Interval 7 hari, terakhir diingatkan 7 hari lalu -> jatuh tempo.
  assert.equal(
    isReportDue({ ...schedule, interval_days: 7, last_reminded_at: '2026-12-11T11:00:00Z' }, now),
    true,
  )
  // Interval 1 hari, kemarin diingatkan -> jatuh tempo lagi hari ini.
  assert.equal(
    isReportDue({ ...schedule, last_reminded_at: '2026-12-17T11:00:00Z' }, now),
    true,
  )
})


test('Report summary: data terbaru memperbarui, bukan menjumlah (5 lalu 6 tampil 6)', () => {
  const summary = summarizeWeeklyReports([
    {
      agent_slug: 'worker-azusa', platform: 'adobe_stock', week_start: '2026-12-14',
      metrics: { uploaded: 5, revenue_usd: 10 }, revenue_usd: '10.00',
      created_at: '2026-12-19T10:00:00.000Z',
    },
    {
      agent_slug: 'worker-azusa', platform: 'adobe_stock', week_start: '2026-12-14',
      metrics: { uploaded: 6, revenue_usd: 12 }, revenue_usd: '12.00',
      created_at: '2026-12-20T10:00:00.000Z',
    },
  ])
  assert.equal(summary.uploaded, 6)
  assert.equal(summary.revenue_usd, 12)
  assert.equal(summary.total_reports, 2)
})

test('Report summary: dua pekerja platform sama dijumlah nilai terbarunya, platform berbeda terpisah', () => {
  const summary = summarizeWeeklyReports([
    {
      agent_slug: 'worker-a', platform: 'yt_short', week_start: '2026-12-14',
      metrics: { views: 100, revenue_usd: 5 }, revenue_usd: '5.00',
      created_at: '2026-12-19T10:00:00.000Z',
    },
    {
      agent_slug: 'worker-a', platform: 'yt_short', week_start: '2026-12-14',
      metrics: { views: 150, revenue_usd: 7 }, revenue_usd: '7.00',
      created_at: '2026-12-20T10:00:00.000Z',
    },
    {
      agent_slug: 'worker-b', platform: 'yt_short', week_start: '2026-12-14',
      metrics: { views: 200, revenue_usd: 9 }, revenue_usd: '9.00',
      created_at: '2026-12-20T11:00:00.000Z',
    },
    {
      agent_slug: 'worker-a', platform: 'fb_pro', week_start: '2026-12-14',
      metrics: { views: 40, revenue_usd: 2 }, revenue_usd: '2.00',
      created_at: '2026-12-20T12:00:00.000Z',
    },
  ])
  // yt_short: 150 (terbaru A) + 200 (B); fb_pro: 40 (A) -> views total 390.
  assert.equal(summary.views, 390)
  assert.equal(summary.revenue_usd, 18)
})


test('Hapus jadwal Report tanpa token ditolak 401', async () => {
  const dummyPool = {
    query: async () => {
      throw new Error('database tidak boleh disentuh pada test ini')
    },
  }
  const app = buildApp(dummyPool as never, {
    botToken: 'test-token',
    ownerId: '1',
    profileKey: 'a'.repeat(64),
  })
  try {
    const res = await app.inject({
      method: 'DELETE',
      url: '/api/v1/projects/22222222-2222-4222-8222-222222222222/weekly-reports/schedule',
      headers: { 'idempotency-key': 'test-schedule-delete-1' },
    })
    assert.equal(res.statusCode, 401)
  } finally {
    await app.close()
  }
})
