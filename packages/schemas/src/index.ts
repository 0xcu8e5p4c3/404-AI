import { z } from 'zod'

export const TrackSchema = z.enum(['A', 'B', 'SHARED'])

export const AgentEnvelopeStatusSchema = z.enum([
  'queued',
  'running',
  'completed',
  'failed',
  'review_required',
])

/**
 * Section 10: Validated JSON Contract for all inter-agent communication.
 */
export const AgentEnvelopeSchema = z.object({
  job_id: z.string().min(1),
  track: TrackSchema,
  agent: z.string().min(1),
  status: AgentEnvelopeStatusSchema,
  input: z.record(z.string(), z.unknown()),
  output: z.record(z.string(), z.unknown()),
  errors: z.array(z.string()),
  created_at: z.string().min(1),
})
export type AgentEnvelope = z.infer<typeof AgentEnvelopeSchema>

/** 1. Muse — Admin & Orchestrator */
export const OrchestrationDirectiveSchema = z.object({
  track: z.enum(['A', 'B']),
  objective: z.string().min(1),
  next_agent: z.enum(['arya', 'danu']),
  pipeline_steps: z.array(z.string().min(1)).min(1),
  deliverable_target: z.string().min(1),
  notes: z.string().default(''),
})

/** 2. Arya — Production Planner */
export const ProductionPlanSchema = z.object({
  track: z.enum(['A', 'B']),
  video_count: z.number().int().min(1).max(10),
  stages: z.array(
    z.object({
      step: z.number().int().positive(),
      agent: z.string().min(1),
      deliverable: z.string().min(1),
      definition_of_done: z.string().min(1),
    }),
  ).min(1),
  priority: z.enum(['low', 'normal', 'high']).default('normal'),
})

/** 3. Danu — Market & Data Analyst */
export const MarketResearchSchema = z.object({
  track: z.enum(['A', 'B']),
  keywords: z.array(z.string().min(1)).min(1),
  trends: z.array(z.string().min(1)),
  products: z.array(
    z.object({
      product_id: z.string().min(1),
      name: z.string().min(1),
      price: z.number().nonnegative(),
      commission_rate: z.number().nonnegative(),
      sales_volume: z.number().nonnegative(),
      score: z.number().min(0).max(100),
      source: z.string().default('MOCK DATA'),
    }),
  ).default([]),
  summary: z.string().min(1),
})

/** 4. Baskara — Business Strategist */
export const BusinessRiskReportSchema = z.object({
  selected_product_id: z.string().min(1),
  selected_product_name: z.string().min(1),
  margin_assessment: z.string().min(1),
  risks: z.array(z.string()),
  claim_guidelines: z.array(z.string()).min(1),
  feasible: z.boolean(),
})

/** 5. Rangga — Story & Script Writer */
export const StoryScriptSchema = z.object({
  stories: z.array(
    z.object({
      index: z.number().int().min(1).max(5),
      title: z.string().min(1),
      duration_seconds: z.number().int().min(30).max(60),
      hook: z.string().min(1),
      narration: z.string().min(1),
      cta: z.string().default(''),
    }),
  ).min(1),
})

/** 6. Kael — Hook & Affiliate Copywriter */
export const AffiliateScriptSchema = z.object({
  product_name: z.string().min(1),
  hook_3s: z.string().min(1),
  body_copy: z.string().min(1),
  cta: z.string().min(1),
  duration_seconds: z.number().int().min(15).max(60),
  verified_claims_only: z.literal(true),
})

/** 7. Nara — Visual & Creative Director */
export const VisualProductionSchema = z.object({
  visual_style: z.string().min(1),
  aspect_ratio: z.literal('9:16').default('9:16'),
  scenes: z.array(
    z.object({
      scene_id: z.string().min(1),
      duration_seconds: z.number().positive(),
      camera: z.string().min(1),
      lighting: z.string().min(1),
      image_prompt: z.string().min(1),
      subtitle_text: z.string().min(1),
    }),
  ).min(1),
  thumbnail_prompt: z.string().min(1),
})

/** 8. Bayu — Remotion Production Mapper */
export const RemotionPropsSchema = z.object({
  template: z.string().min(1),
  width: z.literal(1080).default(1080),
  height: z.literal(1920).default(1920),
  fps: z.literal(30).default(30),
  watermark: z.string().default('Majelis AI'),
  scenes: z.array(
    z.object({
      id: z.string().min(1),
      durationFrames: z.number().int().positive(),
      narration: z.string().min(1),
      background: z.string().default('#0A0A0A'),
    }),
  ).min(1),
})

/** 10. Gading — SEO & Metadata Specialist */
export const MetadataCaptionSchema = z.object({
  title: z.string().min(1).max(150),
  description: z.string().min(1),
  caption: z.string().min(1).max(2200),
  hashtags: z.array(z.string().min(1)).min(1),
  platforms: z.array(z.enum(['youtube_shorts', 'facebook_reels', 'instagram_reels', 'tiktok'])).min(1),
})

/** 11. Darma — Quality Control */
export const QCReportSchema = z.object({
  decision: z.enum(['LULUS', 'REVISI']),
  checks: z.object({
    script_match: z.boolean(),
    audio_quality: z.boolean(),
    subtitle_sync: z.boolean(),
    visual_quality: z.boolean(),
    duration_valid: z.boolean(),
    metadata_valid: z.boolean(),
    claims_compliant: z.boolean(),
  }),
  reasons: z.array(z.string().min(1)).min(1),
  evidence: z.array(z.string().min(1)).min(1),
})

/** Memory Schemas */
export const CoreMemorySchema = z.object({
  owner_preferences: z.string().max(4000).default(''),
  visual_style: z.string().max(2000).default(''),
  production_rules: z.string().max(4000).default(''),
})
export type CoreMemory = z.infer<typeof CoreMemorySchema>

export const RoomMemorySchema = z.object({
  room_key: z.string().trim().min(1).max(64),
  context_summary: z.string().max(6000).default(''),
  pinned_facts: z.array(z.string().max(500)).max(25).default([]),
})
export type RoomMemory = z.infer<typeof RoomMemorySchema>

export const AGENT_OUTPUT_SCHEMAS: Record<string, z.ZodTypeAny> = {
  muse: OrchestrationDirectiveSchema,
  arya: ProductionPlanSchema,
  danu: MarketResearchSchema,
  baskara: BusinessRiskReportSchema,
  rangga: StoryScriptSchema,
  kael: AffiliateScriptSchema,
  nara: VisualProductionSchema,
  bayu: RemotionPropsSchema,
  gading: MetadataCaptionSchema,
  darma: QCReportSchema,
}

export function extractJsonFromText(raw: string): unknown {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '').trim()
  return JSON.parse(cleaned)
}

export function validateAgentOutput(agentSlug: string, rawText: string) {
  const schema = AGENT_OUTPUT_SCHEMAS[agentSlug]
  if (!schema) {
    return { ok: true as const, data: { raw: rawText } }
  }
  try {
    const parsed = extractJsonFromText(rawText)
    const result = schema.safeParse(parsed)
    if (!result.success) {
      return {
        ok: false as const,
        errors: result.error.issues.map(issue => `${issue.path.join('.') || 'root'}: ${issue.message}`),
      }
    }
    return { ok: true as const, data: result.data as Record<string, unknown> }
  } catch (err) {
    return {
      ok: false as const,
      errors: [err instanceof Error ? err.message : 'Output bukan JSON yang valid.'],
    }
  }
}
