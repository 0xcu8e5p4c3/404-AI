import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { Employee } from './api'

type DeskSlot = {
  slug: string
  x: number
  z: number
  shirt: number
  skin: number
  hair: number
  chair: number
}

// 12 Workers arranged in a bright, colorful modern 4x3 office
const DESK_SLOTS: DeskSlot[] = [
  { slug: 'muse', x: -5.2, z: -3.6, shirt: 0x2563eb, skin: 0xf1c27d, hair: 0x1e1b2e, chair: 0x1e293b },
  { slug: 'arya', x: -1.75, z: -3.6, shirt: 0x10b981, skin: 0xe0ac69, hair: 0x3b2314, chair: 0x1e293b },
  { slug: 'danu', x: 1.75, z: -3.6, shirt: 0xf59e0b, skin: 0xc68642, hair: 0x1c1917, chair: 0x1e293b },
  { slug: 'baskara', x: 5.2, z: -3.6, shirt: 0xef4444, skin: 0xf1c27d, hair: 0x292524, chair: 0x1e293b },

  { slug: 'rangga', x: -5.2, z: 0.3, shirt: 0x8b5cf6, skin: 0xffdbac, hair: 0x451a03, chair: 0x334155 },
  { slug: 'kael', x: -1.75, z: 0.3, shirt: 0xec4899, skin: 0xe0ac69, hair: 0x18181b, chair: 0x334155 },
  { slug: 'nara', x: 1.75, z: 0.3, shirt: 0x06b6d4, skin: 0xf1c27d, hair: 0x3f2e26, chair: 0x334155 },
  { slug: 'bayu', x: 5.2, z: 0.3, shirt: 0x14b8a6, skin: 0xc68642, hair: 0x171717, chair: 0x334155 },

  { slug: 'tantra', x: -5.2, z: 4.2, shirt: 0x6366f1, skin: 0xe0ac69, hair: 0x27272a, chair: 0x1e293b },
  { slug: 'gading', x: -1.75, z: 4.2, shirt: 0xf97316, skin: 0xf1c27d, hair: 0x43302b, chair: 0x1e293b },
  { slug: 'darma', x: 1.75, z: 4.2, shirt: 0x22c55e, skin: 0xc68642, hair: 0x1c1917, chair: 0x1e293b },
  { slug: 'surya', x: 5.2, z: 4.2, shirt: 0x0ea5e9, skin: 0xffdbac, hair: 0x292524, chair: 0x1e293b },
]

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
  ctx.fillText('VIRTUAL OFFICE · 12 AI AGENTS', canvas.width / 2, canvas.height / 2 + 34)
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

type WorkerRig = {
  slug: string
  group: THREE.Group
  head: THREE.Mesh
  torso: THREE.Mesh
  leftArm: THREE.Mesh
  rightArm: THREE.Mesh
  screenMat: THREE.MeshStandardMaterial
  halo: THREE.Mesh
  ring: THREE.Mesh
  labelSprite: THREE.Sprite
  lastLabelKey: string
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
  const [selectedSlug, setSelectedSlug] = useState('')
  const [hoveredSlug, setHoveredSlug] = useState('')
  const latestEmployees = useRef(employees)
  const latestMotion = useRef(motion)
  const latestChoose = useRef(onChoose)
  const latestSelectedSlug = useRef(selectedSlug)
  const latestHoveredSlug = useRef(hoveredSlug)

  latestEmployees.current = employees
  latestMotion.current = motion
  latestChoose.current = onChoose
  latestSelectedSlug.current = selectedSlug
  latestHoveredSlug.current = hoveredSlug

  useEffect(() => {
    const host = hostRef.current
    if (!host) return

    const scene = new THREE.Scene()
    scene.background = new THREE.Color(0x0f172a)
    scene.fog = new THREE.FogExp2(0x0f172a, 0.014)

    const width = Math.max(320, host.clientWidth)
    const height = Math.max(260, host.clientHeight)
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100)
    camera.position.set(0, 11.5, 15.2)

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
    controls.maxDistance = 25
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
      new THREE.PlaneGeometry(14.5, 11.2),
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
    const armGeo = new THREE.CylinderGeometry(0.055, 0.05, 0.36, 10)
    const haloGeo = new THREE.TorusGeometry(0.24, 0.024, 8, 28)
    const ringGeo = new THREE.RingGeometry(1.22, 1.32, 36)

    const deskWoodMat = new THREE.MeshStandardMaterial({ color: 0xd6a87c, roughness: 0.65 })
    const metalMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.4, metalness: 0.6 })

    const rigs: WorkerRig[] = []
    const interactiveMeshes: THREE.Object3D[] = []

    DESK_SLOTS.forEach(slot => {
      const group = new THREE.Group()
      group.position.set(slot.x, 0, slot.z)

      // Oak Wood Desk
      const desk = new THREE.Mesh(deskTopGeo, deskWoodMat)
      desk.position.set(0, 0.76, 0)
      desk.castShadow = true
      desk.receiveShadow = true
      desk.userData.slug = slot.slug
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

      // Colorful Stylized 3D Worker
      const torsoMat = new THREE.MeshStandardMaterial({ color: slot.shirt, roughness: 0.55 })
      const torso = new THREE.Mesh(torsoGeo, torsoMat)
      torso.position.set(0, 0.78, 0.56)
      torso.castShadow = true
      torso.userData.slug = slot.slug
      group.add(torso)
      interactiveMeshes.push(torso)

      const skinMat = new THREE.MeshStandardMaterial({ color: slot.skin, roughness: 0.6 })
      const head = new THREE.Mesh(headGeo, skinMat)
      head.position.set(0, 1.24, 0.56)
      head.castShadow = true
      head.userData.slug = slot.slug
      group.add(head)
      interactiveMeshes.push(head)

      const hair = new THREE.Mesh(hairGeo, new THREE.MeshStandardMaterial({ color: slot.hair, roughness: 0.7 }))
      hair.position.set(0, 1.26, 0.56)
      group.add(hair)

      // Left & Right Arms for lively typing animation
      const leftArm = new THREE.Mesh(armGeo, torsoMat)
      leftArm.position.set(-0.23, 0.84, 0.44)
      leftArm.rotation.x = Math.PI / 3
      group.add(leftArm)

      const rightArm = new THREE.Mesh(armGeo, torsoMat)
      rightArm.position.set(0.23, 0.84, 0.44)
      rightArm.rotation.x = Math.PI / 3
      group.add(rightArm)

      // Status Halo
      const haloMat = new THREE.MeshBasicMaterial({ color: 0x22c55e, transparent: true, opacity: 0.85 })
      const halo = new THREE.Mesh(haloGeo, haloMat)
      halo.rotation.x = Math.PI / 2
      halo.position.set(0, 1.56, 0.56)
      group.add(halo)

      // Selection / Hover Floor Ring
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

      // Floating Nameplate
      const labelTex = makeTextTexture(slot.slug.toUpperCase(), 'ONLINE', 'idle', false)
      const labelMat = new THREE.SpriteMaterial({ map: labelTex, transparent: true, depthTest: false })
      const labelSprite = new THREE.Sprite(labelMat)
      labelSprite.position.set(0, 2.04, 0.4)
      labelSprite.scale.set(1.95, 0.58, 1)
      group.add(labelSprite)

      scene.add(group)
      rigs.push({
        slug: slot.slug,
        group,
        head,
        torso,
        leftArm,
        rightArm,
        screenMat,
        halo,
        ring,
        labelSprite,
        lastLabelKey: '',
      })
    })

    // Raycasting for Click + Hover
    const raycaster = new THREE.Raycaster()
    const pointer = new THREE.Vector2()
    let downPos = { x: 0, y: 0 }

    const hitSlug = (event: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect()
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1
      raycaster.setFromCamera(pointer, camera)
      const hits = raycaster.intersectObjects(interactiveMeshes, false)
      return hits[0]?.object.userData.slug as string | undefined
    }

    const onPointerMove = (event: PointerEvent) => {
      const slug = hitSlug(event) ?? ''
      if (slug !== latestHoveredSlug.current) {
        setHoveredSlug(slug)
        renderer.domElement.style.cursor = slug ? 'pointer' : 'grab'
      }
    }

    const onPointerDown = (event: PointerEvent) => {
      downPos = { x: event.clientX, y: event.clientY }
    }

    const onPointerUp = (event: PointerEvent) => {
      const moved = Math.hypot(event.clientX - downPos.x, event.clientY - downPos.y)
      if (moved > 6) return
      const slug = hitSlug(event)
      if (!slug) return
      setSelectedSlug(slug)
      const emp = latestEmployees.current.find(e => e.slug === slug)
      if (emp) latestChoose.current(emp.id)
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

    let frameId = 0
    const clock = new THREE.Clock()

    const animate = () => {
      frameId = requestAnimationFrame(animate)
      const t = clock.getElapsedTime()
      controls.update()

      for (let i = 0; i < rigs.length; i++) {
        const rig = rigs[i]
        const emp = latestEmployees.current.find(e => e.slug === rig.slug)
        const status = emp?.status ?? 'idle'
        const statusText = emp?.agent_status ?? STATUS_LABELS[status] ?? 'ONLINE'
        const isSelected = latestSelectedSlug.current === rig.slug
        const isHovered = latestHoveredSlug.current === rig.slug
        const isBusy = ['working', 'rendering', 'thinking', 'waiting_approval'].includes(status)

        const labelKey = `${emp?.name ?? rig.slug}:${statusText}:${status}:${isSelected ? 1 : 0}`
        if (labelKey !== rig.lastLabelKey) {
          rig.lastLabelKey = labelKey
          const nextTex = makeTextTexture(emp?.name ?? rig.slug.toUpperCase(), statusText, status, isSelected)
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
          rig.screenMat.emissiveIntensity = latestMotion.current ? 0.45 + Math.sin(t * 5 + i) * 0.15 : 0.45
        } else {
          rig.screenMat.emissive.setHex(0x38bdf8)
          rig.screenMat.emissiveIntensity = 0.2
        }

        if (latestMotion.current) {
          const speed = isBusy ? 6.5 : 1.6
          const phase = t * speed + i * 0.8
          rig.head.position.y = 1.24 + Math.sin(phase * 0.5) * (isBusy ? 0.025 : 0.012)
          rig.head.rotation.y = Math.sin(t * 0.9 + i * 1.3) * (isBusy ? 0.12 : 0.22)
          rig.torso.position.y = 0.78 + Math.sin(phase * 0.5) * 0.008

          // Lively typing arms when working/rendering, relaxed sway when idle
          if (isBusy) {
            rig.leftArm.rotation.x = Math.PI / 3 + Math.sin(t * 14 + i) * 0.16
            rig.rightArm.rotation.x = Math.PI / 3 + Math.cos(t * 14 + i) * 0.16
          } else {
            rig.leftArm.rotation.x = Math.PI / 3.4 + Math.sin(t * 1.5 + i) * 0.04
            rig.rightArm.rotation.x = Math.PI / 3.4 + Math.cos(t * 1.5 + i) * 0.04
          }

          rig.halo.position.y = 1.58 + Math.sin(t * 2.2 + i) * (isBusy ? 0.045 : 0.018)
          rig.halo.rotation.z = t * (isBusy ? 2.0 : 0.5)
        }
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
