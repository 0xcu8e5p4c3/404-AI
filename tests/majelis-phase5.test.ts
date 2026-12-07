import assert from 'node:assert/strict'
import test from 'node:test'
import { MockTikTokAffiliateAdapter, rankProducts } from '../packages/agents/src/product-research.js'
import { TikTokAffiliateApiAdapter, resolveResearchAdapter } from '../packages/agents/src/tiktok-adapter.js'
import {
  buildProductResearchFile,
  buildTrackBDeliverableFiles,
  evaluateQcGate,
} from '../packages/agents/src/track-b-deliverables.js'
import { runTrackBPipeline } from '../packages/agents/src/track-b-pipeline.js'
import { AgentEnvelopeSchema } from '../packages/schemas/src/index.js'
import type { DraftProvider, Input } from '../workers/ai-worker/provider.js'

const LULUS_QC = {
  decision: 'LULUS',
  checks: {
    script_match: true,
    audio_quality: true,
    subtitle_sync: true,
    visual_quality: true,
    duration_valid: true,
    metadata_valid: true,
    claims_compliant: true,
  },
  reasons: ['Semua aspek teknis dan naskah memenuhi standar Track B.'],
  evidence: ['1080x1920 30fps terverifikasi, durasi 35 detik, klaim sesuai data riset.'],
}

const REVISI_QC = {
  ...LULUS_QC,
  decision: 'REVISI',
  checks: { ...LULUS_QC.checks, claims_compliant: false },
  reasons: ['Caption mengandung klaim "terbaik" yang tidak ada di data riset.'],
  evidence: ['Klaim tidak ditemukan pada product_research.json.'],
}

test('Majelis AI Phase 5: adapter mock berlabel MOCK DATA dan tidak mengarang data', async () => {
  const adapter = new MockTikTokAffiliateAdapter()
  assert.equal(adapter.source, 'MOCK DATA')
  const ranked = rankProducts(await adapter.search({ category: 'Skincare', min_commission_rate: 0.15 }))
  assert.ok(ranked.length > 0)
  assert.ok(ranked.every(p => p.source === 'MOCK DATA'))
  // Ranking terurut menurun berdasarkan skor.
  for (let i = 1; i < ranked.length; i++) assert.ok(ranked[i - 1].score >= ranked[i].score)
})

test('Majelis AI Phase 5: adapter API nyata fail closed tanpa kredensial', () => {
  assert.throws(
    () => new TikTokAffiliateApiAdapter({ baseUrl: '', accessToken: '' }),
    /TIKTOK_API_UNAVAILABLE/,
  )
  // Tanpa kredensial, resolver jatuh kembali ke mock — dengan label jujur.
  const resolved = resolveResearchAdapter({ mock: new MockTikTokAffiliateAdapter() })
  assert.equal(resolved.source, 'MOCK DATA')
})

test('Majelis AI Phase 5: QC gate menolak REVISI dan klaim tidak patuh', () => {
  assert.equal(evaluateQcGate(LULUS_QC).allowed, true)
  const rejected = evaluateQcGate(REVISI_QC)
  assert.equal(rejected.allowed, false)
  assert.ok(rejected.reasons.some(r => r.includes('claims_compliant') || r.includes('REVISI')))
})

test('Majelis AI Phase 5: buildTrackBDeliverableFiles menolak upload bila QC REVISI', () => {
  const candidates = [
    {
      product_id: 'tt_aff_001', name: 'Serum Vitamin C Brightening 30ml', category: 'Skincare',
      price_idr: 89000, commission_rate: 0.18, estimated_commission_idr: 16020,
      sales_volume: 14200, rating: 4.9, competitor_count: 18, source: 'MOCK DATA' as const, score: 88,
    },
  ]
  assert.throws(
    () =>
      buildTrackBDeliverableFiles({
        jobId: 'job_track_b_001',
        criteria: { category: 'Skincare' },
        candidates,
        selectedProductId: 'tt_aff_001',
        selectedProductName: 'Serum Vitamin C Brightening 30ml',
        dataSource: 'MOCK DATA',
        scriptRaw: {
          product_name: 'Serum Vitamin C Brightening 30ml',
          hook_3s: 'Kulit kusam dalam 3 detik?',
          body_copy: 'Serum ini membantu mencerahkan tampilan kulit.',
          cta: 'Cek keranjang kuning.',
          duration_seconds: 35,
          verified_claims_only: true,
        },
        metadataRaw: {
          title: 'Serum Vitamin C untuk Kulit Cerah',
          description: 'Video promosi affiliate.',
          caption: 'Serum vitamin C untuk kulit cerah.',
          hashtags: ['#skincare', '#tiktokaffiliate'],
          platforms: ['tiktok'],
        },
        qcRaw: REVISI_QC,
        video: Buffer.from('fake-mp4'),
        thumbnail: Buffer.from('fake-png'),
      }),
    /QC_REJECTED/,
  )
})

test('Majelis AI Phase 5: buildTrackBDeliverableFiles menghasilkan 6 file bila QC LULUS', () => {
  const candidates = [
    {
      product_id: 'tt_aff_001', name: 'Serum Vitamin C Brightening 30ml', category: 'Skincare',
      price_idr: 89000, commission_rate: 0.18, estimated_commission_idr: 16020,
      sales_volume: 14200, rating: 4.9, competitor_count: 18, source: 'MOCK DATA' as const, score: 88,
    },
  ]
  const files = buildTrackBDeliverableFiles({
    jobId: 'job_track_b_001',
    criteria: { category: 'Skincare' },
    candidates,
    selectedProductId: 'tt_aff_001',
    selectedProductName: 'Serum Vitamin C Brightening 30ml',
    dataSource: 'MOCK DATA',
    scriptRaw: {
      product_name: 'Serum Vitamin C Brightening 30ml',
      hook_3s: 'Kulit kusam dalam 3 detik?',
      body_copy: 'Serum ini membantu mencerahkan tampilan kulit.',
      cta: 'Cek keranjang kuning.',
      duration_seconds: 35,
      verified_claims_only: true,
    },
    metadataRaw: {
      title: 'Serum Vitamin C untuk Kulit Cerah',
      description: 'Video promosi affiliate.',
      caption: 'Serum vitamin C untuk kulit cerah.',
      hashtags: ['#skincare', '#tiktokaffiliate'],
      platforms: ['tiktok'],
    },
    qcRaw: LULUS_QC,
    video: Buffer.from('fake-mp4'),
    thumbnail: Buffer.from('fake-png'),
  })
  assert.deepEqual(
    files.map(f => f.name),
    ['video.mp4', 'thumbnail.png', 'caption.txt', 'product_research.json', 'script.txt', 'metadata.json'],
  )
  const research = JSON.parse(files.find(f => f.name === 'product_research.json')!.bytes.toString('utf8'))
  assert.equal(research.data_source, 'MOCK DATA')
  assert.equal(research.selection.selected_product_id, 'tt_aff_001')
})

test('Majelis AI Phase 5: runTrackBPipeline end-to-end (mock) — QC LULUS lalu delivery', async () => {
  const seenHistories: number[] = []
  const mockProvider: DraftProvider = {
    name: 'gemini',
    model: 'gemini-2.5-flash',
    async draft(input: Input) {
      seenHistories.push(input.history.length)
      const slug = input.employee.slug
      if (slug === 'danu') {
        return {
          text: JSON.stringify({
            track: 'B',
            keywords: ['serum vitamin c', 'skincare'],
            trends: ['skincare routine'],
            products: [],
            summary: 'Riset mock: kandidat skincare teratas.',
          }),
          inputTokens: 50,
          outputTokens: 40,
        }
      }
      if (slug === 'baskara') {
        return {
          text: JSON.stringify({
            selected_product_id: 'tt_aff_004',
            selected_product_name: 'Sunscreen Gel SPF50 PA++++ 50ml',
            margin_assessment: 'Komisi 20% dengan harga Rp65.000 layak dipromosikan.',
            risks: ['Klaim SPF harus sesuai label produk.'],
            claim_guidelines: ['Hanya klaim yang ada pada data produk.'],
            feasible: true,
          }),
          inputTokens: 50,
          outputTokens: 40,
        }
      }
      if (slug === 'kael') {
        return {
          text: JSON.stringify({
            product_name: 'Sunscreen Gel SPF50 PA++++ 50ml',
            hook_3s: 'Panas terik tapi kulit tetap aman?',
            body_copy: 'Sunscreen gel ringan dengan SPF50.',
            cta: 'Cek keranjang kuning.',
            duration_seconds: 30,
            verified_claims_only: true,
          }),
          inputTokens: 50,
          outputTokens: 40,
        }
      }
      if (slug === 'nara') {
        return {
          text: JSON.stringify({
            visual_style: 'Bright Product Showcase',
            aspect_ratio: '9:16',
            scenes: [
              {
                scene_id: 's1', duration_seconds: 15, camera: 'slow_zoom', lighting: 'bright',
                image_prompt: 'Sunscreen gel product shot', subtitle_text: 'SPF50 PA++++',
              },
              {
                scene_id: 's2', duration_seconds: 15, camera: 'static', lighting: 'soft',
                image_prompt: 'Applying sunscreen gel', subtitle_text: 'Ringan dan cepat meresap.',
              },
            ],
            thumbnail_prompt: 'Sunscreen gel thumbnail',
          }),
          inputTokens: 60,
          outputTokens: 90,
        }
      }
      if (slug === 'bayu') {
        return {
          text: JSON.stringify({
            template: 'AffiliateVertical',
            width: 1080,
            height: 1920,
            fps: 30,
            watermark: 'Majelis AI',
            scenes: [
              { id: 's1', durationFrames: 450, narration: 'Pembuka promosi.', background: '#0A0A0A' },
              { id: 's2', durationFrames: 450, narration: 'Penutup dan CTA.', background: '#111111' },
            ],
          }),
          inputTokens: 50,
          outputTokens: 80,
        }
      }
      if (slug === 'gading') {
        return {
          text: JSON.stringify({
            title: 'Sunscreen Gel SPF50 untuk Kulit Terlindungi',
            description: 'Video promosi affiliate sunscreen.',
            caption: 'Sunscreen gel ringan SPF50!',
            hashtags: ['#sunscreen', '#skincare', '#tiktokaffiliate'],
            platforms: ['tiktok'],
          }),
          inputTokens: 40,
          outputTokens: 60,
        }
      }
      if (slug === 'darma') {
        return { text: JSON.stringify(LULUS_QC), inputTokens: 40, outputTokens: 60 }
      }
      throw new Error(`Unexpected agent: ${slug}`)
    },
  }

  const result = await runTrackBPipeline({
    jobId: 'job_track_b_001',
    criteria: { category: 'Skincare', limit: 5 },
    targetDate: '2026-12-07',
    providers: { default: mockProvider },
    signal: AbortSignal.timeout(10_000),
  })

  assert.equal(result.track, 'B')
  assert.equal(result.data_source, 'MOCK DATA')
  assert.equal(result.qc.decision, 'LULUS')
  assert.equal(result.render.width, 1080)
  assert.equal(result.render.height, 1920)
  assert.equal(result.render.fps, 30)
  assert.ok(result.delivery?.verified)
  assert.equal(result.delivery?.driveFolder, 'Majelis AI/Track B - TikTok Affiliate/2026/12-07/Sunscreen_Gel_SPF50_PA++++_50ml')
  assert.ok(seenHistories.every(len => len === 0)) // Context isolation
  for (const contract of result.contracts) {
    assert.doesNotThrow(() => AgentEnvelopeSchema.parse(contract))
  }
  // buildProductResearchFile dipakai untuk product_research.json yang diunggah Surya.
  const research = buildProductResearchFile({
    jobId: 'job_track_b_001',
    criteria: { category: 'Skincare' },
    candidates: result.candidates,
    selectedProductId: result.candidates[0].product_id,
    selectedProductName: result.selected_product,
    dataSource: 'MOCK DATA',
  })
  assert.equal(research.data_source, 'MOCK DATA')
})
