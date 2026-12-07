import {
  AgentEnvelopeSchema,
  type AgentEnvelope,
  type CoreMemory,
  type RoomMemory,
} from '../../schemas/src/index.js'
import { mapToSceneDocument } from '../../remotion-templates/src/index.js'
import type { DraftProvider } from '../../../workers/ai-worker/provider.js'
import { MuseOrchestrator } from './orchestrator.js'
import {
  MockTikTokAffiliateAdapter,
  rankProducts,
  type ProductResearchAdapter,
  type ProductResearchCriteria,
} from './product-research.js'
import type { SuryaDeliveryResult, TantraRenderResult } from './track-a-pipeline.js'

export type TrackBProviderMap = {
  default: DraftProvider
  danu?: DraftProvider
  baskara?: DraftProvider
  kael?: DraftProvider
  nara?: DraftProvider
  bayu?: DraftProvider
  gading?: DraftProvider
  darma?: DraftProvider
}

export async function runTrackBPipeline(params: {
  jobId: string
  criteria: ProductResearchCriteria
  voiceId?: string
  targetDate?: string
  coreMemory?: CoreMemory
  roomMemory?: RoomMemory
  providers: TrackBProviderMap
  researchAdapter?: ProductResearchAdapter
  renderVideo?: (args: {
    productName: string
    sceneDocument: ReturnType<typeof mapToSceneDocument>
    signal: AbortSignal
  }) => Promise<TantraRenderResult>
  deliverVideo?: (args: {
    productName: string
    targetDate: string
    render: TantraRenderResult
    research: Record<string, unknown>
    script: Record<string, unknown>
    metadata: Record<string, unknown>
    qc: Record<string, unknown>
    signal: AbortSignal
  }) => Promise<SuryaDeliveryResult>
  signal: AbortSignal
}) {
  const targetDate = params.targetDate ?? new Date().toISOString().slice(0, 10)
  const voiceId = params.voiceId ?? 'default_voice'
  const adapter = params.researchAdapter ?? new MockTikTokAffiliateAdapter()
  const muse = new MuseOrchestrator()
  const contracts: AgentEnvelope[] = []

  const pick = (slug: keyof Omit<TrackBProviderMap, 'default'>) =>
    params.providers[slug] ?? params.providers.default

  // 1. Muse — Plan Track B
  const plan = muse.planJob(`Riset & produksi TikTok Affiliate: ${JSON.stringify(params.criteria)}`, 'B')
  contracts.push(
    AgentEnvelopeSchema.parse({
      job_id: params.jobId,
      track: 'B',
      agent: 'Muse',
      status: 'completed',
      input: { criteria: params.criteria },
      output: plan,
      errors: [],
      created_at: new Date().toISOString(),
    }),
  )

  // 2. Product Research Engine + Danu
  const rawCandidates = await adapter.search(params.criteria, params.signal)
  const rankedCandidates = rankProducts(rawCandidates)

  const danuStep = await muse.executeAgentStep({
    jobId: params.jobId,
    track: 'B',
    agentSlug: 'danu',
    taskText: 'Analisis kandidat produk TikTok Affiliate berikut dan hasilkan MarketResearchJSON.',
    stepInput: { criteria: params.criteria, candidates: rankedCandidates },
    coreMemory: params.coreMemory,
    roomMemory: params.roomMemory,
    previousOutput: { candidates: rankedCandidates },
    provider: pick('danu'),
    signal: params.signal,
  })
  contracts.push(danuStep.envelope)
  if (danuStep.envelope.status !== 'completed') {
    throw new Error(`Danu gagal: ${danuStep.envelope.errors.join('; ')}`)
  }

  // 3. Baskara — Business & Risk Assessment + Product Selection
  const topCandidate = rankedCandidates[0]
  const baskaraStep = await muse.executeAgentStep({
    jobId: params.jobId,
    track: 'B',
    agentSlug: 'baskara',
    taskText: `Evaluasi margin, komisi, risiko klaim, dan pilih produk paling layak (${topCandidate?.name ?? 'kandidat utama'}).`,
    stepInput: { top_candidate: topCandidate, research: danuStep.envelope.output },
    coreMemory: params.coreMemory,
    roomMemory: params.roomMemory,
    previousOutput: danuStep.envelope.output,
    provider: pick('baskara'),
    signal: params.signal,
  })
  contracts.push(baskaraStep.envelope)
  if (baskaraStep.envelope.status !== 'completed') {
    throw new Error(`Baskara gagal: ${baskaraStep.envelope.errors.join('; ')}`)
  }

  const selectedProductName = String(
    baskaraStep.envelope.output.selected_product_name ?? topCandidate?.name ?? 'Selected_Product',
  )

  // 4. Kael — Hook 3s & Affiliate Copywriting
  const kaelStep = await muse.executeAgentStep({
    jobId: params.jobId,
    track: 'B',
    agentSlug: 'kael',
    taskText: `Buat AffiliateScriptJSON dengan hook 3 detik pertama, body copy persuasif tanpa klaim menyesatkan, dan CTA jelas untuk produk: ${selectedProductName}.`,
    stepInput: { product: selectedProductName, business_report: baskaraStep.envelope.output },
    coreMemory: params.coreMemory,
    roomMemory: params.roomMemory,
    previousOutput: baskaraStep.envelope.output,
    provider: pick('kael'),
    signal: params.signal,
  })
  contracts.push(kaelStep.envelope)
  if (kaelStep.envelope.status !== 'completed') {
    throw new Error(`Kael gagal: ${kaelStep.envelope.errors.join('; ')}`)
  }

  // 5. Nara — Visual & Creative Direction
  const naraStep = await muse.executeAgentStep({
    jobId: params.jobId,
    track: 'B',
    agentSlug: 'nara',
    taskText: `Buat VisualProductionJSON (9:16) untuk video promosi produk: ${selectedProductName}.`,
    stepInput: { product: selectedProductName, script: kaelStep.envelope.output },
    coreMemory: params.coreMemory,
    roomMemory: params.roomMemory,
    previousOutput: kaelStep.envelope.output,
    provider: pick('nara'),
    signal: params.signal,
  })
  contracts.push(naraStep.envelope)
  if (naraStep.envelope.status !== 'completed') {
    throw new Error(`Nara gagal: ${naraStep.envelope.errors.join('; ')}`)
  }

  // 6. Bayu — Remotion Production Mapper (AffiliateVertical)
  const bayuStep = await muse.executeAgentStep({
    jobId: params.jobId,
    track: 'B',
    agentSlug: 'bayu',
    taskText: `Petakan storyboard promosi ${selectedProductName} ke RemotionPropsJSON template "AffiliateVertical" (1080x1920, 30fps).`,
    stepInput: { product: selectedProductName, template: 'AffiliateVertical' },
    coreMemory: params.coreMemory,
    roomMemory: params.roomMemory,
    previousOutput: naraStep.envelope.output,
    provider: pick('bayu'),
    signal: params.signal,
  })
  contracts.push(bayuStep.envelope)
  if (bayuStep.envelope.status !== 'completed') {
    throw new Error(`Bayu gagal: ${bayuStep.envelope.errors.join('; ')}`)
  }

  const rawScenes = (bayuStep.envelope.output.scenes as Array<{
    id: string
    durationFrames: number
    narration: string
    background?: string
  }>) ?? []

  const sceneDocument = mapToSceneDocument({
    template: 'AffiliateVertical',
    scriptVersion: `track-b-${targetDate}`,
    voiceId,
    watermark: 'Majelis AI',
    scenes: rawScenes,
  })

  // 7. Tantra — Deterministic Render (No LLM)
  const totalFrames = sceneDocument.scenes.reduce((s, x) => s + x.durationFrames, 0)
  const render: TantraRenderResult = params.renderVideo
    ? await params.renderVideo({ productName: selectedProductName, sceneDocument, signal: params.signal })
    : {
        videoPath: `${selectedProductName}/video.mp4`,
        audioPath: `${selectedProductName}/audio.mp3`,
        thumbnailPath: `${selectedProductName}/thumbnail.png`,
        durationSeconds: Number((totalFrames / 30).toFixed(2)),
        width: 1080,
        height: 1920,
        fps: 30,
        logs: [`[MOCK DATA] Deterministic Track B render spec (${totalFrames} frames @ 30fps)`],
        isMock: true,
      }

  contracts.push(
    AgentEnvelopeSchema.parse({
      job_id: params.jobId,
      track: 'B',
      agent: 'Tantra',
      status: 'completed',
      input: { productName: selectedProductName, frames: totalFrames },
      output: render,
      errors: [],
      created_at: new Date().toISOString(),
    }),
  )

  // 8. Gading — SEO & Metadata
  const gadingStep = await muse.executeAgentStep({
    jobId: params.jobId,
    track: 'B',
    agentSlug: 'gading',
    taskText: `Buat MetadataCaptionJSON untuk TikTok Affiliate & Reels produk: ${selectedProductName}.`,
    stepInput: { productName: selectedProductName, render },
    coreMemory: params.coreMemory,
    roomMemory: params.roomMemory,
    previousOutput: { script: kaelStep.envelope.output, render },
    provider: pick('gading'),
    signal: params.signal,
  })
  contracts.push(gadingStep.envelope)
  if (gadingStep.envelope.status !== 'completed') {
    throw new Error(`Gading gagal: ${gadingStep.envelope.errors.join('; ')}`)
  }

  // 9. Darma — Quality Control (including affiliate claims compliance)
  const darmaStep = await muse.executeAgentStep({
    jobId: params.jobId,
    track: 'B',
    agentSlug: 'darma',
    taskText: `Periksa kesesuaian video, klaim produk affiliate, audio, subtitle, dan metadata untuk ${selectedProductName}. Putuskan LULUS atau REVISI.`,
    stepInput: { productName: selectedProductName, script: kaelStep.envelope.output, render, metadata: gadingStep.envelope.output },
    coreMemory: params.coreMemory,
    roomMemory: params.roomMemory,
    previousOutput: { render, metadata: gadingStep.envelope.output, business_report: baskaraStep.envelope.output },
    provider: pick('darma'),
    signal: params.signal,
  })
  contracts.push(darmaStep.envelope)
  if (darmaStep.envelope.status !== 'completed') {
    throw new Error(`Darma gagal: ${darmaStep.envelope.errors.join('; ')}`)
  }

  // 10. Surya — Deterministic Delivery (No LLM)
  let delivery: SuryaDeliveryResult | null = null
  if (darmaStep.envelope.output.decision === 'LULUS') {
    const [year, month, day] = targetDate.split('-')
    const safeProduct = selectedProductName.replace(/[\\/:*?"<>|\s]+/g, '_')
    const driveFolder = `Majelis AI/Track B - TikTok Affiliate/${year}/${month}-${day}/${safeProduct}`
    delivery = params.deliverVideo
      ? await params.deliverVideo({
          productName: selectedProductName,
          targetDate,
          render,
          research: danuStep.envelope.output,
          script: kaelStep.envelope.output,
          metadata: gadingStep.envelope.output,
          qc: darmaStep.envelope.output,
          signal: params.signal,
        })
      : {
          driveFolder,
          uploadedFiles: [
            'video.mp4',
            'thumbnail.png',
            'caption.txt',
            'product_research.json',
            'script.txt',
            'metadata.json',
          ],
          verified: true,
          telegramNotification: `✅ Track B Selesai: "${selectedProductName}" tersimpan di ${driveFolder}`,
          isMock: true,
        }

    contracts.push(
      AgentEnvelopeSchema.parse({
        job_id: params.jobId,
        track: 'B',
        agent: 'Surya',
        status: delivery.verified ? 'completed' : 'failed',
        input: { productName: selectedProductName, targetDate },
        output: delivery,
        errors: delivery.verified ? [] : ['Upload verification failed'],
        created_at: new Date().toISOString(),
      }),
    )
  }

  return {
    job_id: params.jobId,
    track: 'B' as const,
    target_date: targetDate,
    data_source: adapter.source,
    candidates: rankedCandidates,
    selected_product: selectedProductName,
    business_report: baskaraStep.envelope.output,
    script: kaelStep.envelope.output,
    sceneDocument,
    render,
    metadata: gadingStep.envelope.output,
    qc: darmaStep.envelope.output,
    delivery,
    contracts,
  }
}
