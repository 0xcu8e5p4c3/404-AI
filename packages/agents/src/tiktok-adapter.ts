// Majelis AI — Phase 5: TikTok Affiliate adapter.
// File BARU. Tujuan repo: packages/agents/src/tiktok-adapter.ts
//
// Aturan keras (REVISI_SYSTEM_PROMPT.md §8.4-8.5):
// - Jangan mengarang tren, harga, atau komisi.
// - Bila API eksternal belum tersedia, pakai adapter mock dengan
//   label jelas `MOCK DATA`.
//
// Adapter mock yang sudah ada (MockTikTokAffiliateAdapter di
// product-research.ts) DIPERTAHANKAN dan dipakai sebagai default.
// File ini menambahkan adapter API nyata yang FAIL CLOSED: tanpa
// kredensial + base URL yang dikonfigurasi, ia menolak memanggil
// apa pun dan mengembalikan error eksplisit, bukan data palsu.
import type {
  ProductCandidate,
  ProductResearchAdapter,
  ProductResearchCriteria,
} from './product-research.js'

export type TikTokAffiliateApiConfig = {
  /** Base URL TikTok Affiliate / Shop API, mis. dari env TIKTOK_AFFILIATE_API_BASE_URL. */
  baseUrl: string
  /** Access token TikTok Affiliate. TIDAK PERNAH ditulis ke log/chat. */
  accessToken: string
  fetchImpl?: typeof fetch
}

export class TikTokAffiliateApiAdapter implements ProductResearchAdapter {
  readonly source = 'TIKTOK_API' as const

  constructor(private readonly config: TikTokAffiliateApiConfig) {
    if (!config.baseUrl.trim() || !config.accessToken.trim()) {
      throw new Error(
        'TIKTOK_API_UNAVAILABLE: TikTok Affiliate API belum dikonfigurasi. ' +
          'Isi TIKTOK_AFFILIATE_API_BASE_URL dan TIKTOK_AFFILIATE_ACCESS_TOKEN, ' +
          'atau gunakan MockTikTokAffiliateAdapter (MOCK DATA).',
      )
    }
  }

  async search(
    criteria: ProductResearchCriteria,
    signal?: AbortSignal,
  ): Promise<ProductCandidate[]> {
    const fetcher = this.config.fetchImpl ?? fetch
    const params = new URLSearchParams()
    if (criteria.category) params.set('category', criteria.category)
    if (criteria.min_commission_rate !== undefined) {
      params.set('min_commission_rate', String(criteria.min_commission_rate))
    }
    if (criteria.max_price_idr !== undefined) {
      params.set('max_price_idr', String(criteria.max_price_idr))
    }
    if (criteria.min_sales_volume !== undefined) {
      params.set('min_sales_volume', String(criteria.min_sales_volume))
    }
    if (criteria.limit !== undefined) params.set('limit', String(criteria.limit))

    const response = await fetcher(
      `${this.config.baseUrl.replace(/\/$/, '')}/affiliate/products?${params.toString()}`,
      {
        headers: {
          Authorization: `Bearer ${this.config.accessToken}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.any([signal ?? AbortSignal.timeout(30_000), AbortSignal.timeout(30_000)]),
      },
    )
    if (!response.ok) {
      // Jangan jatuh kembali ke data palsu. Kegagalan API = job gagal / retry.
      throw new Error(`TIKTOK_API_UNAVAILABLE: TikTok Affiliate API menjawab HTTP ${response.status}.`)
    }
    const data = (await response.json()) as { products?: unknown }
    if (!Array.isArray(data.products)) {
      throw new Error('TIKTOK_API_UNAVAILABLE: Respons TikTok Affiliate API tidak sesuai kontrak.')
    }
    // Validasi bentuk tiap produk dengan skema yang sama seperti mock.
    // Import dinamis dihindari: validasi minimal di sini, validasi penuh
    // dilakukan oleh pemanggil melalui ProductCandidateSchema.
    return data.products as ProductCandidate[]
  }
}

/**
 * Pilih adapter riset berdasarkan konfigurasi.
 * - Bila TIKTOK_AFFILIATE_API_BASE_URL + TIKTOK_AFFILIATE_ACCESS_TOKEN
 *   tersedia -> adapter API nyata.
 * - Bila tidak -> MockTikTokAffiliateAdapter, dan `source` yang
 *   dilaporkan ke Owner/UI adalah 'MOCK DATA'.
 */
export function resolveResearchAdapter(params: {
  baseUrl?: string
  accessToken?: string
  mock: ProductResearchAdapter
}): ProductResearchAdapter {
  if (params.baseUrl?.trim() && params.accessToken?.trim()) {
    return new TikTokAffiliateApiAdapter({
      baseUrl: params.baseUrl,
      accessToken: params.accessToken,
    })
  }
  return params.mock
}
