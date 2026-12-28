import assert from 'node:assert/strict'
import test from 'node:test'
import {
  MUSE2API_REQUEST_TIMEOUT_MS,
  Muse2ApiProvider,
  ProviderError,
  isMuse2ApiConfigured,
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
    logger: () => {},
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

test('Konfigurasi pekerja lengkap hanya bila Base URL valid dan Model terisi', () => {
  assert.equal(isMuse2ApiConfigured(config), true)
  assert.equal(isMuse2ApiConfigured({ baseUrl: 'https://muse2api.example' }), false)
  assert.equal(isMuse2ApiConfigured({ model: 'configured-model' }), false)
  assert.equal(isMuse2ApiConfigured({}), false)
})

test('Dua pekerja memakai Base URL, Model, dan API key masing-masing; env global tidak berpengaruh', async () => {
  const previous = {
    MUSE2API_BASE_URL: process.env.MUSE2API_BASE_URL,
    MUSE2API_MODEL: process.env.MUSE2API_MODEL,
    MUSE2API_API_KEY: process.env.MUSE2API_API_KEY,
  }
  process.env.MUSE2API_BASE_URL = 'https://env-global.example'
  process.env.MUSE2API_MODEL = 'env-model'
  process.env.MUSE2API_API_KEY = 'env-key-must-not-be-read'
  try {
    const seen: { url: string; authorization: string | null; model: string }[] = []
    const request = (async (url: string, options?: RequestInit) => {
      seen.push({
        url,
        authorization: new Headers(options?.headers).get('Authorization'),
        model: JSON.parse(String(options?.body)).model,
      })
      return okResponse()
    }) as typeof fetch

    const first = muse2ApiProviderForWorker(
      'worker-one-key',
      { baseUrl: 'https://satu.example', model: 'model-satu' },
      { request, retryDelayMs: 0, logger: () => {} },
    )
    const second = muse2ApiProviderForWorker(
      'worker-two-key',
      { baseUrl: 'https://dua.example/v1/', model: 'model-dua' },
      { request, retryDelayMs: 0, logger: () => {} },
    )
    await first!.draft(input, signal)
    await second!.draft(input, signal)

    assert.deepEqual(seen, [
      {
        url: 'https://satu.example/v1/chat/completions',
        authorization: 'Bearer worker-one-key',
        model: 'model-satu',
      },
      {
        url: 'https://dua.example/v1/chat/completions',
        authorization: 'Bearer worker-two-key',
        model: 'model-dua',
      },
    ])
  } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
})

test('Muse2ApiProvider sends worker key, worker model, neutral prompt, and multi-turn history', async () => {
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

test('Timeout default 120 detik dan timeout tidak di-retry; network cepat tetap retry sekali', async () => {
  assert.equal(MUSE2API_REQUEST_TIMEOUT_MS, 120_000)
  assert.equal(providerWith(async () => okResponse()).timeoutMs, 120_000)

  let timeoutCalls = 0
  const timeoutProvider = providerWith(async () => {
    timeoutCalls++
    throw Object.assign(new Error('timed out'), { name: 'TimeoutError' })
  })
  await assertProviderFailure(timeoutProvider.draft(input, signal), 'PROVIDER_TIMEOUT')
  assert.equal(timeoutCalls, 1)

  let networkCalls = 0
  const networkProvider = providerWith(async () => {
    networkCalls++
    if (networkCalls === 1) throw new TypeError('fetch failed')
    return okResponse('Koneksi pulih.')
  })
  assert.equal((await networkProvider.draft(input, signal)).text, 'Koneksi pulih.')
  assert.equal(networkCalls, 2)
})

test('Contoh respons Muse2API dari tugas terbaca menjadi jawaban assistant', async () => {
  const provider = providerWith(async () =>
    Response.json({
      id: 'chatcmpl-example',
      object: 'chat.completion',
      model: 'muse-spark-1.3-contributor',
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: 'TEST BERHASIL' },
          finish_reason: 'stop',
        },
      ],
      usage: { prompt_tokens: 10, completion_tokens: 3, total_tokens: 13 },
    }),
  )
  assert.deepEqual(await provider.draft(input, signal), {
    text: 'TEST BERHASIL',
    inputTokens: 10,
    outputTokens: 3,
  })
})

test('Content array parts digabung; finish_reason null/nilai lain diterima bila content valid', async () => {
  const arrayContent = providerWith(async () =>
    Response.json({
      choices: [
        {
          finish_reason: null,
          message: {
            role: 'assistant',
            content: [
              { type: 'text', text: 'Halo ' },
              { type: 'text', text: 'dunia.' },
            ],
          },
        },
      ],
    }),
  )
  assert.equal((await arrayContent.draft(input, signal)).text, 'Halo dunia.')

  const otherFinish = providerWith(async () => okResponse('Selesai dengan end_turn.', 'end_turn'))
  assert.equal((await otherFinish.draft(input, signal)).text, 'Selesai dengan end_turn.')
})

test('HTTP 200 tanpa jawaban valid adalah error, bukan draft kosong', async () => {
  const invalidPayloads: Array<() => Response> = [
    () => Response.json({ choices: [{ finish_reason: 'stop', message: { content: '' } }] }),
    () => Response.json({ choices: [{ finish_reason: 'stop', message: { content: '   ' } }] }),
    () => Response.json({ choices: [{ finish_reason: 'stop', message: { content: null } }] }),
    () => Response.json({ choices: [{ finish_reason: 'stop', message: {} }] }),
    () => Response.json({ choices: [] }),
    () => Response.json({}),
    () => new Response('bukan json', { status: 200, headers: { 'Content-Type': 'application/json' } }),
  ]
  for (const makeResponse of invalidPayloads) {
    let calls = 0
    const provider = providerWith(async () => {
      calls++
      return makeResponse()
    })
    await assertProviderFailure(provider.draft(input, signal), 'PROVIDER_UNAVAILABLE')
    assert.equal(calls, 1)
  }
})

test('Logging tahapan memuat endpoint, model, status, panjang jawaban — tanpa API key/isi pesan', async () => {
  const logs: string[] = []
  const provider = new Muse2ApiProvider(config, 'worker-secret', {
    request: (async () => okResponse('Jawaban tercatat.')) as typeof fetch,
    retryDelayMs: 0,
    logger: message => logs.push(message),
  })
  await provider.draft(input, signal)
  const joined = logs.join('\n')
  assert.match(joined, /request dimulai endpoint=muse2api\.example\/v1\/chat\/completions model=configured-model/)
  assert.match(joined, /respons diterima status=200/)
  assert.match(joined, /parsing berhasil panjang_jawaban=17/)
  assert.doesNotMatch(joined, /worker-secret|Buat draft|Arahan awal/)
})

test('Muse2ApiProvider fails closed when worker config is incomplete and never calls fetch', async () => {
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

test('field user memakai ID percakapan yang sama untuk pesan berurutan dan retry', async () => {
  const bodies: Array<Record<string, unknown>> = []
  let calls = 0
  const provider = providerWith(async (_url, options) => {
    bodies.push(JSON.parse(String(options?.body)))
    calls += 1
    // Attempt pertama gagal transien agar retry ikut teruji.
    return calls === 1 ? new Response(null, { status: 503 }) : okResponse()
  })
  const conversation = { ...input, conversation_id: 'conversation-123' }
  await provider.draft(conversation, signal)
  await provider.draft({ ...conversation, text: 'Pesan kedua.' }, signal)
  await provider.draft({ ...conversation, text: 'Pesan ketiga.' }, signal)
  assert.deepEqual(
    bodies.map(body => body.user),
    ['conversation-123', 'conversation-123', 'conversation-123', 'conversation-123'],
  )
})

test('percakapan berbeda memakai user berbeda; pekerja berbeda tetap terisolasi API key-nya', async () => {
  const seen: Array<{ user: unknown; authorization: string | null }> = []
  const request = async (_url: string, options?: RequestInit) => {
    seen.push({
      user: JSON.parse(String(options?.body)).user,
      authorization: new Headers(options?.headers).get('authorization'),
    })
    return okResponse()
  }
  const workerA = new Muse2ApiProvider(config, 'key-pekerja-a', {
    request: request as typeof fetch, retryDelayMs: 0, logger: () => {},
  })
  const workerB = new Muse2ApiProvider(config, 'key-pekerja-b', {
    request: request as typeof fetch, retryDelayMs: 0, logger: () => {},
  })
  await workerA.draft({ ...input, conversation_id: 'conversation-123' }, signal)
  await workerA.draft({ ...input, conversation_id: 'conversation-456' }, signal)
  await workerB.draft({ ...input, conversation_id: 'conversation-123' }, signal)
  assert.deepEqual(seen, [
    { user: 'conversation-123', authorization: 'Bearer key-pekerja-a' },
    { user: 'conversation-456', authorization: 'Bearer key-pekerja-a' },
    { user: 'conversation-123', authorization: 'Bearer key-pekerja-b' },
  ])
})
