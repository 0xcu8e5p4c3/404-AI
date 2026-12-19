import { useEffect, useState, type FormEvent } from 'react'
import { api, apiWithMethod, type Employee } from './api'

// Tab Pekerja: add pekerja bebas (nama + deskripsi + Base URL, API key,
// dan Model Muse2API pekerja itu sendiri), maksimal 15. Setiap pekerja
// yang di-add langsung muncul di mejanya di Virtual Office.
// Nama/deskripsi hanya tampilan aplikasi — tidak ada persona dan tidak
// memengaruhi agent. API key tidak pernah ditampilkan lagi setelah disimpan.
export const MAX_WORKERS = 15

type ProfileData = {
  telegram_id: string
  storage_enabled: boolean
  credentials: { provider: string }[]
}

function WorkerCard({
  token,
  worker,
  onChanged,
  onError,
  onNotice,
}: {
  token: string
  worker: Employee
  onChanged: () => Promise<void>
  onError: (message: string) => void
  onNotice: (message: string) => void
}) {
  const [name, setName] = useState(worker.name)
  const [description, setDescription] = useState(worker.role)
  const [baseUrl, setBaseUrl] = useState(worker.base_url ?? '')
  const [apiKey, setApiKey] = useState('')
  const [model, setModel] = useState(worker.model ?? '')
  const [busy, setBusy] = useState(false)
  const configIncomplete = !worker.base_url || !worker.model

  async function save(event: FormEvent) {
    event.preventDefault()
    const patch: { name?: string; description?: string; base_url?: string; api_key?: string; model?: string } = {}
    if (name.trim() && name.trim() !== worker.name) patch.name = name.trim()
    if (description.trim() && description.trim() !== worker.role) patch.description = description.trim()
    if (baseUrl.trim() && baseUrl.trim() !== (worker.base_url ?? '')) patch.base_url = baseUrl.trim()
    if (apiKey.trim()) patch.api_key = apiKey.trim()
    if (model.trim() && model.trim() !== (worker.model ?? '')) patch.model = model.trim()
    if (!Object.keys(patch).length) {
      onError('Tidak ada perubahan untuk disimpan.')
      return
    }
    setBusy(true)
    onError('')
    onNotice('')
    try {
      await apiWithMethod(`/workers/${worker.id}`, token, 'PATCH', patch)
      setApiKey('')
      await onChanged()
      onNotice(`Pekerja ${patch.name ?? worker.name} tersimpan.`)
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Gagal menyimpan pekerja.')
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!window.confirm(`Hapus pekerja ${worker.name}? Pekerja hilang dari kantor dan API key-nya dihapus. Riwayat chat tetap tersimpan.`)) {
      return
    }
    setBusy(true)
    onError('')
    onNotice('')
    try {
      await apiWithMethod(`/workers/${worker.id}`, token, 'DELETE')
      await onChanged()
      onNotice(`Pekerja ${worker.name} dihapus.`)
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Gagal menghapus pekerja.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="worker-api-card" onSubmit={save}>
      <header className="agent-card-head">
        <span className="employee-avatar" aria-hidden="true">{worker.name.slice(0, 1)}</span>
        <div className="agent-title">
          <h3>{worker.name}</h3>
          <small>{worker.role}</small>
        </div>
        <span className="mono-badge">
          Meja {worker.desk_slot ?? '-'} · {worker.has_api_key ? 'API KEY TERPASANG' : 'TANPA API KEY'}
        </span>
      </header>
      <label>
        <span>Nama</span>
        <input value={name} maxLength={60} disabled={busy} onChange={e => setName(e.target.value)} />
      </label>
      <label>
        <span>Deskripsi</span>
        <input value={description} maxLength={200} disabled={busy} onChange={e => setDescription(e.target.value)} />
      </label>
      <label>
        <span>Base URL (Muse2API)</span>
        <input
          type="url"
          inputMode="url"
          autoComplete="off"
          maxLength={500}
          disabled={busy}
          placeholder="https://your-muse2api-domain.com"
          value={baseUrl}
          onChange={e => setBaseUrl(e.target.value)}
        />
      </label>
      <label>
        <span>API key baru (kosongkan bila tidak diganti)</span>
        <input
          type="password"
          autoComplete="off"
          minLength={8}
          maxLength={500}
          disabled={busy}
          placeholder="••••••••"
          value={apiKey}
          onChange={e => setApiKey(e.target.value)}
        />
      </label>
      <label>
        <span>Model</span>
        <input
          autoComplete="off"
          maxLength={200}
          disabled={busy}
          placeholder="your-model-name"
          value={model}
          onChange={e => setModel(e.target.value)}
        />
      </label>
      {configIncomplete && (
        <p className="display-name-note">
          Base URL/Model pekerja ini belum lengkap. Isi keduanya lalu Simpan agar pekerja bisa membalas chat.
        </p>
      )}
      <div className="settings-actions">
        <button disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan'}</button>
        <button type="button" className="secondary" disabled={busy} onClick={() => void remove()}>
          Hapus pekerja
        </button>
      </div>
    </form>
  )
}

export function Workers({ token, project }: { token: string; project: string }) {
  const [workers, setWorkers] = useState<Employee[]>([])
  const [storageEnabled, setStorageEnabled] = useState<boolean>()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [model, setModel] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  const refresh = async () => {
    const rows = await api<Employee[]>('/employees?project_id=' + project, token)
    setWorkers(rows)
  }

  useEffect(() => {
    let active = true
    void api<Employee[]>('/employees?project_id=' + project, token)
      .then(rows => {
        if (active) setWorkers(rows)
      })
      .catch(err => {
        if (active) setError(err instanceof Error ? err.message : 'Daftar pekerja belum dapat dimuat.')
      })
    void api<ProfileData>('/profile', token)
      .then(data => {
        if (active) setStorageEnabled(data.storage_enabled)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [token, project])

  const full = workers.length >= MAX_WORKERS

  async function addWorker(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setMessage('')
    setError('')
    try {
      const created = await api<Employee>(`/projects/${project}/workers`, token, {
        name: name.trim(),
        description: description.trim(),
        base_url: baseUrl.trim(),
        api_key: apiKey.trim(),
        model: model.trim(),
      })
      setName('')
      setDescription('')
      setBaseUrl('')
      setApiKey('')
      setModel('')
      await refresh()
      setMessage(`Pekerja ${created.name} ditambahkan di meja ${created.desk_slot ?? '-'} dan sudah muncul di Virtual Office.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambah pekerja.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="api-pekerja-section" aria-label="Pekerja">
      <section className="block">
        <h2>Pekerja ({workers.length}/{MAX_WORKERS})</h2>
        <p>
          Kantor mulai kosong. Setiap pekerja yang kamu add (nama, deskripsi, serta Base URL, API key, dan Model
          Muse2API-nya sendiri) langsung muncul di mejanya di Virtual Office dan bisa diajak chat. Nama dan
          deskripsi hanya tampilan aplikasi — tidak ada persona dan tidak memengaruhi agent.
        </p>
        {storageEnabled === false && (
          <p className="error">Aktifkan penyimpanan kunci dengan mengisi PROFILE_ENCRYPTION_KEY di backend.</p>
        )}
        {message && <p role="status" className="notice">{message}</p>}
        {error && <p role="alert" className="error">{error}</p>}

        <form className="display-name-form" onSubmit={addWorker}>
          <h3>Add Pekerja</h3>
          <label>
            Nama
            <input
              value={name}
              maxLength={60}
              required
              disabled={busy || full}
              placeholder="Mis. Kapten Konten"
              onChange={e => setName(e.target.value)}
            />
          </label>
          <label>
            Deskripsi
            <input
              value={description}
              maxLength={200}
              required
              disabled={busy || full}
              placeholder="Mis. Mengurus laporan penjualan"
              onChange={e => setDescription(e.target.value)}
            />
          </label>
          <label>
            Base URL (Muse2API)
            <input
              type="url"
              inputMode="url"
              autoComplete="off"
              maxLength={500}
              required
              disabled={busy || full}
              placeholder="https://your-muse2api-domain.com"
              value={baseUrl}
              onChange={e => setBaseUrl(e.target.value)}
            />
          </label>
          <label>
            API key (Muse2API)
            <input
              type="password"
              autoComplete="off"
              minLength={8}
              maxLength={500}
              required
              disabled={busy || full}
              placeholder="Masukkan API key pekerja ini"
              value={apiKey}
              onChange={e => setApiKey(e.target.value)}
            />
          </label>
          <label>
            Model
            <input
              autoComplete="off"
              maxLength={200}
              required
              disabled={busy || full}
              placeholder="your-model-name"
              value={model}
              onChange={e => setModel(e.target.value)}
            />
          </label>
          {full && <p className="display-name-note">Sudah maksimal {MAX_WORKERS} pekerja. Hapus pekerja lain dulu untuk add lagi.</p>}
          <div className="settings-actions">
            <button disabled={busy || full || !name.trim() || !description.trim() || !baseUrl.trim() || apiKey.trim().length < 8 || !model.trim()}>
              {busy ? 'Menambah…' : 'Add Pekerja'}
            </button>
          </div>
        </form>

        {!workers.length ? (
          <p className="log-empty">Belum ada pekerja. Add pekerja pertama lewat form di atas.</p>
        ) : (
          <div className="worker-api-grid">
            {workers.map(worker => (
              <WorkerCard
                key={worker.id}
                token={token}
                worker={worker}
                onChanged={refresh}
                onError={setError}
                onNotice={setMessage}
              />
            ))}
          </div>
        )}
      </section>
    </section>
  )
}
