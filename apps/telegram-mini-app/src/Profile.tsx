import { useEffect, useState, type FormEvent } from 'react'
import { api } from './api'

type WorkerKeySpec = {
  provider: string
  name: string
  role: string
  envName: string
}

const WORKER_KEYS: WorkerKeySpec[] = [
  { provider: 'api_key_muse_01', name: 'Muse', role: 'Admin & Orchestrator', envName: 'API_KEY_MUSE_01' },
  { provider: 'api_key_muse_02', name: 'Arya', role: 'Production Planner', envName: 'API_KEY_MUSE_02' },
  { provider: 'api_key_muse_03', name: 'Danu', role: 'Market & Data Analyst', envName: 'API_KEY_MUSE_03' },
  { provider: 'api_key_muse_04', name: 'Baskara', role: 'Business Strategist', envName: 'API_KEY_MUSE_04' },
  { provider: 'api_key_muse_05', name: 'Rangga', role: 'Story & Script Writer', envName: 'API_KEY_MUSE_05' },
  { provider: 'api_key_muse_06', name: 'Kael', role: 'Hook & Affiliate Copywriter', envName: 'API_KEY_MUSE_06' },
  { provider: 'api_key_muse_07', name: 'Nara', role: 'Visual & Creative Director', envName: 'API_KEY_MUSE_07' },
  { provider: 'api_key_muse_08', name: 'Bayu', role: 'Remotion Production Mapper', envName: 'API_KEY_MUSE_08' },
  { provider: 'api_key_muse_09', name: 'Gading', role: 'SEO & Metadata Specialist', envName: 'API_KEY_MUSE_09' },
  { provider: 'api_key_muse_10', name: 'Darma', role: 'Quality Control', envName: 'API_KEY_MUSE_10' },
]

const FALLBACK_PROVIDERS = [
  { provider: 'gemini', label: 'Gemini API (Default Fallback)' },
  { provider: 'openrouter', label: 'OpenRouter (Fallback)' },
  { provider: 'anthropic', label: 'Anthropic Claude (Fallback)' },
] as const

type ProfileData = {
  telegram_id: string
  storage_enabled: boolean
  openrouter_model: string | null
  credentials: { provider: string }[]
}

async function profileApi<T>(path: string, token: string, body?: unknown) {
  return api<T>(path, token, body, AbortSignal.timeout(25_000))
}

export function Profile({ token }: { token: string }) {
  const [data, setData] = useState<ProfileData>()
  const [draftKeys, setDraftKeys] = useState<Record<string, string>>({})
  const [busyProvider, setBusyProvider] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  const refresh = () => profileApi<ProfileData>('/profile', token).then(setData)

  useEffect(() => {
    let active = true
    void profileApi<ProfileData>('/profile', token)
      .then(value => {
        if (active) setData(value)
      })
      .catch(err => {
        if (active) setError(err instanceof Error ? err.message : 'Profil belum dapat dimuat.')
      })
    return () => {
      active = false
    }
  }, [token])

  async function saveKey(provider: string, action: 'save' | 'remove') {
    const apiKey = (draftKeys[provider] ?? '').trim()
    if (action === 'save' && apiKey.length < 8) {
      setError('API key minimal 8 karakter.')
      return
    }
    setBusyProvider(provider)
    setMessage('')
    setError('')
    try {
      await profileApi(
        '/profile/credentials/' + provider,
        token,
        action === 'save' ? { action, api_key: apiKey } : { action },
      )
      setDraftKeys(prev => ({ ...prev, [provider]: '' }))
      await refresh()
      setMessage(action === 'save' ? `API key ${provider} tersimpan.` : `API key ${provider} dihapus.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan API key.')
    } finally {
      setBusyProvider('')
    }
  }

  const hasKey = (provider: string) => Boolean(data?.credentials.some(item => item.provider === provider))

  return (
    <section className="api-pekerja-section" aria-label="API Key per Pekerja">
      <section className="block">
        <h2>API Key Masing-Masing Pekerja (Muse AI)</h2>
        <p>
          Inputkan API key terpisah untuk setiap pekerja AI. Pekerja deterministik (Tantra & Surya) berjalan tanpa LLM.
        </p>
        {data && !data.storage_enabled && (
          <p className="error">Aktifkan penyimpanan kunci dengan mengisi PROFILE_ENCRYPTION_KEY di backend.</p>
        )}
        {message && <p role="status" className="notice">{message}</p>}
        {error && <p role="alert" className="error">{error}</p>}

        <div className="worker-api-grid">
          {WORKER_KEYS.map(worker => {
            const configured = hasKey(worker.provider)
            const busy = busyProvider === worker.provider
            return (
              <form
                key={worker.provider}
                className="worker-api-card"
                onSubmit={(e: FormEvent) => {
                  e.preventDefault()
                  void saveKey(worker.provider, 'save')
                }}
              >
                <header className="agent-card-head">
                  <span className="employee-avatar" aria-hidden="true">{worker.name.slice(0, 1)}</span>
                  <div className="agent-title">
                    <h3>{worker.name}</h3>
                    <small>{worker.role}</small>
                  </div>
                  <span className="mono-badge">{configured ? 'TERSIMPAN' : 'BELUM DIISI'}</span>
                </header>
                <label>
                  <span>{worker.envName}</span>
                  <input
                    type="password"
                    autoComplete="off"
                    minLength={8}
                    maxLength={2048}
                    disabled={busy || !data?.storage_enabled}
                    placeholder={configured ? '•••••••• (masukkan key baru untuk ganti)' : `Masukkan API key ${worker.name}`}
                    value={draftKeys[worker.provider] ?? ''}
                    onChange={e => setDraftKeys(prev => ({ ...prev, [worker.provider]: e.target.value }))}
                  />
                </label>
                <div className="settings-actions">
                  <button disabled={busy || !data?.storage_enabled || !(draftKeys[worker.provider] ?? '').trim()}>
                    {busy ? 'Menyimpan…' : 'Simpan'}
                  </button>
                  {configured && (
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy}
                      onClick={() => void saveKey(worker.provider, 'remove')}
                    >
                      Hapus
                    </button>
                  )}
                </div>
              </form>
            )
          })}
        </div>
      </section>

      <details className="block">
        <summary>Fallback Provider Default (Opsional)</summary>
        <div className="worker-api-grid" style={{ marginTop: 12 }}>
          {FALLBACK_PROVIDERS.map(item => {
            const configured = hasKey(item.provider)
            const busy = busyProvider === item.provider
            return (
              <form
                key={item.provider}
                className="worker-api-card"
                onSubmit={(e: FormEvent) => {
                  e.preventDefault()
                  void saveKey(item.provider, 'save')
                }}
              >
                <header className="agent-card-head">
                  <div className="agent-title">
                    <h3>{item.label}</h3>
                  </div>
                  <span className="mono-badge">{configured ? 'TERSIMPAN' : 'BELUM DIISI'}</span>
                </header>
                <label>
                  <span>API Key</span>
                  <input
                    type="password"
                    autoComplete="off"
                    minLength={8}
                    maxLength={2048}
                    disabled={busy || !data?.storage_enabled}
                    placeholder={configured ? '•••••••• (tersimpan)' : 'Masukkan API key'}
                    value={draftKeys[item.provider] ?? ''}
                    onChange={e => setDraftKeys(prev => ({ ...prev, [item.provider]: e.target.value }))}
                  />
                </label>
                <div className="settings-actions">
                  <button disabled={busy || !data?.storage_enabled || !(draftKeys[item.provider] ?? '').trim()}>
                    {busy ? 'Menyimpan…' : 'Simpan'}
                  </button>
                  {configured && (
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy}
                      onClick={() => void saveKey(item.provider, 'remove')}
                    >
                      Hapus
                    </button>
                  )}
                </div>
              </form>
            )
          })}
        </div>
      </details>
    </section>
  )
}
