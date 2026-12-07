// Majelis AI — Phase 5: Track B JSON Contract tambahan.
// File BARU. Tujuan repo: packages/schemas/src/track-b.ts
// Diimpor oleh packages/agents/src/track-b-deliverables.ts dan
// packages/agents/src/track-b-runner.ts. Jangan ubah file
// packages/schemas/src/index.ts yang sudah ada kecuali menambahkan
// satu baris re-export di APPLY.md (langkah 3).
import { z } from 'zod'

export const DataSourceSchema = z.enum(['TIKTOK_API', 'MOCK DATA'])

export const ProductCandidateSchema = z.object({
  product_id: z.string().min(1),
  name: z.string().min(1),
  category: z.string().min(1),
  price_idr: z.number().nonnegative(),
  commission_rate: z.number().min(0).max(1),
  estimated_commission_idr: z.number().nonnegative(),
  sales_volume: z.number().int().nonnegative(),
  rating: z.number().min(0).max(5),
  competitor_count: z.number().int().nonnegative(),
  source: DataSourceSchema,
})
export type ProductCandidate = z.infer<typeof ProductCandidateSchema>

export const RankedProductSchema = ProductCandidateSchema.extend({
  score: z.number().int().min(0).max(100),
})
export type RankedProduct = z.infer<typeof RankedProductSchema>

export const ProductSelectionSchema = z.object({
  selected_product_id: z.string().min(1),
  selected_product_name: z.string().min(1),
  score: z.number().int().min(0).max(100),
  rank: z.number().int().min(1),
  total_candidates: z.number().int().min(1),
  data_source: DataSourceSchema,
  selection_reason: z.string().min(1),
  rejected_product_ids: z.array(z.string().min(1)).default([]),
})
export type ProductSelection = z.infer<typeof ProductSelectionSchema>

/**
 * Kontrak riset Track B yang disimpan sebagai product_research.json.
 * `data_source` WAJIB jujur: 'MOCK DATA' bila berasal dari
 * MockTikTokAffiliateAdapter, 'TIKTOK_API' hanya bila respons
 * benar-benar datang dari TikTok Affiliate API.
 */
export const ProductResearchFileSchema = z.object({
  job_id: z.string().min(1),
  track: z.literal('B'),
  data_source: DataSourceSchema,
  criteria: z.record(z.string(), z.unknown()),
  candidates: z.array(RankedProductSchema).min(1),
  selection: ProductSelectionSchema,
  generated_at: z.string().min(1),
})
export type ProductResearchFile = z.infer<typeof ProductResearchFileSchema>

export const TrackBScriptFileSchema = z.object({
  product_name: z.string().min(1),
  hook_3s: z.string().min(1),
  body_copy: z.string().min(1),
  cta: z.string().min(1),
  duration_seconds: z.number().int().min(15).max(60),
  verified_claims_only: z.literal(true),
})
export type TrackBScriptFile = z.infer<typeof TrackBScriptFileSchema>

export const TrackBMetadataFileSchema = z.object({
  title: z.string().min(1).max(150),
  description: z.string().min(1),
  caption: z.string().min(1).max(2200),
  hashtags: z.array(z.string().min(1)).min(1),
  platforms: z.array(z.enum(['youtube_shorts', 'facebook_reels', 'instagram_reels', 'tiktok'])).min(1),
})
export type TrackBMetadataFile = z.infer<typeof TrackBMetadataFileSchema>

/** Nama file yang wajib ada di folder Drive Track B (lihat Phase 4). */
export const TRACK_B_DELIVERABLE_NAMES = [
  'video.mp4',
  'thumbnail.png',
  'caption.txt',
  'product_research.json',
  'script.txt',
  'metadata.json',
] as const
