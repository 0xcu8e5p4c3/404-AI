import { useEffect, useState, type FormEvent } from 'react'
import { api } from './api'

type CoreMemoryData = {
  owner_preferences: string
  visual_style: string
  production_rules: string
  updated_at: string | null
}

type RoomMemoryItem = {
  room_key: string
  context_summary: string
  pinned_facts: string[]
  updated_at: string | null
}

const ROOM_KEYS = ['#majelis-umum', '#track-a-animation', '#track-b-affiliate', '#qc-darma'] as const

export default function MemoryPanel({ token, project }: { token: string; project: string }) {
  const [core, setCore] = useState<CoreMemoryData>({
    owner_preferences: '',
    visual_style: '',
    production_rules: '',
    updated_at: null,
  })
  const [rooms, setRooms] = useState<RoomMemoryItem[]>([])
  const [roomKey, setRoomKey] = useState<string>(ROOM_KEYS[0])
  const [roomSummary, setRoomSummary] = useState('')
  const [roomFacts, setRoomFacts] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    setError('')
    void Promise.all([
      api<CoreMemoryData>(`/projects/${project}/memory/core`, token),
      api<RoomMemoryItem[]>(`/projects/${project}/memory/rooms`, token),
    ])
      .then(([coreData, roomList]) => {
        if (!active) return
        setCore(coreData)
        setRooms(roomList)
        const current = roomList.find(r => r.room_key === roomKey)
        setRoomSummary(current?.context_summary ?? '')
        setRoomFacts((current?.pinned_facts ?? []).join('\n'))
      })
      .catch(err => {
        if (active) setError(err instanceof Error ? err.message : 'Gagal memuat memory.')
      })
    return () => {
      active = false
    }
  }, [project, token])

  function selectRoom(nextKey: string) {
    setRoomKey(nextKey)
    const found = rooms.find(r => r.room_key === nextKey)
    setRoomSummary(found?.context_summary ?? '')
    setRoomFacts((found?.pinned_facts ?? []).join('\n'))
  }

  async function saveCore(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setNotice('')
    setError('')
    try {
      const saved = await api<CoreMemoryData>(`/projects/${project}/memory/core`, token, {
        owner_preferences: core.owner_preferences,
        visual_style: core.visual_style,
        production_rules: core.production_rules,
      })
      setCore(saved)
      setNotice('Core Memory tersimpan.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan Core Memory.')
    } finally {
      setBusy(false)
    }
  }

  async function saveRoom(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setNotice('')
    setError('')
    try {
      const facts = roomFacts
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean)
      const saved = await api<RoomMemoryItem>(`/projects/${project}/memory/rooms`, token, {
        room_key: roomKey,
        context_summary: roomSummary,
        pinned_facts: facts,
      })
      setRooms(prev => {
        const rest = prev.filter(r => r.room_key !== saved.room_key)
        return [...rest, saved].sort((a, b) => a.room_key.localeCompare(b.room_key))
      })
      setNotice(`Room Memory ${roomKey} tersimpan.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan Room Memory.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="memory-panel" aria-label="Persistent Memory System">
      {notice && <p role="status" className="notice">{notice}</p>}
      {error && <p role="alert" className="error">{error}</p>}

      <section className="block">
        <h2>Core Memory (Shared)</h2>
        <p>Preferensi pemilik, gaya visual, dan aturan produksi yang diteruskan ke setiap agent dalam konteks terisolasi.</p>
        <form onSubmit={saveCore}>
          <label>
            Preferensi Pemilik
            <textarea
              rows={3}
              value={core.owner_preferences}
              onChange={e => setCore(prev => ({ ...prev, owner_preferences: e.target.value }))}
              placeholder="Contoh: Bahasa Indonesia natural, hook cepat di 3 detik pertama..."
            />
          </label>
          <label>
            Gaya Visual
            <textarea
              rows={2}
              value={core.visual_style}
              onChange={e => setCore(prev => ({ ...prev, visual_style: e.target.value }))}
              placeholder="Contoh: 9:16 vertical, kontras tinggi, subtitle bersih di tengah..."
            />
          </label>
          <label>
            Aturan Produksi
            <textarea
              rows={3}
              value={core.production_rules}
              onChange={e => setCore(prev => ({ ...prev, production_rules: e.target.value }))}
              placeholder="Contoh: Dilarang klaim medis tanpa bukti, wajib lolos QC Darma..."
            />
          </label>
          <button disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan Core Memory'}</button>
        </form>
      </section>

      <section className="block">
        <h2>Room Memory (Per Ruang Kerja)</h2>
        <p>Konteks spesifik untuk masing-masing kanal Majelis AI.</p>
        <form onSubmit={saveRoom}>
          <label>
            Kanal / Ruang Kerja
            <select value={roomKey} onChange={e => selectRoom(e.target.value)} disabled={busy}>
              {ROOM_KEYS.map(key => (
                <option key={key} value={key}>{key}</option>
              ))}
            </select>
          </label>
          <label>
            Ringkasan Konteks
            <textarea
              rows={3}
              value={roomSummary}
              onChange={e => setRoomSummary(e.target.value)}
              placeholder="Ringkasan konteks aktif di ruang kerja ini..."
            />
          </label>
          <label>
            Fakta Tersemat (1 baris per fakta)
            <textarea
              rows={3}
              value={roomFacts}
              onChange={e => setRoomFacts(e.target.value)}
              placeholder="Fakta penting yang wajib diingat agent di kanal ini..."
            />
          </label>
          <button disabled={busy}>{busy ? 'Menyimpan…' : `Simpan Room Memory (${roomKey})`}</button>
        </form>
      </section>
    </section>
  )
}
