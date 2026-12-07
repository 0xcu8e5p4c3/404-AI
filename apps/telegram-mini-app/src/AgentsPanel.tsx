import { useEffect, useState } from 'react'
import { api, type Employee } from './api'

type RosterAgent = {
  id: string
  slug: string
  name: string
  role: string
  enabled: boolean
  assigned: boolean
  type?: 'llm' | 'deterministic'
  tracks?: string[]
  output_contract?: string
  persona?: string
  responsibilities?: string[]
  api_key_env?: string | null
}

const statusMap: Record<string, string> = {
  idle: 'ONLINE',
  working: 'WORKING',
  rendering: 'RENDERING',
  thinking: 'THINKING',
  waiting_approval: 'REVIEWING',
  offline: 'IDLE',
  failed: 'ERROR',
}

export default function AgentsPanel({
  token,
  project,
  liveEmployees,
  onChatAgent,
}: {
  token: string
  project: string
  liveEmployees: Employee[]
  onChatAgent: (slug: string) => void
}) {
  const [agents, setAgents] = useState<RosterAgent[]>([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState('')
  const [error, setError] = useState('')
  const [trackFilter, setTrackFilter] = useState<'ALL' | 'A' | 'B' | 'SHARED'>('ALL')

  useEffect(() => {
    let active = true
    setLoading(true)
    void api<RosterAgent[]>(`/employees?project_id=${project}`, token)
      .then(rows => {
        if (active) setAgents(rows)
      })
      .catch(err => {
        if (active) setError(err instanceof Error ? err.message : 'Gagal memuat daftar agent.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [project, token])

  async function toggleAssignment(agent: RosterAgent) {
    setBusyId(agent.id)
    setError('')
    try {
      await api(`/employees/${agent.id}/assignment`, token, {
        project_id: project,
        enabled: !agent.assigned,
      })
      setAgents(prev =>
        prev.map(item => (item.id === agent.id ? { ...item, assigned: !agent.assigned } : item)),
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memperbarui status penugasan.')
    } finally {
      setBusyId('')
    }
  }

  const filtered = agents.filter(agent => {
    if (trackFilter === 'ALL') return true
    return agent.tracks?.includes(trackFilter)
  })

  return (
    <section className="agents-directory" aria-label="12 AI Agents Majelis AI">
      <div className="block agents-header">
        <div>
          <h2>12 AI Agents — Majelis AI</h2>
          <p>Koordinator utama: Muse · 10 LLM Agent terisolasi + 2 Deterministic Engineer</p>
        </div>
        <div className="track-filters" role="group" aria-label="Filter Track">
          {(['ALL', 'SHARED', 'A', 'B'] as const).map(filter => (
            <button
              key={filter}
              type="button"
              className={trackFilter === filter ? '' : 'secondary'}
              onClick={() => setTrackFilter(filter)}
            >
              {filter === 'ALL' ? 'Semua (12)' : filter === 'SHARED' ? 'Core' : `Track ${filter}`}
            </button>
          ))}
        </div>
      </div>

      {error && <p className="error" role="alert">{error}</p>}
      {loading ? (
        <p className="block">Memuat 12 agent…</p>
      ) : (
        <div className="agents-grid">
          {filtered.map((agent, index) => {
            const live = liveEmployees.find(e => e.slug === agent.slug)
            const status = live?.agent_status ?? statusMap[live?.status ?? 'idle'] ?? (agent.assigned ? 'ONLINE' : 'IDLE')
            const isDeterministic = agent.type === 'deterministic'
            return (
              <article key={agent.id} className="block agent-card">
                <header className="agent-card-head">
                  <span className="employee-avatar" aria-hidden="true">
                    {agent.name.slice(0, 1)}
                  </span>
                  <div className="agent-title">
                    <h3>
                      {String(index + 1).padStart(2, '0')}. {agent.name}
                    </h3>
                    <small>{agent.role}</small>
                  </div>
                  <span className="mono-badge">{status}</span>
                </header>

                <div className="agent-meta-row">
                  <span className="mono-tag">{isDeterministic ? 'DETERMINISTIC' : 'LLM'}</span>
                  {agent.tracks?.map(track => (
                    <span key={track} className="mono-tag">
                      {track === 'SHARED' ? 'CORE' : `TRACK ${track}`}
                    </span>
                  ))}
                  {agent.api_key_env && <span className="mono-tag">{agent.api_key_env}</span>}
                </div>

                {agent.persona && <p className="agent-persona">{agent.persona}</p>}

                {!!agent.responsibilities?.length && (
                  <ul className="agent-list">
                    {agent.responsibilities.map(item => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                )}

                <footer className="agent-card-foot">
                  <small>Contract: {agent.output_contract ?? 'JSON'}</small>
                  <div className="settings-actions">
                    <button
                      type="button"
                      className="secondary"
                      disabled={busyId === agent.id || !agent.enabled}
                      onClick={() => void toggleAssignment(agent)}
                    >
                      {agent.assigned ? 'Aktif' : 'Nonaktif'}
                    </button>
                    {!isDeterministic && (
                      <button type="button" onClick={() => onChatAgent(agent.slug)}>
                        Chat
                      </button>
                    )}
                  </div>
                </footer>
              </article>
            )
          })}
        </div>
      )}
    </section>
  )
}
