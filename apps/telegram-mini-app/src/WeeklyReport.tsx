import { useEffect, useState, type FormEvent } from 'react'
import { api } from './api'

type Platform = 'adobe_stock' | 'yt_short' | 'fb_pro'

type WeeklyReportItem = {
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

type WeeklyReportResponse = {
  platform: string
  summary: Record<string, number>
  items: WeeklyReportItem[]
}

type ScheduleData = {
  enabled: boolean
  day_of_week: number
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

const DAYS = [
  { value: 0, label: 'Minggu' },
  { value: 1, label: 'Senin' },
  { value: 2, label: 'Selasa' },
  { value: 3, label: 'Rabu' },
  { value: 4, label: 'Kamis' },
  { value: 5, label: 'Jumat' },
  { value: 6, label: 'Sabtu' },
]

const LLM_AGENTS = [
  { slug: 'muse', name: 'Muse' },
  { slug: 'arya', name: 'Arya' },
  { slug: 'danu', name: 'Danu' },
  { slug: 'baskara', name: 'Baskara' },
  { slug: 'rangga', name: 'Rangga' },
  { slug: 'kael', name: 'Kael' },
  { slug: 'nara', name: 'Nara' },
  { slug: 'bayu', name: 'Bayu' },
  { slug: 'tantra', name: 'Tantra' },
  { slug: 'gading', name: 'Gading' },
  { slug: 'darma', name: 'Darma' },
  { slug: 'surya', name: 'Surya' },
]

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

export default function WeeklyReport({ token, project }: { token: string; project: string }) {
  const [platform, setPlatform] = useState<Platform>('adobe_stock')
  const [data, setData] = useState<WeeklyReportResponse>({ platform: 'adobe_stock', summary: {}, items: [] })
  const [schedule, setSchedule] = useState<ScheduleData>({
    enabled: false,
    day_of_week: 5,
    run_hour: 18,
    run_minute: 0,
    timezone: 'Asia/Jakarta',
    target_agents: ['muse'],
    last_reminded_at: null,
  })
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const loadReports = (selectedPlatform: Platform) =>
    api<WeeklyReportResponse>(`/projects/${project}/weekly-reports?platform=${selectedPlatform}`, token)
      .then(setData)
      .catch(err => setError(err instanceof Error ? err.message : 'Gagal memuat weekly report.'))

  useEffect(() => {
    void loadReports(platform)
  }, [project, token, platform])

  useEffect(() => {
    void api<ScheduleData>(`/projects/${project}/weekly-reports/schedule`, token)
      .then(setSchedule)
      .catch(() => {})
  }, [project, token])

  function toggleTargetAgent(slug: string) {
    setSchedule(prev => {
      const exists = prev.target_agents.includes(slug)
      const next = exists ? prev.target_agents.filter(s => s !== slug) : [...prev.target_agents, slug]
      return { ...prev, target_agents: next.length ? next : ['muse'] }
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
        day_of_week: Number(schedule.day_of_week),
        run_hour: Number(schedule.run_hour),
        run_minute: Number(schedule.run_minute),
        timezone: schedule.timezone,
        target_agents: schedule.target_agents,
      })
      setSchedule(saved)
      setNotice('Jadwal pengingat Weekly Report tersimpan.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan jadwal.')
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
      setNotice(`Pengingat Weekly Report dikirim ke Grup Chat untuk: ${names}.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengirim pengingat.')
    } finally {
      setBusy(false)
    }
  }

  const cards = metricCards(platform, data.summary)
  const timeValue = `${String(schedule.run_hour).padStart(2, '0')}:${String(schedule.run_minute).padStart(2, '0')}`

  return (
    <section className="weekly-report-section" aria-label="Weekly Report">
      <section className="block">
        <div className="weekly-header">
          <div>
            <h2>Weekly Report</h2>
            <p>Otomatis terisi saat pekerja AI mengirim JSON laporan mingguan di Grup Chat.</p>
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
            Belum ada laporan {PLATFORMS.find(p => p.id === platform)?.label}. Gunakan tombol "Ingatkan AI Sekarang" atau jadwalkan pengingat di bawah.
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
        <h2>Jadwal Pengingat Weekly Report di Grup Chat</h2>
        <p>Otomatis menanyakan / mengingatkan masing-masing AI di Grup Chat untuk mengirim JSON Weekly Report.</p>

        {notice && <p role="status" className="notice">{notice}</p>}
        {error && <p role="alert" className="error">{error}</p>}

        <form onSubmit={saveSchedule}>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={schedule.enabled}
              onChange={e => setSchedule(prev => ({ ...prev, enabled: e.target.checked }))}
            />
            <span>Aktifkan jadwal pengingat otomatis mingguan</span>
          </label>

          <div className="kpi-grid">
            <label>
              Hari
              <select
                value={schedule.day_of_week}
                onChange={e => setSchedule(prev => ({ ...prev, day_of_week: Number(e.target.value) }))}
              >
                {DAYS.map(d => (
                  <option key={d.value} value={d.value}>{d.label}</option>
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
            <small style={{ display: 'block', marginBottom: 6 }}>Pilih AI yang diingatkan:</small>
            <div className="agent-chip-grid">
              {LLM_AGENTS.map(agent => {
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
          </div>

          <div className="settings-actions">
            <button disabled={busy}>{busy ? 'Memproses…' : 'Simpan Jadwal'}</button>
            <button type="button" className="secondary" disabled={busy} onClick={() => void remindNow()}>
              Ingatkan AI Sekarang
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
