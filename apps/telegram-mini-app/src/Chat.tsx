import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api, type Employee } from './api'

type Worker = {
  id: string
  slug: string
  name: string
  role?: string
  type?: 'llm' | 'deterministic'
  assigned: boolean
  enabled: boolean
}

type Message = {
  id: string
  sender: string
  body: string
  created_at: string
  worker_name: string
  slug: string
  purpose: string | null
}

const failure: Record<string, string> = {
  NO_PROVIDER: 'Isi API key pekerja ini di tab API Pekerja, lalu jalankan AI worker.',
  USAGE_LIMIT: 'Batas panggilan AI tercapai atau masih 0.',
  PROVIDER_UNAVAILABLE: 'Provider gagal menjawab. Periksa API key atau kuota pekerja ini.',
}

const statusLabel: Record<string, string> = {
  idle: 'ONLINE',
  working: 'WORKING',
  rendering: 'RENDERING',
  thinking: 'THINKING',
  waiting_approval: 'REVIEWING',
  offline: 'IDLE',
  failed: 'ERROR',
}

export default function Chat({
  token,
  project,
  liveEmployees = [],
  initialAgentSlug,
}: {
  token: string
  project: string
  liveEmployees?: Employee[]
  initialAgentSlug?: string
}) {
  const [workers, setWorkers] = useState<Worker[]>([])
  const [selected, setSelected] = useState('')
  const [threads, setThreads] = useState<Record<string, string>>({})
  const [run, setRun] = useState('')
  const [text, setText] = useState('')
  const [messages, setMessages] = useState<Message[]>([])
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [filter, setFilter] = useState('all')
  const feed = useRef<HTMLDivElement>(null)
  const followLatest = useRef(true)

  const llmWorkers = workers.filter(row => row.type !== 'deterministic')
  const worker =
    llmWorkers.find(row => row.id === selected) ??
    llmWorkers.find(row => row.slug === 'muse') ??
    llmWorkers[0]

  useEffect(() => {
    let active = true
    void api<Worker[]>('/employees?project_id=' + project, token)
      .then(rows => {
        if (!active) return
        const enabled = rows.filter(row => row.enabled)
        setWorkers(enabled)
        const preferred = initialAgentSlug
          ? enabled.find(row => row.slug === initialAgentSlug && row.type !== 'deterministic')
          : enabled.find(row => row.slug === 'muse') ??
            enabled.find(row => row.assigned && row.type !== 'deterministic') ??
            enabled[0]
        if (preferred) setSelected(preferred.id)
      })
      .catch(error => {
        if (active) setNotice(error.message)
      })
    return () => {
      active = false
    }
  }, [project, token, initialAgentSlug])

  useEffect(() => {
    let active = true
    let timer: number | undefined
    const poll = async () => {
      try {
        const log = await api<Message[]>('/projects/' + project + '/conversation-log', token)
        if (!active) return
        setMessages(log)
        if (run) {
          const status = await api<{ status: string; review_reason: string | null }>(
            '/employee-runs/' + run,
            token,
          )
          if (!active) return
          if (!['queued', 'running'].includes(status.status)) {
            setRun('')
            setNotice(
              status.review_reason
                ? failure[status.review_reason] ?? 'Pekerja AI belum bisa menyelesaikan permintaan.'
                : '',
            )
            return
          }
        }
      } catch (error) {
        if (active) setNotice(error instanceof Error ? error.message : 'Log belum dapat dimuat.')
      }
      if (active) timer = window.setTimeout(poll, run ? 2200 : 4500)
    }
    void poll()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [project, token, run])

  const visible = messages.filter(message => filter === 'all' || message.slug === filter)
  const last = visible.at(-1)?.id
  useEffect(() => {
    const node = feed.current
    if (node && followLatest.current) node.scrollTop = node.scrollHeight
  }, [last])

  async function activate(id: string) {
    await api('/employees/' + id + '/assignment', token, { project_id: project, enabled: true })
    setWorkers(rows => rows.map(row => (row.id === id ? { ...row, assigned: true } : row)))
  }

  async function send(event: FormEvent) {
    event.preventDefault()
    const message = text.trim()
    if (!message || !worker || busy || run) return
    setBusy(true)
    setNotice('')
    try {
      if (!worker.assigned) await activate(worker.id)
      const id =
        threads[worker.id] ||
        (
          await api<{ id: string }>('/conversations', token, {
            project_id: project,
            employee_id: worker.id,
            title: 'Grup Chat · ' + worker.name,
          })
        ).id
      setThreads(rows => ({ ...rows, [worker.id]: id }))
      const next = await api<{ id: string }>('/conversations/' + id + '/messages', token, {
        mode: 'chat',
        text: message,
      })
      if (filter !== 'all' && filter !== worker.slug) setFilter('all')
      followLatest.current = true
      setText('')
      setRun(next.id)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Pesan belum terkirim.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="chatroom-3col" aria-label="Grup Chat Muse AI">
      <aside className="chat-sidebar-left" aria-label="Filter Pantauan">
        <div className="sidebar-head">
          <h2>Pantau Pekerja</h2>
        </div>
        <div className="channel-list">
          <button
            type="button"
            className={filter === 'all' ? 'channel-item selected' : 'channel-item'}
            onClick={() => {
              followLatest.current = true
              setFilter('all')
            }}
          >
            <strong>#semua-pekerja</strong>
            <small>Pantau seluruh percakapan grup AI</small>
          </button>
          {llmWorkers.map(row => (
            <button
              key={row.id}
              type="button"
              className={filter === row.slug ? 'channel-item selected' : 'channel-item'}
              onClick={() => {
                followLatest.current = true
                setFilter(row.slug)
                setSelected(row.id)
              }}
            >
              <strong>@{row.name}</strong>
              <small>{row.role}</small>
            </button>
          ))}
        </div>
      </aside>

      <div className="chat-main">
        <header className="log-heading">
          <div>
            <h2>{filter === 'all' ? '#semua-pekerja' : `@${filter}`}</h2>
            <small>Lihat, pantau, dan balas masing-masing pekerja AI</small>
          </div>
          {worker && <span className="mono-badge">Balas ke: {worker.name}</span>}
        </header>

        <div
          className="chat-timeline"
          role="log"
          aria-label="Log Grup Chat"
          ref={feed}
          onScroll={event => {
            const node = event.currentTarget
            followLatest.current = node.scrollHeight - node.scrollTop - node.clientHeight < 100
          }}
        >
          {!visible.length && (
            <p className="log-empty">Belum ada percakapan. Pilih pekerja AI di bawah untuk mulai mengirim pesan.</p>
          )}
          {visible.map(message => (
            <article key={message.id} className="log-entry">
              <span className="log-avatar" aria-hidden="true">
                {(message.sender === 'owner' ? 'Owner' : message.worker_name).slice(0, 1)}
              </span>
              <div>
                <header>
                  <strong>{message.sender === 'owner' ? 'Owner' : message.worker_name}</strong>
                  {message.sender === 'owner' && <small>ke {message.worker_name}</small>}
                  <time>
                    {new Date(message.created_at).toLocaleTimeString('id-ID', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </time>
                </header>
                <p>{message.body}</p>
              </div>
            </article>
          ))}
        </div>

        <form className="log-composer" onSubmit={send}>
          <label>
            <span>Balas ke Pekerja AI</span>
            <select
              value={worker?.id ?? ''}
              onChange={event => setSelected(event.target.value)}
              disabled={busy || !!run}
            >
              {llmWorkers.map(row => (
                <option key={row.id} value={row.id}>
                  {row.name} — {row.role}
                </option>
              ))}
            </select>
          </label>
          <div className="message-input">
            <textarea
              rows={2}
              value={text}
              onChange={event => setText(event.target.value)}
              disabled={busy || !!run || !worker}
              placeholder={worker ? `Tulis pesan / balasan untuk ${worker.name}…` : 'Memuat pekerja…'}
              aria-label="Pesan"
            />
            <button disabled={busy || !!run || !worker || !text.trim()}>
              {run ? 'Memproses…' : 'Kirim'}
            </button>
          </div>
          {run && <small className="log-status">{worker?.name} sedang memproses…</small>}
          {notice && <p className="error" role="alert">{notice}</p>}
        </form>
      </div>

      <aside className="chat-sidebar-right" aria-label="Status 12 Pekerja AI">
        <div className="sidebar-head">
          <h2>Pekerja AI ({workers.length})</h2>
        </div>
        <div className="agent-status-list">
          {workers.map(row => {
            const live = liveEmployees.find(e => e.slug === row.slug)
            const status =
              live?.agent_status ??
              statusLabel[live?.status ?? 'idle'] ??
              (row.assigned ? 'ONLINE' : 'IDLE')
            const isDeterministic = row.type === 'deterministic'
            const isSelected = worker?.id === row.id
            return (
              <button
                key={row.id}
                type="button"
                className={isSelected ? 'agent-status-item selected' : 'agent-status-item'}
                disabled={isDeterministic}
                title={
                  isDeterministic
                    ? `${row.name} (${row.role}) — Non-LLM`
                    : `Balas ke ${row.name} (${row.role})`
                }
                onClick={() => {
                  if (!isDeterministic) setSelected(row.id)
                }}
              >
                <span className="employee-avatar" aria-hidden="true">
                  {row.name.slice(0, 1)}
                </span>
                <span className="agent-status-copy">
                  <strong>{row.name}</strong>
                  <small>{row.role}</small>
                </span>
                <span className="mono-tag">{status}</span>
              </button>
            )
          })}
        </div>
      </aside>
    </section>
  )
}
