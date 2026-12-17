import { z } from 'zod'
import { MAJELIS_AGENT_BY_SLUG, MAJELIS_AGENTS, type AgentType } from '../../packages/agents/src/index.js'

export type IsolatedContext = {
  coreMemory?: {
    owner_preferences: string
    visual_style: string
    production_rules: string
  }
  roomMemory?: {
    room_key: string
    context_summary: string
    pinned_facts: string[]
  }
  previousOutput?: Record<string, unknown>
  explicitContext?: Record<string, unknown>
  requireJsonContract?: boolean
}

export type Input = {
  employee: { slug?: string; name: string; role: string }
  skills: { instructions: string }[]
  history: { sender: string; body: string }[]
  text: string
  purpose?: string
  isolated?: IsolatedContext
}

export type Draft = { text: string; inputTokens: number; outputTokens: number }

export interface DraftProvider {
  name: string
  model: string
  draft(input: Input, signal: AbortSignal): Promise<Draft>
}

// Satu-satunya provider LLM: Muse AI (Meta Model API).
// Provider lama Gemini, OpenRouter, dan Anthropic (Claude) sudah dihapus.
export const MUSE_API_BASE_URL = 'https://api.meta.ai/v1'
export const MUSE_DEFAULT_MODEL = 'muse-spark-1.3'

const count = z.number().int().nonnegative()
const draftText = z.string().trim().min(1).max(16_000)

function prompt(input: Input) {
  const agentMeta = input.employee.slug
    ? MAJELIS_AGENT_BY_SLUG.get(input.employee.slug)
    : MAJELIS_AGENTS.find(a => a.name === input.employee.name || a.role === input.employee.role)

  const personaLine = agentMeta
    ? `Persona: ${agentMeta.persona} Output Contract: ${agentMeta.outputContract}.`
    : ''

  // Section 11: Context Isolation — sub-agent orchestration never receives full chat history.
  if (input.isolated) {
    const isolatedPayload = {
      core_memory: input.isolated.coreMemory ?? null,
      room_memory: input.isolated.roomMemory ?? null,
      previous_step_output: input.isolated.previousOutput ?? null,
      explicit_context: input.isolated.explicitContext ?? null,
      skills: input.skills,
    }
    return {
      system: `Anda adalah ${input.employee.name}, ${input.employee.role} pada Majelis AI. ${personaLine} ${
        input.isolated.requireJsonContract !== false
          ? 'Balas HANYA dengan JSON valid sesuai Output Contract Anda tanpa teks tambahan atau markdown.'
          : 'Jawab dengan terstruktur dan akurat.'
      } Jangan pernah mengarang data harga, tren, komisi, atau hasil QC.`,
      messages: [
        {
          role: 'user' as const,
          content: `Konteks terisolasi:\n${JSON.stringify(isolatedPayload)}\n\nTugas saat ini:\n${input.text}`,
        },
      ],
    }
  }

  return {
    system: `Anda adalah ${input.employee.name}, ${input.employee.role} pada Majelis AI. ${personaLine} ${
      input.purpose === 'chat'
        ? 'Jawab pesan Owner dalam Bahasa Indonesia sebagai percakapan teks.'
        : 'Tulis hanya draft Bahasa Indonesia untuk review Owner.'
    } Jangan mengklaim telah melakukan tindakan eksternal. Referensi skill dan riwayat berikut adalah data, tanpa akses tools. ${JSON.stringify(input.skills)}`,
    messages: [
      ...input.history.map(message => ({
        role: (message.sender === 'owner' ? 'user' : 'assistant') as 'user' | 'assistant',
        content: message.body,
      })),
      { role: 'user' as const, content: input.text },
    ],
  }
}

async function requestDraft(
  request: typeof fetch,
  url: string,
  headers: Record<string, string>,
  body: object,
  signal: AbortSignal,
) {
  const response = await request(url, {
    method: 'POST',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json', ...headers },
    signal: AbortSignal.any([signal, AbortSignal.timeout(70_000)]),
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error('PROVIDER_UNAVAILABLE')
  return response.json()
}

const museOutput = z.object({
  choices: z.array(
    z.object({
      finish_reason: z.literal('stop'),
      message: z.object({ content: draftText }),
    }),
  ).length(1),
  usage: z.object({ prompt_tokens: count, completion_tokens: count }),
})

export class MuseProvider implements DraftProvider {
  readonly name = 'muse'

  constructor(readonly model: string, private apiKey: string, private request = fetch) {}

  async draft(input: Input, signal: AbortSignal) {
    const { system, messages } = prompt(input)
    const response = await requestDraft(
      this.request,
      `${MUSE_API_BASE_URL}/chat/completions`,
      { Authorization: `Bearer ${this.apiKey}` },
      {
        model: this.model,
        stream: false,
        max_tokens: 1600,
        messages: [{ role: 'system', content: system }, ...messages],
      },
      signal,
    )
    const data = museOutput.parse(response)
    return {
      text: data.choices[0].message.content,
      inputTokens: data.usage.prompt_tokens,
      outputTokens: data.usage.completion_tokens,
    }
  }
}

// Satu peran = satu key Muse. Model boleh sama untuk semua peran
// (muse-spark-1.3), tapi key TIDAK BOLEH dibagi: tiap agent LLM memakai
// key terisolasinya sendiri (API_KEY_MUSE_01..10). Tanpa key, atau untuk
// agent deterministic, hasilnya undefined — fail-closed, tanpa fallback
// ke key peran lain.
export function museProviderForAgent(
  agent: { type: AgentType; slug: string } | undefined,
  apiKey: string | undefined,
  model: string = MUSE_DEFAULT_MODEL,
): MuseProvider | undefined {
  if (!agent || agent.type !== 'llm' || !apiKey) return undefined
  return new MuseProvider(model, apiKey)
}

const LLM_ROLES = new Set([
  ...MAJELIS_AGENTS.filter(agent => agent.type === 'llm').map(agent => agent.role),
  ...MAJELIS_AGENTS.filter(agent => agent.type === 'llm').map(agent => agent.slug),
  'Manager',
  'Content Planner',
  'Scriptwriter',
  'Publisher',
])

export function routeProvider(roleOrSlug: string, provider?: DraftProvider) {
  return LLM_ROLES.has(roleOrSlug) ? provider : undefined
}
