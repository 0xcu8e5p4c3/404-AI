import assert from 'node:assert/strict'
import test from 'node:test'
import { MuseProvider } from '../workers/ai-worker/provider.js'

const input = {
  employee: { slug: 'worker-12345678', name: 'Rangga', role: 'Story & Script Writer' },
  skills: [], history: [{ sender: 'owner', body: 'Arahan awal' }], text: 'Buat draft.',
}
const signal = new AbortController().signal

test('MuseProvider sends the selected model to Meta Model API and maps completed output and usage', async () => {
  const provider = new MuseProvider('muse-spark-1.3', 'fixture', async (url, options) => {
    assert.equal(url, 'https://api.meta.ai/v1/chat/completions')
    assert.equal(new Headers(options?.headers).get('Authorization'), 'Bearer fixture')
    const body = JSON.parse(String(options?.body))
    assert.equal(body.model, 'muse-spark-1.3')
    assert.equal(body.stream, false)
    assert.equal(body.messages[0].role, 'system')
    // System prompt netral: nama/deskripsi pekerja hanya tampilan aplikasi,
    // tidak ada persona/peran/output contract yang memengaruhi agent.
    assert.doesNotMatch(body.messages[0].content, /Rangga|Story & Script Writer|Persona|Majelis/)
    assert.match(body.messages[0].content, /draft Bahasa Indonesia/)
    assert.equal(body.messages.at(-1).content, input.text)
    return Response.json({
      choices: [{ finish_reason: 'stop', message: { content: ' Draft siap. ' } }],
      usage: { prompt_tokens: 20, completion_tokens: 4 },
    })
  })
  assert.equal(provider.name, 'muse')
  assert.deepEqual(await provider.draft(input, signal), { text: 'Draft siap.', inputTokens: 20, outputTokens: 4 })
})

test('MuseProvider rejects a non-stop finish reason', async () => {
  const provider = new MuseProvider('muse-spark-1.3', 'fixture', async () => {
    return Response.json({
      choices: [{ finish_reason: 'length', message: { content: 'Draft terpotong.' } }],
      usage: { prompt_tokens: 20, completion_tokens: 4 },
    })
  })
  await assert.rejects(provider.draft(input, signal))
})

test('MuseProvider rejects an unavailable provider response', async () => {
  const provider = new MuseProvider('muse-spark-1.3', 'fixture', async () => {
    return new Response('error', { status: 401 })
  })
  await assert.rejects(provider.draft(input, signal), /PROVIDER_UNAVAILABLE/)
})
