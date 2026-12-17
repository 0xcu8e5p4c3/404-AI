import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildWeeklyReportReminderPrompt,
  extractWeeklyReportsFromText,
} from '../packages/agents/src/weekly-report.js'
import { getLocalScheduleParts } from '../apps/backend-api/src/weekly-report-routes.js'

test('Weekly Report: extracts Adobe Stock, YT Short, and FB Pro JSON from AI chat messages', () => {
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

test('Weekly Report: ignores normal chat text without valid report JSON', () => {
  assert.deepEqual(extractWeeklyReportsFromText('Halo Owner, saya siap bekerja hari ini!'), [])
  assert.deepEqual(extractWeeklyReportsFromText('{"platform":"unknown","metrics":{}}'), [])
})

test('Weekly Report: reminder prompt and Asia/Jakarta local schedule helper', () => {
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
