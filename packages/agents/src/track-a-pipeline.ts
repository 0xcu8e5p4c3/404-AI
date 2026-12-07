import {
  AgentEnvelopeSchema,
  type AgentEnvelope,
  type CoreMemory,
  type RoomMemory,
} from '../../schemas/src/index.js'
import { mapToSceneDocument, type RemotionTemplateId } from '../../remotion-templates/src/index.js'
import type { SceneDocument } from '../../../video/scene.js'
import type { DraftProvider } from '../../../workers/ai-worker/provider.js'
import { MuseOrchestrator } from './orchestrator.js'

export type TrackAProviderMap = {
  default: DraftProvider
  arya?: DraftProvider
  danu?: DraftProvider
  rangga?: DraftProvider
  nara?: DraftProvider
  bayu?: DraftProvider
  gading?: DraftProvider
  darma?: DraftProvider
}

export type TantraRenderResult = {
  videoPath: string
  audioPath: string
  thumbnailPath: string
  durationSeconds: number
  width: number
  height: number
  fps: number
  logs: string[]
  isMock?: boolean
}

export type SuryaDeliveryResult = {
  driveFolder: string
  uploadedFiles: string[]
  verified: boolean
  telegramNotification: string
  isMock?: boolean
}

export type TrackAVideoResult = {
  videoIndex: number
  folderName: string
  title: string
  sceneDocument: SceneDocument
  render: TantraRenderResult
  metadata: Record<string, unknown>
  qc: Record<string, unknown>
  delivery: SuryaDeliveryResult | null
  contracts: AgentEnvelope[]
}

function defaultTantraRender(params: {
  folderName: string
  sceneDocument: SceneDocument
}): TantraRenderResult {
  const totalFrames = params.sceneDocument.scenes.reduce((sum, s) => sum + s.durationFrames, 0)
  return {
    videoPath: `${params.folderName}/video.mp4`,
    audioPath: `${params.folderName}/audio.mp3`,
    thumbnailPath: `${params.folderName}/thumbnail.png`,
    durationSeconds: Number((totalFrames / 30).toFixed(2)),
    width: 1080,
    height: 1920,
    fps: 30,
    logs: [`[MOCK DATA] Deterministic render spec for ${params.folderName} (${totalFrames} frames @ 30fps)`],
    isMock: true,
  }
}

function defaultSuryaDelivery(params: {
  targetDate: string
  folderName: string
  title: string
}): SuryaDeliveryResult {
  const [year, month, day] = params.targetDate.split('-')
  const driveFolder = `Majelis AI/Track A - AI Animation/${year}/${month}-${day}/${params.folderName}`
  return {
    driveFolder,
    uploadedFiles: ['video.mp4', 'thumbnail.png', 'caption.txt', 'metadata.json'],
    verified: true,
    telegramNotification: `✅ Track A Selesai: ${params.folderName} ("${params.title}") tersimpan di ${driveFolder}`,
    isMock: true,
  }
}

export async function runTrackAPipeline(params: {
  jobId: string
  topic: string
  videoCount?: number
  template?: RemotionTemplateId
  voiceId?: string
  targetDate?: string
  // Gaya animasi dari skill GitHub terpasang (mis. 'low-poly'). HANYA brief
  // konteks untuk Nara/Bayu — renderer tetap Remotion (mapToSceneDocument).
  // Engine skill itu (HyperFrames/three.js/Playwright) BELUM terhubung.
  animationStyle?: string
  coreMemory?: CoreMemory
  roomMemory?: RoomMemory
  providers: TrackAProviderMap
  renderVideo?: (args: {
    videoIndex: number
    folderName: string
    sceneDocument: SceneDocument
    signal: AbortSignal
  }) => Promise<TantraRenderResult>
  deliverVideo?: (args: {
    videoIndex: number
    folderName: string
    targetDate: string
    title: string
    render: TantraRenderResult
    metadata: Record<string, unknown>
    qc: Record<string, unknown>
    signal: AbortSignal
  }) => Promise<SuryaDeliveryResult>
  signal: AbortSignal
}) {
  const videoCount = Math.min(5, Math.max(1, params.videoCount ?? 5))
  const template: RemotionTemplateId = params.template ?? 'StoryVertical'
  const voiceId = params.voiceId ?? 'default_voice'
  const targetDate = params.targetDate ?? new Date().toISOString().slice(0, 10)
  const animationStyle = params.animationStyle?.trim() || null
  const styleBrief = animationStyle
    ? ` Gaya animasi yang dipilih: ${animationStyle}. Jadikan gaya ini acuan visual; renderer tetap Remotion.`
    : ''
  const muse = new MuseOrchestrator()
  const contracts: AgentEnvelope[] = []

  const pick = (slug: keyof Omit<TrackAProviderMap, 'default'>) =>
    params.providers[slug] ?? params.providers.default

  // 1. Muse — Plan Track A
  const plan = muse.planJob(params.topic, 'A')
  contracts.push(
    AgentEnvelopeSchema.parse({
      job_id: params.jobId,
      track: 'A',
      agent: 'Muse',
      status: 'completed',
      input: { topic: params.topic, video_count: videoCount, template, animation_style: animationStyle },
      output: plan,
      errors: [],
      created_at: new Date().toISOString(),
    }),
  )

  // 2. Arya — Production Plan
  const aryaStep = await muse.executeAgentStep({
    jobId: params.jobId,
    track: 'A',
    agentSlug: 'arya',
    taskText: `Susun ProductionPlanJSON untuk ${videoCount} video animasi vertikal Track A dengan topik: ${params.topic}.`,
    stepInput: { topic: params.topic, video_count: videoCount },
    coreMemory: params.coreMemory,
    roomMemory: params.roomMemory,
    previousOutput: plan,
    provider: pick('arya'),
    signal: params.signal,
  })
  contracts.push(aryaStep.envelope)
  if (aryaStep.envelope.status !== 'completed') {
    throw new Error(`Arya gagal: ${aryaStep.envelope.errors.join('; ')}`)
  }

  // 3. Danu — Market & Trend Research
  const danuStep = await muse.executeAgentStep({
    jobId: params.jobId,
    track: 'A',
    agentSlug: 'danu',
    taskText: `Lakukan riset kata kunci dan tren konten untuk topik Track A: ${params.topic}.`,
    stepInput: { topic: params.topic },
    coreMemory: params.coreMemory,
    roomMemory: params.roomMemory,
    previousOutput: aryaStep.envelope.output,
    provider: pick('danu'),
    signal: params.signal,
  })
  contracts.push(danuStep.envelope)
  if (danuStep.envelope.status !== 'completed') {
    throw new Error(`Danu gagal: ${danuStep.envelope.errors.join('; ')}`)
  }

  // 4. Rangga — 5 Distinct Stories from 1 Topic
  const ranggaStep = await muse.executeAgentStep({
    jobId: params.jobId,
    track: 'A',
    agentSlug: 'rangga',
    taskText: `Buat tepat ${videoCount} cerita yang BERBEDA (index 1..${videoCount}), masing-masing berdurasi 30-60 detik, berdasarkan topik: ${params.topic}.`,
    stepInput: { topic: params.topic, video_count: videoCount },
    coreMemory: params.coreMemory,
    roomMemory: params.roomMemory,
    previousOutput: danuStep.envelope.output,
    provider: pick('rangga'),
    signal: params.signal,
  })
  contracts.push(ranggaStep.envelope)
  if (ranggaStep.envelope.status !== 'completed') {
    throw new Error(`Rangga gagal: ${ranggaStep.envelope.errors.join('; ')}`)
  }

  const stories = (ranggaStep.envelope.output.stories as Array<{
    index: number
    title: string
    duration_seconds: number
    hook: string
    narration: string
    cta?: string
  }>).slice(0, videoCount)

  const videos: TrackAVideoResult[] = []

  // 5..10. Per-video pipeline: Nara → Bayu → Tantra → Gading → Darma → Surya
  for (let i = 0; i < stories.length; i++) {
    const story = stories[i]
    const videoIndex = i + 1
    const folderName = `Video_${String(videoIndex).padStart(2, '0')}`
    const videoContracts: AgentEnvelope[] = []

    // Nara — Visual & Storyboard
    const naraStep = await muse.executeAgentStep({
      jobId: params.jobId,
      track: 'A',
      agentSlug: 'nara',
      taskText: `Buat VisualProductionJSON (9:16) untuk ${folderName}: "${story.title}".${styleBrief}`,
      stepInput: { folderName, story, animation_style: animationStyle },
      coreMemory: params.coreMemory,
      roomMemory: params.roomMemory,
      previousOutput: story,
      provider: pick('nara'),
      signal: params.signal,
    })
    videoContracts.push(naraStep.envelope)
    contracts.push(naraStep.envelope)
    if (naraStep.envelope.status !== 'completed') {
      throw new Error(`Nara gagal pada ${folderName}: ${naraStep.envelope.errors.join('; ')}`)
    }

    // Bayu — Remotion Production Mapper
    const bayuStep = await muse.executeAgentStep({
      jobId: params.jobId,
      track: 'A',
      agentSlug: 'bayu',
      taskText: `Petakan storyboard ${folderName} ke RemotionPropsJSON template "${template}" (1080x1920, 30fps).${styleBrief}`,
      stepInput: { folderName, template, animation_style: animationStyle },
      coreMemory: params.coreMemory,
      roomMemory: params.roomMemory,
      previousOutput: naraStep.envelope.output,
      provider: pick('bayu'),
      signal: params.signal,
    })
    videoContracts.push(bayuStep.envelope)
    contracts.push(bayuStep.envelope)
    if (bayuStep.envelope.status !== 'completed') {
      throw new Error(`Bayu gagal pada ${folderName}: ${bayuStep.envelope.errors.join('; ')}`)
    }

    const rawScenes = (bayuStep.envelope.output.scenes as Array<{
      id: string
      durationFrames: number
      narration: string
      background?: string
    }>) ?? []

    const sceneDocument = mapToSceneDocument({
      template,
      scriptVersion: `track-a-${targetDate}-v${videoIndex}`,
      voiceId,
      watermark: 'Majelis AI',
      scenes: rawScenes,
    })

    // Tantra — Deterministic Render (No LLM)
    const render = params.renderVideo
      ? await params.renderVideo({ videoIndex, folderName, sceneDocument, signal: params.signal })
      : defaultTantraRender({ folderName, sceneDocument })

    const tantraEnvelope = AgentEnvelopeSchema.parse({
      job_id: params.jobId,
      track: 'A',
      agent: 'Tantra',
      status: 'completed',
      input: { folderName, frames: sceneDocument.scenes.reduce((s, x) => s + x.durationFrames, 0) },
      output: render,
      errors: [],
      created_at: new Date().toISOString(),
    })
    videoContracts.push(tantraEnvelope)
    contracts.push(tantraEnvelope)

    // Gading — SEO & Metadata
    const gadingStep = await muse.executeAgentStep({
      jobId: params.jobId,
      track: 'A',
      agentSlug: 'gading',
      taskText: `Buat MetadataCaptionJSON untuk YouTube Shorts, Facebook Reels, dan Instagram Reels dari ${folderName}: "${story.title}".`,
      stepInput: { folderName, title: story.title },
      coreMemory: params.coreMemory,
      roomMemory: params.roomMemory,
      previousOutput: { story, render },
      provider: pick('gading'),
      signal: params.signal,
    })
    videoContracts.push(gadingStep.envelope)
    contracts.push(gadingStep.envelope)
    if (gadingStep.envelope.status !== 'completed') {
      throw new Error(`Gading gagal pada ${folderName}: ${gadingStep.envelope.errors.join('; ')}`)
    }

    // Darma — Quality Control
    const darmaStep = await muse.executeAgentStep({
      jobId: params.jobId,
      track: 'A',
      agentSlug: 'darma',
      taskText: `Lakukan Quality Control (QCReportJSON) untuk ${folderName}. Putuskan LULUS atau REVISI dengan alasan dan bukti.`,
      stepInput: { folderName, story, render, metadata: gadingStep.envelope.output },
      coreMemory: params.coreMemory,
      roomMemory: params.roomMemory,
      previousOutput: { render, metadata: gadingStep.envelope.output },
      provider: pick('darma'),
      signal: params.signal,
    })
    videoContracts.push(darmaStep.envelope)
    contracts.push(darmaStep.envelope)
    if (darmaStep.envelope.status !== 'completed') {
      throw new Error(`Darma gagal pada ${folderName}: ${darmaStep.envelope.errors.join('; ')}`)
    }

    // Surya — Deterministic Delivery (No LLM) only if QC LULUS
    let delivery: SuryaDeliveryResult | null = null
    if (darmaStep.envelope.output.decision === 'LULUS') {
      delivery = params.deliverVideo
        ? await params.deliverVideo({
            videoIndex,
            folderName,
            targetDate,
            title: story.title,
            render,
            metadata: gadingStep.envelope.output,
            qc: darmaStep.envelope.output,
            signal: params.signal,
          })
        : defaultSuryaDelivery({ targetDate, folderName, title: story.title })

      const suryaEnvelope = AgentEnvelopeSchema.parse({
        job_id: params.jobId,
        track: 'A',
        agent: 'Surya',
        status: delivery.verified ? 'completed' : 'failed',
        input: { folderName, targetDate },
        output: delivery,
        errors: delivery.verified ? [] : ['Upload verification failed'],
        created_at: new Date().toISOString(),
      })
      videoContracts.push(suryaEnvelope)
      contracts.push(suryaEnvelope)
    }

    videos.push({
      videoIndex,
      folderName,
      title: story.title,
      sceneDocument,
      render,
      metadata: gadingStep.envelope.output,
      qc: darmaStep.envelope.output,
      delivery,
      contracts: videoContracts,
    })
  }

  return {
    job_id: params.jobId,
    track: 'A' as const,
    topic: params.topic,
    target_date: targetDate,
    template,
    video_count: videos.length,
    plan: aryaStep.envelope.output,
    research: danuStep.envelope.output,
    videos,
    contracts,
  }
}
