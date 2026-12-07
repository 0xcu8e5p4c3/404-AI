import { useEffect, useState, type FormEvent } from 'react'
import { api } from './api'

// Majelis AI — Phase 6: Production Queue & Automation Schedule.
// File BARU. Tujuan repo: apps/telegram-mini-app/src/ProductionQueuePanel.tsx
// Didaftarkan di main.tsx sebagai panel 'Production Queue' (lihat main.patch.md).
// Hanya memakai helper api() yang sudah ada (GET + POST; POST selalu
// mengirim Idempotency-Key). PATCH/DELETE jadwal TIDAK dipakai di sini:
// penghapusan/ubah jadwal dilakukan lewat POST /schedules/:id/... bila
// sudah ditambahkan, atau langsung dari endpoint (lihat main.patch.md).
// Tema: Grok Monochrome — hanya class yang sudah ada di style.css
// (block, schedule-list, schedule-row, mono-badge, mono-tag, notice,
// error, settings-actions). Tanpa warna aksen, gradient, atau glow.

type QueueJob = {
  id: string
  track: string
  objective: string
  status: string
  status_api: string
  current_step: number
  pipeline_steps: string[]
  attempt: number
  next_retry_in_seconds: number | null
  backoff_seconds: number
  created_at: string
  contracts: Array<{ agent: string; status: string }>
}

type Monitoring = {
  jobs_by_status: Record<string, number> | null
  jobs_active: number
  jobs_review_required: number
  jobs_failed_24h: number
  renders_verified_24h: number
  schedules_enabled: number
  next_scheduled_run: string | null
  ai_calls_today: number
  generated_at: string
}

type Schedule = {
  id: string
  track: string
  name: string
  cron_expression: string
  time_zone: string
  enabled: boolean
  next_run_at: string | null
  last_run_at: string | null
}

export default function ProductionQueuePanel({ token, project }: { token: string; project: string }) {
  const [jobs, setJobs] = useState<QueueJob[]>([])
  const [monitoring, setMonitoring] = useState<Monitoring | null>(null)
  const [schedules, setSchedules] = useState<Schedule[]>([])
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState('')

  const [track, setTrack] = useState<'A' | 'B'>('A')
  const [scheduleName, setScheduleName] = useState('')
  const [cron, setCron] = useState('0 7 * * *')
  const [timeZone, setTimeZone] = useState('Asia/Jakarta')
  const [topic, setTopic] = useState('')

  async function load() {
    setError('')
    try {
      const [queue, mon, sched] = await Promise.all([
        api<QueueJob[]>(`/projects/${project}/queue`, token),
        api<Monitoring>(`/projects/${project}/monitoring`, token),
        api<Schedule[]>(`/projects/${project}/schedules`, token),
      ])
      setJobs(queue)
      setMonitoring(mon)
      setSchedules(sched)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat antrean produksi.')
    }
  }

  useEffect(() => {
    void load()
    const timer = window.setInterval(() => void load(), 30_000)
    return () => window.clearInterval(timer)
  }, [project, token])

  async function jobAction(jobId: string, action: 'pause' | 'resume' | 'cancel') {
    setBusyId(jobId)
    setNotice('')
    setError('')
    try {
      await api(`/projects/${project}/orchestrations/${jobId}/${action}`, token, {})
      setNotice(`Job ${action === 'pause' ? 'dijeda' : action === 'resume' ? 'dilanjutkan' : 'dibatalkan'}.`)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : `Gagal ${action} job.`)
    } finally {
      setBusyId('')
    }
  }

  async function createSchedule(event: FormEvent) {
    event.preventDefault()
    setNotice('')
    setError('')
    try {
      await api(`/projects/${project}/schedules`, token, {
        track,
        name: scheduleName.trim(),
        cron_expression: cron.trim(),
        time_zone: timeZone.trim() || 'Asia/Jakarta',
        payload: track === 'A' ? { topic: topic.trim() } : { category: topic.trim() || undefined },
        enabled: true,
      })
      setNotice('Jadwal otomatisasi dibuat. Job pertama dibuat saat jadwal jatuh tempo.')
      setScheduleName('')
      setTopic('')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat jadwal.')
    }
  }

  return (
    <section aria-label="Production Queue & Automation Schedule">
      {monitoring && (
        <section className="block">
          <h2>Monitoring</h2>
          <div className="track-meta">
            <div><small>Job aktif</small><strong>{monitoring.jobs_active}</strong></div>
            <div><small>Menunggu review (QC)</small><strong>{monitoring.jobs_review_required}</strong></div>
            <div><small>Job gagal 24 jam</small><strong>{monitoring.jobs_failed_24h}</strong></div>
            <div><small>Render terverifikasi 24 jam</small><strong>{monitoring.renders_verified_24h}</strong></div>
            <div><small>Jadwal aktif</small><strong>{monitoring.schedules_enabled}</strong></div>
            <div><small>AI calls hari ini</small><strong>{monitoring.ai_calls_today}</strong></div>
          </div>
          <p>
            Jadwal berikutnya:{' '}
            {monitoring.next_scheduled_run
              ? new Date(monitoring.next_scheduled_run).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })
              : '—'}
            {' · '}Diperbarui {new Date(monitoring.generated_at).toLocaleTimeString('id-ID')}
          </p>
          {monitoring.jobs_by_status && (
            <p>
              Status job:{' '}
              {Object.entries(monitoring.jobs_by_status)
                .map(([status, count]) => `${status}: ${count}`)
                .join(' · ')}
            </p>
          )}
        </section>
      )}

      <section className="block">
        <h2>Production Queue ({jobs.length})</h2>
        <p>Status: QUEUED, RUNNING, PAUSED, RETRYING, REVIEW_REQUIRED, COMPLETED, FAILED, CANCELLED.</p>
        {!jobs.length ? (
          <p>Belum ada job orkestrasi pada project ini.</p>
        ) : (
          <div className="schedule-list">
            {jobs.map(job => (
              <article key={job.id} className="schedule-row">
                <div className="schedule-date">
                  <strong>{job.status_api}</strong>
                  <span>Track {job.track} · Attempt {job.attempt}/3</span>
                </div>
                <div>
                  <h3>{job.objective}</h3>
                  <p>
                    Step {job.current_step + 1}/{job.pipeline_steps.length} · Contracts: {job.contracts?.length ?? 0}
                    {job.next_retry_in_seconds !== null && job.status_api === 'RETRYING'
                      ? ` · Retry dalam ${job.next_retry_in_seconds} dtk (backoff ${job.backoff_seconds} dtk)`
                      : ''}
                  </p>
                </div>
                <span className="settings-actions">
                  {job.status_api !== 'PAUSED' && job.status_api !== 'COMPLETED' && job.status_api !== 'FAILED' && job.status_api !== 'CANCELLED' && (
                    <button type="button" className="secondary" disabled={busyId === job.id} onClick={() => void jobAction(job.id, 'pause')}>
                      Jeda
                    </button>
                  )}
                  {job.status_api === 'PAUSED' && (
                    <button type="button" disabled={busyId === job.id} onClick={() => void jobAction(job.id, 'resume')}>
                      Lanjutkan
                    </button>
                  )}
                  {job.status_api !== 'COMPLETED' && job.status_api !== 'CANCELLED' && (
                    <button type="button" className="secondary" disabled={busyId === job.id} onClick={() => void jobAction(job.id, 'cancel')}>
                      Batalkan
                    </button>
                  )}
                </span>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="block">
        <h2>Automation Schedule</h2>
        <form onSubmit={createSchedule}>
          <div className="track-meta">
            <label>
              Track
              <select value={track} onChange={e => setTrack(e.target.value as 'A' | 'B')}>
                <option value="A">Track A — AI Animation (harian, 5 video)</option>
                <option value="B">Track B — TikTok Affiliate (riset)</option>
              </select>
            </label>
            <label>
              Nama jadwal
              <input value={scheduleName} onChange={e => setScheduleName(e.target.value)} placeholder="Contoh: Track A pagi" required />
            </label>
            <label>
              Cron (menit jam tanggal bulan hari)
              <input value={cron} onChange={e => setCron(e.target.value)} placeholder="0 7 * * *" required />
            </label>
            <label>
              Zona waktu
              <input value={timeZone} onChange={e => setTimeZone(e.target.value)} placeholder="Asia/Jakarta" />
            </label>
            <label>
              Topik / Kategori
              <input value={topic} onChange={e => setTopic(e.target.value)} placeholder="Topik Track A atau kategori Track B" />
            </label>
          </div>
          <div className="settings-actions">
            <button type="submit">Buat jadwal</button>
            <button type="button" className="secondary" onClick={() => void load()}>Muat ulang</button>
          </div>
        </form>
        {notice && <p role="status" className="notice">{notice}</p>}
        {error && <p role="alert" className="error">{error}</p>}
        {!!schedules.length && (
          <div className="schedule-list">
            {schedules.map(schedule => (
              <article key={schedule.id} className="schedule-row">
                <div className="schedule-date">
                  <strong>{schedule.enabled ? 'AKTIF' : 'NONAKTIF'}</strong>
                  <span>Track {schedule.track}</span>
                </div>
                <div>
                  <h3>{schedule.name}</h3>
                  <p>
                    {schedule.cron_expression} ({schedule.time_zone}) · Berikutnya:{' '}
                    {schedule.next_run_at ? new Date(schedule.next_run_at).toLocaleString('id-ID') : '—'}
                  </p>
                </div>
                <span className="mono-badge">{schedule.id.slice(0, 8)}</span>
              </article>
            ))}
          </div>
        )}
      </section>
    </section>
  )
}
