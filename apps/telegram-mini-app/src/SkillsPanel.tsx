import { useEffect, useState, type FormEvent } from 'react'
import { api, apiWithMethod } from './api'

// Skill animasi Track A dari GitHub (bukan Phase baru).
// Owner menempel link repo GitHub, server hanya fetch HTTP (Contents API +
// raw.githubusercontent.com) — tidak ada git clone / eksekusi kode repo.
// Skill terpasang tersimpan di nexus.agent_skills dan bisa dipilih sebagai
// gaya animasi di Track A (brief konteks untuk Nara/Bayu; renderer tetap
// Remotion). Tema Grok Monochrome: hanya class yang sudah ada di style.css.

const EXAMPLE_URL = 'https://github.com/artemnovitckii/claude-animation-skills.git'

type InstalledSkill = {
  id: string
  name: string
  title: string | null
  description: string | null
  track: string
  repo_url: string
  repo_owner: string | null
  repo_name: string | null
  branch: string
  skill_path: string | null
  status: string
  files: string[]
  created_at: string
}

type SkillDetail = InstalledSkill & { content: string; files: string[] }

export default function SkillsPanel({ token, project }: { token: string; project: string }) {
  const [skills, setSkills] = useState<InstalledSkill[]>([])
  const [url, setUrl] = useState('')
  const [track, setTrack] = useState<'A' | 'B'>('A')
  const [detail, setDetail] = useState<SkillDetail | null>(null)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [busyId, setBusyId] = useState('')

  async function load() {
    setError('')
    try {
      setSkills(await api<InstalledSkill[]>(`/projects/${project}/skills`, token))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat skill terpasang.')
    }
  }

  useEffect(() => {
    void load()
  }, [project, token])

  async function install(event: FormEvent) {
    event.preventDefault()
    if (!url.trim()) return
    setBusy(true)
    setNotice('')
    setError('')
    try {
      const result = await api<{ installed: InstalledSkill[]; count: number }>(
        `/projects/${project}/skills/install`,
        token,
        { github_url: url.trim(), track },
      )
      setNotice(
        `${result.count} skill terpasang dari repo: ${result.installed.map(s => s.name).join(', ')}.`,
      )
      setUrl('')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memasang skill.')
    } finally {
      setBusy(false)
    }
  }

  async function remove(skill: InstalledSkill) {
    if (!window.confirm(`Hapus skill "${skill.name}" dari project ini?`)) return
    setBusyId(skill.id)
    setNotice('')
    setError('')
    try {
      await apiWithMethod(`/projects/${project}/skills/${skill.id}`, token, 'DELETE', {})
      setNotice(`Skill "${skill.name}" dihapus.`)
      if (detail?.id === skill.id) setDetail(null)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menghapus skill.')
    } finally {
      setBusyId('')
    }
  }

  async function showDetail(skill: InstalledSkill) {
    if (detail?.id === skill.id) {
      setDetail(null)
      return
    }
    setError('')
    try {
      setDetail(await api<SkillDetail>(`/projects/${project}/skills/${skill.id}`, token))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat detail skill.')
    }
  }

  return (
    <section aria-label="Skill animasi dari GitHub">
      <section className="block">
        <h2>Pasang Skill Animasi dari GitHub</h2>
        <p>
          Tempel link repo GitHub berisi skill animasi (folder <code>skills/</code>, masing-masing berisi{' '}
          <code>SKILL.md</code>). Server hanya mengambil isi file lewat GitHub API — tidak menjalankan kode repo.
          Skill terpasang bisa dipilih sebagai gaya animasi di Track A.
        </p>
        <form onSubmit={install}>
          <label>
            Link GitHub repo skill
            <input
              value={url}
              onChange={e => setUrl(e.target.value)}
              placeholder="https://github.com/owner/nama-repo"
              required
              disabled={busy}
            />
          </label>
          <div className="track-meta">
            <label>
              Track
              <select value={track} onChange={e => setTrack(e.target.value as 'A' | 'B')} disabled={busy}>
                <option value="A">Track A — AI Animation</option>
                <option value="B">Track B — TikTok Affiliate</option>
              </select>
            </label>
          </div>
          <div className="settings-actions">
            <button disabled={busy || !url.trim()}>{busy ? 'Mengambil dari GitHub…' : 'Pasang Skill'}</button>
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => setUrl(EXAMPLE_URL)}
            >
              Isi contoh: claude-animation-skills
            </button>
            <button type="button" className="secondary" onClick={() => void load()}>
              Muat ulang
            </button>
          </div>
        </form>
        {notice && <p role="status" className="notice">{notice}</p>}
        {error && <p role="alert" className="error">{error}</p>}
        <p>
          Contoh: <code>https://github.com/artemnovitckii/claude-animation-skills.git</code> — 11 skill animasi
          reels (low-poly, minecraft, kurzgesagt, dan-koe, stick-figure, dan lain-lain), 1080×1920, 30 FPS.
          Batas: GitHub API tanpa token 60 permintaan/jam; SKILL.md maks 100KB; file pendukung
          (build.py/template.html) masing-masing maks 200KB.
        </p>
      </section>

      <section className="block">
        <h2>Skill Terpasang ({skills.length})</h2>
        {!skills.length ? (
          <p>Belum ada skill terpasang pada project ini.</p>
        ) : (
          <div className="schedule-list">
            {skills.map(skill => (
              <article key={skill.id} className="schedule-row">
                <div className="schedule-date">
                  <strong>{skill.status.toUpperCase()}</strong>
                  <span>Track {skill.track}</span>
                </div>
                <div>
                  <h3>{skill.name}</h3>
                  <p>
                    {skill.description ?? skill.title ?? '—'}
                    <br />
                    <span className="mono-tag">{skill.repo_url}</span>
                    {skill.files.length > 0 && (
                      <span> · File: {skill.files.join(', ')}</span>
                    )}
                  </p>
                </div>
                <span className="settings-actions">
                  <button type="button" className="secondary" onClick={() => void showDetail(skill)}>
                    {detail?.id === skill.id ? 'Tutup' : 'Detail'}
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={busyId === skill.id}
                    onClick={() => void remove(skill)}
                  >
                    Hapus
                  </button>
                </span>
              </article>
            ))}
          </div>
        )}
        {detail && (
          <article className="block">
            <h3>{detail.name} — SKILL.md</h3>
            <p>
              Repo: <span className="mono-tag">{detail.repo_url}</span>
              {detail.skill_path ? ` · Path: ${detail.skill_path}` : ''} · Branch: {detail.branch}
            </p>
            <pre>{detail.content.slice(0, 8000)}</pre>
            {detail.content.length > 8000 && <p>…(dipotong, isi penuh tersimpan di server)</p>}
          </article>
        )}
      </section>
    </section>
  )
}
