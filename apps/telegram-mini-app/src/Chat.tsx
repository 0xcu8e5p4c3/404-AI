import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api } from './api'
import { slotColor } from './theme'
import { IconSend, IconUsers } from './icons'

type Worker = {
  id: string
  slug: string
  name: string
  role?: string
  desk_slot?: number | null
  has_api_key?: boolean
  assigned: boolean
  enabled: boolean
}

type PrivateMessage = {
  id: string
  sender: string
  body: string
  created_at: string
  worker_name: string
  slug: string
  title: string
  purpose: string | null
}

type GroupMessage = {
  id: string
  sender: 'owner' | 'worker'
  worker_id: string | null
  worker_name: string | null
  desk_slot: number | null
  body: string
  created_at: string
}

type PendingRun = { id: string; name: string; room: string; since: number; status?: string }

// Bubble Owner yang ditampilkan seketika saat kirim, sebelum pesan yang
// sama kembali dari server lewat polling. baseline = jumlah pesan Owner
// ber-isi sama yang sudah ada di ruangan itu saat kirim; bubble lokal
// disembunyikan begitu jumlah di server melewati baseline, jadi tidak
// pernah tampil dobel.
type OptimisticMessage = { id: string; room: string; body: string; baseline: number }

const failure: Record<string, string> = {
  NO_PROVIDER: 'API key pekerja ini belum terpasang atau tidak terbaca. Periksa di tab Pekerja dan pastikan PROFILE_ENCRYPTION_KEY terpasang di service backend.',
  USAGE_LIMIT: 'Batas panggilan AI tercapai atau masih 0. Atur AI_DAILY_CALL_LIMIT dan AI_MONTHLY_CALL_LIMIT lebih besar dari 0 di environment service backend, lalu deploy ulang.',
  PROVIDER_NOT_CONFIGURED: 'Base URL/Model/API key pekerja ini belum lengkap. Lengkapi di tab Pekerja.',
  PROVIDER_UNAUTHORIZED: 'API key pekerja ini tidak valid.',
  PROVIDER_FORBIDDEN: 'Akses API ditolak. Periksa API key/izin pekerja ini.',
  PROVIDER_RATE_LIMITED: 'Rate limit tercapai, coba lagi nanti.',
  PROVIDER_TIMEOUT: 'Provider timeout/terputus setelah menunggu lama. Coba lagi.',
  PROVIDER_UNAVAILABLE: 'Provider gagal menjawab. Periksa API key atau kuota pekerja ini.',
}

const timeLabel = (iso: string) =>
  new Date(iso).toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Jakarta',
  })

export default function Chat({
  token,
  project,
  initialAgentSlug,
}: {
  token: string
  project: string
  initialAgentSlug?: string
}) {
  const [workers, setWorkers] = useState<Worker[]>([])
  // room: 'group' untuk ruang grup bersama, selain itu id pekerja (pribadi).
  const [room, setRoom] = useState('group')
  const [threads, setThreads] = useState<Record<string, string>>({})
  const [pending, setPending] = useState<PendingRun[]>([])
  const [text, setText] = useState('')
  const [groupMessages, setGroupMessages] = useState<GroupMessage[]>([])
  const [privateMessages, setPrivateMessages] = useState<PrivateMessage[]>([])
  const [optimistic, setOptimistic] = useState<OptimisticMessage[]>([])
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const feed = useRef<HTMLDivElement>(null)
  const followLatest = useRef(true)
  const openedInitial = useRef(false)

  const isGroup = room === 'group'
  const worker = workers.find(row => row.id === room)
  const roomPending = pending.filter(run => run.room === room)
  const waiting = roomPending.length > 0

  useEffect(() => {
    let active = true
    void api<Worker[]>('/employees?project_id=' + project, token)
      .then(rows => {
        if (!active) return
        const enabled = rows.filter(row => row.enabled)
        setWorkers(enabled)
        // Dari Virtual Office: langsung buka chat pribadi pekerja itu.
        if (initialAgentSlug && !openedInitial.current) {
          const preferred = enabled.find(row => row.slug === initialAgentSlug)
          if (preferred) {
            openedInitial.current = true
            setRoom(preferred.id)
          }
        }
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
        const [group, log] = await Promise.all([
          api<GroupMessage[]>('/projects/' + project + '/group-chat/messages', token),
          api<PrivateMessage[]>('/projects/' + project + '/conversation-log', token),
        ])
        if (!active) return
        setGroupMessages(group)
        setPrivateMessages(log)
        if (pending.length) {
          const statuses = await Promise.all(
            pending.map(async run => ({
              run,
              status: await api<{ status: string; review_reason: string | null }>(
                '/employee-runs/' + run.id,
                token,
              ).catch(() => null),
            })),
          )
          if (!active) return
          // Simpan status terakhir tiap run agar indikator bisa membedakan
          // "masih antre" (AI worker belum memproses) dari "sedang membalas".
          setPending(rows =>
            rows.map(row => {
              const found = statuses.find(item => item.run.id === row.id)
              return found?.status ? { ...row, status: found.status.status } : row
            }),
          )
          const finished = statuses.filter(
            item => item.status && !['queued', 'running'].includes(item.status.status),
          )
          if (finished.length) {
            setPending(rows => rows.filter(row => !finished.some(item => item.run.id === row.id)))
            const failures = finished
              .filter(item => item.status?.review_reason)
              .map(
                item =>
                  `${item.run.name}: ${failure[item.status!.review_reason!] ?? 'Pekerja AI belum bisa menyelesaikan permintaan.'}`,
              )
            if (failures.length) setNotice(failures.join(' '))
          }
        }
      } catch (error) {
        if (active) setNotice(error instanceof Error ? error.message : 'Pesan belum dapat dimuat.')
      }
      if (active) timer = window.setTimeout(poll, pending.length ? 2200 : 4500)
    }
    void poll()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [project, token, pending])

  // Detak jam selama ada run menunggu, agar indikator antre >60 detik
  // muncul tanpa menunggu polling berikutnya.
  useEffect(() => {
    if (!pending.length) return
    const timer = window.setInterval(() => setNow(Date.now()), 5000)
    return () => window.clearInterval(timer)
  }, [pending.length])

  const visiblePrivate = worker
    ? privateMessages.filter(message => message.slug === worker.slug && message.title !== 'Grup Chat')
    : []
  const ownerCountInRoom = (roomId: string, body: string) => {
    if (roomId === 'group') {
      return groupMessages.filter(message => message.sender === 'owner' && message.body === body).length
    }
    const slug = workers.find(row => row.id === roomId)?.slug
    return privateMessages.filter(
      message =>
        message.sender === 'owner' &&
        message.body === body &&
        message.slug === slug &&
        message.title !== 'Grup Chat',
    ).length
  }
  const optimisticVisible = optimistic.filter(
    item => item.room === room && ownerCountInRoom(item.room, item.body) <= item.baseline,
  )
  const lastId =
    optimisticVisible.at(-1)?.id ??
    (isGroup ? groupMessages.at(-1)?.id : visiblePrivate.at(-1)?.id)
  useEffect(() => {
    const node = feed.current
    if (node && followLatest.current) node.scrollTop = node.scrollHeight
  }, [lastId, room])

  const chooseRoom = (next: string) => {
    followLatest.current = true
    setRoom(next)
    setNotice('')
  }

  async function send(event: FormEvent) {
    event.preventDefault()
    // Diagnostik jalur kirim (tanpa isi pesan): handler -> validasi ->
    // request ke backend -> run antre -> AI worker -> Muse2API.
    console.info('[CHAT] Send handler triggered')
    const message = text.trim()
    if (!message || busy || waiting || !workers.length) return
    if (!isGroup && !worker) return
    console.info(`[CHAT] User message validated room=${isGroup ? 'group' : 'private'}`)
    setBusy(true)
    setNotice('')
    // Pesan Owner langsung tampil sebagai bubble lokal; tombol kirim dan
    // textarea nonaktif selama busy/menunggu, jadi tidak ada kirim dobel.
    const optimisticId = crypto.randomUUID()
    setOptimistic(rows => [
      ...rows,
      { id: optimisticId, room, body: message, baseline: ownerCountInRoom(room, message) },
    ])
    followLatest.current = true
    setText('')
    console.info('[CHAT] API request started')
    try {
      if (isGroup) {
        const result = await api<{
          message_id: string
          dispatched: { worker_id: string; name: string; run_id: string }[]
        }>('/projects/' + project + '/group-chat/messages', token, { text: message })
        console.info(`[CHAT] Backend dispatch diterima target=${result.dispatched.length} status=queued`)
        setPending(rows => [
          ...rows,
          ...result.dispatched.map(item => ({
            id: item.run_id,
            name: item.name,
            room: 'group',
            since: Date.now(),
            status: 'queued',
          })),
        ])
      } else {
        const target = worker!
        const id =
          threads[target.id] ||
          (
            await api<{ id: string }>('/conversations', token, {
              project_id: project,
              employee_id: target.id,
              title: 'Chat Pribadi · ' + target.name,
            })
          ).id
        setThreads(rows => ({ ...rows, [target.id]: id }))
        const next = await api<{ id: string }>('/conversations/' + id + '/messages', token, {
          mode: 'chat',
          text: message,
        })
        console.info('[CHAT] Backend dispatch diterima target=1 status=queued')
        setPending(rows => [
          ...rows,
          { id: next.id, name: target.name, room: target.id, since: Date.now(), status: 'queued' },
        ])
      }
      followLatest.current = true
    } catch (error) {
      // Kirim gagal: bubble lokal ditarik dan teks dikembalikan agar bisa
      // dicoba lagi, bukan hilang diam-diam.
      setOptimistic(rows => rows.filter(item => item.id !== optimisticId))
      setText(current => current || message)
      setNotice(error instanceof Error ? error.message : 'Pesan belum terkirim.')
    } finally {
      setBusy(false)
    }
  }

  const insertMention = (name: string) => {
    setText(current => {
      const mention = `@${name} `
      return current.includes(mention.trim()) ? current : current + (current && !current.endsWith(' ') ? ' ' : '') + mention
    })
  }

  const ownerBubble = (id: string, body: string, createdAt: string) => (
    <div key={id} className="bubble-row owner">
      <div className="bubble owner">
        <p>{body}</p>
      </div>
      <span className="bubble-caption">
        Kamu · <time>{timeLabel(createdAt)} WIB</time>
      </span>
    </div>
  )

  const workerBubble = (
    id: string,
    name: string,
    slot: number | null | undefined,
    body: string,
    createdAt: string,
  ) => (
    <div key={id} className="bubble-row worker">
      <span className="avatar small" style={{ background: slotColor(slot) }} aria-hidden="true">
        {name.slice(0, 1).toUpperCase()}
      </span>
      <div className="bubble-stack">
        <span className="bubble-name" style={{ color: slotColor(slot) }}>{name}</span>
        <div className="bubble worker">
          <p>{body}</p>
          <time>{timeLabel(createdAt)} WIB</time>
        </div>
      </div>
    </div>
  )

  return (
    <section className="chat-panel-card" aria-label="Grup Chat dan chat pribadi pekerja">
      <div className="chat-chips" aria-label="Daftar percakapan">
        <button
          type="button"
          className={isGroup ? 'chip chosen' : 'chip'}
          onClick={() => chooseRoom('group')}
        >
          <IconUsers size={16} /> Grup bersama
        </button>
        {workers.map(row => (
          <button
            key={row.id}
            type="button"
            className={room === row.id ? 'chip chosen' : 'chip'}
            onClick={() => chooseRoom(row.id)}
          >
            <span className="chip-dot" style={{ background: slotColor(row.desk_slot) }} aria-hidden="true" />
            {row.name}
          </button>
        ))}
      </div>

      <header className="chat-head">
        <h2>{isGroup ? 'Grup bersama' : worker?.name ?? 'Chat Pribadi'}</h2>
        <small>
          {isGroup
            ? `Pesan dibalas semua pekerja (${workers.length}) — sebut @Nama untuk pekerja tertentu`
            : worker?.role ?? 'Chat pribadi satu lawan satu'}
        </small>
      </header>

      <div
        className="bubble-timeline"
        role="log"
        aria-label={isGroup ? 'Pesan grup' : 'Pesan pribadi'}
        ref={feed}
        onScroll={event => {
          const node = event.currentTarget
          followLatest.current = node.scrollHeight - node.scrollTop - node.clientHeight < 100
        }}
      >
        {!workers.length ? (
          <p className="log-empty">
            Belum ada pekerja. Tambah pekerja di tab Pekerja beserta API key-nya, lalu pekerja akan
            muncul di kantor dan bisa diajak chat di sini.
          </p>
        ) : isGroup && !groupMessages.length && !optimisticVisible.length ? (
          <p className="log-empty">
            Belum ada pesan di grup. Tulis pesan pertama — semua pekerja akan membalas, atau sebut
            @Nama untuk pekerja tertentu.
          </p>
        ) : !isGroup && !visiblePrivate.length && !optimisticVisible.length ? (
          <p className="log-empty">Belum ada pesan pribadi dengan {worker?.name}. Tulis pesan pertama di bawah.</p>
        ) : null}

        {isGroup
          ? groupMessages.map(message =>
              message.sender === 'owner'
                ? ownerBubble(message.id, message.body, message.created_at)
                : workerBubble(
                    message.id,
                    message.worker_name ?? 'Pekerja',
                    message.desk_slot,
                    message.body,
                    message.created_at,
                  ),
            )
          : visiblePrivate.map(message =>
              message.sender === 'owner'
                ? ownerBubble(message.id, message.body, message.created_at)
                : workerBubble(
                    message.id,
                    worker?.name ?? 'Pekerja',
                    worker?.desk_slot,
                    message.body,
                    message.created_at,
                  ),
            )}

        {optimisticVisible.map(item => ownerBubble(item.id, item.body, new Date().toISOString()))}

        {waiting &&
          (() => {
            // Antre >60 detik tanpa diambil AI worker hampir pasti berarti
            // worker tidak memproses (service mati/baru bangun/budget 0),
            // bukan agent yang lambat — katakan apa adanya.
            const stuck = roomPending.filter(
              run => run.status !== 'running' && now - run.since > 60_000,
            )
            return (
              <p className="bubble-waiting" role="status">
                {stuck.length
                  ? `Menunggu AI worker memproses… (${stuck.map(run => run.name).join(', ')} masih antre ` +
                    `${Math.floor((now - Math.min(...stuck.map(run => run.since))) / 1000)} detik. ` +
                    'Pastikan service backend berjalan dan AI_DAILY_CALL_LIMIT/AI_MONTHLY_CALL_LIMIT lebih besar dari 0.)'
                  : `${roomPending.map(run => run.name).join(', ')} sedang membalas…`}
              </p>
            )
          })()}
      </div>

      {isGroup && workers.length > 0 && (
        <div className="mention-chips" aria-label="Sebut pekerja">
          {workers.map(row => (
            <button
              key={row.id}
              type="button"
              className="mention-chip"
              style={{ color: slotColor(row.desk_slot) }}
              onClick={() => insertMention(row.name)}
            >
              @{row.name}
            </button>
          ))}
        </div>
      )}

      <form className="bubble-composer" onSubmit={send}>
        <div className="message-input">
          <textarea
            rows={1}
            value={text}
            onChange={event => setText(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                event.currentTarget.form?.requestSubmit()
              }
            }}
            disabled={busy || waiting || !workers.length}
            placeholder={
              !workers.length
                ? 'Belum ada pekerja'
                : isGroup
                  ? 'Tulis pesan ke grup… sebut @Nama untuk pekerja tertentu'
                  : `Tulis pesan untuk ${worker?.name}…`
            }
            aria-label="Pesan"
          />
          <button className="btn-primary" disabled={busy || waiting || !workers.length || !text.trim()}>
            <IconSend size={16} /> {waiting ? 'Menunggu…' : 'Kirim'}
          </button>
        </div>
        {notice && <p className="error" role="alert">{notice}</p>}
      </form>
    </section>
  )
}
