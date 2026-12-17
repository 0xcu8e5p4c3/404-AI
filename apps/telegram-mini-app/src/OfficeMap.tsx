import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { Employee } from './api'

type DeskSlot = {
  slug: string
  x: number
  z: number
  tone: number
}

// 12 Muse AI Workers arranged in a spacious 4x3 minimalist studio grid
const DESK_SLOTS: DeskSlot[] = [
  { slug: 'muse', x: -5.25, z: -3.8, tone: 0xffffff },
  { slug: 'arya', x: -1.75, z: -3.8, tone: 0xd4d4d4 },
  { slug: 'danu', x: 1.75, z: -3.8, tone: 0xb8b8b8 },
  { slug: 'baskara', x: 5.25, z: -3.8, tone: 0x9e9e9e },

  { slug: 'rangga', x: -5.25, z: 0.2, tone: 0xe5e5e5 },
  { slug: 'kael', x: -1.75, z: 0.2, tone: 0xc4c4c4 },
  { slug: 'nara', x: 1.75, z: 0.2, tone: 0xa8a8a8 },
  { slug: 'bayu', x: 5.25, z: 0.2, tone: 0x8f8f8f },

  { slug: 'tantra', x: -5.25, z: 4.2, tone: 0xf0f0f0 },
  { slug: 'gading', x: -1.75, z: 4.2, tone: 0xcccccc },
  { slug: 'darma', x: 1.75, z: 4.2, tone: 0xb0b0b0 },
  { slug: 'surya', x: 5.25, z: 4.2, tone: 0x858585 },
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

function makeTextTexture(title: string, subtitle: string, active: boolean) {
  const canvas = document.createElement('canvas')
  canvas.width = 320
  canvas.height = 96
  const ctx = canvas.getContext('2d')!
  ctx.clearRect(0, 0, canvas.width, canvas.height)

  // Minimalist monochrome pill
  ctx.fillStyle = active ? 'rgba(255, 255, 255, 0.94)' : 'rgba(18, 18, 20, 0.88)'
  ctx.strokeStyle = active ? '#ffffff' : '#333333'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.roundRect(8, 8, canvas.width - 16, canvas.height - 16, 14)
  ctx.fill()
  ctx.stroke()

  ctx.textAlign = 'center'
  ctx.fillStyle = active ? '#000000' : '#ffffff'
  ctx.font = '700 26px Inter, system-ui, sans-serif'
  ctx.fillText(title, canvas.width / 2, 44)

  ctx.fillStyle = active ? '#333333' : '#a3a3a3'
  ctx.font = '600 17px ui-monospace, monospace'
  ctx.fillText(subtitle, canvas.width / 2, 70)

  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

function makeWallSignTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 128
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#0a0a0a'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.strokeStyle = '#262626'
  ctx.lineWidth = 4
  ctx.strokeRect(4, 4, canvas.width - 8, canvas.height - 8)
  ctx.fillStyle = '#ffffff'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = '800 54px ui-monospace, monospace'
  ctx.fillText('MUSE AI', canvas.width / 2, canvas.height / 2 - 10)
  ctx.fillStyle = '#a3a3a3'
  ctx.font = '500 18px Inter, system-ui, sans-serif'
  ctx.fillText('VIRTUAL OFFICE · 12 AGENTS', canvas.width / 2, canvas.height / 2 + 30)
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

type WorkerRig = {
  slug: string
  group: THREE.Group
  head: THREE.Mesh
  torso: THREE.Mesh
  screenMat: THREE.MeshStandardMaterial
  halo: THREE.Mesh
  ring: THREE.Mesh
  labelSprite: THREE.Sprite
  baseY: number
  lastLabelKey: string
  employeeId?: string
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
  const latestEmployees = useRef(employees)
  const latestMotion = useRef(motion)
  const latestChoose = useRef(onChoose)
  const latestSelectedSlug = useRef(selectedSlug)

  latestEmployees.current = employees
  latestMotion.current = motion
  latestChoose.current = onChoose
  latestSelectedSlug.current = selectedSlug

  useEffect(() => {
    const host = hostRef.current
    if (!host) return

    const scene = new THREE.Scene()
    scene.background = new THREE.Color(0x060606)
    scene.fog = new THREE.FogExp2(0x060606, 0.024)

    const width = Math.max(320, host.clientWidth)
    const height = Math.max(260, host.clientHeight)
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100)
    camera.position.set(0, 11.5, 14.5)

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
    renderer.setSize(width, height)
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.15
    host.appendChild(renderer.domElement)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.06
    controls.target.set(0, 0.8, 0.2)
    controls.minDistance = 7
    controls.maxDistance = 24
    controls.maxPolarAngle = Math.PI / 2.15
    controls.minPolarAngle = 0.25

    // Minimalist Studio Lighting
    const ambient = new THREE.AmbientLight(0xffffff, 0.75)
    scene.add(ambient)

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.45)
    keyLight.position.set(8, 16, 10)
    keyLight.castShadow = true
    keyLight.shadow.mapSize.width = 1024
    keyLight.shadow.mapSize.height = 1024
    keyLight.shadow.camera.near = 2
    keyLight.shadow.camera.far = 40
    const d = 12
    keyLight.shadow.camera.left = -d
    keyLight.shadow.camera.right = d
    keyLight.shadow.camera.top = d
    keyLight.shadow.camera.bottom = -d
    scene.add(keyLight)

    const rimLight = new THREE.DirectionalLight(0xd4d4d4, 0.45)
    rimLight.position.set(-10, 8, -10)
    scene.add(rimLight)

    // Matte Floor & Architectural Grid
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(26, 22),
      new THREE.MeshStandardMaterial({ color: 0x0b0b0c, roughness: 0.92, metalness: 0.05 }),
    )
    floor.rotation.x = -Math.PI / 2
    floor.receiveShadow = true
    scene.add(floor)

    const grid = new THREE.GridHelper(24, 24, 0x262626, 0x141414)
    grid.position.y = 0.005
    scene.add(grid)

    // Back Architectural Wall + MUSE AI Sign
    const backWall = new THREE.Mesh(
      new THREE.BoxGeometry(20, 4.6, 0.22),
      new THREE.MeshStandardMaterial({ color: 0x0f0f10, roughness: 0.85 }),
    )
    backWall.position.set(0, 2.3, -6.6)
    backWall.receiveShadow = true
    scene.add(backWall)

    const signTex = makeWallSignTexture()
    const signBoard = new THREE.Mesh(
      new THREE.PlaneGeometry(4.8, 1.2),
      new THREE.MeshBasicMaterial({ map: signTex }),
    )
    signBoard.position.set(0, 3.0, -6.48)
    scene.add(signBoard)

    // Subtle vertical studio light strips on back wall
    for (const lx of [-7.5, -4.2, 4.2, 7.5]) {
      const strip = new THREE.Mesh(
        new THREE.BoxGeometry(0.06, 3.6, 0.05),
        new THREE.MeshBasicMaterial({ color: 0x404040 }),
      )
      strip.position.set(lx, 2.2, -6.47)
      scene.add(strip)
    }

    // Shared geometries & materials
    const deskTopGeo = new THREE.BoxGeometry(2.1, 0.08, 1.05)
    const legGeo = new THREE.BoxGeometry(0.06, 0.74, 0.06)
    const monitorStandGeo = new THREE.BoxGeometry(0.12, 0.22, 0.08)
    const monitorFrameGeo = new THREE.BoxGeometry(1.1, 0.52, 0.04)
    const screenGeo = new THREE.PlaneGeometry(1.02, 0.44)
    const chairSeatGeo = new THREE.BoxGeometry(0.55, 0.07, 0.52)
    const chairBackGeo = new THREE.BoxGeometry(0.52, 0.55, 0.06)
    const torsoGeo = new THREE.CylinderGeometry(0.19, 0.23, 0.56, 16)
    const headGeo = new THREE.SphereGeometry(0.18, 20, 20)
    const haloGeo = new THREE.TorusGeometry(0.24, 0.02, 8, 28)
    const ringGeo = new THREE.RingGeometry(1.22, 1.3, 36)

    const deskMat = new THREE.MeshStandardMaterial({ color: 0x171717, roughness: 0.65, metalness: 0.15 })
    const metalMat = new THREE.MeshStandardMaterial({ color: 0x2a2a2a, roughness: 0.4, metalness: 0.6 })
    const chairMat = new THREE.MeshStandardMaterial({ color: 0x1f1f1f, roughness: 0.75 })
    const headMat = new THREE.MeshStandardMaterial({ color: 0xe5e5e5, roughness: 0.55 })

    const rigs: WorkerRig[] = []
    const interactiveMeshes: THREE.Object3D[] = []

    DESK_SLOTS.forEach((slot, index) => {
      const group = new THREE.Group()
      group.position.set(slot.x, 0, slot.z)

      // Desk top
      const desk = new THREE.Mesh(deskTopGeo, deskMat)
      desk.position.set(0, 0.76, 0)
      desk.castShadow = true
      desk.receiveShadow = true
      desk.userData.slug = slot.slug
      group.add(desk)
      interactiveMeshes.push(desk)

      // 4 Desk legs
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

      // Monitor stand + frame + emissive screen
      const stand = new THREE.Mesh(monitorStandGeo, metalMat)
      stand.position.set(0, 0.9, -0.26)
      group.add(stand)

      const frame = new THREE.Mesh(monitorFrameGeo, metalMat)
      frame.position.set(0, 1.16, -0.24)
      frame.castShadow = true
      group.add(frame)

      const screenMat = new THREE.MeshStandardMaterial({
        color: 0x111111,
        emissive: 0xffffff,
        emissiveIntensity: 0.12,
        roughness: 0.2,
      })
      const screen = new THREE.Mesh(screenGeo, screenMat)
      screen.position.set(0, 1.16, -0.215)
      group.add(screen)

      // Chair
      const seat = new THREE.Mesh(chairSeatGeo, chairMat)
      seat.position.set(0, 0.46, 0.62)
      seat.castShadow = true
      group.add(seat)

      const back = new THREE.Mesh(chairBackGeo, chairMat)
      back.position.set(0, 0.74, 0.86)
      back.castShadow = true
      group.add(back)

      // Stylized 3D AI Worker
      const torsoMat = new THREE.MeshStandardMaterial({ color: slot.tone, roughness: 0.5, metalness: 0.1 })
      const torso = new THREE.Mesh(torsoGeo, torsoMat)
      torso.position.set(0, 0.78, 0.56)
      torso.castShadow = true
      torso.userData.slug = slot.slug
      group.add(torso)
      interactiveMeshes.push(torso)

      const head = new THREE.Mesh(headGeo, headMat)
      head.position.set(0, 1.24, 0.56)
      head.castShadow = true
      head.userData.slug = slot.slug
      group.add(head)
      interactiveMeshes.push(head)

      // Status Halo above head
      const haloMat = new THREE.MeshBasicMaterial({ color: 0x525252, transparent: true, opacity: 0.85 })
      const halo = new THREE.Mesh(haloGeo, haloMat)
      halo.rotation.x = Math.PI / 2
      halo.position.set(0, 1.56, 0.56)
      group.add(halo)

      // Floor selection ring
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0,
      })
      const ring = new THREE.Mesh(ringGeo, ringMat)
      ring.rotation.x = -Math.PI / 2
      ring.position.set(0, 0.015, 0.15)
      group.add(ring)

      // Floating Nameplate Sprite
      const labelTex = makeTextTexture(slot.slug.toUpperCase(), 'IDLE', false)
      const labelMat = new THREE.SpriteMaterial({ map: labelTex, transparent: true, depthTest: false })
      const labelSprite = new THREE.Sprite(labelMat)
      labelSprite.position.set(0, 2.02, 0.4)
      labelSprite.scale.set(1.9, 0.57, 1)
      group.add(labelSprite)

      scene.add(group)
      rigs.push({
        slug: slot.slug,
        group,
        head,
        torso,
        screenMat,
        halo,
        ring,
        labelSprite,
        baseY: 1.24 + index * 0.0001,
        lastLabelKey: '',
      })
    })

    // Pointer click raycasting (ignoring orbit drags)
    const raycaster = new THREE.Raycaster()
    const pointer = new THREE.Vector2()
    let downPos = { x: 0, y: 0 }

    const onPointerDown = (event: PointerEvent) => {
      downPos = { x: event.clientX, y: event.clientY }
    }

    const onPointerUp = (event: PointerEvent) => {
      const moved = Math.hypot(event.clientX - downPos.x, event.clientY - downPos.y)
      if (moved > 6) return
      const rect = renderer.domElement.getBoundingClientRect()
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1
      raycaster.setFromCamera(pointer, camera)
      const hits = raycaster.intersectObjects(interactiveMeshes, false)
      const slug = hits[0]?.object.userData.slug as string | undefined
      if (!slug) return
      setSelectedSlug(slug)
      const emp = latestEmployees.current.find(e => e.slug === slug)
      if (emp) latestChoose.current(emp.id)
    }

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
        rig.employeeId = emp?.id
        const status = emp?.status ?? 'offline'
        const statusText = emp?.agent_status ?? STATUS_LABELS[status] ?? 'IDLE'
        const isSelected = latestSelectedSlug.current === rig.slug
        const isBusy = ['working', 'rendering', 'thinking', 'waiting_approval'].includes(status)

        // Update floating nameplate texture only when status/selection changes
        const labelKey = `${emp?.name ?? rig.slug}:${statusText}:${isSelected ? 1 : 0}`
        if (labelKey !== rig.lastLabelKey) {
          rig.lastLabelKey = labelKey
          const nextTex = makeTextTexture(emp?.name ?? rig.slug.toUpperCase(), statusText, isSelected)
          const mat = rig.labelSprite.material as THREE.SpriteMaterial
          mat.map?.dispose()
          mat.map = nextTex
          mat.needsUpdate = true
        }

        // Selection ring visibility
        ;(rig.ring.material as THREE.MeshBasicMaterial).opacity = isSelected ? 0.9 : 0

        // Halo & Monitor emissive state
        const haloMat = rig.halo.material as THREE.MeshBasicMaterial
        if (isBusy) {
          haloMat.color.setHex(0xffffff)
          haloMat.opacity = 0.95
          rig.screenMat.emissiveIntensity = latestMotion.current ? 0.32 + Math.sin(t * 4 + i) * 0.1 : 0.35
        } else if (status === 'idle') {
          haloMat.color.setHex(0xa3a3a3)
          haloMat.opacity = 0.65
          rig.screenMat.emissiveIntensity = 0.14
        } else {
          haloMat.color.setHex(0x404040)
          haloMat.opacity = 0.35
          rig.screenMat.emissiveIntensity = 0.04
        }

        if (latestMotion.current) {
          const phase = t * (isBusy ? 3.2 : 1.4) + i * 0.7
          rig.head.position.y = 1.24 + Math.sin(phase) * (isBusy ? 0.03 : 0.012)
          rig.torso.position.y = 0.78 + Math.sin(phase) * 0.01
          rig.halo.position.y = 1.56 + Math.sin(t * 2 + i) * (isBusy ? 0.04 : 0.015)
          rig.halo.rotation.z = t * (isBusy ? 1.5 : 0.4)
        }
      }

      renderer.render(scene, camera)
    }
    animate()

    return () => {
      cancelAnimationFrame(frameId)
      resizeObserver.disconnect()
      renderer.domElement.removeEventListener('pointerdown', onPointerDown)
      renderer.domElement.removeEventListener('pointerup', onPointerUp)
      controls.dispose()
      signTex.dispose()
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
      aria-label="Virtual Office 3D Muse AI — Klik pekerja untuk melihat detail atau seret untuk memutar kamera"
    />
  )
}
