import { MAJELIS_AGENT_BY_SLUG } from './index.js'
import {
  AgentEnvelopeSchema,
  validateAgentOutput,
  type AgentEnvelope,
  type CoreMemory,
  type RoomMemory,
} from '../../schemas/src/index.js'
import type { DraftProvider, Input } from '../../../workers/ai-worker/provider.js'

export const TRACK_A_PIPELINE = [
  'arya',
  'danu',
  'rangga',
  'nara',
  'bayu',
  'tantra',
  'gading',
  'darma',
  'surya',
] as const

export const TRACK_B_PIPELINE = [
  'danu',
  'baskara',
  'kael',
  'nara',
  'bayu',
  'tantra',
  'gading',
  'darma',
  'surya',
] as const

export function detectTrackFromCommand(command: string): 'A' | 'B' {
  const lower = command.toLowerCase()
  const affiliateSignals = ['tiktok', 'affiliate', 'produk', 'komisi', 'promosi', 'jualan', 'track b']
  if (affiliateSignals.some(token => lower.includes(token))) return 'B'
  return 'A'
}

export function buildIsolatedAgentInput(params: {
  agentSlug: string
  taskText: string
  coreMemory?: CoreMemory
  roomMemory?: RoomMemory
  previousOutput?: Record<string, unknown>
  explicitContext?: Record<string, unknown>
  skills?: { instructions: string }[]
}): Input {
  const agent = MAJELIS_AGENT_BY_SLUG.get(params.agentSlug)
  if (!agent) {
    throw new Error(`Agent tidak dikenal: ${params.agentSlug}`)
  }
  return {
    employee: { slug: agent.slug, name: agent.name, role: agent.role },
    skills: params.skills ?? [],
    // Section 11: Never pass full conversation history to sub-agents.
    history: [],
    text: params.taskText,
    purpose: 'orchestration',
    isolated: {
      coreMemory: params.coreMemory,
      roomMemory: params.roomMemory,
      previousOutput: params.previousOutput,
      explicitContext: params.explicitContext,
      requireJsonContract: true,
    },
  }
}

export class MuseOrchestrator {
  planJob(command: string, forcedTrack?: 'A' | 'B') {
    const track = forcedTrack ?? detectTrackFromCommand(command)
    const pipelineSteps = track === 'A' ? [...TRACK_A_PIPELINE] : [...TRACK_B_PIPELINE]
    return {
      track,
      objective: command.trim(),
      // Muse never dispatches all agents at once; only the first step is queued.
      next_agent: pipelineSteps[0],
      pipeline_steps: pipelineSteps,
      deliverable_target:
        track === 'A'
          ? '5 video animasi vertikal 1080x1920 30fps di Google Drive Track A'
          : '1 video promosi TikTok Affiliate lolos QC di Google Drive Track B',
    }
  }

  async executeAgentStep(params: {
    jobId: string
    track: 'A' | 'B' | 'SHARED'
    agentSlug: string
    taskText: string
    stepInput: Record<string, unknown>
    coreMemory?: CoreMemory
    roomMemory?: RoomMemory
    previousOutput?: Record<string, unknown>
    explicitContext?: Record<string, unknown>
    provider: DraftProvider
    signal: AbortSignal
  }): Promise<{ envelope: AgentEnvelope; inputTokens: number; outputTokens: number }> {
    const agent = MAJELIS_AGENT_BY_SLUG.get(params.agentSlug)
    if (!agent) {
      throw new Error(`Agent tidak ditemukan: ${params.agentSlug}`)
    }
    if (agent.type === 'deterministic') {
      throw new Error(`${agent.name} adalah Deterministic Engineer dan tidak boleh dipanggil melalui LLM.`)
    }

    const isolatedInput = buildIsolatedAgentInput({
      agentSlug: params.agentSlug,
      taskText: params.taskText,
      coreMemory: params.coreMemory,
      roomMemory: params.roomMemory,
      previousOutput: params.previousOutput,
      explicitContext: params.explicitContext,
    })

    const draft = await params.provider.draft(isolatedInput, params.signal)
    const validation = validateAgentOutput(params.agentSlug, draft.text)

    const envelope = AgentEnvelopeSchema.parse({
      job_id: params.jobId,
      track: params.track,
      agent: agent.name,
      status: validation.ok ? 'completed' : 'failed',
      input: params.stepInput,
      output: validation.ok ? validation.data : {},
      errors: validation.ok ? [] : validation.errors,
      created_at: new Date().toISOString(),
    })

    return {
      envelope,
      inputTokens: draft.inputTokens,
      outputTokens: draft.outputTokens,
    }
  }
}
