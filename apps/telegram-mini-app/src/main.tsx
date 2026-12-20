import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { api, apiWithMethod, type Employee, type Resource, type Snapshot } from './api'
import Chat from './Chat'
import OfficeMap from './OfficeMap'
import Report from './Report'
import { Workers } from './Workers'
import './style.css'

type Panel = 'Virtual Office' | 'Grup Chat' | 'Report' | 'Pekerja'
const nav = [
  { label: 'Virtual Office', panel: 'Virtual Office', icon: '◫' },
  { label: 'Grup Chat', panel: 'Grup Chat', icon: '◌' },
  { label: 'Report', panel: 'Report', icon: '▤' },
  { label: 'Pekerja', panel: 'Pekerja', icon: '◈' },
] as const

const statusLabel: Record<string, string> = {
  idle: 'ONLINE',
  working: 'WORKING',
  rendering: 'RENDERING',
  thinking: 'THINKING',
  waiting_approval: 'REVIEWING',
  offline: 'IDLE',
  failed: 'ERROR',
}

function Opening() {
  return (
    <div className="opening" role="status" aria-label="Memuat 404 AI">
      <div className="opening-mark" aria-hidden="true">
        <span className="opening-corner" />
        <strong>404</strong>
        <span className="opening-ai">AI</span>
      </div>
      <div className="opening-progress" aria-hidden="true">
        <span />
      </div>
    </div>
  )
}

function WorkerEditForm({
  token,
  employee,
  onSaved,
  onError,
}: {
  token: string
  employee: Employee
  onSaved: () => Promise<void>
  onError: (message: string) => void
}) {
  const [name, setName] = useState(employee.name)
  const [description, setDescription] = useState(employee.role)
  const [saving, setSaving] = useState(false)

  async function save() {
    const patch: { name?: string; description?: string } = {}
    if (name.trim() && name.trim() !== employee.name) patch.name = name.trim()
    if (description.trim() && description.trim() !== employee.role) patch.description = description.trim()
    if (!Object.keys(patch).length) {
      onError('Tidak ada perubahan untuk disimpan.')
      return
    }
    setSaving(true)
    try {
      await apiWithMethod(`/workers/${employee.id}`, token, 'PATCH', patch)
      onError('')
      await onSaved()
    } catch (problem) {
      onError(problem instanceof Error ? problem.message : 'Gagal menyimpan pekerja.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <form
      className="display-name-form"
      onSubmit={event => {
        event.preventDefault()
        void save()
      }}
    >
      <label>
        Nama
        <input value={name} maxLength={60} onChange={event => setName(event.target.value)} />
      </label>
      <label>
        Deskripsi
        <input value={description} maxLength={200} onChange={event => setDescription(event.target.value)} />
      </label>
      <p className="display-name-note">
        Nama dan deskripsi hanya tampilan aplikasi — tidak ada persona dan tidak memengaruhi agent. Ganti API key
        atau hapus pekerja di tab Pekerja.
      </p>
      <div className="settings-actions">
        <button type="submit" disabled={saving}>
          {saving ? 'Menyimpan…' : 'Simpan nama & deskripsi'}
        </button>
      </div>
    </form>
  )
}

function App() {
  const [token, setToken] = useState('')
  const [opening, setOpening] = useState(true)
  const [project, setProject] = useState('')
  const [panel, setPanel] = useState<Panel>('Virtual Office')
  const [office, setOffice] = useState<Snapshot>()
  const [worker, setWorker] = useState('')
  const [chatAgentSlug, setChatAgentSlug] = useState<string | undefined>()
  const [error, setError] = useState('')
  const [connection, setConnection] = useState('Memuat')
  const [motion, setMotion] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [expanded, setExpanded] = useState(false)
  const stage = useRef<HTMLDivElement>(null)
  const native = useRef(false)

  useEffect(() => {
    if (!expanded) return
    const close = () => {
      if (document.fullscreenElement === stage.current) native.current = true
      else if (native.current) {
        native.current = false
        setExpanded(false)
      }
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.fullscreenElement) setExpanded(false)
    }
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    document.addEventListener('fullscreenchange', close)
    document.addEventListener('keydown', escape)
    return () => {
      native.current = false
      document.body.style.overflow = previous
      document.removeEventListener('fullscreenchange', close)
      document.removeEventListener('keydown', escape)
    }
  }, [expanded])

  async function toggleExpanded() {
    setExpanded(!expanded)
    if (expanded && document.fullscreenElement === stage.current) await document.exitFullscreen().catch(() => {})
    if (!expanded && stage.current?.requestFullscreen) await stage.current.requestFullscreen().catch(() => {})
  }

  useEffect(() => {
    const web = window.Telegram?.WebApp
    web?.ready()
    web?.expand()
    // Cegah geser vertikal menutup/menggeser Mini App; scroll hanya di
    // area konten internal. Guard aman untuk klien Telegram lama.
    try { web?.disableVerticalSwipes?.() } catch { /* abaikan */ }
    const controller = new AbortController()
    let active = true
    let timer: number | undefined
    const start = performance.now()
    const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 600
    const finish = () => {
      if (active) timer = window.setTimeout(() => setOpening(false), Math.max(0, duration - (performance.now() - start)))
    }
    if (!web?.initData) finish()
    else
      void api<{ access_token: string }>(
        '/auth/telegram',
        undefined,
        { init_data: web.initData },
        AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]),
      )
        .then(data => {
          if (active) setToken(data.access_token)
        })
        .catch(problem => {
          if (active)
            setError(
              problem?.name === 'TimeoutError'
                ? 'Koneksi terlalu lama. Buka kembali Mini App untuk mencoba lagi.'
                : problem instanceof Error
                  ? problem.message
                  : 'Login Telegram gagal.',
            )
        })
        .finally(finish)
    return () => {
      active = false
      controller.abort()
      clearTimeout(timer)
    }
  }, [])

  // Auto-resolve the single 404 AI office (no room selector needed)
  useEffect(() => {
    if (!token) return
    let current = true
    void api<{ items: Resource[] }>('/projects', token)
      .then(async data => {
        if (!current) return
        if (data.items[0]?.id) {
          setProject(data.items[0].id)
          return
        }
        const created = await api<Resource>('/projects', token, { name: '404 AI Office' })
        if (current) setProject(created.id)
      })
      .catch(problem => {
        if (current) setError(problem.message)
      })
    return () => {
      current = false
    }
  }, [token])

  useEffect(() => {
    if (!token || !project || !['Virtual Office', 'Grup Chat'].includes(panel)) return
    let active = true
    let socket: WebSocket | undefined
    let retry = 0
    let socketTimeout = 0
    let polling = false
    const poll = async () => {
      if (polling) return
      polling = true
      try {
        const data = await api<Snapshot>(`/projects/${project}/office`, token)
        if (active) setOffice(data)
      } catch (problem) {
        if (active) setError(problem instanceof Error ? problem.message : 'Permintaan gagal.')
      } finally {
        polling = false
      }
    }
    function connect() {
      if (!active) return
      socket = new WebSocket(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/api/v1/projects/${project}/events`)
      socket.onopen = () => socket?.send(token)
      socket.onmessage = event => {
        if (!active) return
        try {
          const data = JSON.parse(event.data)
          if (data.type === 'office.snapshot') {
            setOffice(data.data)
            setConnection('Terhubung')
          }
        } catch {}
      }
      socket.onclose = () => {
        if (!active) return
        setConnection('Memuat berkala')
        retry = window.setTimeout(connect, 8000)
      }
      socket.onerror = () => socket?.close()
      socketTimeout = window.setTimeout(() => {
        if (socket?.readyState === WebSocket.CONNECTING) socket.close()
      }, 6500)
    }
    void poll()
    connect()
    const pulse = window.setInterval(() => {
      if (socket?.readyState !== WebSocket.OPEN) void poll()
    }, 5000)
    return () => {
      active = false
      clearInterval(pulse)
      clearTimeout(retry)
      clearTimeout(socketTimeout)
      socket?.close()
    }
  }, [token, project, panel])

  const selected = office?.employees.find(item => item.id === worker)

  async function reloadOffice() {
    if (!token || !project) return
    try {
      setOffice(await api<Snapshot>(`/projects/${project}/office`, token))
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Permintaan gagal.')
    }
  }

  if (opening) return <Opening />

  return (
    <div className="shell">
      <header className="app-bar">
        <span className="brand-wordmark" aria-label="404 AI">
          404<span>AI</span>
        </span>
      </header>

      <main>
        <header className="top">
          <div>
            <p>Virtual Office · Grup Chat · Report · Pekerja</p>
            <h1>{token ? panel : '404 AI Virtual Office'}</h1>
          </div>
        </header>

        {error && <p className="error" role="alert">{error}</p>}

        {token && project && office?.project.paused_at && (
          <p className="error" role="alert">
            Project sedang dijeda — antrean chat tidak diproses dan request tidak dikirim ke Muse2API.{' '}
            <button
              type="button"
              className="secondary"
              onClick={() => {
                void (async () => {
                  try {
                    await api(`/projects/${project}/control`, token, { action: 'resume' })
                    setOffice(await api<Snapshot>(`/projects/${project}/office`, token))
                  } catch (err) {
                    setError(err instanceof Error ? err.message : 'Gagal melanjutkan project.')
                  }
                })()
              }}
            >
              Lanjutkan project
            </button>
          </p>
        )}

        {!token ? (
          <section className="welcome">
            <span className="mark">404 AI</span>
            <p>Buka Mini App dari bot Telegram 404 AI untuk masuk sebagai Owner, memantau Virtual Office 3D, dan mengelola pekerja beserta API key-nya.</p>
          </section>
        ) : (
          <>
            {panel === 'Pekerja' && project && <Workers token={token} project={project} />}

            {!project && (
              <section className="block">
                <h2>Menyiapkan Kantor 404 AI…</h2>
                <p>Memuat ruang kerja dan pekerja AI.</p>
              </section>
            )}

            {project && panel === 'Virtual Office' && (
              <>
                <section className="office-console" aria-label="Virtual Office 3D 404 AI">
                  <div ref={stage} className={expanded ? 'office-stage is-expanded' : 'office-stage'}>
                    <div className="office-toolbar">
                      <h2>Virtual Office 3D ({office?.employees.length ?? 0}/15 Pekerja)</h2>
                      <div className="office-tools">
                        <button
                          type="button"
                          className="secondary motion-toggle"
                          aria-pressed={motion}
                          onClick={() => setMotion(value => !value)}
                        >
                          {motion ? 'Jeda animasi' : 'Nyalakan animasi'}
                        </button>
                        <button
                          type="button"
                          className="secondary motion-toggle"
                          aria-pressed={expanded}
                          onClick={() => void toggleExpanded()}
                        >
                          {expanded ? 'Tutup layar penuh' : 'Layar penuh'}
                        </button>
                      </div>
                    </div>
                    <OfficeMap key={project} employees={office?.employees ?? []} onChoose={setWorker} motion={motion} />
                  </div>

                  <aside className="office-live">
                    <div className="activity-heading">
                      <h2>Pekerja AI</h2>
                      <span className="connection">{connection}</span>
                    </div>
                    <div className="employee-feed">
                      {office && !office.employees.length && (
                        <p className="log-empty">
                          Belum ada pekerja. Tambah pekerja di tab Pekerja beserta API key-nya, lalu pekerja akan
                          muncul di kantor ini.
                        </p>
                      )}
                      {office?.employees.map(item => {
                        const status = item.agent_status ?? statusLabel[item.status] ?? item.status
                        return (
                          <button
                            key={item.id}
                            className={worker === item.id ? 'selected' : ''}
                            onClick={() => setWorker(item.id)}
                          >
                            <span aria-hidden="true" className={`employee-avatar ${item.slug}`}>
                              {item.name.slice(0, 1)}
                            </span>
                            <span className="employee-copy">
                              <strong>{item.name}</strong>
                              <small>{item.role}</small>
                              <small>
                                <span className={`dot ${item.status}`} />
                                {status}
                              </small>
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  </aside>
                </section>

                {selected && (
                  <section className="block">
                    <h2>
                      {selected.name} — {selected.role}
                    </h2>
                    <p>
                      Status: {selected.agent_status ?? statusLabel[selected.status] ?? selected.status} · Meja{' '}
                      {selected.desk_slot ?? '-'} · {selected.has_api_key ? 'API key terpasang' : 'Tanpa API key'}
                    </p>
                    <WorkerEditForm
                      key={selected.id}
                      token={token}
                      employee={selected}
                      onSaved={reloadOffice}
                      onError={setError}
                    />
                    <div className="settings-actions">
                      <button
                        type="button"
                        onClick={() => {
                          setChatAgentSlug(selected.slug)
                          setPanel('Grup Chat')
                        }}
                      >
                        Balas di Grup Chat
                      </button>
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => setPanel('Pekerja')}
                      >
                        Atur Pekerja
                      </button>
                    </div>
                  </section>
                )}
              </>
            )}

            {project && panel === 'Grup Chat' && (
              <Chat
                key={project}
                token={token}
                project={project}
                liveEmployees={office?.employees ?? []}
                initialAgentSlug={chatAgentSlug}
              />
            )}

            {project && panel === 'Report' && (
              <Report key={project} token={token} project={project} />
            )}
          </>
        )}
      </main>

      {token && (
        <nav className="bottom-nav" aria-label="Navigasi">
          {nav.map(item => (
            <button
              key={item.label}
              className={panel === item.panel ? 'chosen' : ''}
              aria-current={panel === item.panel ? 'page' : undefined}
              onClick={() => {
                setPanel(item.panel)
                setError('')
              }}
            >
              <span aria-hidden="true">{item.icon}</span>
              {item.label}
            </button>
          ))}
        </nav>
      )}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
