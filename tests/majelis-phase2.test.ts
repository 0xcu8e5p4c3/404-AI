import assert from 'node:assert/strict'
import test from 'node:test'
import { buildIsolatedAgentInput, MuseOrchestrator } from '../packages/agents/src/orchestrator.js'
import { AgentEnvelopeSchema, validateAgentOutput } from '../packages/schemas/src/index.js'
import { GeminiProvider, routeProvider } from '../workers/ai-worker/provider.js'

test('Majelis AI Phase 2: Muse plans Track A and Track B without dispatching all agents at once', () => {
  const muse = new MuseOrchestrator()
  const planA = muse.planJob('Buatkan 5 video animasi tentang sejarah kopi Nusantara')
  assert.equal(planA.track, 'A')
  assert.equal(planA.next_agent, 'arya')
  assert.equal(planA.pipeline_steps[0], 'arya')
  assert.equal(planA.pipeline_steps.at(-1), 'surya')

  const planB = muse.planJob('Riset produk TikTok Affiliate skincare komisi tinggi')
  assert.equal(planB.track, 'B')
  assert.equal(planB.next_agent, 'danu')
  assert.equal(planB.pipeline_steps[0], 'danu')
})

test('Majelis AI Phase 2: Context Isolation excludes chat history and includes Core + Room Memory', () => {
  const input = buildIsolatedAgentInput({
    agentSlug: 'rangga',
    taskText: 'Buat 5 cerita vertikal',
    coreMemory: {
      owner_preferences: 'Bahasa Indonesia ringkas',
      visual_style: 'Grok Monochrome',
      production_rules: 'Durasi 30-60 detik',
    },
    roomMemory: {
      room_key: '#track-a-animation',
      context_summary: 'Fokus tema teknologi',
      pinned_facts: ['1080x1920 30fps'],
    },
    previousOutput: { keywords: ['ai', 'animasi'] },
  })

  assert.deepEqual(input.history, [])
  assert.equal(input.isolated?.coreMemory?.visual_style, 'Grok Monochrome')
  assert.equal(input.isolated?.roomMemory?.room_key, '#track-a-animation')
  assert.deepEqual(input.isolated?.previousOutput, { keywords: ['ai', 'animasi'] })
})

test('Majelis AI Phase 2: GeminiProvider + MuseOrchestrator executeAgentStep validates JSON Contract', async () => {
  let capturedUrl = ''
  let capturedHeaders: Record<string, string> = {}

  const mockFetch: typeof fetch = async (input, init) => {
    capturedUrl = String(input)
    capturedHeaders = (init?.headers ?? {}) as Record<string, string>
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    track: 'A',
                    video_count: 5,
                    stages: [
                      {
                        step: 1,
                        agent: 'danu',
                        deliverable: 'TrendResearchReport',
                        definition_of_done: '5 kata kunci tervalidasi',
                      },
                    ],
                    priority: 'high',
                  }),
                },
              ],
            },
          },
        ],
        usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 65 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )
  }

  const provider = new GeminiProvider('gemini-2.5-flash', 'secret-gemini-key', mockFetch)
  const muse = new MuseOrchestrator()

  const result = await muse.executeAgentStep({
    jobId: 'job_001',
    track: 'A',
    agentSlug: 'arya',
    taskText: 'Susun rencana produksi 5 video animasi',
    stepInput: { topic: 'Sejarah Kopi' },
    provider,
    signal: AbortSignal.timeout(5000),
  })

  assert.ok(capturedUrl.includes('gemini-2.5-flash:generateContent'))
  assert.equal(capturedHeaders['x-goog-api-key'], 'secret-gemini-key')
  assert.equal(result.inputTokens, 120)
  assert.equal(result.outputTokens, 65)
  assert.equal(result.envelope.status, 'completed')
  assert.equal(result.envelope.agent, 'Arya')
  assert.deepEqual(result.envelope.errors, [])
  assert.doesNotThrow(() => AgentEnvelopeSchema.parse(result.envelope))
})

test('Majelis AI Phase 2: Deterministic agents are blocked from LLM routing and invalid JSON fails contract', async () => {
  const dummyProvider = new GeminiProvider('gemini-2.5-flash', 'dummy')
  assert.equal(routeProvider('tantra', dummyProvider), undefined)
  assert.equal(routeProvider('surya', dummyProvider), undefined)
  assert.equal(routeProvider('muse', dummyProvider), dummyProvider)
  assert.equal(routeProvider('darma', dummyProvider), dummyProvider)

  const invalidQc = validateAgentOutput('darma', '{"decision":"MAYBE"}')
  assert.equal(invalidQc.ok, false)
  assert.ok(invalidQc.errors.length > 0)

  const muse = new MuseOrchestrator()
  await assert.rejects(() =>
    muse.executeAgentStep({
      jobId: 'job_002',
      track: 'A',
      agentSlug: 'tantra',
      taskText: 'Render video',
      stepInput: {},
      provider: dummyProvider,
      signal: AbortSignal.timeout(5000),
    }),
  )
})
