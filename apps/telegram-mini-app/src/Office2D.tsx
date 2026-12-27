import { useEffect, useRef, useState } from 'react'
import type { Employee } from './api'
import { hairColor, skinColor, slotColor } from './theme'
import { IconPlus } from './icons'

// Panggung kantor 2D: 15 meja tetap grid 5x3, pekerja muncul di mejanya
// sesuai desk_slot, berjalan masuk saat ditambah, keluar saat dihapus,
// dan sesekali berdiri ke papan tulis/rak/dispenser/sofa lalu kembali.
// Timer aktivitas hidup hanya selama panel ini terpasang (aktif).

type Pos = { x: number; y: number; dur: number; walking: boolean }

const DOOR = { x: 93, y: 41 }
const DESTINATIONS = [
  { x: 50, y: 40, label: 'papan tulis' },
  { x: 13, y: 40, label: 'rak buku' },
  { x: 82, y: 40, label: 'dispenser' },
  { x: 16, y: 93, label: 'sofa' },
]
const DEFAULT_STATUS = 'Semua pekerja sedang di mejanya.'

const deskX = (slot: number) => 11 + ((slot - 1) % 5) * 19.5
const deskY = (slot: number) => 47 + Math.floor((slot - 1) / 5) * 18.5
const seatOf = (employee: Employee) => {
  const slot = employee.desk_slot ?? 1
  return { x: deskX(slot), y: deskY(slot) + 1.5 }
}

function Character({ employee }: { employee: Employee }) {
  const slot = employee.desk_slot
  return (
    <svg viewBox="0 0 48 56" className="character-svg" aria-hidden="true">
      <rect x="10" y="34" width="28" height="20" rx="9" fill={slotColor(slot)} />
      <circle cx="24" cy="20" r="13" fill={skinColor(slot)} />
      <path d="M11 20a13 13 0 0 1 26 0l-2.5-6.5a13 13 0 0 0-21 0Z" fill={hairColor(slot)} />
      <circle cx="19" cy="21" r="1.7" fill="#1a2340" />
      <circle cx="29" cy="21" r="1.7" fill="#1a2340" />
      <path d="M19.5 26.5a5.5 5.5 0 0 0 9 0" fill="none" stroke="#1a2340" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  )
}

function Decorations() {
  return (
    <>
      {/* Rak buku */}
      <div className="decor decor-shelf" aria-hidden="true">
        {[0, 1, 2].map(row => (
          <div key={row} className="shelf-row">
            {['#22d3ee', '#a78bfa', '#f472b6', '#fbbf24', '#34d399', '#60a5fa'].map((color, i) => (
              <span key={i} style={{ background: color, height: `${62 + ((i * 13 + row * 7) % 34)}%` }} />
            ))}
          </div>
        ))}
      </div>
      {/* Papan tulis */}
      <div className="decor decor-board" aria-hidden="true">
        <svg viewBox="0 0 100 56" preserveAspectRatio="none">
          <polyline points="6,44 26,32 42,38 62,18 82,24 95,8" fill="none" stroke="#22d3ee" strokeWidth="3" strokeLinecap="round" />
        </svg>
        <span className="sticky sticky-a" />
        <span className="sticky sticky-b" />
        <span className="sticky sticky-c" />
      </div>
      {/* Dispenser */}
      <div className="decor decor-dispenser decor-optional" aria-hidden="true">
        <span className="dispenser-bottle" />
        <span className="dispenser-body" />
      </div>
      {/* Pintu 404 + tanaman */}
      <div className="decor decor-door" aria-hidden="true">
        <strong>404</strong>
        <span className="door-knob" />
      </div>
      <div className="decor decor-plant decor-optional" aria-hidden="true">
        <span className="plant-leaf leaf-a" />
        <span className="plant-leaf leaf-b" />
        <span className="plant-leaf leaf-c" />
        <span className="plant-pot" />
      </div>
      {/* Sofa */}
      <div className="decor decor-sofa decor-optional" aria-hidden="true">
        <span className="sofa-back" />
        <span className="sofa-seat" />
        <span className="sofa-arm arm-left" />
        <span className="sofa-arm arm-right" />
      </div>
    </>
  )
}

export default function Office2D({
  employees,
  onChat,
  onAddWorker,
}: {
  employees: Employee[]
  onChat: (employee: Employee) => void
  onAddWorker: () => void
}) {
  const [positions, setPositions] = useState<Record<string, Pos>>({})
  const [ghosts, setGhosts] = useState<Employee[]>([])
  const [status, setStatus] = useState(DEFAULT_STATUS)
  const [reduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const timers = useRef<number[]>([])
  const busyId = useRef<string | null>(null)
  const firstSync = useRef(true)
  const positionsRef = useRef(positions)
  positionsRef.current = positions
  const employeesRef = useRef(employees)
  employeesRef.current = employees
  const ghostSource = useRef(new Map<string, Employee>())

  const later = (fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms)
    timers.current.push(id)
    return id
  }

  // Gerakkan pekerja ke titik tujuan; kembalikan durasi jalan (ms).
  const move = (id: string, to: { x: number; y: number }) => {
    const from = positionsRef.current[id] ?? to
    const dist = Math.hypot(to.x - from.x, (to.y - from.y) * 1.4)
    const dur = reduced ? 0 : Math.min(3.2, Math.max(0.8, dist / 26))
    setPositions(rows => ({ ...rows, [id]: { x: to.x, y: to.y, dur, walking: dur > 0 } }))
    if (dur > 0) {
      later(() => {
        setPositions(rows => (rows[id] ? { ...rows, [id]: { ...rows[id], walking: false } } : rows))
      }, dur * 1000)
    }
    return dur * 1000
  }

  // Sinkronkan posisi dengan daftar pekerja asli: yang baru berjalan masuk
  // dari pintu, yang terhapus berjalan keluar, sisanya duduk di mejanya.
  useEffect(() => {
    const ids = new Set(employees.map(item => item.id))
    const known = Object.keys(positionsRef.current).filter(id => !ghosts.some(g => g.id === id))

    for (const employee of employees) {
      if (!positionsRef.current[employee.id]) {
        if (firstSync.current || reduced) {
          const seat = seatOf(employee)
          setPositions(rows => ({ ...rows, [employee.id]: { ...seat, dur: 0, walking: false } }))
        } else {
          setPositions(rows => ({ ...rows, [employee.id]: { ...DOOR, dur: 0, walking: false } }))
          later(() => move(employee.id, seatOf(employee)), 60)
        }
      }
    }

    for (const id of known) {
      if (!ids.has(id)) {
        const gone = ghostSource.current.get(id)
        if (!gone || reduced) {
          setPositions(rows => {
            const next = { ...rows }
            delete next[id]
            return next
          })
        } else {
          setGhosts(rows => (rows.some(g => g.id === id) ? rows : [...rows, gone]))
          const walkMs = move(id, DOOR)
          later(() => {
            setGhosts(rows => rows.filter(g => g.id !== id))
            setPositions(rows => {
              const next = { ...rows }
              delete next[id]
              return next
            })
          }, walkMs + 120)
        }
      }
    }
    for (const employee of employees) ghostSource.current.set(employee.id, employee)
    firstSync.current = false
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employees])

  // Aktivitas sesekali: satu pekerja berdiri ke tujuan lalu kembali.
  // Interval hanya hidup selama panel Kantor terpasang.
  useEffect(() => {
    if (reduced) return
    const tick = () => {
      const list = employeesRef.current
      if (!list.length || busyId.current) return
      const employee = list[Math.floor(Math.random() * list.length)]
      const dest = DESTINATIONS[Math.floor(Math.random() * DESTINATIONS.length)]
      busyId.current = employee.id
      setStatus(`${employee.name} sedang ke ${dest.label}.`)
      const outMs = move(employee.id, dest)
      later(() => {
        const stillThere = employeesRef.current.some(item => item.id === employee.id)
        if (stillThere) {
          const backMs = move(employee.id, seatOf(employee))
          later(() => {
            busyId.current = null
            setStatus(DEFAULT_STATUS)
          }, backMs + 100)
        } else {
          busyId.current = null
          setStatus(DEFAULT_STATUS)
        }
      }, outMs + 2600)
    }
    const first = window.setTimeout(tick, 5000)
    const interval = window.setInterval(tick, 11000)
    return () => {
      clearTimeout(first)
      clearInterval(interval)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduced])

  // Hentikan semua timer saat panel ditinggalkan.
  useEffect(
    () => () => {
      timers.current.forEach(id => clearTimeout(id))
      timers.current = []
    },
    [],
  )

  const occupied = new Map(employees.map(item => [item.desk_slot, item]))
  const visible = [...employees, ...ghosts.filter(g => !employees.some(e => e.id === g.id))]

  return (
    <section className="office-panel" aria-label="Kantor 404 AI">
      <div className="office-stage2d">
        <div className="office-wall" aria-hidden="true" />
        <Decorations />
        {Array.from({ length: 15 }, (_, index) => {
          const slot = index + 1
          const worker = occupied.get(slot)
          return (
            <div
              key={slot}
              className={worker ? 'desk occupied' : 'desk'}
              style={{ left: `${deskX(slot)}%`, top: `${deskY(slot)}%` }}
              aria-hidden="true"
            >
              <span className="desk-monitor" />
              <span className="desk-top" />
              <span className="desk-number">{String(slot).padStart(2, '0')}</span>
            </div>
          )
        })}
        {visible.map(employee => {
          const pos = positions[employee.id]
          if (!pos) return null
          const isGhost = ghosts.some(g => g.id === employee.id)
          return (
            <button
              key={employee.id}
              type="button"
              className={pos.walking ? 'character walking' : 'character'}
              style={{
                left: `${pos.x}%`,
                top: `${pos.y}%`,
                zIndex: Math.round(pos.y) + 10,
                transitionDuration: `${pos.dur}s, ${pos.dur}s`,
              }}
              onClick={() => !isGhost && onChat(employee)}
              aria-label={`Chat pribadi dengan ${employee.name}`}
              title={`Chat pribadi dengan ${employee.name}`}
            >
              <Character employee={employee} />
              <span className="character-name" style={{ background: slotColor(employee.desk_slot) }}>
                {employee.name}
              </span>
            </button>
          )
        })}
        {!employees.length && (
          <p className="office-empty">Kantor masih kosong. Tambah pekerja pertama, lalu ia akan berjalan masuk ke mejanya.</p>
        )}
      </div>
      <div className="office-statusbar">
        <p className="office-status" role="status">{employees.length ? status : 'Belum ada pekerja di kantor.'}</p>
        <span className="mono-badge">{employees.length}/15 pekerja</span>
        <button type="button" className="btn-primary" onClick={onAddWorker} disabled={employees.length >= 15}>
          <IconPlus size={16} /> Tambah pekerja
        </button>
      </div>
    </section>
  )
}
