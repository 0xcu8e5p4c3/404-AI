import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api, apiWithMethod, type Employee } from './api'
import { slotColor } from './theme'
import { IconChat, IconEdit, IconPlus, IconTrash } from './icons'

// Tab Pekerja: add pekerja bebas (nama + deskripsi + Base URL, API key,
// dan Model Muse2API pekerja itu sendiri), maksimal 15. Setiap pekerja
// yang di-add langsung muncul di mejanya di kantor.
// Nama/deskripsi hanya tampilan aplikasi — tidak ada persona dan tidak
// memengaruhi agent. API key tidak pernah ditampilkan lagi setelah disimpan.
export const MAX_WORKERS = 15

type ProfileData = {
  telegram_id: string
  storage_enabled: boolean
  credentials: { provider: string }[]
}

function WorkerRow({
  token,
  worker,
  onChanged,
  onError,
  onNotice,
  onChat,
}: {
  token: string
  worker: Employee
  onChanged: () => Promise<void>
  onError: (message: string) => void
  onNotice: (message: string) => void
  onChat: (slug: string) => void
}) {
  const [editing, setEditing] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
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
      setEditing(false)
      await onChanged()
      onNotice(`Pekerja ${patch.name ?? worker.name} tersimpan.`)
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Gagal menyimpan pekerja.')
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    setBusy(true)
    onError('')
    onNotice('')
    try {
      await apiWithMethod(`/workers/${worker.id}`, token, 'DELETE')
      await onChanged()
      onNotice(`Pekerja ${worker.name} dihapus.`)
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Gagal menghapus pekerja.')
      setConfirmingDelete(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="worker-edit-wrap">
      <div className="worker-row">
        <span className="avatar" style={{ background: slotColor(worker.desk_slot) }} aria-hidden="true">
          {worker.name.slice(0, 1).toUpperCase()}
        </span>
        <span className="worker-row-copy">
          <strong>{worker.name}</strong>
          <small>{worker.role}</small>
        </span>
        <span className="mono-badge">Meja {worker.desk_slot ?? '-'}</span>
        <span className="worker-row-actions">
          <button
            type="button"
            className="icon-btn"
            aria-label={`Chat pribadi dengan ${worker.name}`}
            title="Chat pribadi"
            onClick={() => onChat(worker.slug)}
          >
            <IconChat />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label={`Edit ${worker.name}`}
            title="Edit pekerja"
            aria-expanded={editing}
            onClick={() => {
              setEditing(value => !value)
              setConfirmingDelete(false)
            }}
          >
            <IconEdit />
          </button>
          <button
            type="button"
            className="icon-btn danger"
            aria-label={`Hapus ${worker.name}`}
            title="Hapus pekerja"
            onClick={() => {
              setConfirmingDelete(value => !value)
              setEditing(false)
            }}
          >
            <IconTrash />
          </button>
        </span>
      </div>

      {confirmingDelete && (
        <div className="confirm-row" role="alert">
          <span>
            Hapus pekerja {worker.name}? Pekerja hilang dari kantor dan API key-nya dihapus. Riwayat
            chat tetap tersimpan.
          </span>
          <button type="button" className="btn-secondary btn-danger" disabled={busy} onClick={() => void remove()}>
            {busy ? 'Menghapus…' : 'Ya, hapus'}
          </button>
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => setConfirmingDelete(false)}>
            Batal
          </button>
        </div>
      )}

      {editing && (
        <form className="inset-form" onSubmit={save}>
          <h3>Edit {worker.name}</h3>
          <span className="mono-badge" style={{ justifySelf: 'start' }}>
            Meja {worker.desk_slot ?? '-'} · {worker.has_api_key ? 'API key terpasang' : 'Tanpa API key'}
          </span>
          <label>
            Nama
            <input value={name} maxLength={60} disabled={busy} onChange={e => setName(e.target.value)} />
          </label>
          <label>
            Deskripsi
            <input value={description} maxLength={200} disabled={busy} onChange={e => setDescription(e.target.value)} />
          </label>
          <label>
            Base URL (Muse2API)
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
            API key baru (kosongkan bila tidak diganti)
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
            Model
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
            <p className="form-note">
              Base URL/Model pekerja ini belum lengkap. Isi keduanya lalu Simpan agar pekerja bisa membalas chat.
            </p>
          )}
          <div className="settings-actions">
            <button className="btn-primary" disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan'}</button>
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => setEditing(false)}>
              Batal
            </button>
          </div>
        </form>
      )}
    </div>
  )
}

export function Workers({
  token,
  project,
  focusFormSignal = 0,
  onChat,
}: {
  token: string
  project: string
  focusFormSignal?: number
  onChat: (slug: string) => void
}) {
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
  const nameInput = useRef<HTMLInputElement>(null)
  const scrollArea = useRef<HTMLDivElement>(null)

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

  // Dari tombol "+ Tambah pekerja" di kantor: fokus ke form tambah.
  useEffect(() => {
    if (!focusFormSignal) return
    scrollArea.current?.scrollTo({ top: 0 })
    nameInput.current?.focus({ preventScroll: true })
  }, [focusFormSignal])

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
      setMessage(`Pekerja ${created.name} ditambahkan di meja ${created.desk_slot ?? '-'} dan sudah muncul di kantor.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menambah pekerja.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="panel" aria-label="Pekerja">
      <div className="panel-scroll" ref={scrollArea}>
        <section className="card">
          <h2>Pekerja <span className="mono-badge">{workers.length}/{MAX_WORKERS}</span></h2>
          <p>
            Kantor mulai kosong. Setiap pekerja yang kamu add (nama, deskripsi, serta Base URL, API key, dan Model
            Muse2API-nya sendiri) langsung muncul di mejanya di kantor dan bisa diajak chat. Nama dan
            deskripsi hanya tampilan aplikasi — tidak ada persona dan tidak memengaruhi agent.
          </p>
          {storageEnabled === false && (
            <p className="error">Aktifkan penyimpanan kunci dengan mengisi PROFILE_ENCRYPTION_KEY di backend.</p>
          )}
          {message && <p role="status" className="notice">{message}</p>}
          {error && <p role="alert" className="error">{error}</p>}

          <form className="inset-form" onSubmit={addWorker}>
            <h3>Tambah pekerja</h3>
            <label>
              Nama
              <input
                ref={nameInput}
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
            {full && <p className="form-note">Sudah maksimal {MAX_WORKERS} pekerja. Hapus pekerja lain dulu untuk add lagi.</p>}
            <button
              className="btn-primary btn-block"
              disabled={busy || full || !name.trim() || !description.trim() || !baseUrl.trim() || apiKey.trim().length < 8 || !model.trim()}
            >
              <IconPlus size={16} /> {busy ? 'Menambah…' : 'Tambah pekerja'}
            </button>
          </form>
        </section>

        <section className="card">
          <h3>Daftar pekerja</h3>
          {!workers.length ? (
            <p className="log-empty">Belum ada pekerja. Tambah pekerja pertama lewat form di atas.</p>
          ) : (
            <div className="worker-list">
              {workers.map(worker => (
                <WorkerRow
                  key={worker.id}
                  token={token}
                  worker={worker}
                  onChanged={refresh}
                  onError={setError}
                  onNotice={setMessage}
                  onChat={onChat}
                />
              ))}
            </div>
          )}
        </section>
      </div>
    </section>
  )
}
