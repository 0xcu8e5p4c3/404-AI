import { useEffect, useState, type FormEvent } from 'react'
import { api, apiWithMethod, type Employee } from './api'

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

export default function Report({ token, project }: { token: string; project: string }) {
  const [platform, setPlatform] = useState<Platform>('adobe_stock')
  const [data, setData] = useState<ReportResponse>({ platform: 'adobe_stock', summary: {}, items: [] })
  const [workers, setWorkers] = useState<Employee[]>([])
  const [schedule, setSchedule] = useState<ScheduleData>(DEFAULT_SCHEDULE)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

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
    if (!window.confirm('Hapus jadwal meminta Report? Sistem tidak akan lagi meminta laporan otomatis sampai jadwal dibuat lagi.')) {
      return
    }
    setBusy(true)
    setNotice('')
    setError('')
    try {
      await apiWithMethod(`/projects/${project}/weekly-reports/schedule`, token, 'DELETE')
      setSchedule(DEFAULT_SCHEDULE)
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

  return (
    <section className="weekly-report-section" aria-label="Report">
      <section className="block">
        <div className="weekly-header">
          <div>
            <h2>Report</h2>
            <p>Sistem meminta AI mengirim JSON report di Grup Chat sesuai jadwalmu; datanya tampil otomatis di sini.</p>
          </div>
          <label className="selector">
            Platform
            <select value={platform} onChange={e => setPlatform(e.target.value as Platform)}>
              {PLATFORMS.map(p => (
                <option key={p.id} value={p.id}>{p.label}</option>
              ))}
            </select>
          </label>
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
          <div className="schedule-list">
            {data.items.map(item => (
              <article key={item.id} className="schedule-row">
                <div className="schedule-date">
                  <strong>{item.agent_name}</strong>
                  <span>Minggu {item.week_start}</span>
                </div>
                <div>
                  <h3>{PLATFORMS.find(p => p.id === item.platform)?.label ?? item.platform}</h3>
                  <p>{formatRowMetrics(item.platform, item.metrics, item.revenue_usd)}</p>
                  {item.notes && <small>{item.notes}</small>}
                </div>
                <span className="mono-badge">${Number(item.revenue_usd || 0).toFixed(2)}</span>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="block">
        <h2>Jadwal Meminta Report di Grup Chat</h2>
        <p>Atur sendiri seberapa sering sistem meminta laporan: setiap berapa hari, jam berapa, dan ke pekerja mana saja.</p>

        {notice && <p role="status" className="notice">{notice}</p>}
        {error && <p role="alert" className="error">{error}</p>}

        <form onSubmit={saveSchedule}>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={schedule.enabled}
              onChange={e => setSchedule(prev => ({ ...prev, enabled: e.target.checked }))}
            />
            <span>Aktifkan jadwal meminta report otomatis</span>
          </label>

          <div className="kpi-grid">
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
            <small style={{ display: 'block', marginBottom: 6 }}>Pilih pekerja yang diminta laporan:</small>
            {!workers.length ? (
              <p className="log-empty">Belum ada pekerja. Tambah pekerja di tab Pekerja beserta API key-nya dulu.</p>
            ) : (
            <div className="agent-chip-grid">
              {workers.map(agent => {
                const active = schedule.target_agents.includes(agent.slug)
                return (
                  <button
                    key={agent.slug}
                    type="button"
                    className={active ? 'mono-chip selected' : 'mono-chip'}
                    onClick={() => toggleTargetAgent(agent.slug)}
                  >
                    {active ? '✓ ' : ''}{agent.name}
                  </button>
                )
              })}
            </div>
            )}
          </div>

          <div className="settings-actions">
            <button disabled={busy || !workers.length}>{busy ? 'Memproses…' : 'Simpan Jadwal'}</button>
            <button type="button" className="secondary" disabled={busy || !schedule.target_agents.length} onClick={() => void remindNow()}>
              Minta Report Sekarang
            </button>
            <button type="button" className="secondary" disabled={busy} onClick={() => void deleteSchedule()}>
              Hapus jadwal
            </button>
          </div>
          {schedule.last_reminded_at && (
            <small>Terakhir diingatkan: {new Date(schedule.last_reminded_at).toLocaleString('id-ID')}</small>
          )}
        </form>
      </section>
    </section>
  )
}
