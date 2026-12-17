import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { api, type Resource, type Snapshot } from './api'
import Chat from './Chat'
import OfficeMap from './OfficeMap'
import { Profile } from './Profile'
import WeeklyReport from './WeeklyReport'
import './style.css'

type Panel = 'Virtual Office' | 'Grup Chat' | 'Weekly Report' | 'API Pekerja'
const nav = [
  { label: 'Virtual Office', panel: 'Virtual Office', icon: '◫' },
  { label: 'Grup Chat', panel: 'Grup Chat', icon: '◌' },
  { label: 'Weekly Report', panel: 'Weekly Report', icon: '▤' },
  { label: 'API Pekerja', panel: 'API Pekerja', icon: '◈' },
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

type FormValues = Record<string, string>
function Form({
  label,
  send,
  children,
}: {
  label: string
  send: (values: FormValues) => Promise<void>
  children: ReactNode
}) {
  const [working, setWorking] = useState(false)
  const [message, setMessage] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setWorking(true)
    setMessage('')
    try {
      await send(Object.fromEntries([...new FormData(event.currentTarget)].map(([k, v]) => [k, String(v)])))
      setMessage('Tersimpan.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Permintaan gagal.')
    } finally {
      setWorking(false)
    }
  }
  return (
    <form onSubmit={submit}>
      {children}
      <button disabled={working}>{working ? 'Memproses…' : label}</button>
      {message && <p role="status" className="notice">{message}</p>}
    </form>
  )
}

function Opening() {
  return (
    <div className="opening" role="status" aria-label="Memuat Majelis AI">
      <div className="opening-mark" aria-hidden="true">
        <span className="opening-corner" />
        <strong>MUSE</strong>
        <span className="opening-ai">AI</span>
      </div>
      <div className="opening-progress" aria-hidden="true">
        <span />
      </div>
    </div>
  )
}

function App() {
  const [token, setToken] = useState('')
  const [opening, setOpening] = useState(true)
  const [projects, setProjects] = useState<Resource[]>([])
  const [project, setProject] = useState('')
  const [panel, setPanel] = useState<Panel>('Virtual Office')
  const [office, setOffice] = useState<Snapshot>()
  const [worker, setWorker] = useState('')
  const [chatAgentSlug, setChatAgentSlug] = useState<string | undefined>()
  const [error, setError] = useState('')
  const [connection, setConnection] = useState('Memuat')
  const [reload, setReload] = useState(0)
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

  const refresh = () => setReload(n => n + 1)

  useEffect(() => {
    const web = window.Telegram?.WebApp
    web?.ready()
    web?.expand()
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

  useEffect(() => {
    if (!token) return
    let current = true
    void api<{ items: Resource[] }>('/projects', token)
      .then(data => {
        if (current) {
          setProjects(data.items)
          setProject(old => old || data.items[0]?.id || '')
        }
      })
      .catch(problem => {
        if (current) setError(problem.message)
      })
    return () => {
      current = false
    }
  }, [token, reload])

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

  if (opening) return <Opening />

  return (
    <div className="shell">
      <header className="app-bar">
        <span className="brand-wordmark" aria-label="Muse AI Virtual Office">
          MUSE<span>AI</span>
        </span>
      </header>

      <main>
        <header className="top">
          <div>
            <p>Virtual Office · Grup Chat · API Pekerja</p>
            <h1>{token ? panel : 'Muse AI Virtual Office'}</h1>
          </div>
          {token && (
            <label className="selector">
              Ruang Kantor
              <select value={project} onChange={event => setProject(event.target.value)}>
                <option value="">Pilih kantor</option>
                {projects.map(item => (
                  <option key={item.id} value={item.id}>
                    {String(item.name)}
                  </option>
                ))}
              </select>
            </label>
          )}
        </header>

        {error && <p className="error" role="alert">{error}</p>}

        {!token ? (
          <section className="welcome">
            <span className="mark">MUSE AI</span>
            <p>Buka Mini App dari bot Telegram untuk masuk sebagai Owner, memantau Virtual Office, dan mengelola API masing-masing pekerja.</p>
          </section>
        ) : (
          <>
            {panel === 'API Pekerja' && (
              <>
                <Profile token={token} />
                <details className="block">
                  <summary>Buat Ruang Kantor Baru</summary>
                  <Form
                    label="Buat kantor"
                    send={async values => {
                      await api('/projects', token, values)
                      refresh()
                    }}
                  >
                    <label>
                      Nama kantor
                      <input required name="name" type="text" placeholder="Contoh: Kantor Muse AI" />
                    </label>
                  </Form>
                </details>
              </>
            )}

            {!project && panel !== 'API Pekerja' && (
              <section className="block">
                <h2>Buat Ruang Kantor</h2>
                <Form
                  label="Buat kantor"
                  send={async values => {
                    await api('/projects', token, values)
                    refresh()
                  }}
                >
                  <label>
                    Nama kantor
                    <input required name="name" type="text" placeholder="Contoh: Kantor Muse AI" />
                  </label>
                </Form>
              </section>
            )}

            {project && panel === 'Virtual Office' && (
              <>
                <section className="office-console" aria-label="Virtual Office Muse AI">
                  <div ref={stage} className={expanded ? 'office-stage is-expanded' : 'office-stage'}>
                    <div className="office-toolbar">
                      <h2>Denah Virtual Office (12 Pekerja)</h2>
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
                      Status: {selected.agent_status ?? statusLabel[selected.status] ?? selected.status} · Tipe:{' '}
                      {selected.agent_type === 'deterministic' ? 'Deterministic (Non-LLM)' : 'LLM Agent'}
                    </p>
                    <div className="settings-actions">
                      {selected.agent_type !== 'deterministic' && (
                        <>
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
                            onClick={() => setPanel('API Pekerja')}
                          >
                            Atur API {selected.name}
                          </button>
                        </>
                      )}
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

            {project && panel === 'Weekly Report' && (
              <WeeklyReport key={project} token={token} project={project} />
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
