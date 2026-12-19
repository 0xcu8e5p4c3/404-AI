import assert from 'node:assert/strict'
import test from 'node:test'
import { LLM_AGENT_CREDENTIAL_PROVIDERS, MAJELIS_AGENT_BY_SLUG, MAJELIS_AGENTS } from '../packages/agents/src/index.js'
import { providerName } from '../apps/backend-api/src/profile-secrets.js'

test('Majelis AI Phase 1: 12-agent roster, roles, types, and isolated API key mapping', () => {
  assert.equal(MAJELIS_AGENTS.length, 12)

  const expectedSlugs = [
    'muse',
    'arya',
    'danu',
    'baskara',
    'rangga',
    'kael',
    'nara',
    'bayu',
    'tantra',
    'gading',
    'darma',
    'surya',
  ]
  assert.deepEqual(MAJELIS_AGENTS.map(agent => agent.slug), expectedSlugs)

  // Keputusan Owner 2026-12-19: semua 12 peran adalah agent LLM,
  // tidak ada lagi peran deterministic/sistem-saja.
  const llmAgents = MAJELIS_AGENTS.filter(agent => agent.type === 'llm')
  const deterministicAgents = MAJELIS_AGENTS.filter(agent => agent.type === 'deterministic')

  assert.equal(llmAgents.length, 12)
  assert.equal(deterministicAgents.length, 0)

  assert.equal(LLM_AGENT_CREDENTIAL_PROVIDERS.length, 12)
  assert.equal(new Set(LLM_AGENT_CREDENTIAL_PROVIDERS).size, 12)
  // Pemetaan key 01-10 tidak berubah; Tantra=11, Surya=12.
  assert.deepEqual(
    llmAgents.map(agent => agent.apiKeyEnv),
    [
      'API_KEY_MUSE_01',
      'API_KEY_MUSE_02',
      'API_KEY_MUSE_03',
      'API_KEY_MUSE_04',
      'API_KEY_MUSE_05',
      'API_KEY_MUSE_06',
      'API_KEY_MUSE_07',
      'API_KEY_MUSE_08',
      'API_KEY_MUSE_11',
      'API_KEY_MUSE_09',
      'API_KEY_MUSE_10',
      'API_KEY_MUSE_12',
    ],
  )
  assert.equal(MAJELIS_AGENT_BY_SLUG.get('tantra')?.credentialProvider, 'api_key_muse_11')
  assert.equal(MAJELIS_AGENT_BY_SLUG.get('surya')?.credentialProvider, 'api_key_muse_12')

  assert.equal(MAJELIS_AGENT_BY_SLUG.get('muse')?.role, 'Admin & Orchestrator')
  assert.equal(MAJELIS_AGENT_BY_SLUG.get('darma')?.role, 'Quality Control')
})

test('Majelis AI Phase 1: credential schema menerima API_KEY_MUSE_01..12 dan menolak key bersama', () => {
  // Tidak ada lagi provider bersama 'muse' — satu key per peran.
  assert.throws(() => providerName.parse('muse'))
  for (const provider of LLM_AGENT_CREDENTIAL_PROVIDERS) {
    assert.equal(providerName.parse(provider), provider)
  }
})
