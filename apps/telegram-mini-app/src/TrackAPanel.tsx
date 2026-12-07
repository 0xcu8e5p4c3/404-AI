import { useEffect, useState, type FormEvent } from 'react'
import { api } from './api'

type TrackABatch = {
  id: string
  objective: string
  status: string
  current_step: number
  pipeline_steps: string[]
  created_at: string
  contracts: Array<{ agent: string; status: string; created_at: string }>
}

type InstalledSkill = { id: string; name: string; title: string | null; description: string | null }

const PIPELINE = [
  'Topic Input',
  'Muse',
  'Arya',
  'Danu',
  'Rangga',
  'Nara',
  'Bayu',
  'Tantra',
  'Gading',
  'Darma',
  'Surya',
  'Google Drive',
  'Telegram',
]

export default function TrackAPanel({
  token,
  project,
  onOpenChat,
  onOpenWork,
}: {
  token: string
  project: string
  onOpenChat: () => void
  onOpenWork: () => void
}) {
  const [topic, setTopic] = useState('')
  const [videoCount, setVideoCount] = useState('5')
  const [template, setTemplate] = useState<'StoryVertical' | 'HorrorVertical' | 'EduFactVertical'>('StoryVertical')
  const [voiceId, setVoiceId] = useState('default_voice')
  const [animationSkill, setAnimationSkill] = useState('')
  const [skills, setSkills] = useState<InstalledSkill[]>([])
  const [batches, setBatches] = useState<TrackABatch[]>([])
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const loadBatches = () =>
    api<TrackABatch[]>(`/projects/${project}/track-a/batches`, token)
      .then(setBatches)
      .catch(err => setError(err instanceof Error ? err.message : 'Gagal memuat riwayat Track A.'))

  useEffect(() => {
    void loadBatches()
    void api<InstalledSkill[]>(`/projects/${project}/skills?track=A`, token)
      .then(setSkills)
      .catch(() => setSkills([]))
  }, [project, token])

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!topic.trim()) return
    setBusy(true)
    setNotice('')
    setError('')
    try {
      await api(`/projects/${project}/track-a/produce`, token, {
        topic: topic.trim(),
        video_count: Number(videoCount),
        template,
        voice_id: voiceId.trim() || 'default_voice',
        animation_skill: animationSkill || undefined,
      })
      setTopic('')
      setNotice(`Batch Track A (${videoCount} video) berhasil dikirim ke Muse & Arya${animationSkill ? ` · Gaya: ${animationSkill}` : ''}.`)
      await loadBatches()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memulai produksi Track A.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="track-overview" aria-label="Track A — AI Animation Content Factory">
      <section className="block">
        <h2>Track A — AI Animation Content Factory</h2>
        <p>
          Produksi 5 video animasi vertikal berbeda setiap hari (9:16, 1080×1920, 30 FPS, 30–60 detik) untuk YouTube
          Shorts, Facebook Reels, dan Instagram Reels.
        </p>

        <div className="track-meta">
          <div><small>Format Video</small><strong>9:16 · 1080×1920 · 30 FPS · 30–60s</strong></div>
          <div><small>Folder Google Drive</small><strong>Majelis AI / Track A - AI Animation / YYYY/MM-DD / Video_01..05</strong></div>
        </div>

        <h3>Alur Pipeline Track A</h3>
        <div className="track-pipeline" aria-label="Pipeline Track A">
          {PIPELINE.map((step, idx) => (
            <span key={step} className="pipeline-step">
              <span className="mono-tag">{step}</span>
              {idx < PIPELINE.length - 1 && <span className="pipeline-arrow" aria-hidden="true">→</span>}
            </span>
          ))}
        </div>

        <form onSubmit={handleSubmit}>
          <label>
            Topik Harian (1 Topik → 5 Cerita Berbeda)
            <textarea
              required
              rows={2}
              value={topic}
              onChange={e => setTopic(e.target.value)}
              placeholder="Contoh: Misteri laut dalam dan fakta sains yang jarang diketahui"
            />
          </label>
          <div className="track-meta">
            <label>
              Jumlah Video
              <select value={videoCount} onChange={e => setVideoCount(e.target.value)} disabled={busy}>
                <option value="5">5 Video (Harian Standar)</option>
                <option value="3">3 Video</option>
                <option value="1">1 Video (Uji Coba)</option>
              </select>
            </label>
            <label>
              Template Remotion
              <select
                value={template}
                onChange={e => setTemplate(e.target.value as typeof template)}
                disabled={busy}
              >
                <option value="StoryVertical">StoryVertical</option>
                <option value="HorrorVertical">HorrorVertical</option>
                <option value="EduFactVertical">EduFactVertical</option>
              </select>
            </label>
            <label>
              Voice ID (ElevenLabs)
              <input
                value={voiceId}
                onChange={e => setVoiceId(e.target.value)}
                pattern="[A-Za-z0-9_-]+"
                maxLength={80}
              />
            </label>
            <label>
              Gaya Animasi (Skill GitHub)
              <select
                value={animationSkill}
                onChange={e => setAnimationSkill(e.target.value)}
                disabled={busy}
              >
                <option value="">Remotion (bawaan)</option>
                {skills.map(skill => (
                  <option key={skill.id} value={skill.name}>
                    {skill.name}{skill.title ? ` — ${skill.title}` : ''}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="settings-actions">
            <button disabled={busy || !topic.trim()}>{busy ? 'Mengirim ke Muse…' : 'Mulai Produksi Track A'}</button>
            <button type="button" className="secondary" onClick={onOpenChat}>Chat Muse</button>
            <button type="button" className="secondary" onClick={onOpenWork}>Antrean Pekerjaan</button>
          </div>
        </form>

        {notice && <p role="status" className="notice">{notice}</p>}
        {error && <p role="alert" className="error">{error}</p>}
      </section>

      <section className="block">
        <h2>Riwayat Batch Track A ({batches.length})</h2>
        {!batches.length ? (
          <p>Belum ada batch Track A pada project ini.</p>
        ) : (
          <div className="schedule-list">
            {batches.map(batch => (
              <article key={batch.id} className="schedule-row">
                <div className="schedule-date">
                  <strong>{batch.status.toUpperCase()}</strong>
                  <span>{new Date(batch.created_at).toLocaleDateString('id-ID')}</span>
                </div>
                <div>
                  <h3>{batch.objective}</h3>
                  <p>
                    Contracts: {batch.contracts?.length ?? 0} · Pipeline:{' '}
                    {Array.isArray(batch.pipeline_steps) ? batch.pipeline_steps.join(' → ') : ''}
                  </p>
                </div>
                <span className="mono-badge">Step {batch.current_step + 1}</span>
              </article>
            ))}
          </div>
        )}
      </section>
    </section>
  )
}
