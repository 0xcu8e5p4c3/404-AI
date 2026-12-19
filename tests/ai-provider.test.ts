import assert from 'node:assert/strict'
import test from 'node:test'
import {
  Muse2ApiProvider,
  ProviderError,
  isMuse2ApiConfigured,
  muse2ApiConfigFromEnv,
  muse2ApiProviderForWorker,
  normalizeMuse2ApiEndpoint,
  type Muse2ApiConfig,
  type ProviderFailureReason,
} from '../workers/ai-worker/provider.js'

const input = {
  employee: { slug: 'worker-12345678', name: 'Rangga', role: 'Story & Script Writer' },
  skills: [],
  history: [
    { sender: 'owner', body: 'Arahan awal' },
    { sender: 'employee', body: 'Siap, saya catat.' },
  ],
  text: 'Buat draft.',
}
const signal = new AbortController().signal
const config: Muse2ApiConfig = {
  baseUrl: 'https://muse2api.example',
  model: 'configured-model',
}

function providerWith(
  request: (url: string, options?: RequestInit) => Promise<Response>,
  providerConfig: Muse2ApiConfig = config,
) {
  return new Muse2ApiProvider(providerConfig, 'worker-secret', {
    request: request as typeof fetch,
    retryDelayMs: 0,
  })
}

function okResponse(
  content = 'Draft siap.',
  finishReason = 'stop',
  usage: { prompt_tokens: number; completion_tokens: number } | null | 'absent' = {
    prompt_tokens: 20,
    completion_tokens: 4,
  },
) {
  return Response.json({
    choices: [{ finish_reason: finishReason, message: { content } }],
    ...(usage === 'absent' ? {} : { usage }),
  })
}

async function assertProviderFailure(promise: Promise<unknown>, reason: ProviderFailureReason) {
  await assert.rejects(
    promise,
    error => error instanceof ProviderError
      && error.reason === reason
      && !error.message.includes('worker-secret'),
  )
}

test('normalizeMuse2ApiEndpoint adds /v1 exactly once', () => {
  const expected = 'https://muse2api.example/v1/chat/completions'
  assert.equal(normalizeMuse2ApiEndpoint('https://muse2api.example'), expected)
  assert.equal(normalizeMuse2ApiEndpoint('https://muse2api.example/'), expected)
  assert.equal(normalizeMuse2ApiEndpoint('https://muse2api.example/v1'), expected)
  assert.equal(normalizeMuse2ApiEndpoint('https://muse2api.example/v1/'), expected)
  assert.equal(normalizeMuse2ApiEndpoint('https://muse2api.example/v1/chat/completions'), expected)
  assert.equal(
    normalizeMuse2ApiEndpoint('https://muse2api.example/custom/'),
    'https://muse2api.example/custom/v1/chat/completions',
  )
  assert.equal(normalizeMuse2ApiEndpoint(undefined), undefined)
  assert.equal(normalizeMuse2ApiEndpoint(''), undefined)
  assert.equal(normalizeMuse2ApiEndpoint('bukan-url'), undefined)
  assert.equal(normalizeMuse2ApiEndpoint('ftp://muse2api.example'), undefined)
  assert.equal(normalizeMuse2ApiEndpoint('https://user:pass@muse2api.example'), undefined)
})

test('Muse2Api config comes from MUSE2API_BASE_URL and MUSE2API_MODEL env only', () => {
  const fromEnv = muse2ApiConfigFromEnv({
    MUSE2API_BASE_URL: 'https://muse2api.example/v1/',
    MUSE2API_MODEL: 'env-model',
    MUSE2API_API_KEY: 'must-not-be-read',
  })
  assert.deepEqual(fromEnv, {
    baseUrl: 'https://muse2api.example/v1/',
    model: 'env-model',
  })
  assert.equal(isMuse2ApiConfigured(fromEnv), true)
  assert.equal(isMuse2ApiConfigured({ baseUrl: 'https://muse2api.example' }), false)
  assert.equal(isMuse2ApiConfigured({ model: 'env-model' }), false)
})

test('Muse2ApiProvider sends worker key, env model, neutral prompt, and multi-turn history', async () => {
  const provider = providerWith(async (url, options) => {
    assert.equal(url, 'https://muse2api.example/v1/chat/completions')
    assert.equal(options?.method, 'POST')
    assert.equal(new Headers(options?.headers).get('Authorization'), 'Bearer worker-secret')
    assert.equal(new Headers(options?.headers).get('Content-Type'), 'application/json')
    assert.doesNotMatch(String(options?.body), /worker-secret/)

    const body = JSON.parse(String(options?.body))
    assert.equal(body.model, 'configured-model')
    assert.equal(body.stream, false)
    assert.equal(body.max_tokens, 1600)
    assert.equal('temperature' in body, false)
    assert.equal('top_p' in body, false)
    assert.deepEqual(body.messages.map((message: { role: string }) => message.role), [
      'system',
      'user',
      'assistant',
      'user',
    ])
    assert.deepEqual(body.messages.slice(1).map((message: { content: string }) => message.content), [
      'Arahan awal',
      'Siap, saya catat.',
      'Buat draft.',
    ])
    // System prompt netral: nama/deskripsi pekerja hanya tampilan aplikasi,
    // tidak ada persona/peran/output contract yang memengaruhi agent.
    assert.doesNotMatch(body.messages[0].content, /Rangga|Story & Script Writer|Persona|Majelis/)
    assert.match(body.messages[0].content, /draft Bahasa Indonesia/)
    return okResponse(' Draft siap. ')
  })

  assert.equal(provider.name, 'muse2api')
  assert.equal(provider.model, 'configured-model')
  assert.deepEqual(await provider.draft(input, signal), {
    text: 'Draft siap.',
    inputTokens: 20,
    outputTokens: 4,
  })
})

test('Muse2ApiProvider keeps JSON instruction for report purpose', async () => {
  const provider = providerWith(async (_url, options) => {
    const body = JSON.parse(String(options?.body))
    assert.match(body.messages[0].content, /JSON report/)
    assert.doesNotMatch(body.messages[0].content, /Rangga|Story & Script Writer|Persona/)
    return okResponse('{"platform":"yt_short"}')
  })
  const draft = await provider.draft({ ...input, purpose: 'report', text: 'Kirim report.' }, signal)
  assert.equal(draft.text, '{"platform":"yt_short"}')
})

test('Muse2ApiProvider accepts finish_reason length and absent or null usage', async () => {
  const withoutUsage = providerWith(async () => okResponse('Draft terpotong.', 'length', 'absent'))
  assert.deepEqual(await withoutUsage.draft(input, signal), {
    text: 'Draft terpotong.',
    inputTokens: 0,
    outputTokens: 0,
  })

  const nullUsage = providerWith(async () => okResponse('Draft siap.', 'stop', null))
  assert.deepEqual(await nullUsage.draft(input, signal), {
    text: 'Draft siap.',
    inputTokens: 0,
    outputTokens: 0,
  })
})

test('Muse2ApiProvider maps HTTP errors and retries only transient failures once', async () => {
  const cases: Array<[number, ProviderFailureReason, number]> = [
    [401, 'PROVIDER_UNAUTHORIZED', 1],
    [403, 'PROVIDER_FORBIDDEN', 1],
    [429, 'PROVIDER_RATE_LIMITED', 2],
    [500, 'PROVIDER_UNAVAILABLE', 2],
    [502, 'PROVIDER_UNAVAILABLE', 2],
    [503, 'PROVIDER_UNAVAILABLE', 2],
  ]

  for (const [status, reason, expectedCalls] of cases) {
    let calls = 0
    const provider = providerWith(async () => {
      calls++
      return new Response('upstream error detail', { status })
    })
    await assertProviderFailure(provider.draft(input, signal), reason)
    assert.equal(calls, expectedCalls, `HTTP ${status}`)
  }
})

test('Muse2ApiProvider succeeds after one transient HTTP failure', async () => {
  let calls = 0
  const provider = providerWith(async () => {
    calls++
    return calls === 1 ? new Response('busy', { status: 503 }) : okResponse('Berhasil setelah retry.')
  })
  assert.equal((await provider.draft(input, signal)).text, 'Berhasil setelah retry.')
  assert.equal(calls, 2)
})

test('Muse2ApiProvider maps timeout/network failures and retries at most once', async () => {
  let timeoutCalls = 0
  const timeoutProvider = providerWith(async () => {
    timeoutCalls++
    throw Object.assign(new Error('timed out'), { name: 'TimeoutError' })
  })
  await assertProviderFailure(timeoutProvider.draft(input, signal), 'PROVIDER_TIMEOUT')
  assert.equal(timeoutCalls, 2)

  let networkCalls = 0
  const networkProvider = providerWith(async () => {
    networkCalls++
    if (networkCalls === 1) throw new TypeError('fetch failed')
    return okResponse('Koneksi pulih.')
  })
  assert.equal((await networkProvider.draft(input, signal)).text, 'Koneksi pulih.')
  assert.equal(networkCalls, 2)
})

test('Muse2ApiProvider rejects unsupported finish reasons without retry', async () => {
  let calls = 0
  const provider = providerWith(async () => {
    calls++
    return okResponse('Tidak selesai.', 'content_filter')
  })
  await assertProviderFailure(provider.draft(input, signal), 'PROVIDER_UNAVAILABLE')
  assert.equal(calls, 1)
})

test('Muse2ApiProvider fails closed without env config and never calls fetch', async () => {
  let calls = 0
  const request = async () => {
    calls++
    return okResponse()
  }

  for (const incomplete of [
    {},
    { baseUrl: 'https://muse2api.example' },
    { model: 'configured-model' },
    { baseUrl: 'bukan-url', model: 'configured-model' },
    { baseUrl: 'https://muse2api.example', model: '   ' },
  ] satisfies Muse2ApiConfig[]) {
    const provider = providerWith(request, incomplete)
    await assertProviderFailure(provider.draft(input, signal), 'PROVIDER_NOT_CONFIGURED')
  }
  assert.equal(calls, 0)
  assert.equal(muse2ApiProviderForWorker(undefined, config), undefined)
})
