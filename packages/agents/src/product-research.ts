export interface ProductCandidate {
  product_id: string
  name: string
  category: string
  price_idr: number
  commission_rate: number
  estimated_commission_idr: number
  sales_volume: number
  rating: number
  competitor_count: number
  source: 'TIKTOK_API' | 'MOCK DATA'
}

export interface ProductResearchCriteria {
  category?: string
  min_commission_rate?: number
  max_price_idr?: number
  min_sales_volume?: number
  limit?: number
}

export interface ProductResearchAdapter {
  readonly source: 'TIKTOK_API' | 'MOCK DATA'
  search(criteria: ProductResearchCriteria, signal?: AbortSignal): Promise<ProductCandidate[]>
}

const MOCK_CATALOG: Omit<ProductCandidate, 'estimated_commission_idr' | 'source'>[] = [
  {
    product_id: 'tt_aff_001',
    name: 'Serum Vitamin C Brightening 30ml',
    category: 'Skincare',
    price_idr: 89000,
    commission_rate: 0.18,
    sales_volume: 14200,
    rating: 4.9,
    competitor_count: 18,
  },
  {
    product_id: 'tt_aff_002',
    name: 'Mini Tripod Bluetooth Selfie Stick',
    category: 'Gadget',
    price_idr: 75000,
    commission_rate: 0.15,
    sales_volume: 9800,
    rating: 4.8,
    competitor_count: 25,
  },
  {
    product_id: 'tt_aff_003',
    name: 'Blender Portable USB Rechargeable',
    category: 'Home',
    price_idr: 115000,
    commission_rate: 0.14,
    sales_volume: 11500,
    rating: 4.8,
    competitor_count: 21,
  },
  {
    product_id: 'tt_aff_004',
    name: 'Sunscreen Gel SPF50 PA++++ 50ml',
    category: 'Skincare',
    price_idr: 65000,
    commission_rate: 0.2,
    sales_volume: 19400,
    rating: 4.9,
    competitor_count: 30,
  },
  {
    product_id: 'tt_aff_005',
    name: 'Lampu Meja LED Minimalis Touch',
    category: 'Home',
    price_idr: 95000,
    commission_rate: 0.12,
    sales_volume: 6200,
    rating: 4.7,
    competitor_count: 14,
  },
]

export class MockTikTokAffiliateAdapter implements ProductResearchAdapter {
  readonly source = 'MOCK DATA' as const

  async search(criteria: ProductResearchCriteria): Promise<ProductCandidate[]> {
    const categoryFilter = criteria.category?.trim().toLowerCase()
    const filtered = MOCK_CATALOG.filter(item => {
      if (categoryFilter && !item.category.toLowerCase().includes(categoryFilter) && !item.name.toLowerCase().includes(categoryFilter)) {
        return false
      }
      if (criteria.min_commission_rate !== undefined && item.commission_rate < criteria.min_commission_rate) {
        return false
      }
      if (criteria.max_price_idr !== undefined && item.price_idr > criteria.max_price_idr) {
        return false
      }
      if (criteria.min_sales_volume !== undefined && item.sales_volume < criteria.min_sales_volume) {
        return false
      }
      return true
    })

    const pool = filtered.length > 0 ? filtered : MOCK_CATALOG
    return pool.slice(0, criteria.limit ?? 5).map(item => ({
      ...item,
      estimated_commission_idr: Math.round(item.price_idr * item.commission_rate),
      source: 'MOCK DATA',
    }))
  }
}

export function scoreProductCandidate(product: ProductCandidate): number {
  const commissionScore = Math.min(40, product.commission_rate * 180)
  const volumeScore = Math.min(35, Math.log10(Math.max(10, product.sales_volume)) * 7.5)
  const ratingScore = Math.max(0, (product.rating - 4.0) * 20)
  const competitionPenalty = Math.min(10, product.competitor_count * 0.25)
  return Math.round(Math.max(0, Math.min(100, commissionScore + volumeScore + ratingScore - competitionPenalty)))
}

export function rankProducts(candidates: ProductCandidate[]) {
  return candidates
    .map(product => ({
      ...product,
      score: scoreProductCandidate(product),
    }))
    .sort((a, b) => b.score - a.score)
}
