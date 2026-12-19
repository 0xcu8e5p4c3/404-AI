import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { Employee } from './api'

type DeskSlot = {
  slot: number
  x: number
  z: number
  shirt: number
  skin: number
  hair: number
  chair: number
  pants: number
}

// 15 slot meja tetap (grid 5x3) supaya kantor tidak berubah-ubah dan tidak
// membingungkan. Kantor mulai kosong: pekerja hanya tampil di slot mejanya
// setelah di-add Owner beserta API key-nya (maksimal 15 pekerja).
const SLOT_COLORS: Array<Omit<DeskSlot, 'slot' | 'x' | 'z'>> = [
  { shirt: 0x2563eb, skin: 0xf1c27d, hair: 0x1e1b2e, chair: 0x1e293b, pants: 0x1e293b },
  { shirt: 0x10b981, skin: 0xe0ac69, hair: 0x3b2314, chair: 0x1e293b, pants: 0x334155 },
  { shirt: 0xf59e0b, skin: 0xc68642, hair: 0x1c1917, chair: 0x1e293b, pants: 0x292524 },
  { shirt: 0xef4444, skin: 0xf1c27d, hair: 0x292524, chair: 0x1e293b, pants: 0x1e3a5f },
  { shirt: 0x8b5cf6, skin: 0xffdbac, hair: 0x451a03, chair: 0x1e293b, pants: 0x312e81 },
  { shirt: 0xec4899, skin: 0xe0ac69, hair: 0x18181b, chair: 0x334155, pants: 0x3f3f46 },
  { shirt: 0x06b6d4, skin: 0xf1c27d, hair: 0x3f2e26, chair: 0x334155, pants: 0x164e63 },
  { shirt: 0x14b8a6, skin: 0xc68642, hair: 0x171717, chair: 0x334155, pants: 0x134e4a },
  { shirt: 0x6366f1, skin: 0xe0ac69, hair: 0x27272a, chair: 0x334155, pants: 0x27272a },
  { shirt: 0xf97316, skin: 0xf1c27d, hair: 0x43302b, chair: 0x334155, pants: 0x44403c },
  { shirt: 0x22c55e, skin: 0xc68642, hair: 0x1c1917, chair: 0x1e293b, pants: 0x14532d },
  { shirt: 0x0ea5e9, skin: 0xffdbac, hair: 0x292524, chair: 0x1e293b, pants: 0x0c4a6e },
  { shirt: 0xeab308, skin: 0xe0ac69, hair: 0x292524, chair: 0x1e293b, pants: 0x713f12 },
  { shirt: 0xd946ef, skin: 0xf1c27d, hair: 0x3b2314, chair: 0x1e293b, pants: 0x701a75 },
  { shirt: 0x84cc16, skin: 0xc68642, hair: 0x171717, chair: 0x1e293b, pants: 0x365314 },
]
const SLOT_COLUMNS_X = [-6.8, -3.4, 0, 3.4, 6.8]
const SLOT_ROWS_Z = [-3.6, 0.3, 4.2]
const DESK_SLOTS: DeskSlot[] = SLOT_ROWS_Z.flatMap((z, row) =>
  SLOT_COLUMNS_X.map((x, col) => ({
    slot: row * SLOT_COLUMNS_X.length + col + 1,
    x,
    z,
    ...SLOT_COLORS[row * SLOT_COLUMNS_X.length + col],
  })),
)

const STATUS_LABELS: Record<string, string> = {
  idle: 'ONLINE',
  working: 'WORKING',
  rendering: 'RENDERING',
  thinking: 'THINKING',
  waiting_approval: 'REVIEWING',
  offline: 'IDLE',
  failed: 'ERROR',
}

const STATUS_HEX: Record<string, string> = {
  idle: '#22c55e',
  working: '#3b82f6',
  rendering: '#06b6d4',
  thinking: '#a855f7',
  waiting_approval: '#f59e0b',
  offline: '#64748b',
  failed: '#ef4444',
}

const BUSY_STATUSES = ['working', 'rendering', 'thinking', 'waiting_approval']

// Pose constants. Body group origin sits on the floor; local forward is -z
// (seated workers face their monitor at rotation.y = 0).
const HIP_SEATED = 0.52
const HIP_STANDING = 0.68
const LEG_SEATED = 0.9 // leg pivot rotation.x while seated (feet under desk)
const ARM_TYPING = 1.1
const ARM_RELAXED = 0.18
const ARM_LAP = 0.55
const WALK_SPEED = 1.55
const MAX_WALKING = 3
// Vertical lanes between desk columns and horizontal aisles between rows,
// so walking paths never cut through desks.
const LANES_X = [-8.55, -5.1, -1.7, 1.7, 5.1]
const AISLES_Z = [-5.6, -1.5, 2.3, 6.2]

type Gesture = 'drink' | 'look' | 'point' | 'read' | 'stretch' | 'talk' | 'check'
type ActivityPoint = { x: number; z: number; heading: number; gesture: Gesture }

// Heading for facing direction (dx, dz): forward = (-sin h, -cos h).
const headingFor = (dx: number, dz: number) => Math.atan2(-dx, -dz)

const ACTIVITY_POINTS: Record<string, ActivityPoint> = {
  coffee: { x: -8.55, z: 0.5, heading: headingFor(-1, 0), gesture: 'drink' },
  window: { x: 6.8, z: -5.5, heading: headingFor(0, -1), gesture: 'look' },
  whiteboard: { x: 7.7, z: -2.5, heading: headingFor(1, 0), gesture: 'point' },
  bookshelf: { x: -9.3, z: 5.2, heading: headingFor(-1, 0), gesture: 'read' },
  sofa: { x: 7.8, z: 5.35, heading: headingFor(0, 1), gesture: 'stretch' },
  server: { x: -9.3, z: -3.4, heading: headingFor(-1, 0), gesture: 'check' },
}

// Aktivitas generik (tidak lagi per peran): titik dipilih berdasarkan slot
// meja + acak-semu. 'visit' jalan ke meja rekan, hanya bila ada rekan.
const ACTIVITY_CHOICES = ['coffee', 'window', 'whiteboard', 'bookshelf', 'sofa', 'server', 'visit']

function makeTextTexture(title: string, subtitle: string, status: string, active: boolean) {
  const canvas = document.createElement('canvas')
  canvas.width = 320
  canvas.height = 96
  const ctx = canvas.getContext('2d')!
  ctx.clearRect(0, 0, canvas.width, canvas.height)

  const dotColor = STATUS_HEX[status] ?? '#22c55e'
  ctx.fillStyle = active ? 'rgba(255, 255, 255, 0.96)' : 'rgba(15, 23, 42, 0.90)'
  ctx.strokeStyle = active ? '#38bdf8' : 'rgba(148, 163, 184, 0.45)'
  ctx.lineWidth = active ? 3 : 2
  ctx.beginPath()
  ctx.roundRect(8, 8, canvas.width - 16, canvas.height - 16, 16)
  ctx.fill()
  ctx.stroke()

  // Status dot
  ctx.fillStyle = dotColor
  ctx.beginPath()
  ctx.arc(38, 48, 8, 0, Math.PI * 2)
  ctx.fill()

  ctx.textAlign = 'left'
  ctx.fillStyle = active ? '#0f172a' : '#f8fafc'
  ctx.font = '700 25px Inter, system-ui, sans-serif'
  ctx.fillText(title, 58, 44)

  ctx.fillStyle = active ? '#475569' : '#94a3b8'
  ctx.font = '600 16px ui-monospace, monospace'
  ctx.fillText(subtitle, 58, 70)

  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

function makeWallSignTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 140
  const ctx = canvas.getContext('2d')!
  const grad = ctx.createLinearGradient(0, 0, 512, 140)
  grad.addColorStop(0, '#0f172a')
  grad.addColorStop(1, '#1e293b')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.strokeStyle = '#38bdf8'
  ctx.lineWidth = 4
  ctx.strokeRect(4, 4, canvas.width - 8, canvas.height - 8)

  ctx.fillStyle = '#38bdf8'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = '900 58px ui-monospace, monospace'
  ctx.fillText('404 AI', canvas.width / 2, canvas.height / 2 - 12)
  ctx.fillStyle = '#e2e8f0'
  ctx.font = '600 18px Inter, system-ui, sans-serif'
  ctx.fillText('VIRTUAL OFFICE · MAKS 15 PEKERJA', canvas.width / 2, canvas.height / 2 + 34)
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

function makeWoodFloorTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 512
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#c89d74'
  ctx.fillRect(0, 0, 512, 512)
  const tones = ['#c2956b', '#cda279', '#b98b60', '#d4aa82']
  const plankH = 64
  const plankW = 128
  for (let y = 0; y < 512; y += plankH) {
    const offset = (y / plankH) % 2 === 0 ? 0 : plankW / 2
    for (let x = -plankW; x < 512 + plankW; x += plankW) {
      ctx.fillStyle = tones[Math.abs((x * 3 + y * 7) / 64) % tones.length | 0]
      ctx.fillRect(x + offset, y, plankW - 2, plankH - 2)
      ctx.strokeStyle = 'rgba(92, 58, 33, 0.25)'
      ctx.lineWidth = 2
      ctx.strokeRect(x + offset, y, plankW, plankH)
    }
  }
  const tex = new THREE.CanvasTexture(canvas)
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(4, 4)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

function makeWhiteboardTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 352
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#f8fafc'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = '#0f172a'
  ctx.font = '700 30px Inter, system-ui, sans-serif'
  ctx.textAlign = 'left'
  ctx.fillText('Report', 28, 48)
  // Bar chart
  const bars = [70, 110, 90, 150, 190]
  const colors = ['#38bdf8', '#34d399', '#fbbf24', '#f472b6', '#818cf8']
  bars.forEach((h, i) => {
    ctx.fillStyle = colors[i]
    ctx.fillRect(40 + i * 58, 300 - h, 38, h)
  })
  // Rising line over the bars
  ctx.strokeStyle = '#ef4444'
  ctx.lineWidth = 5
  ctx.beginPath()
  bars.forEach((h, i) => {
    const x = 59 + i * 58
    const y = 290 - h
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  })
  ctx.stroke()
  // Checklist scribbles on the right
  ctx.strokeStyle = '#64748b'
  ctx.lineWidth = 4
  for (let i = 0; i < 4; i++) {
    const y = 96 + i * 52
    ctx.strokeRect(356, y - 16, 22, 22)
    if (i < 3) {
      ctx.strokeStyle = '#22c55e'
      ctx.beginPath()
      ctx.moveTo(359, y - 5)
      ctx.lineTo(365, y + 2)
      ctx.lineTo(377, y - 14)
      ctx.stroke()
      ctx.strokeStyle = '#64748b'
    }
    ctx.beginPath()
    ctx.moveTo(392, y - 4)
    ctx.lineTo(392 + 62 - i * 9, y - 4)
    ctx.stroke()
  }
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

function makeClockTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 256
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#f8fafc'
  ctx.beginPath()
  ctx.arc(128, 128, 122, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = '#0f172a'
  ctx.lineWidth = 8
  ctx.stroke()
  ctx.fillStyle = '#0f172a'
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6
    ctx.beginPath()
    ctx.arc(128 + Math.sin(a) * 102, 128 - Math.cos(a) * 102, i % 3 === 0 ? 7 : 4, 0, Math.PI * 2)
    ctx.fill()
  }
  // Hands at about 10:10
  ctx.lineCap = 'round'
  ctx.lineWidth = 11
  ctx.beginPath()
  ctx.moveTo(128, 128)
  ctx.lineTo(128 + Math.sin(-1.05) * 62, 128 - Math.cos(-1.05) * 62)
  ctx.stroke()
  ctx.lineWidth = 8
  ctx.beginPath()
  ctx.moveTo(128, 128)
  ctx.lineTo(128 + Math.sin(1.05) * 92, 128 - Math.cos(1.05) * 92)
  ctx.stroke()
  ctx.fillStyle = '#ef4444'
  ctx.beginPath()
  ctx.arc(128, 128, 9, 0, Math.PI * 2)
  ctx.fill()
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

type Phase = 'seated' | 'standup' | 'walk' | 'activity' | 'sitdown'
type Waypoint = { x: number; z: number }

type WorkerRig = {
  slot: DeskSlot
  body: THREE.Group
  hips: THREE.Group
  headGroup: THREE.Group
  leftArm: THREE.Group
  rightArm: THREE.Group
  leftLeg: THREE.Group
  rightLeg: THREE.Group
  screenMat: THREE.MeshStandardMaterial
  halo: THREE.Mesh
  ring: THREE.Mesh
  labelSprite: THREE.Sprite
  lastLabelKey: string
  // Movement state machine
  phase: Phase
  phaseT: number
  heading: number
  hipY: number
  walkPhase: number
  path: Waypoint[]
  activity: ActivityPoint | null
  activityDur: number
  returning: boolean
  nextWalkAt: number
  laneOffset: number
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const smooth = (t: number) => t * t * (3 - 2 * t)

function lerpAngle(a: number, b: number, t: number) {
  let d = (b - a) % (Math.PI * 2)
  if (d > Math.PI) d -= Math.PI * 2
  if (d < -Math.PI) d += Math.PI * 2
  return a + d * t
}

function nearestOf(values: number[], target: number) {
  return values.reduce((best, v) => (Math.abs(v - target) < Math.abs(best - target) ? v : best), values[0])
}

// Simple waypoint path: sideways behind the chairs to a vertical lane,
// along the lane to the target aisle, then across to the activity point.
function buildPath(from: Waypoint, to: Waypoint, laneOffset: number): Waypoint[] {
  const laneX = clamp(nearestOf(LANES_X, from.x) + laneOffset, -9.5, 9.5)
  const aisleZ = clamp(nearestOf(AISLES_Z, to.z) + laneOffset * 0.6, -5.5, 7.5)
  const points: Waypoint[] = [
    { x: laneX, z: from.z },
    { x: laneX, z: aisleZ },
    { x: clamp(to.x, -9.5, 9.5), z: aisleZ },
    { x: clamp(to.x, -9.5, 9.5), z: clamp(to.z, -5.5, 7.5) },
  ]
  const deduped: Waypoint[] = []
  let prev = from
  for (const point of points) {
    if (Math.hypot(point.x - prev.x, point.z - prev.z) > 0.05) {
      deduped.push(point)
      prev = point
    }
  }
  return deduped
}

export default function OfficeMap({
  employees,
  onChoose,
  motion = true,
}: {
  employees: Employee[]
  onChoose: (id: string) => void
  motion?: boolean
}) {
  const hostRef = useRef<HTMLDivElement>(null)
  const [selectedSlot, setSelectedSlot] = useState(0)
  const [hoveredSlot, setHoveredSlot] = useState(0)
  const latestEmployees = useRef(employees)
  const latestMotion = useRef(motion)
  const latestChoose = useRef(onChoose)
  const latestSelectedSlot = useRef(selectedSlot)
  const latestHoveredSlot = useRef(hoveredSlot)

  latestEmployees.current = employees
  latestMotion.current = motion
  latestChoose.current = onChoose
  latestSelectedSlot.current = selectedSlot
  latestHoveredSlot.current = hoveredSlot

  useEffect(() => {
    const host = hostRef.current
    if (!host) return

    const scene = new THREE.Scene()
    scene.background = new THREE.Color(0x0f172a)
    scene.fog = new THREE.FogExp2(0x0f172a, 0.014)

    const width = Math.max(320, host.clientWidth)
    const height = Math.max(260, host.clientHeight)
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100)
    camera.position.set(0, 12.5, 16.8)

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
    renderer.setSize(width, height)
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.1
    host.appendChild(renderer.domElement)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.06
    controls.target.set(0, 0.8, 0.2)
    controls.minDistance = 7
    controls.maxDistance = 28
    controls.maxPolarAngle = Math.PI / 2.15
    controls.minPolarAngle = 0.25

    // Warm Daylight + Indoor Office Lighting
    const hemi = new THREE.HemisphereLight(0xe0f2fe, 0x78553a, 0.95)
    scene.add(hemi)

    const sunLight = new THREE.DirectionalLight(0xfff7ed, 1.55)
    sunLight.position.set(10, 16, 11)
    sunLight.castShadow = true
    sunLight.shadow.mapSize.width = 1024
    sunLight.shadow.mapSize.height = 1024
    sunLight.shadow.camera.near = 2
    sunLight.shadow.camera.far = 42
    const d = 13
    sunLight.shadow.camera.left = -d
    sunLight.shadow.camera.right = d
    sunLight.shadow.camera.top = d
    sunLight.shadow.camera.bottom = -d
    scene.add(sunLight)

    const fillLight = new THREE.PointLight(0x38bdf8, 0.9, 20)
    fillLight.position.set(0, 4.5, -4)
    scene.add(fillLight)

    // Warm Wood Office Floor + Center Rug
    const floorTex = makeWoodFloorTexture()
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(24, 20),
      new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.78, metalness: 0.04 }),
    )
    floor.rotation.x = -Math.PI / 2
    floor.receiveShadow = true
    scene.add(floor)

    const rug = new THREE.Mesh(
      new THREE.PlaneGeometry(16.8, 11.2),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.95 }),
    )
    rug.rotation.x = -Math.PI / 2
    rug.position.set(0, 0.006, 0.3)
    rug.receiveShadow = true
    scene.add(rug)

    // Architectural Walls (Slate & Warm Cream Accent + Panoramic Windows)
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 })
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(22, 4.8, 0.25), wallMat)
    backWall.position.set(0, 2.4, -6.5)
    backWall.receiveShadow = true
    scene.add(backWall)

    const leftWall = new THREE.Mesh(new THREE.BoxGeometry(0.25, 4.8, 18), wallMat)
    leftWall.position.set(-10.8, 2.4, 2.4)
    leftWall.receiveShadow = true
    scene.add(leftWall)

    // Panoramic Glass Windows on Back Wall
    const windowGlassMat = new THREE.MeshStandardMaterial({
      color: 0x0284c7,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.35,
      roughness: 0.15,
      metalness: 0.3,
    })
    for (const wx of [-6.8, 6.8]) {
      const win = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 2.4), windowGlassMat)
      win.position.set(wx, 2.7, -6.36)
      scene.add(win)
    }

    // 404 AI Wall Sign
    const signTex = makeWallSignTexture()
    const signBoard = new THREE.Mesh(
      new THREE.PlaneGeometry(4.6, 1.25),
      new THREE.MeshBasicMaterial({ map: signTex }),
    )
    signBoard.position.set(0, 2.9, -6.36)
    scene.add(signBoard)

    // Wall clock above the sign
    const clockTex = makeClockTexture()
    const wallClock = new THREE.Mesh(
      new THREE.CircleGeometry(0.36, 28),
      new THREE.MeshBasicMaterial({ map: clockTex, transparent: true }),
    )
    wallClock.position.set(0, 4.05, -6.36)
    scene.add(wallClock)

    // Pendant ceiling lights (emissive only, no extra light sources)
    const cableMat = new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.6 })
    const bulbMat = new THREE.MeshStandardMaterial({
      color: 0xfff7ed,
      emissive: 0xffd9a0,
      emissiveIntensity: 1.4,
      roughness: 0.3,
    })
    const cableGeo = new THREE.CylinderGeometry(0.015, 0.015, 1.3, 6)
    const bulbGeo = new THREE.SphereGeometry(0.16, 16, 12)
    for (const lx of [-4, 0, 4]) {
      const cable = new THREE.Mesh(cableGeo, cableMat)
      cable.position.set(lx, 4.15, 0.3)
      scene.add(cable)
      const bulb = new THREE.Mesh(bulbGeo, bulbMat)
      bulb.position.set(lx, 3.45, 0.3)
      scene.add(bulb)
    }

    // Potted Indoor Plants in Office Corners
    const potMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.7 })
    const leafMat = new THREE.MeshStandardMaterial({ color: 0x16a34a, roughness: 0.6 })
    for (const [px, pz] of [
      [-9.2, -5.2],
      [9.2, -5.2],
      [-9.2, 6.8],
      [9.2, 6.8],
    ]) {
      const plant = new THREE.Group()
      plant.position.set(px, 0, pz)
      const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.24, 0.55, 14), potMat)
      pot.position.y = 0.28
      pot.castShadow = true
      plant.add(pot)
      for (let b = 0; b < 4; b++) {
        const bush = new THREE.Mesh(new THREE.DodecahedronGeometry(0.34, 0), leafMat)
        const ang = (b * Math.PI) / 2
        bush.position.set(Math.cos(ang) * 0.16, 0.78 + (b % 2) * 0.18, Math.sin(ang) * 0.16)
        bush.castShadow = true
        plant.add(bush)
      }
      scene.add(plant)
    }

    // Coffee Bar & Lounge Counter on Left Side
    const counter = new THREE.Mesh(
      new THREE.BoxGeometry(1.1, 0.95, 3.2),
      new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.6 }),
    )
    counter.position.set(-9.4, 0.48, 0.5)
    counter.castShadow = true
    counter.receiveShadow = true
    scene.add(counter)
    const coffeeMachine = new THREE.Mesh(
      new THREE.BoxGeometry(0.45, 0.5, 0.45),
      new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.7, roughness: 0.3 }),
    )
    coffeeMachine.position.set(-9.4, 1.2, 0.1)
    coffeeMachine.castShadow = true
    scene.add(coffeeMachine)
    const mugMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 })
    for (const mz of [0.85, 1.25]) {
      const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.045, 0.1, 10), mugMat)
      mug.position.set(-9.15, 1.01, mz)
      scene.add(mug)
    }

    // Whiteboard easel on the right side (chart + checklist)
    const whiteboardTex = makeWhiteboardTexture()
    const boardGroup = new THREE.Group()
    boardGroup.position.set(8.6, 0, -2.5)
    boardGroup.rotation.y = -Math.PI / 2 // board face looks toward -x (into the room)
    const boardFrame = new THREE.Mesh(
      new THREE.BoxGeometry(2.0, 1.42, 0.05),
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.5, roughness: 0.4 }),
    )
    boardFrame.position.y = 1.42
    boardFrame.castShadow = true
    boardGroup.add(boardFrame)
    const boardFace = new THREE.Mesh(
      new THREE.PlaneGeometry(1.9, 1.32),
      new THREE.MeshBasicMaterial({ map: whiteboardTex }),
    )
    boardFace.position.set(0, 1.42, 0.031)
    boardGroup.add(boardFace)
    const easelLegGeo = new THREE.BoxGeometry(0.05, 1.5, 0.05)
    for (const ex of [-0.85, 0.85]) {
      const leg = new THREE.Mesh(easelLegGeo, cableMat)
      leg.position.set(ex, 0.72, -0.12)
      leg.rotation.x = 0.14
      boardGroup.add(leg)
    }
    scene.add(boardGroup)

    // Bookshelf against the left wall (front area)
    const shelfGroup = new THREE.Group()
    shelfGroup.position.set(-10.25, 0, 5.2)
    const shelfWoodMat = new THREE.MeshStandardMaterial({ color: 0x92400e, roughness: 0.65 })
    const shelfFrame = new THREE.Mesh(new THREE.BoxGeometry(0.36, 2.0, 1.7), shelfWoodMat)
    shelfFrame.position.y = 1.0
    shelfFrame.castShadow = true
    shelfGroup.add(shelfFrame)
    const bookGeo = new THREE.BoxGeometry(0.2, 0.34, 0.055)
    const bookColors = [0xef4444, 0x3b82f6, 0x22c55e, 0xf59e0b, 0xa855f7, 0xec4899, 0x14b8a6, 0xf97316]
    const bookMats = bookColors.map(color => new THREE.MeshStandardMaterial({ color, roughness: 0.7 }))
    for (let shelf = 0; shelf < 3; shelf++) {
      const shelfY = 0.42 + shelf * 0.55
      const plank = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.04, 1.66), shelfWoodMat)
      plank.position.set(0.04, shelfY, 0)
      shelfGroup.add(plank)
      let bz = -0.72
      let bi = shelf * 3
      while (bz < 0.68) {
        const book = new THREE.Mesh(bookGeo, bookMats[bi % bookMats.length])
        book.position.set(0.1, shelfY + 0.19, bz)
        book.scale.y = 0.85 + ((bi * 37) % 10) / 40
        shelfGroup.add(book)
        bz += 0.075 + ((bi * 13) % 4) * 0.012
        bi++
      }
    }
    scene.add(shelfGroup)

    // Server rack against the left wall (back area) with blinking lights
    const rackGroup = new THREE.Group()
    rackGroup.position.set(-10.25, 0, -3.4)
    const rackBody = new THREE.Mesh(
      new THREE.BoxGeometry(0.5, 1.9, 1.0),
      new THREE.MeshStandardMaterial({ color: 0x111827, metalness: 0.4, roughness: 0.5 }),
    )
    rackBody.position.y = 0.95
    rackBody.castShadow = true
    rackGroup.add(rackBody)
    const rackLightMat = new THREE.MeshStandardMaterial({
      color: 0x052e16,
      emissive: 0x22c55e,
      emissiveIntensity: 1.2,
      roughness: 0.4,
    })
    const rackLightGeo = new THREE.BoxGeometry(0.02, 0.035, 0.035)
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 4; col++) {
        if ((row * 4 + col) % 3 === 0) continue
        const light = new THREE.Mesh(rackLightGeo, rackLightMat)
        light.position.set(0.26, 0.32 + row * 0.2, -0.36 + col * 0.24)
        rackGroup.add(light)
      }
    }
    scene.add(rackGroup)

    // Sofa lounge in the front-right corner
    const sofaGroup = new THREE.Group()
    sofaGroup.position.set(7.8, 0, 6.45)
    const sofaMat = new THREE.MeshStandardMaterial({ color: 0x0f766e, roughness: 0.85 })
    const cushionMat = new THREE.MeshStandardMaterial({ color: 0x14b8a6, roughness: 0.9 })
    const sofaBase = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.42, 0.9), sofaMat)
    sofaBase.position.y = 0.32
    sofaBase.castShadow = true
    sofaBase.receiveShadow = true
    sofaGroup.add(sofaBase)
    const sofaBack = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.62, 0.22), sofaMat)
    sofaBack.position.set(0, 0.78, 0.36)
    sofaBack.castShadow = true
    sofaGroup.add(sofaBack)
    for (const ax of [-1.02, 1.02]) {
      const armrest = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.34, 0.9), sofaMat)
      armrest.position.set(ax, 0.66, 0)
      armrest.castShadow = true
      sofaGroup.add(armrest)
    }
    for (const cx of [-0.52, 0.52]) {
      const cushion = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.14, 0.78), cushionMat)
      cushion.position.set(cx, 0.58, -0.02)
      sofaGroup.add(cushion)
    }
    scene.add(sofaGroup)
    const sideTable = new THREE.Mesh(
      new THREE.BoxGeometry(0.7, 0.4, 0.5),
      new THREE.MeshStandardMaterial({ color: 0xd6a87c, roughness: 0.65 }),
    )
    sideTable.position.set(6.35, 0.2, 5.6)
    sideTable.castShadow = true
    scene.add(sideTable)

    // Shared Workstation Geometries
    const deskTopGeo = new THREE.BoxGeometry(2.1, 0.08, 1.05)
    const legGeo = new THREE.BoxGeometry(0.06, 0.74, 0.06)
    const monitorStandGeo = new THREE.BoxGeometry(0.12, 0.22, 0.08)
    const monitorFrameGeo = new THREE.BoxGeometry(1.15, 0.54, 0.04)
    const screenGeo = new THREE.PlaneGeometry(1.06, 0.46)
    const chairSeatGeo = new THREE.BoxGeometry(0.56, 0.08, 0.54)
    const chairBackGeo = new THREE.BoxGeometry(0.54, 0.56, 0.07)
    const torsoGeo = new THREE.CylinderGeometry(0.19, 0.23, 0.54, 16)
    const headGeo = new THREE.SphereGeometry(0.18, 20, 20)
    const hairGeo = new THREE.SphereGeometry(0.19, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.55)
    const eyeGeo = new THREE.SphereGeometry(0.022, 8, 8)
    const armGeo = new THREE.CylinderGeometry(0.055, 0.05, 0.36, 10)
    const workerLegGeo = new THREE.CylinderGeometry(0.07, 0.06, 0.62, 10)
    const shoeGeo = new THREE.BoxGeometry(0.11, 0.06, 0.24)
    const haloGeo = new THREE.TorusGeometry(0.24, 0.024, 8, 28)
    const ringGeo = new THREE.RingGeometry(1.22, 1.32, 36)

    const deskWoodMat = new THREE.MeshStandardMaterial({ color: 0xd6a87c, roughness: 0.65 })
    const metalMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.4, metalness: 0.6 })
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x111827 })
    const shoeMat = new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.6 })

    const rigs: WorkerRig[] = []
    const interactiveMeshes: THREE.Object3D[] = []

    DESK_SLOTS.forEach((slot, index) => {
      const group = new THREE.Group()
      group.position.set(slot.x, 0, slot.z)

      // Oak Wood Desk
      const desk = new THREE.Mesh(deskTopGeo, deskWoodMat)
      desk.position.set(0, 0.76, 0)
      desk.castShadow = true
      desk.receiveShadow = true
      desk.userData.slot = slot.slot
      group.add(desk)
      interactiveMeshes.push(desk)

      for (const [lx, lz] of [
        [-0.95, -0.44],
        [0.95, -0.44],
        [-0.95, 0.44],
        [0.95, 0.44],
      ]) {
        const leg = new THREE.Mesh(legGeo, metalMat)
        leg.position.set(lx, 0.37, lz)
        leg.castShadow = true
        group.add(leg)
      }

      // Monitor + Glowing Screen
      const stand = new THREE.Mesh(monitorStandGeo, metalMat)
      stand.position.set(0, 0.9, -0.26)
      group.add(stand)

      const frame = new THREE.Mesh(monitorFrameGeo, metalMat)
      frame.position.set(0, 1.18, -0.24)
      frame.castShadow = true
      group.add(frame)

      const screenMat = new THREE.MeshStandardMaterial({
        color: 0x0f172a,
        emissive: 0x38bdf8,
        emissiveIntensity: 0.25,
        roughness: 0.2,
      })
      const screen = new THREE.Mesh(screenGeo, screenMat)
      screen.position.set(0, 1.18, -0.215)
      group.add(screen)

      // Ergonomic Chair
      const chairMat = new THREE.MeshStandardMaterial({ color: slot.chair, roughness: 0.75 })
      const seat = new THREE.Mesh(chairSeatGeo, chairMat)
      seat.position.set(0, 0.46, 0.62)
      seat.castShadow = true
      group.add(seat)

      const back = new THREE.Mesh(chairBackGeo, chairMat)
      back.position.set(0, 0.74, 0.87)
      back.castShadow = true
      group.add(back)

      // Selection / Hover Floor Ring (stays at the desk slot)
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0,
      })
      const ring = new THREE.Mesh(ringGeo, ringMat)
      ring.rotation.x = -Math.PI / 2
      ring.position.set(0, 0.015, 0.15)
      group.add(ring)
      scene.add(group)

      // Worker body: separate from the desk so it can stand up and walk.
      // Origin on the floor, local forward is -z.
      const body = new THREE.Group()
      body.position.set(slot.x, 0, slot.z + 0.56)
      body.visible = false
      scene.add(body)

      const torsoMat = new THREE.MeshStandardMaterial({ color: slot.shirt, roughness: 0.55 })
      const skinMat = new THREE.MeshStandardMaterial({ color: slot.skin, roughness: 0.6 })
      const pantsMat = new THREE.MeshStandardMaterial({ color: slot.pants, roughness: 0.8 })

      const hips = new THREE.Group()
      hips.position.y = HIP_SEATED
      body.add(hips)

      const torso = new THREE.Mesh(torsoGeo, torsoMat)
      torso.position.y = 0.27
      torso.castShadow = true
      torso.userData.slot = slot.slot
      hips.add(torso)
      interactiveMeshes.push(torso)

      const headGroup = new THREE.Group()
      headGroup.position.y = 0.7
      hips.add(headGroup)
      const head = new THREE.Mesh(headGeo, skinMat)
      head.castShadow = true
      head.userData.slot = slot.slot
      headGroup.add(head)
      interactiveMeshes.push(head)
      const hair = new THREE.Mesh(hairGeo, new THREE.MeshStandardMaterial({ color: slot.hair, roughness: 0.7 }))
      hair.position.y = 0.02
      headGroup.add(hair)
      // Simple eyes so the facing direction reads clearly
      for (const ex of [-0.065, 0.065]) {
        const eye = new THREE.Mesh(eyeGeo, eyeMat)
        eye.position.set(ex, 0.02, -0.165)
        headGroup.add(eye)
      }

      // Arms pivot at the shoulder; mesh hangs down from the pivot.
      const makeArm = (side: number) => {
        const pivot = new THREE.Group()
        pivot.position.set(0.23 * side, 0.46, -0.04)
        const arm = new THREE.Mesh(armGeo, torsoMat)
        arm.position.y = -0.18
        arm.castShadow = true
        arm.userData.slot = slot.slot
        pivot.add(arm)
        const hand = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), skinMat)
        hand.position.y = -0.37
        pivot.add(hand)
        hips.add(pivot)
        interactiveMeshes.push(arm)
        return pivot
      }
      const leftArm = makeArm(-1)
      const rightArm = makeArm(1)
      leftArm.rotation.x = ARM_LAP
      rightArm.rotation.x = ARM_LAP

      // Legs pivot at the hip; mesh + shoe hang down from the pivot.
      const makeLeg = (side: number) => {
        const pivot = new THREE.Group()
        pivot.position.set(0.11 * side, HIP_SEATED, 0)
        const leg = new THREE.Mesh(workerLegGeo, pantsMat)
        leg.position.y = -0.31
        leg.castShadow = true
        leg.userData.slot = slot.slot
        pivot.add(leg)
        const shoe = new THREE.Mesh(shoeGeo, shoeMat)
        shoe.position.set(0, -0.62, -0.05)
        pivot.add(shoe)
        pivot.rotation.x = LEG_SEATED
        body.add(pivot)
        interactiveMeshes.push(leg)
        return pivot
      }
      const leftLeg = makeLeg(-1)
      const rightLeg = makeLeg(1)

      // Status Halo (follows the body)
      const haloMat = new THREE.MeshBasicMaterial({ color: 0x22c55e, transparent: true, opacity: 0.85 })
      const halo = new THREE.Mesh(haloGeo, haloMat)
      halo.rotation.x = Math.PI / 2
      halo.position.y = HIP_SEATED + 1.04
      body.add(halo)

      // Floating Nameplate (follows the body)
      const labelTex = makeTextTexture(`Meja ${slot.slot}`, 'ONLINE', 'idle', false)
      const labelMat = new THREE.SpriteMaterial({ map: labelTex, transparent: true, depthTest: false })
      const labelSprite = new THREE.Sprite(labelMat)
      labelSprite.position.y = HIP_SEATED + 1.42
      labelSprite.scale.set(1.95, 0.58, 1)
      body.add(labelSprite)

      rigs.push({
        slot,
        body,
        hips,
        headGroup,
        leftArm,
        rightArm,
        leftLeg,
        rightLeg,
        screenMat,
        halo,
        ring,
        labelSprite,
        lastLabelKey: '',
        phase: 'seated',
        phaseT: 0,
        heading: 0,
        hipY: HIP_SEATED,
        walkPhase: 0,
        path: [],
        activity: null,
        activityDur: 0,
        returning: false,
        // Stagger the first stroll so workers don't all stand up at once.
        nextWalkAt: 7 + index * 3.5 + Math.random() * 9,
        laneOffset: ((index % 3) - 1) * 0.18,
      })
    })

    // Raycasting for Click + Hover
    const raycaster = new THREE.Raycaster()
    const pointer = new THREE.Vector2()
    let downPos = { x: 0, y: 0 }

    const hitSlot = (event: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect()
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1
      raycaster.setFromCamera(pointer, camera)
      const hits = raycaster.intersectObjects(interactiveMeshes, false)
      return hits[0]?.object.userData.slot as number | undefined
    }

    const onPointerMove = (event: PointerEvent) => {
      const slot = hitSlot(event) ?? 0
      const occupied = latestEmployees.current.some(e => e.desk_slot === slot)
      if (slot !== latestHoveredSlot.current) {
        setHoveredSlot(slot)
        renderer.domElement.style.cursor = occupied ? 'pointer' : 'grab'
      }
    }

    const onPointerDown = (event: PointerEvent) => {
      downPos = { x: event.clientX, y: event.clientY }
    }

    const onPointerUp = (event: PointerEvent) => {
      const moved = Math.hypot(event.clientX - downPos.x, event.clientY - downPos.y)
      if (moved > 6) return
      const slot = hitSlot(event)
      if (!slot) return
      const emp = latestEmployees.current.find(e => e.desk_slot === slot)
      if (!emp) return
      setSelectedSlot(slot)
      latestChoose.current(emp.id)
    }

    renderer.domElement.addEventListener('pointermove', onPointerMove)
    renderer.domElement.addEventListener('pointerdown', onPointerDown)
    renderer.domElement.addEventListener('pointerup', onPointerUp)

    const resizeObserver = new ResizeObserver(() => {
      if (!host) return
      const w = Math.max(320, host.clientWidth)
      const h = Math.max(260, host.clientHeight)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      renderer.setSize(w, h)
    })
    resizeObserver.observe(host)

    const seatPoint = (rig: WorkerRig): Waypoint => ({ x: rig.slot.x, z: rig.slot.z + 0.56 })
    const standPoint = (rig: WorkerRig): Waypoint => ({ x: rig.slot.x, z: rig.slot.z + 1.15 })

    const pickActivity = (rig: WorkerRig): ActivityPoint => {
      const occupied = latestEmployees.current
        .map(e => e.desk_slot)
        .filter((slot): slot is number => slot !== null && slot !== rig.slot.slot)
      const options = occupied.length > 0 ? ACTIVITY_CHOICES : ACTIVITY_CHOICES.filter(c => c !== 'visit')
      const choice = options[(rig.slot.slot + Math.floor(Math.random() * options.length)) % options.length]
      if (choice === 'visit') {
        const targetSlot = occupied[Math.floor(Math.random() * occupied.length)]
        const target = DESK_SLOTS.find(slot => slot.slot === targetSlot) ?? rig.slot
        const x = target.x + 0.95
        const z = target.z + 1.0
        return { x, z, heading: headingFor(target.x - x, target.z + 0.56 - z), gesture: 'talk' }
      }
      return ACTIVITY_POINTS[choice] ?? ACTIVITY_POINTS.coffee
    }

    const startReturn = (rig: WorkerRig) => {
      rig.returning = true
      rig.activity = null
      rig.path = buildPath(
        { x: rig.body.position.x, z: rig.body.position.z },
        standPoint(rig),
        rig.laneOffset,
      )
      rig.phase = 'walk'
      rig.phaseT = 0
    }

    const snapToSeat = (rig: WorkerRig, t: number) => {
      const seat = seatPoint(rig)
      rig.body.position.set(seat.x, 0, seat.z)
      rig.heading = 0
      rig.body.rotation.y = 0
      rig.hipY = HIP_SEATED
      rig.phase = 'seated'
      rig.phaseT = 0
      rig.path = []
      rig.activity = null
      rig.returning = false
      rig.nextWalkAt = t + 14 + Math.random() * 18
    }

    let frameId = 0
    const clock = new THREE.Clock()
    let lastT = 0

    const animate = () => {
      frameId = requestAnimationFrame(animate)
      const t = clock.getElapsedTime()
      const dt = Math.min(0.05, Math.max(0, t - lastT))
      lastT = t
      controls.update()
      const motion = latestMotion.current

      // Server rack lights blink gently (one shared material)
      rackLightMat.emissiveIntensity = motion ? 1.0 + Math.sin(t * 3.2) * 0.45 : 1.1

      const occupiedSlots = new Set(
        latestEmployees.current.map(e => e.desk_slot).filter((slot): slot is number => slot !== null),
      )
      const walkingCount = rigs.filter(rig => occupiedSlots.has(rig.slot.slot) && rig.phase !== 'seated').length

      for (let i = 0; i < rigs.length; i++) {
        const rig = rigs[i]
        const emp = latestEmployees.current.find(e => e.desk_slot === rig.slot.slot)
        if (!emp) {
          // Slot kosong: hanya meja + interior, tanpa pekerja.
          rig.body.visible = false
          ;(rig.ring.material as THREE.MeshBasicMaterial).opacity = 0
          rig.screenMat.emissiveIntensity = 0.08
          if (rig.phase !== 'seated') snapToSeat(rig, t)
          continue
        }
        rig.body.visible = true
        const status = emp.status ?? 'idle'
        const statusText = emp.agent_status ?? STATUS_LABELS[status] ?? 'ONLINE'
        const isSelected = latestSelectedSlot.current === rig.slot.slot
        const isHovered = latestHoveredSlot.current === rig.slot.slot
        const isBusy = BUSY_STATUSES.includes(status)

        const labelKey = `${emp.id}:${emp.name}:${statusText}:${status}:${isSelected ? 1 : 0}`
        if (labelKey !== rig.lastLabelKey) {
          rig.lastLabelKey = labelKey
          const nextTex = makeTextTexture(emp.name, statusText, status, isSelected)
          const mat = rig.labelSprite.material as THREE.SpriteMaterial
          mat.map?.dispose()
          mat.map = nextTex
          mat.needsUpdate = true
        }

        const ringMat = rig.ring.material as THREE.MeshBasicMaterial
        ringMat.opacity = isSelected ? 0.95 : isHovered ? 0.45 : 0
        ringMat.color.setHex(isSelected ? 0x38bdf8 : 0xffffff)

        const haloMat = rig.halo.material as THREE.MeshBasicMaterial
        haloMat.color.set(STATUS_HEX[status] ?? '#22c55e')
        haloMat.opacity = isBusy ? 0.95 : 0.72

        if (isBusy) {
          rig.screenMat.emissive.setHex(status === 'rendering' ? 0x22d3ee : 0x60a5fa)
          rig.screenMat.emissiveIntensity = motion ? 0.45 + Math.sin(t * 5 + i) * 0.15 : 0.45
        } else {
          rig.screenMat.emissive.setHex(0x38bdf8)
          rig.screenMat.emissiveIntensity = 0.2
        }

        if (!motion) {
          // Reduced motion: everyone sits still at their desk, as before.
          if (rig.phase !== 'seated') snapToSeat(rig, t)
          rig.leftArm.rotation.set(isBusy ? ARM_TYPING : ARM_LAP, 0, 0.06)
          rig.rightArm.rotation.set(isBusy ? ARM_TYPING : ARM_LAP, 0, -0.06)
          rig.leftLeg.rotation.x = LEG_SEATED
          rig.rightLeg.rotation.x = LEG_SEATED
          rig.headGroup.rotation.set(0, 0, 0)
          rig.hips.position.y = HIP_SEATED
          rig.halo.position.y = HIP_SEATED + 1.04
          rig.labelSprite.position.y = HIP_SEATED + 1.42
          continue
        }

        rig.phaseT += dt

        // Busy workers head back to their desk; idle workers may stroll.
        if (isBusy && (rig.phase === 'walk' || rig.phase === 'activity') && !rig.returning) {
          startReturn(rig)
        }
        if (isBusy && rig.phase === 'standup') {
          rig.phase = 'sitdown'
          rig.phaseT = 0
        }
        if (
          status === 'idle' &&
          rig.phase === 'seated' &&
          t >= rig.nextWalkAt &&
          walkingCount < MAX_WALKING
        ) {
          rig.activity = pickActivity(rig)
          rig.activityDur = 4.5 + Math.random() * 3
          rig.returning = false
          rig.phase = 'standup'
          rig.phaseT = 0
        }

        const seat = seatPoint(rig)
        const stand = standPoint(rig)
        let bob = 0

        switch (rig.phase) {
          case 'seated': {
            rig.body.position.x = seat.x
            rig.body.position.z = seat.z
            rig.heading = lerpAngle(rig.heading, 0, Math.min(1, dt * 6))
            rig.hipY = lerp(rig.hipY, HIP_SEATED, Math.min(1, dt * 8))
            rig.leftLeg.rotation.x = lerp(rig.leftLeg.rotation.x, LEG_SEATED, Math.min(1, dt * 8))
            rig.rightLeg.rotation.x = lerp(rig.rightLeg.rotation.x, LEG_SEATED, Math.min(1, dt * 8))
            if (isBusy) {
              rig.leftArm.rotation.x = ARM_TYPING + Math.sin(t * 14 + i) * 0.16
              rig.rightArm.rotation.x = ARM_TYPING + Math.cos(t * 14 + i) * 0.16
              rig.headGroup.rotation.y = Math.sin(t * 0.9 + i * 1.3) * 0.12
              rig.headGroup.rotation.x = 0.06
            } else {
              rig.leftArm.rotation.x = ARM_LAP + Math.sin(t * 1.5 + i) * 0.04
              rig.rightArm.rotation.x = ARM_LAP + Math.cos(t * 1.5 + i) * 0.04
              rig.headGroup.rotation.y = Math.sin(t * 0.9 + i * 1.3) * 0.22
              rig.headGroup.rotation.x = Math.sin(t * 0.7 + i) * 0.05
            }
            rig.leftArm.rotation.z = 0.06
            rig.rightArm.rotation.z = -0.06
            rig.headGroup.rotation.z = 0
            rig.hips.position.y = rig.hipY + Math.sin(t * (isBusy ? 3.2 : 1.6) + i * 0.8) * 0.008
            break
          }
          case 'standup':
          case 'sitdown': {
            const dur = 0.75
            const raw = clamp(rig.phaseT / dur, 0, 1)
            const k = smooth(rig.phase === 'standup' ? raw : 1 - raw)
            rig.body.position.x = lerp(seat.x, stand.x, k)
            rig.body.position.z = lerp(seat.z, stand.z, k)
            rig.hipY = lerp(HIP_SEATED, HIP_STANDING, k)
            rig.leftLeg.rotation.x = lerp(LEG_SEATED, 0, k)
            rig.rightLeg.rotation.x = lerp(LEG_SEATED, 0, k)
            rig.leftArm.rotation.x = lerp(ARM_LAP, ARM_RELAXED, k)
            rig.rightArm.rotation.x = lerp(ARM_LAP, ARM_RELAXED, k)
            rig.headGroup.rotation.set(0, 0, 0)
            rig.hips.position.y = rig.hipY
            if (raw >= 1) {
              if (rig.phase === 'standup') {
                const target = rig.activity ?? ACTIVITY_POINTS.coffee
                rig.path = buildPath(stand, target, rig.laneOffset)
                rig.phase = 'walk'
              } else {
                rig.phase = 'seated'
                rig.nextWalkAt = t + 16 + Math.random() * 26
              }
              rig.phaseT = 0
            }
            break
          }
          case 'walk': {
            rig.hipY = lerp(rig.hipY, HIP_STANDING, Math.min(1, dt * 8))
            const next = rig.path[0]
            if (!next) {
              if (rig.returning) {
                rig.returning = false
                rig.phase = 'sitdown'
              } else {
                rig.phase = 'activity'
              }
              rig.phaseT = 0
              break
            }
            const dx = next.x - rig.body.position.x
            const dz = next.z - rig.body.position.z
            const dist = Math.hypot(dx, dz)
            const step = WALK_SPEED * dt
            if (dist <= Math.max(step, 0.02)) {
              rig.body.position.x = next.x
              rig.body.position.z = next.z
              rig.path.shift()
              rig.walkPhase += dist * 2.7
            } else {
              rig.body.position.x += (dx / dist) * step
              rig.body.position.z += (dz / dist) * step
              rig.walkPhase += step * 2.7
              rig.heading = lerpAngle(rig.heading, headingFor(dx, dz), Math.min(1, dt * 7))
            }
            const swing = Math.sin(rig.walkPhase)
            rig.leftLeg.rotation.x = swing * 0.55
            rig.rightLeg.rotation.x = -swing * 0.55
            rig.leftArm.rotation.x = ARM_RELAXED - swing * 0.4
            rig.rightArm.rotation.x = ARM_RELAXED + swing * 0.4
            rig.leftArm.rotation.z = 0.08
            rig.rightArm.rotation.z = -0.08
            rig.headGroup.rotation.set(0, Math.sin(t * 0.8 + i) * 0.08, 0)
            bob = Math.abs(Math.cos(rig.walkPhase)) * 0.03
            rig.hips.position.y = rig.hipY
            break
          }
          case 'activity': {
            const act = rig.activity ?? ACTIVITY_POINTS.coffee
            rig.heading = lerpAngle(rig.heading, act.heading, Math.min(1, dt * 5))
            rig.hipY = lerp(rig.hipY, HIP_STANDING, Math.min(1, dt * 8))
            rig.leftLeg.rotation.x = lerp(rig.leftLeg.rotation.x, 0.04, Math.min(1, dt * 6))
            rig.rightLeg.rotation.x = lerp(rig.rightLeg.rotation.x, -0.04, Math.min(1, dt * 6))
            rig.hips.position.y = rig.hipY + Math.sin(t * 1.8 + i) * 0.006
            const gt = t + i * 1.7
            switch (act.gesture) {
              case 'drink':
                rig.rightArm.rotation.x = 2.15 + Math.sin(gt * 1.3) * 0.28
                rig.rightArm.rotation.z = -0.1
                rig.leftArm.rotation.x = ARM_RELAXED + Math.sin(gt * 1.1) * 0.05
                rig.leftArm.rotation.z = 0.08
                rig.headGroup.rotation.x = 0.1 + Math.sin(gt * 1.3) * 0.08
                rig.headGroup.rotation.y = Math.sin(gt * 0.6) * 0.15
                rig.headGroup.rotation.z = 0
                break
              case 'look':
                rig.leftArm.rotation.x = ARM_RELAXED + Math.sin(gt * 0.9) * 0.04
                rig.rightArm.rotation.x = ARM_RELAXED + Math.cos(gt * 0.9) * 0.04
                rig.leftArm.rotation.z = 0.08
                rig.rightArm.rotation.z = -0.08
                rig.headGroup.rotation.x = 0.2
                rig.headGroup.rotation.y = Math.sin(gt * 0.45) * 0.3
                rig.headGroup.rotation.z = 0
                break
              case 'point':
                rig.rightArm.rotation.x = 1.45 + Math.sin(gt * 2.2) * 0.1
                rig.rightArm.rotation.z = -0.15 + Math.cos(gt * 2.2) * 0.12
                rig.leftArm.rotation.x = ARM_LAP
                rig.leftArm.rotation.z = 0.1
                rig.headGroup.rotation.x = Math.sin(gt * 2.2) * 0.06
                rig.headGroup.rotation.y = Math.sin(gt * 0.8) * 0.12
                rig.headGroup.rotation.z = 0
                break
              case 'read':
                rig.leftArm.rotation.x = 1.0 + Math.sin(gt * 0.8) * 0.04
                rig.rightArm.rotation.x = 1.0 + Math.cos(gt * 0.8) * 0.04
                rig.leftArm.rotation.z = 0.22
                rig.rightArm.rotation.z = -0.22
                rig.headGroup.rotation.x = -0.35
                rig.headGroup.rotation.y = Math.sin(gt * 0.5) * 0.1
                rig.headGroup.rotation.z = 0
                break
              case 'stretch':
                rig.leftArm.rotation.x = 2.85 + Math.sin(gt * 1.1) * 0.12
                rig.rightArm.rotation.x = 2.85 + Math.cos(gt * 1.1) * 0.12
                rig.leftArm.rotation.z = 0.32
                rig.rightArm.rotation.z = -0.32
                rig.headGroup.rotation.x = 0.16
                rig.headGroup.rotation.y = 0
                rig.headGroup.rotation.z = Math.sin(gt * 1.1) * 0.08
                break
              case 'talk':
                rig.leftArm.rotation.x = 0.75 + Math.sin(gt * 3.4) * 0.32
                rig.rightArm.rotation.x = 0.75 + Math.cos(gt * 3.4) * 0.32
                rig.leftArm.rotation.z = 0.18
                rig.rightArm.rotation.z = -0.18
                rig.headGroup.rotation.x = Math.sin(gt * 3.4) * 0.07
                rig.headGroup.rotation.y = Math.sin(gt * 0.9) * 0.1
                rig.headGroup.rotation.z = 0
                break
              case 'check':
                rig.rightArm.rotation.x = 1.1 + Math.sin(gt * 1.8) * 0.14
                rig.rightArm.rotation.z = -0.08
                rig.leftArm.rotation.x = ARM_LAP
                rig.leftArm.rotation.z = 0.1
                rig.headGroup.rotation.x = -0.08 + Math.sin(gt * 1.8) * 0.05
                rig.headGroup.rotation.y = Math.sin(gt * 0.7) * 0.14
                rig.headGroup.rotation.z = 0.13
                break
            }
            if (rig.phaseT >= rig.activityDur) startReturn(rig)
            break
          }
        }

        rig.body.position.y = bob
        rig.body.rotation.y = rig.heading
        rig.leftLeg.position.y = rig.hipY
        rig.rightLeg.position.y = rig.hipY
        rig.halo.position.y = rig.hipY + 1.04 + Math.sin(t * 2.2 + i) * (isBusy ? 0.045 : 0.018)
        rig.halo.rotation.z = t * (isBusy ? 2.0 : 0.5)
        rig.labelSprite.position.y = rig.hipY + 1.42
      }

      renderer.render(scene, camera)
    }
    animate()

    return () => {
      cancelAnimationFrame(frameId)
      resizeObserver.disconnect()
      renderer.domElement.removeEventListener('pointermove', onPointerMove)
      renderer.domElement.removeEventListener('pointerdown', onPointerDown)
      renderer.domElement.removeEventListener('pointerup', onPointerUp)
      controls.dispose()
      signTex.dispose()
      floorTex.dispose()
      whiteboardTex.dispose()
      clockTex.dispose()
      for (const rig of rigs) {
        const mat = rig.labelSprite.material as THREE.SpriteMaterial
        mat.map?.dispose()
        mat.dispose()
      }
      renderer.dispose()
      if (renderer.domElement.parentNode === host) {
        host.removeChild(renderer.domElement)
      }
    }
  }, [])

  return (
    <div
      ref={hostRef}
      className="office-map office-map-3d"
      role="img"
      aria-label="Virtual Office 3D 404 AI — Klik pekerja untuk berinteraksi atau seret untuk memutar kamera"
    />
  )
}
