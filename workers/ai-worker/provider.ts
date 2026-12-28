import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'

export type Input = {
  // Nama pekerja hanya label tampilan aplikasi; tidak dipakai di prompt.
  employee: { slug?: string; name: string; role?: string }
  skills: { instructions: string }[]
  history: { sender: string; body: string }[]
  text: string
  purpose?: string
  // ID percakapan aplikasi yang persisten (nexus.conversations.id).
  // Dikirim sebagai field `user` agar Muse2API memakai ulang Side Chat
  // yang sama untuk percakapan ini; isolasi antar-pekerja sudah dari
  // API key masing-masing di sisi Muse2API.
  conversation_id?: string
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
  logger?: (message: string) => void
}

// Agent Muse2API bisa memproses lebih dari semenit; timeout per attempt
// harus cukup longgar agar jawaban tidak terpotong di tengah. Lease run
// di engine (300 detik) berada aman di atas nilai ini. Setelah timeout
// TIDAK ada retry — mengulang request yang sudah menunggu 120 detik
// hanya menggandakan waktu tunggu dan bisa menggandakan kerja agent.
export const MUSE2API_REQUEST_TIMEOUT_MS = 120_000

// Muse2API adalah satu-satunya provider LLM, melalui endpoint
// OpenAI-compatible. Base URL, API key, dan Model adalah konfigurasi
// masing-masing pekerja (diinput Owner per pekerja di tab Pekerja; API key
// tersimpan terenkripsi) — tidak ada konfigurasi bersama dari environment
// dan tidak ada fallback antar-pekerja/provider/env.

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

// Parsing respons yang toleran terhadap variasi proxy OpenAI-compatible:
// - finish_reason nilai apa pun / null / absen diterima selama ada content
//   non-kosong (proxy bisa mengembalikan misalnya 'end_turn').
// - content bisa string, atau array parts [{type:'text',text:'...'}]
//   yang digabung berurutan.
// - usage opsional dan tidak boleh menggagalkan jawaban yang valid.
// HTTP 200 tanpa content valid tetap error, bukan sukses tanpa jawaban.
const contentPart = z.union([
  z.string(),
  z.object({ text: z.string().optional() }),
])
const muse2ApiOutput = z.object({
  choices: z.array(
    z.object({
      finish_reason: z.string().nullish(),
      message: z.object({
        content: z.union([z.string(), z.array(contentPart)]).nullish(),
      }).nullish(),
    }),
  ).min(1),
  usage: z.object({
    prompt_tokens: count.optional().default(0),
    completion_tokens: count.optional().default(0),
  }).nullish().catch(undefined),
})

function extractAssistantText(
  content: string | (string | { text?: string })[] | null | undefined,
): string | undefined {
  const text = typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map(part => (typeof part === 'string' ? part : part.text ?? '')).join('')
      : ''
  const trimmed = text.trim()
  return trimmed ? trimmed : undefined
}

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
  readonly timeoutMs: number
  private readonly endpoint: string | undefined
  private readonly endpointLabel: string
  private readonly request: typeof fetch
  private readonly retryDelayMs: number
  private readonly log: (message: string) => void

  constructor(
    config: Muse2ApiConfig,
    private apiKey: string,
    options: Muse2ApiProviderOptions = {},
  ) {
    this.endpoint = normalizeMuse2ApiEndpoint(config.baseUrl)
    // Label log hanya host + path endpoint; tidak pernah memuat API key,
    // token, atau isi pesan pengguna.
    this.endpointLabel = this.endpoint
      ? (() => { const url = new URL(this.endpoint); return url.host + url.pathname })()
      : '(belum terkonfigurasi)'
    this.model = config.model?.trim() ?? ''
    this.request = options.request ?? fetch
    this.retryDelayMs = options.retryDelayMs ?? 1000
    this.timeoutMs = options.timeoutMs ?? MUSE2API_REQUEST_TIMEOUT_MS
    this.log = options.logger ?? (message => console.log(message))
  }

  async draft(input: Input, signal: AbortSignal): Promise<Draft> {
    if (!this.endpoint || !this.model) {
      throw new ProviderError('PROVIDER_NOT_CONFIGURED')
    }

    const { system, messages } = prompt(input)
    const body = JSON.stringify({
      model: this.model,
      // Satu percakapan aplikasi = satu nilai user yang stabil = satu
      // Side Chat Muse yang dipakai ulang. Retry memakai body yang sama,
      // jadi nilainya tidak berubah antar-attempt.
      ...(input.conversation_id ? { user: input.conversation_id } : {}),
      stream: false,
      max_tokens: 1600,
      messages: [{ role: 'system', content: system }, ...messages],
    })

    // Maksimal dua attempt total, dan hanya untuk kegagalan transien yang
    // cepat (429/5xx/koneksi gagal). Timeout tidak di-retry.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        this.log(
          `[muse2api] request dimulai endpoint=${this.endpointLabel} model=${this.model} user=${input.conversation_id ?? '-'} attempt=${attempt + 1}/2`,
        )
        return await this.requestOnce(body, signal)
      } catch (error) {
        const failure = error instanceof ProviderError
          ? error
          : new ProviderError('PROVIDER_UNAVAILABLE')
        this.log(`[muse2api] request gagal alasan=${failure.reason} attempt=${attempt + 1}/2`)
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
      // Timeout per attempt (agent memproses lebih lama dari batas) tidak
      // di-retry: request sudah menunggu penuh dan agent mungkin masih
      // bekerja. Kegagalan koneksi cepat bersifat transien dan boleh
      // di-retry satu kali oleh pemanggil.
      if (signal.aborted || isAbortOrTimeout(error)) {
        throw new ProviderError('PROVIDER_TIMEOUT')
      }
      throw new ProviderError('PROVIDER_TIMEOUT', true)
    }

    this.log(`[muse2api] respons diterima status=${response.status}`)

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
      if (signal.aborted || isAbortOrTimeout(error)) {
        throw new ProviderError('PROVIDER_TIMEOUT')
      }
      this.log('[muse2api] respons bukan JSON valid')
      throw new ProviderError('PROVIDER_UNAVAILABLE')
    }

    const parsed = muse2ApiOutput.safeParse(payload)
    const text = parsed.success
      ? extractAssistantText(parsed.data.choices[0].message?.content)
      : undefined
    if (!parsed.success || !text) {
      // HTTP 200 tanpa jawaban valid bukan keberhasilan.
      this.log('[muse2api] respons tidak berisi jawaban assistant yang valid')
      throw new ProviderError('PROVIDER_UNAVAILABLE')
    }

    this.log(`[muse2api] parsing berhasil panjang_jawaban=${text.length}`)
    return {
      text,
      inputTokens: parsed.data.usage?.prompt_tokens ?? 0,
      outputTokens: parsed.data.usage?.completion_tokens ?? 0,
    }
  }
}

// Provider untuk satu pekerja dari Base URL + API key + Model miliknya
// sendiri. Tanpa key, hasilnya undefined — fail-closed (NO_PROVIDER),
// tanpa fallback. Bila key ada tetapi Base URL/Model pekerja belum
// lengkap, draft() gagal tertutup dengan PROVIDER_NOT_CONFIGURED sebelum
// fetch apa pun dilakukan.
export function muse2ApiProviderForWorker(
  apiKey: string | undefined,
  config: Muse2ApiConfig,
  options?: Muse2ApiProviderOptions,
): Muse2ApiProvider | undefined {
  if (!apiKey) return undefined
  return new Muse2ApiProvider(config, apiKey, options)
}
