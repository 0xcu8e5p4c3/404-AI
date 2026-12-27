import { useEffect, useState, type FormEvent } from 'react'
import { api, apiWithMethod, type Employee } from './api'
import { slotColor } from './theme'
import { IconCheck } from './icons'

type Platform = 'adobe_stock' | 'yt_short' | 'fb_pro'

type ReportItem = {
  id: string
  agent_slug: string
  agent_name: string
  platform: Platform
  week_start: string
  metrics: Record<string, number>
  revenue_usd: string
  notes: string
  created_at: string
}

type ReportResponse = {
  platform: string
  summary: Record<string, number>
  items: ReportItem[]
}

type ScheduleData = {
  enabled: boolean
  interval_days: number
  day_of_week?: number
  run_hour: number
  run_minute: number
  timezone: string
  target_agents: string[]
  last_reminded_at: string | null
}

const PLATFORMS: { id: Platform; label: string }[] = [
  { id: 'adobe_stock', label: 'Adobe Stock' },
  { id: 'yt_short', label: 'YouTube Shorts' },
  { id: 'fb_pro', label: 'FB Pro' },
]

const INTERVAL_OPTIONS = [1, 2, 3, 7, 14, 30]

const DEFAULT_SCHEDULE: ScheduleData = {
  enabled: false,
  interval_days: 7,
  run_hour: 18,
  run_minute: 0,
  timezone: 'Asia/Jakarta',
  target_agents: [],
  last_reminded_at: null,
}

function metricCards(platform: Platform, summary: Record<string, number>) {
  const rev = `$${Number(summary.revenue_usd ?? 0).toFixed(2)}`
  if (platform === 'adobe_stock') {
    return [
      { label: 'Jumlah Upload', value: (summary.uploaded ?? 0).toLocaleString('id-ID') },
      { label: 'Masih Direview', value: (summary.pending_review ?? 0).toLocaleString('id-ID') },
      { label: 'Accepted', value: (summary.accepted ?? 0).toLocaleString('id-ID') },
      { label: 'Ditolak', value: (summary.rejected ?? 0).toLocaleString('id-ID') },
      { label: 'Penghasilan ($)', value: rev },
    ]
  }
  if (platform === 'yt_short') {
    return [
      { label: 'Video Diupload', value: (summary.videos_uploaded ?? 0).toLocaleString('id-ID') },
      { label: 'Total Views', value: (summary.views ?? 0).toLocaleString('id-ID') },
      { label: 'Jam Tayang', value: (summary.watch_hours ?? 0).toLocaleString('id-ID') },
      { label: 'Subscriber Baru', value: (summary.subscribers_gained ?? 0).toLocaleString('id-ID') },
      { label: 'Penghasilan ($)', value: rev },
    ]
  }
  return [
    { label: 'Konten Diupload', value: (summary.posts_uploaded ?? 0).toLocaleString('id-ID') },
    { label: 'Reach (Jangkauan)', value: (summary.reach ?? 0).toLocaleString('id-ID') },
    { label: 'Engagement', value: (summary.engagement ?? 0).toLocaleString('id-ID') },
    { label: 'Follower Baru', value: (summary.followers_gained ?? 0).toLocaleString('id-ID') },
    { label: 'Penghasilan ($)', value: rev },
  ]
}

function formatRowMetrics(platform: Platform, m: Record<string, number>, revenueUsd: string) {
  const rev = `$${Number(revenueUsd || 0).toFixed(2)}`
  if (platform === 'adobe_stock') {
    return `Upload: ${m.uploaded ?? 0} · Review: ${m.pending_review ?? 0} · Accepted: ${m.accepted ?? 0} · Ditolak: ${m.rejected ?? 0} · Penghasilan: ${rev}`
  }
  if (platform === 'yt_short') {
    return `Video: ${m.videos_uploaded ?? 0} · Views: ${(m.views ?? 0).toLocaleString('id-ID')} · Jam Tayang: ${m.watch_hours ?? 0} · Sub Baru: ${m.subscribers_gained ?? 0} · Penghasilan: ${rev}`
  }
  return `Konten: ${m.posts_uploaded ?? 0} · Reach: ${(m.reach ?? 0).toLocaleString('id-ID')} · Engagement: ${(m.engagement ?? 0).toLocaleString('id-ID')} · Follower Baru: ${m.followers_gained ?? 0} · Penghasilan: ${rev}`
}


// Pratinjau jadwal berikutnya dari interval + jam + zona waktu terpilih:
// kemunculan jam itu berikutnya (hari ini bila belum lewat, selain itu
// interval hari lagi), lalu berulang setiap interval hari.
function zonedParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(date)
  const get = (type: string) => Number(parts.find(part => part.type === type)?.value ?? 0)
  return { year: get('year'), month: get('month'), day: get('day') }
}

function zonedToUtc(year: number, month: number, day: number, hour: number, minute: number, timeZone: string) {
  let utc = Date.UTC(year, month - 1, day, hour, minute)
  for (let i = 0; i < 2; i++) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(utc))
    const get = (type: string) => Number(parts.find(part => part.type === type)?.value ?? 0)
    const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'))
    utc += Date.UTC(year, month - 1, day, hour, minute) - asUtc
  }
  return new Date(utc)
}

function nextRuns(schedule: ScheduleData, count = 5): Date[] {
  let timeZone = schedule.timezone || 'Asia/Jakarta'
  try {
    new Intl.DateTimeFormat('id-ID', { timeZone })
  } catch {
    timeZone = 'Asia/Jakarta'
  }
  const interval = Math.max(1, Number(schedule.interval_days) || 7)
  const today = zonedParts(new Date(), timeZone)
  const runs: Date[] = []
  let cursor = Date.UTC(today.year, today.month - 1, today.day)
  let first = zonedToUtc(today.year, today.month, today.day, schedule.run_hour, schedule.run_minute, timeZone)
  if (first.getTime() <= Date.now()) cursor += interval * 86_400_000
  for (let i = 0; i < count; i++) {
    const date = new Date(cursor)
    runs.push(
      zonedToUtc(
        date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(),
        schedule.run_hour, schedule.run_minute, timeZone,
      ),
    )
    cursor += interval * 86_400_000
  }
  return runs
}

export default function Report({ token, project }: { token: string; project: string }) {
  const [platform, setPlatform] = useState<Platform>('adobe_stock')
  const [data, setData] = useState<ReportResponse>({ platform: 'adobe_stock', summary: {}, items: [] })
  const [workers, setWorkers] = useState<Employee[]>([])
  const [schedule, setSchedule] = useState<ScheduleData>(DEFAULT_SCHEDULE)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  const loadReports = (selectedPlatform: Platform) =>
    api<ReportResponse>(`/projects/${project}/weekly-reports?platform=${selectedPlatform}`, token)
      .then(setData)
      .catch(err => setError(err instanceof Error ? err.message : 'Gagal memuat report.'))

  useEffect(() => {
    void loadReports(platform)
  }, [project, token, platform])

  useEffect(() => {
    void api<ScheduleData>(`/projects/${project}/weekly-reports/schedule`, token)
      .then(setSchedule)
      .catch(() => {})
  }, [project, token])

  useEffect(() => {
    void api<Employee[]>('/employees?project_id=' + project, token)
      .then(setWorkers)
      .catch(() => {})
  }, [project, token])

  function toggleTargetAgent(slug: string) {
    setSchedule(prev => {
      const exists = prev.target_agents.includes(slug)
      const next = exists ? prev.target_agents.filter(s => s !== slug) : [...prev.target_agents, slug]
      return { ...prev, target_agents: next }
    })
  }

  async function saveSchedule(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setNotice('')
    setError('')
    try {
      const saved = await api<ScheduleData>(`/projects/${project}/weekly-reports/schedule`, token, {
        enabled: schedule.enabled,
        interval_days: Number(schedule.interval_days),
        run_hour: Number(schedule.run_hour),
        run_minute: Number(schedule.run_minute),
        timezone: schedule.timezone,
        target_agents: schedule.target_agents,
      })
      setSchedule(saved)
      setNotice('Jadwal pengingat Report tersimpan.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan jadwal.')
    } finally {
      setBusy(false)
    }
  }

  async function deleteSchedule() {
    setBusy(true)
    setNotice('')
    setError('')
    try {
      await apiWithMethod(`/projects/${project}/weekly-reports/schedule`, token, 'DELETE')
      setSchedule(DEFAULT_SCHEDULE)
      setConfirmingDelete(false)
      setNotice('Jadwal Report dihapus.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus jadwal.')
    } finally {
      setBusy(false)
    }
  }

  async function remindNow() {
    setBusy(true)
    setNotice('')
    setError('')
    try {
      const res = await api<{ dispatched: Array<{ name: string }> }>(
        `/projects/${project}/weekly-reports/remind`,
        token,
        { target_agents: schedule.target_agents },
      )
      const names = res.dispatched.map(d => d.name).join(', ')
      setNotice(`Pengingat Report dikirim ke Grup Chat untuk: ${names}.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengirim pengingat.')
    } finally {
      setBusy(false)
    }
  }

  const cards = metricCards(platform, data.summary)
  const timeValue = `${String(schedule.run_hour).padStart(2, '0')}:${String(schedule.run_minute).padStart(2, '0')}`

  const runs = nextRuns(schedule)
  let previewTimeZone = schedule.timezone || 'Asia/Jakarta'
  try {
    new Intl.DateTimeFormat('id-ID', { timeZone: previewTimeZone })
  } catch {
    previewTimeZone = 'Asia/Jakarta'
  }
  const timeZoneLabel = schedule.timezone === 'Asia/Jakarta' ? 'WIB' : schedule.timezone

  return (
    <section className="panel" aria-label="Report">
      <div className="panel-scroll">
        <section className="card">
          <h2>Report</h2>
          <p>Sistem meminta AI mengirim JSON report di Grup Chat sesuai jadwalmu; datanya tampil otomatis di sini. Angka ringkasan memakai report terbaru tiap pekerja.</p>

          <div className="platform-chips" role="group" aria-label="Platform">
            {PLATFORMS.map(p => (
              <button
                key={p.id}
                type="button"
                className={platform === p.id ? 'chip chosen' : 'chip'}
                aria-pressed={platform === p.id}
                onClick={() => setPlatform(p.id)}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="kpi-grid">
            {cards.map(card => (
              <div key={card.label} className="kpi-card">
                <small>{card.label}</small>
                <strong>{card.value}</strong>
              </div>
            ))}
          </div>

          {!data.items.length ? (
            <p className="log-empty">
              Belum ada laporan {PLATFORMS.find(p => p.id === platform)?.label}. Gunakan tombol "Minta Report Sekarang" atau jadwalkan pengingat di bawah.
            </p>
          ) : (
            <div className="report-list">
              {data.items.map(item => (
                <article key={item.id} className="report-row">
                  <div className="report-row-copy">
                    <strong>{item.agent_name} · {PLATFORMS.find(p => p.id === item.platform)?.label ?? item.platform}</strong>
                    <p>{formatRowMetrics(item.platform, item.metrics, item.revenue_usd)}</p>
                    <small>Minggu {item.week_start}{item.notes ? ` · ${item.notes}` : ''}</small>
                  </div>
                  <span className="mono-badge">${Number(item.revenue_usd || 0).toFixed(2)}</span>
                </article>
              ))}
            </div>
          )}
        </section>

        <section className="card">
          <h2>Jadwal Meminta Report</h2>
          <p>Atur sendiri seberapa sering sistem meminta laporan: setiap berapa hari, jam berapa, dan ke pekerja mana saja.</p>

          {notice && <p role="status" className="notice">{notice}</p>}
          {error && <p role="alert" className="error">{error}</p>}

          <form className="inset-form" onSubmit={saveSchedule}>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={schedule.enabled}
                onChange={e => setSchedule(prev => ({ ...prev, enabled: e.target.checked }))}
              />
              <span>Aktifkan jadwal meminta report otomatis</span>
            </label>

            <div className="schedule-fields">
              <label>
                Setiap
                <select
                  value={schedule.interval_days}
                  onChange={e => setSchedule(prev => ({ ...prev, interval_days: Number(e.target.value) }))}
                >
                  {INTERVAL_OPTIONS.map(days => (
                    <option key={days} value={days}>{days} hari</option>
                  ))}
                </select>
              </label>
              <label>
                Jam
                <input
                  type="time"
                  value={timeValue}
                  onChange={e => {
                    const [h, m] = e.target.value.split(':').map(Number)
                    if (Number.isFinite(h) && Number.isFinite(m)) {
                      setSchedule(prev => ({ ...prev, run_hour: h, run_minute: m }))
                    }
                  }}
                />
              </label>
              <label>
                Zona Waktu
                <input
                  value={schedule.timezone}
                  onChange={e => setSchedule(prev => ({ ...prev, timezone: e.target.value }))}
                  placeholder="Asia/Jakarta"
                />
              </label>
            </div>

            <div>
              <span className="target-label">Pilih pekerja yang diminta laporan:</span>
              {!workers.length ? (
                <p className="log-empty">Belum ada pekerja. Tambah pekerja di tab Pekerja beserta API key-nya dulu.</p>
              ) : (
                <div className="target-chips" style={{ marginTop: 8 }}>
                  {workers.map(agent => {
                    const active = schedule.target_agents.includes(agent.slug)
                    return (
                      <button
                        key={agent.slug}
                        type="button"
                        className={active ? 'chip chosen' : 'chip'}
                        aria-pressed={active}
                        onClick={() => toggleTargetAgent(agent.slug)}
                      >
                        {active ? (
                          <IconCheck size={14} />
                        ) : (
                          <span className="chip-dot" style={{ background: slotColor(agent.desk_slot) }} aria-hidden="true" />
                        )}
                        {agent.name}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>

            <div>
              <span className="target-label">Pratinjau 5 jadwal berikutnya:</span>
              <div className="preview-list" style={{ marginTop: 8 }}>
                {runs.map((run, index) => (
                  <div key={run.toISOString()} className="preview-row">
                    <span className="preview-number">{index + 1}</span>
                    <span className="preview-date">
                      {run.toLocaleDateString('id-ID', {
                        weekday: 'long',
                        day: 'numeric',
                        month: 'long',
                        year: 'numeric',
                        timeZone: previewTimeZone,
                      })}{' '}
                      · <time>{timeValue.replace(':', '.')} {timeZoneLabel}</time>
                    </span>
                    {index === 0 && <span className="next-badge">Berikutnya</span>}
                  </div>
                ))}
              </div>
              {!schedule.enabled && (
                <p className="form-note" style={{ marginTop: 8 }}>
                  Jadwal belum aktif — pratinjau di atas mengikuti interval dan jam yang dipilih.
                </p>
              )}
            </div>

            <div className="settings-actions">
              <button className="btn-primary" disabled={busy || !workers.length}>
                {busy ? 'Memproses…' : 'Simpan jadwal'}
              </button>
              <button
                type="button"
                className="btn-secondary"
                disabled={busy || !schedule.target_agents.length}
                onClick={() => void remindNow()}
              >
                Minta Report Sekarang
              </button>
              <button
                type="button"
                className="btn-secondary btn-danger"
                disabled={busy}
                onClick={() => setConfirmingDelete(value => !value)}
              >
                Hapus jadwal
              </button>
            </div>

            {confirmingDelete && (
              <div className="confirm-row" role="alert">
                <span>Hapus jadwal meminta Report? Sistem tidak akan lagi meminta laporan otomatis sampai jadwal dibuat lagi.</span>
                <button type="button" className="btn-secondary btn-danger" disabled={busy} onClick={() => void deleteSchedule()}>
                  {busy ? 'Menghapus…' : 'Ya, hapus'}
                </button>
                <button type="button" className="btn-secondary" disabled={busy} onClick={() => setConfirmingDelete(false)}>
                  Batal
                </button>
              </div>
            )}

            {schedule.last_reminded_at && (
              <small className="form-note">
                Terakhir diingatkan: {new Date(schedule.last_reminded_at).toLocaleString('id-ID')}
              </small>
            )}
          </form>
        </section>
      </div>
    </section>
  )
}
