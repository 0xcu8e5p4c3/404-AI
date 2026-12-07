import assert from 'node:assert/strict'
import test from 'node:test'
import { AnthropicProvider, OpenRouterProvider } from '../workers/ai-worker/provider.js'

const input = {
  employee: { name: 'Rangga', role: 'Story & Script Writer' },
  skills: [], history: [{ sender: 'owner', body: 'Arahan awal' }], text: 'Buat draft.',
}
const signal = new AbortController().signal

test('OpenRouter sends the selected model and maps completed output and usage', async () => {
  const provider = new OpenRouterProvider('anthropic/example', 'fixture', async (url, options) => {
    assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions')
    assert.equal(new Headers(options?.headers).get('Authorization'), 'Bearer fixture')
    const body = JSON.parse(String(options?.body))
    assert.equal(body.model, 'anthropic/example')
    assert.equal(body.messages[0].role, 'system')
    assert.equal(body.messages.at(-1).content, input.text)
    return Response.json({
      choices: [{ finish_reason: 'stop', message: { content: ' Draft siap. ' } }],
      usage: { prompt_tokens: 20, completion_tokens: 4 },
    })
  })
  assert.deepEqual(await provider.draft(input, signal), { text: 'Draft siap.', inputTokens: 20, outputTokens: 4 })
})

test('Anthropic sends a separate system prompt and only accepts completed text', async () => {
  let stopReason = 'end_turn'
  const provider = new AnthropicProvider('claude-example', 'fixture', async (url, options) => {
    assert.equal(url, 'https://api.anthropic.com/v1/messages')
    const headers = new Headers(options?.headers)
    assert.equal(headers.get('x-api-key'), 'fixture')
    assert.equal(headers.get('anthropic-version'), '2023-06-01')
    const body = JSON.parse(String(options?.body))
    assert.match(body.system, /Rangga/)
    assert.equal(body.messages[0].role, 'user')
    return Response.json({
      stop_reason: stopReason,
      content: [{ type: 'text', text: 'Draft ' }, { type: 'text', text: 'Claude.' }],
      usage: { input_tokens: 23, output_tokens: 5 },
    })
  })
  assert.deepEqual(await provider.draft(input, signal), { text: 'Draft Claude.', inputTokens: 23, outputTokens: 5 })
  stopReason = 'max_tokens'
  await assert.rejects(provider.draft(input, signal))
})
