import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'

export type Input = {
  // Nama pekerja hanya label tampilan aplikasi; tidak dipakai di prompt.
  employee: { slug?: string; name: string; role?: string }
  skills: { instructions: string }[]
  history: { sender: string; body: string }[]
  text: string
  purpose?: string
}

export type Draft = { text: string; inputTokens: number; outputTokens: number }

export interface DraftProvider {
  name: string
  model: string
  draft(input: Input, signal: AbortSignal): Promise<Draft>
}

export type ProviderFailureReason =
  | 'PROVIDER_NOT_CONFIGURED'
  | 'PROVIDER_UNAUTHORIZED'
  | 'PROVIDER_FORBIDDEN'
  | 'PROVIDER_RATE_LIMITED'
  | 'PROVIDER_TIMEOUT'
  | 'PROVIDER_UNAVAILABLE'

export type ProviderResolutionFailure = { failureReason: ProviderFailureReason }

// Error provider hanya membawa kode alasan yang aman ditampilkan/disimpan.
// Detail respons upstream dan API key tidak pernah dimasukkan ke pesan error.
export class ProviderError extends Error {
  constructor(
    readonly reason: ProviderFailureReason,
    readonly retryable = false,
    readonly retryAfterMs?: number,
  ) {
    super(reason)
    this.name = 'ProviderError'
  }
}

export type Muse2ApiConfig = {
  baseUrl?: string
  model?: string
}

export type Muse2ApiProviderOptions = {
  request?: typeof fetch
  retryDelayMs?: number
  timeoutMs?: number
}

// Muse2API adalah satu-satunya provider LLM, melalui endpoint
// OpenAI-compatible. Endpoint dan model berasal dari environment AI worker;
// API key tetap milik masing-masing pekerja (diisi Owner saat add pekerja,
// tersimpan terenkripsi) — tidak ada key bersama dari environment dan tidak
// ada fallback antar-pekerja/provider.
export function muse2ApiConfigFromEnv(
  env: Record<string, unknown> = process.env,
): Muse2ApiConfig {
  return {
    baseUrl: typeof env.MUSE2API_BASE_URL === 'string' ? env.MUSE2API_BASE_URL : undefined,
    model: typeof env.MUSE2API_MODEL === 'string' ? env.MUSE2API_MODEL : undefined,
  }
}

// Normalisasi base URL menjadi endpoint Chat Completions dengan tepat satu
// segmen /v1. Contoh yang diterima:
// - https://domain.example
// - https://domain.example/
// - https://domain.example/v1
// - https://domain.example/v1/
// - https://domain.example/custom/v1/chat/completions
export function normalizeMuse2ApiEndpoint(baseUrl: string | undefined): string | undefined {
  const value = baseUrl?.trim()
  if (!value) return undefined

  let url: URL
  try {
    url = new URL(value)
  } catch {
    return undefined
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) {
    return undefined
  }

  url.search = ''
  url.hash = ''
  let pathname = url.pathname.replace(/\/+$/, '')
  if (pathname.endsWith('/chat/completions')) {
    pathname = pathname.slice(0, -'/chat/completions'.length).replace(/\/+$/, '')
  }
  if (!pathname.endsWith('/v1')) pathname += '/v1'
  url.pathname = `${pathname}/chat/completions`
  return url.toString()
}

export function isMuse2ApiConfigured(config: Muse2ApiConfig): boolean {
  return Boolean(normalizeMuse2ApiEndpoint(config.baseUrl) && config.model?.trim())
}

const count = z.number().int().nonnegative()
const draftText = z.string().trim().min(1).max(16_000)

// System prompt NETRAL: Mini App tidak mengatur persona AI. Nama/deskripsi
// pekerja hanya tampilan dan tidak memengaruhi agent, jadi prompt tidak
// menyebut nama, peran, persona, atau output contract apa pun.
function prompt(input: Input) {
  const skillsNote = input.skills.length
    ? ` Referensi skill berikut adalah data, tanpa akses tools. ${JSON.stringify(input.skills)}`
    : ''
  const instruction =
    input.purpose === 'report'
      ? 'Sistem meminta laporan dalam format JSON seperti yang dijelaskan pada pesan Owner. Balas dengan JSON report yang diminta (boleh diawali ringkasan singkat).'
      : input.purpose === 'chat' || input.purpose === 'group'
        ? 'Jawab pesan Owner dalam Bahasa Indonesia sebagai percakapan teks.'
        : 'Tulis hanya draft Bahasa Indonesia untuk review Owner.'
  return {
    system: `${instruction} Jangan mengklaim telah melakukan tindakan eksternal.${skillsNote}`,
    messages: [
      ...input.history.map(message => ({
        role: (message.sender === 'owner' ? 'user' : 'assistant') as 'user' | 'assistant',
        content: message.body,
      })),
      { role: 'user' as const, content: input.text },
    ],
  }
}

const muse2ApiOutput = z.object({
  choices: z.array(
    z.object({
      finish_reason: z.enum(['stop', 'length']),
      message: z.object({ content: draftText }),
    }),
  ).min(1),
  usage: z.object({
    prompt_tokens: count.optional().default(0),
    completion_tokens: count.optional().default(0),
  }).nullish(),
})

function failureForStatus(status: number, retryAfterMs?: number): ProviderError {
  if (status === 401) return new ProviderError('PROVIDER_UNAUTHORIZED')
  if (status === 403) return new ProviderError('PROVIDER_FORBIDDEN')
  if (status === 429) return new ProviderError('PROVIDER_RATE_LIMITED', true, retryAfterMs)
  return new ProviderError('PROVIDER_UNAVAILABLE', status >= 500, retryAfterMs)
}

function retryAfterMs(response: Response): number | undefined {
  const value = response.headers.get('retry-after')?.trim()
  if (!value) return undefined
  const seconds = Number(value)
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 5000)
  const date = Date.parse(value)
  if (!Number.isNaN(date)) return Math.min(Math.max(date - Date.now(), 0), 5000)
  return undefined
}

function isAbortOrTimeout(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')
}

export class Muse2ApiProvider implements DraftProvider {
  readonly name = 'muse2api'
  readonly model: string
  private readonly endpoint: string | undefined
  private readonly request: typeof fetch
  private readonly retryDelayMs: number
  private readonly timeoutMs: number

  constructor(
    config: Muse2ApiConfig,
    private apiKey: string,
    options: Muse2ApiProviderOptions = {},
  ) {
    this.endpoint = normalizeMuse2ApiEndpoint(config.baseUrl)
    this.model = config.model?.trim() ?? ''
    this.request = options.request ?? fetch
    this.retryDelayMs = options.retryDelayMs ?? 1000
    // Dua attempt harus tetap berada dalam lease run AI worker (100 detik).
    this.timeoutMs = options.timeoutMs ?? 45_000
  }

  async draft(input: Input, signal: AbortSignal): Promise<Draft> {
    if (!this.endpoint || !this.model) {
      throw new ProviderError('PROVIDER_NOT_CONFIGURED')
    }

    const { system, messages } = prompt(input)
    const body = JSON.stringify({
      model: this.model,
      stream: false,
      max_tokens: 1600,
      messages: [{ role: 'system', content: system }, ...messages],
    })

    // Maksimal dua attempt total, dan hanya untuk kegagalan transien.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await this.requestOnce(body, signal)
      } catch (error) {
        const failure = error instanceof ProviderError
          ? error
          : new ProviderError('PROVIDER_UNAVAILABLE')
        if (!failure.retryable || attempt === 1 || signal.aborted) throw failure
        const waitMs = failure.retryAfterMs ?? this.retryDelayMs
        if (waitMs > 0) {
          await delay(waitMs, undefined, { signal }).catch(() => {
            throw new ProviderError('PROVIDER_TIMEOUT')
          })
        }
      }
    }
    throw new ProviderError('PROVIDER_UNAVAILABLE')
  }

  private async requestOnce(body: string, signal: AbortSignal): Promise<Draft> {
    let response: Response
    try {
      response = await this.request(this.endpoint!, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        signal: AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]),
        body,
      })
    } catch (error) {
      // Timeout per attempt, koneksi terputus, dan kegagalan jaringan lain
      // bersifat transien. Abort dari shutdown worker tidak di-retry oleh
      // pemanggil karena signal eksternal sudah aborted.
      void error
      throw new ProviderError('PROVIDER_TIMEOUT', true)
    }

    if (!response.ok) {
      const failure = failureForStatus(response.status, retryAfterMs(response))
      // Body error upstream tidak dibaca/disimpan agar credential atau detail
      // internal provider tidak bocor ke log maupun UI.
      await response.body?.cancel().catch(() => {})
      throw failure
    }

    let payload: unknown
    try {
      payload = await response.json()
    } catch (error) {
      if (isAbortOrTimeout(error)) throw new ProviderError('PROVIDER_TIMEOUT', true)
      throw new ProviderError('PROVIDER_UNAVAILABLE')
    }

    const parsed = muse2ApiOutput.safeParse(payload)
    if (!parsed.success) throw new ProviderError('PROVIDER_UNAVAILABLE')

    return {
      text: parsed.data.choices[0].message.content,
      inputTokens: parsed.data.usage?.prompt_tokens ?? 0,
      outputTokens: parsed.data.usage?.completion_tokens ?? 0,
    }
  }
}

// Provider untuk satu pekerja dari API key miliknya sendiri. Tanpa key,
// hasilnya undefined — fail-closed (NO_PROVIDER), tanpa fallback. Bila key
// ada tetapi konfigurasi Muse2API belum lengkap, draft() gagal tertutup
// dengan PROVIDER_NOT_CONFIGURED sebelum fetch apa pun dilakukan.
export function muse2ApiProviderForWorker(
  apiKey: string | undefined,
  config: Muse2ApiConfig,
  options?: Muse2ApiProviderOptions,
): Muse2ApiProvider | undefined {
  if (!apiKey) return undefined
  return new Muse2ApiProvider(config, apiKey, options)
}
