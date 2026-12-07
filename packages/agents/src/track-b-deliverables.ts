// Majelis AI — Phase 5: QC gate + perakitan deliverable Track B.
// File BARU. Tujuan repo: packages/agents/src/track-b-deliverables.ts
//
// Dipakai SETELAH runTrackBPipeline selesai, SEBELUM Surya mengunggah.
// - Darma HARUS memutuskan 'LULUS'; 'REVISI' berarti TIDAK ADA upload.
// - File yang diunggah ke Drive adalah hasil pipeline yang sudah
//   tervalidasi Zod, bukan teks bebas.
// - product_research.json selalu membawa `data_source` yang jujur.
import {
  ProductResearchFileSchema,
  TrackBMetadataFileSchema,
  TrackBScriptFileSchema,
  type ProductResearchFile,
  type RankedProduct,
  type TrackBMetadataFile,
  type TrackBScriptFile,
} from '../../schemas/src/track-b.js'
import { z } from 'zod'
import { QCReportSchema } from '../../schemas/src/index.js'

export type QCReport = z.infer<typeof QCReportSchema>

export type QcGateResult =
  | { allowed: true; qc: QCReport }
  | { allowed: false; qc: QCReport; reasons: string[] }

/**
 * QC gate Track B. Mengembalikan allowed=false bila:
 * - keputusan Darma bukan 'LULUS', atau
 * - satu pun check bernilai false, atau
 * - klaim affiliate tidak patuh (claims_compliant === false).
 * Fungsi ini murni/deterministik: tidak memanggil LLM.
 */
export function evaluateQcGate(qcRaw: unknown): QcGateResult {
  const qc = QCReportSchema.parse(qcRaw)
  const failedChecks = Object.entries(qc.checks)
    .filter(([, passed]) => !passed)
    .map(([name]) => name)
  if (qc.decision !== 'LULUS' || failedChecks.length > 0) {
    return {
      allowed: false,
      qc,
      reasons: [
        ...(qc.decision !== 'LULUS' ? [`Keputusan Darma: ${qc.decision}.`] : []),
        ...(failedChecks.length > 0 ? [`Check gagal: ${failedChecks.join(', ')}.`] : []),
        ...qc.reasons,
      ],
    }
  }
  return { allowed: true, qc }
}

export function buildProductResearchFile(params: {
  jobId: string
  criteria: Record<string, unknown>
  candidates: RankedProduct[]
  selectedProductId: string
  selectedProductName: string
  dataSource: 'TIKTOK_API' | 'MOCK DATA'
}): ProductResearchFile {
  const ranked = [...params.candidates].sort((a, b) => b.score - a.score)
  const selectedIndex = ranked.findIndex(p => p.product_id === params.selectedProductId)
  const selected = ranked[selectedIndex] ?? ranked[0]
  if (!selected) throw new Error('TRACK_B_NO_CANDIDATE: Tidak ada kandidat produk untuk dipilih.')
  return ProductResearchFileSchema.parse({
    job_id: params.jobId,
    track: 'B',
    data_source: params.dataSource,
    criteria: params.criteria,
    candidates: ranked,
    selection: {
      selected_product_id: selected.product_id,
      selected_product_name: selected.name,
      score: selected.score,
      rank: selectedIndex >= 0 ? selectedIndex + 1 : 1,
      total_candidates: ranked.length,
      data_source: params.dataSource,
      selection_reason: `Skor tertinggi ${selected.score}/100 dari ${ranked.length} kandidat (data_source: ${params.dataSource}).`,
      rejected_product_ids: ranked.filter(p => p.product_id !== selected.product_id).map(p => p.product_id),
    },
    generated_at: new Date().toISOString(),
  })
}

export function buildScriptText(scriptRaw: unknown): { script: TrackBScriptFile; text: string } {
  const script = TrackBScriptFileSchema.parse(scriptRaw)
  const text = [
    `Produk: ${script.product_name}`,
    `Hook (3 detik pertama): ${script.hook_3s}`,
    '',
    script.body_copy,
    '',
    `CTA: ${script.cta}`,
    `Durasi: ${script.duration_seconds} detik`,
    'Klaim: hanya klaim terverifikasi (verified_claims_only: true).',
  ].join('\n')
  return { script, text }
}

export function buildMetadataFiles(metadataRaw: unknown): {
  metadata: TrackBMetadataFile
  captionText: string
  metadataJson: string
} {
  const metadata = TrackBMetadataFileSchema.parse(metadataRaw)
  const captionText = [metadata.caption, '', metadata.hashtags.join(' ')].join('\n')
  return { metadata, captionText, metadataJson: JSON.stringify(metadata, null, 2) }
}

/**
 * Merakit 6 file Track B untuk Surya (video.mp4 + thumbnail.png
 * disuplai oleh Tantra sebagai Buffer; 4 file teks dirakit di sini).
 * Melempar bila QC tidak LULUS — pemanggil WAJIB menangkap dan
 * mengubah job menjadi 'review_required', bukan mengunggah.
 */
export function buildTrackBDeliverableFiles(params: {
  jobId: string
  criteria: Record<string, unknown>
  candidates: RankedProduct[]
  selectedProductId: string
  selectedProductName: string
  dataSource: 'TIKTOK_API' | 'MOCK DATA'
  scriptRaw: unknown
  metadataRaw: unknown
  qcRaw: unknown
  video: Buffer
  thumbnail: Buffer
}): Array<{ name: string; mimeType: string; bytes: Buffer }> {
  const gate = evaluateQcGate(params.qcRaw)
  if (!gate.allowed) {
    throw new Error(`QC_REJECTED: ${gate.reasons.join(' ')}`)
  }
  const research = buildProductResearchFile({
    jobId: params.jobId,
    criteria: params.criteria,
    candidates: params.candidates,
    selectedProductId: params.selectedProductId,
    selectedProductName: params.selectedProductName,
    dataSource: params.dataSource,
  })
  const { text: scriptText } = buildScriptText(params.scriptRaw)
  const { captionText, metadataJson } = buildMetadataFiles(params.metadataRaw)
  return [
    { name: 'video.mp4', mimeType: 'video/mp4', bytes: params.video },
    { name: 'thumbnail.png', mimeType: 'image/png', bytes: params.thumbnail },
    { name: 'caption.txt', mimeType: 'text/plain', bytes: Buffer.from(captionText, 'utf8') },
    { name: 'product_research.json', mimeType: 'application/json', bytes: Buffer.from(JSON.stringify(research, null, 2), 'utf8') },
    { name: 'script.txt', mimeType: 'text/plain', bytes: Buffer.from(scriptText, 'utf8') },
    { name: 'metadata.json', mimeType: 'application/json', bytes: Buffer.from(metadataJson, 'utf8') },
  ]
}
