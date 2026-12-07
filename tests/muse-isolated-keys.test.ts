import assert from 'node:assert/strict'
import test from 'node:test'
import { MAJELIS_AGENT_BY_SLUG, MAJELIS_AGENTS } from '../packages/agents/src/index.js'
import { MuseProvider, museProviderForAgent, routeProvider } from '../workers/ai-worker/provider.js'

const signal = new AbortController().signal
const inputFor = (slug: string) => ({
  employee: { slug, name: MAJELIS_AGENT_BY_SLUG.get(slug)?.name ?? slug, role: 'Peran' },
  skills: [],
  history: [],
  text: 'Buat draft.',
})

// Mock fetch yang mencatat header Authorization tiap panggilan.
function mockFetch(expectedKey: string) {
  return async (_url: unknown, options?: { headers?: unknown; body?: unknown }) => {
    assert.equal(new Headers(options?.headers as HeadersInit).get('Authorization'), `Bearer ${expectedKey}`)
    return Response.json({
      choices: [{ finish_reason: 'stop', message: { content: ' Draft siap. ' } }],
      usage: { prompt_tokens: 10, completion_tokens: 2 },
    })
  }
}

test('Isolasi key: draft Muse memakai Bearer key 01, draft Arya memakai Bearer key 02', async () => {
  const museKey = 'key-muse-01'
  const aryaKey = 'key-arya-02'
  const museProvider = new MuseProvider('muse-spark-1.3', museKey, mockFetch(museKey) as typeof fetch)
  const aryaProvider = new MuseProvider('muse-spark-1.3', aryaKey, mockFetch(aryaKey) as typeof fetch)

  assert.deepEqual(await museProvider.draft(inputFor('muse'), signal), { text: 'Draft siap.', inputTokens: 10, outputTokens: 2 })
  assert.deepEqual(await aryaProvider.draft(inputFor('arya'), signal), { text: 'Draft siap.', inputTokens: 10, outputTokens: 2 })
})

test('Isolasi key: tiap peran LLM memetakan ke API_KEY_MUSE yang berbeda, tanpa key bersama', () => {
  const expected: Record<string, string> = {
    muse: 'API_KEY_MUSE_01',
    arya: 'API_KEY_MUSE_02',
    danu: 'API_KEY_MUSE_03',
    baskara: 'API_KEY_MUSE_04',
    rangga: 'API_KEY_MUSE_05',
    kael: 'API_KEY_MUSE_06',
    nara: 'API_KEY_MUSE_07',
    bayu: 'API_KEY_MUSE_08',
    gading: 'API_KEY_MUSE_09',
    darma: 'API_KEY_MUSE_10',
  }
  const llmAgents = MAJELIS_AGENTS.filter(agent => agent.type === 'llm')
  assert.equal(llmAgents.length, 10)
  const seen = new Set<string>()
  for (const agent of llmAgents) {
    assert.equal(agent.apiKeyEnv, expected[agent.slug])
    assert.equal(agent.credentialProvider, expected[agent.slug].toLowerCase())
    assert(!seen.has(agent.apiKeyEnv!), `key ${agent.apiKeyEnv} dipakai lebih dari satu peran`)
    seen.add(agent.apiKeyEnv!)
  }
  // Tantra dan Surya deterministic: tanpa LLM dan tanpa key.
  for (const slug of ['tantra', 'surya']) {
    const agent = MAJELIS_AGENT_BY_SLUG.get(slug)!
    assert.equal(agent.type, 'deterministic')
    assert.equal(agent.apiKeyEnv, null)
    assert.equal(agent.credentialProvider, null)
  }
})

test('Isolasi key: peran yang key-nya tidak dipasang mendapat provider undefined, bukan key peran lain', () => {
  const gading = MAJELIS_AGENT_BY_SLUG.get('gading')!
  // Key Gading tidak dipasang → undefined, meski key Muse (01) dan Arya (02) ada.
  assert.equal(museProviderForAgent(gading, undefined), undefined)
  assert.equal(routeProvider('gading', museProviderForAgent(gading, undefined)), undefined)
  // Deterministic: Tantra tetap undefined meski ada key yang dilewatkan.
  assert.equal(museProviderForAgent(MAJELIS_AGENT_BY_SLUG.get('tantra'), 'key-apa-pun'), undefined)
  // Agent tidak dikenal: undefined.
  assert.equal(museProviderForAgent(undefined, 'key-apa-pun'), undefined)
  // Peran yang key-nya ada mendapat provider dengan model yang sama (model boleh sama, key tidak).
  const muse = museProviderForAgent(MAJELIS_AGENT_BY_SLUG.get('muse'), 'key-muse-01')
  assert.ok(muse)
  assert.equal(muse.model, 'muse-spark-1.3')
})
