import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { api, type Resource, type Snapshot } from './api'
import Chat from './Chat'
import Office2D from './Office2D'
import Report from './Report'
import { Workers } from './Workers'
import { IconAlert } from './icons'
import './style.css'

type Panel = 'Kantor' | 'Grup Chat' | 'Pekerja' | 'Report'
const nav: Panel[] = ['Kantor', 'Grup Chat', 'Pekerja', 'Report']

function Opening() {
  return (
    <div className="opening" role="status" aria-label="Memuat 404 AI">
      <div className="opening-mark" aria-hidden="true">
        <strong>404</strong>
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
  const [project, setProject] = useState('')
  const [panel, setPanel] = useState<Panel>('Kantor')
  const [office, setOffice] = useState<Snapshot>()
  const [chatAgentSlug, setChatAgentSlug] = useState<string | undefined>()
  const [focusWorkerForm, setFocusWorkerForm] = useState(0)
  const [error, setError] = useState('')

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
    if (!token || !project || !['Kantor', 'Grup Chat'].includes(panel)) return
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
          if (data.type === 'office.snapshot') setOffice(data.data)
        } catch {}
      }
      socket.onclose = () => {
        if (!active) return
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

  if (opening) return <Opening />

  return (
    <div className="shell">
      <header className="app-bar">
        <span className="brand-wordmark" aria-label="404 AI">
          404<span>AI</span>
        </span>
        {token && (
          <nav className="tab-pills" aria-label="Navigasi">
            {nav.map(item => (
              <button
                key={item}
                type="button"
                className={panel === item ? 'tab-pill chosen' : 'tab-pill'}
                aria-current={panel === item ? 'page' : undefined}
                onClick={() => {
                  setPanel(item)
                  setError('')
                }}
              >
                {item}
              </button>
            ))}
          </nav>
        )}
      </header>

      <main>
        {error && (
          <p className="banner banner-error" role="alert">
            <IconAlert /> {error}
          </p>
        )}

        {token && project && office?.project.paused_at && (
          <p className="banner banner-amber" role="alert">
            <IconAlert />
            <span>Project sedang dijeda — antrean chat tidak diproses dan request tidak dikirim ke Muse2API.</span>
            <button
              type="button"
              className="btn-secondary"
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
          <section className="card welcome">
            <span className="mark">404 AI</span>
            <h2>Kantor pekerja AI-mu</h2>
            <p>Buka Mini App dari bot Telegram 404 AI untuk masuk sebagai Owner, memantau kantor, dan mengelola pekerja beserta API key-nya.</p>
          </section>
        ) : !project ? (
          <section className="card">
            <h2>Menyiapkan Kantor 404 AI…</h2>
            <p>Memuat ruang kerja dan pekerja AI.</p>
          </section>
        ) : panel === 'Kantor' ? (
          <Office2D
            key={project}
            employees={office?.employees ?? []}
            onChat={employee => {
              setChatAgentSlug(employee.slug)
              setPanel('Grup Chat')
            }}
            onAddWorker={() => {
              setFocusWorkerForm(value => value + 1)
              setPanel('Pekerja')
            }}
          />
        ) : panel === 'Grup Chat' ? (
          <Chat
            key={project}
            token={token}
            project={project}
            initialAgentSlug={chatAgentSlug}
          />
        ) : panel === 'Pekerja' ? (
          <Workers
            token={token}
            project={project}
            focusFormSignal={focusWorkerForm}
            onChat={slug => {
              setChatAgentSlug(slug)
              setPanel('Grup Chat')
            }}
          />
        ) : (
          <Report key={project} token={token} project={project} />
        )}
      </main>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
