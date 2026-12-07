import { useEffect, useState, type FormEvent } from 'react'
import { api } from './api'

type ProductCandidate = {
  product_id: string
  name: string
  category: string
  price_idr: number
  commission_rate: number
  estimated_commission_idr: number
  sales_volume: number
  rating: number
  score: number
  source: string
}

type TrackBBatch = {
  id: string
  objective: string
  status: string
  current_step: number
  pipeline_steps: string[]
  created_at: string
  contracts: Array<{ agent: string; status: string }>
}

const PIPELINE = [
  'Kriteria Produk',
  'Muse',
  'Danu',
  'Baskara',
  'Product Selection',
  'Kael',
  'Nara',
  'Bayu',
  'Tantra',
  'Gading',
  'Darma',
  'Surya',
  'Google Drive',
  'Telegram',
]

export default function TrackBPanel({
  token,
  project,
  onOpenChat,
  onOpenWork,
}: {
  token: string
  project: string
  onOpenChat: () => void
  onOpenWork: () => void
}) {
  const [category, setCategory] = useState('')
  const [minCommission, setMinCommission] = useState('0.10')
  const [maxPrice, setMaxPrice] = useState('150000')
  const [researchSource, setResearchSource] = useState('')
  const [candidates, setCandidates] = useState<ProductCandidate[]>([])
  const [batches, setBatches] = useState<TrackBBatch[]>([])
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const loadBatches = () =>
    api<TrackBBatch[]>(`/projects/${project}/track-b/batches`, token)
      .then(setBatches)
      .catch(err => setError(err instanceof Error ? err.message : 'Gagal memuat riwayat Track B.'))

  useEffect(() => {
    void loadBatches()
  }, [project, token])

  async function runResearch(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setNotice('')
    setError('')
    try {
      const result = await api<{ source: string; ranked_products: ProductCandidate[] }>(
        `/projects/${project}/track-b/research`,
        token,
        {
          category: category.trim() || undefined,
          min_commission_rate: Number(minCommission) || undefined,
          max_price_idr: Number(maxPrice) || undefined,
        },
      )
      setResearchSource(result.source)
      setCandidates(result.ranked_products)
      setNotice(`Riset produk selesai (${result.source}): ${result.ranked_products.length} kandidat ditemukan.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal melakukan riset produk.')
    } finally {
      setBusy(false)
    }
  }

  async function startProduction() {
    setBusy(true)
    setNotice('')
    setError('')
    try {
      await api(`/projects/${project}/track-b/produce`, token, {
        category: category.trim() || undefined,
        min_commission_rate: Number(minCommission) || undefined,
        max_price_idr: Number(maxPrice) || undefined,
      })
      setNotice('Batch Track B berhasil dikirim ke Muse & Danu.')
      await loadBatches()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memulai produksi Track B.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="track-overview" aria-label="Track B — TikTok Affiliate Content Factory">
      <section className="block">
        <h2>Track B — TikTok Affiliate Content Factory</h2>
        <p>
          Riset produk TikTok Affiliate, analisis kelayakan & komisi oleh Danu dan Baskara, copywriting hook 3 detik
          oleh Kael, hingga render dan delivery ke Google Drive.
        </p>

        <div className="track-meta">
          <div><small>Folder Google Drive</small><strong>Majelis AI / Track B - TikTok Affiliate / YYYY/MM-DD / Product_Name</strong></div>
          <div><small>Deliverables</small><strong>video.mp4, thumbnail.png, caption.txt, product_research.json, script.txt, metadata.json</strong></div>
        </div>

        <h3>Alur Pipeline Track B</h3>
        <div className="track-pipeline" aria-label="Pipeline Track B">
          {PIPELINE.map((step, idx) => (
            <span key={step} className="pipeline-step">
              <span className="mono-tag">{step}</span>
              {idx < PIPELINE.length - 1 && <span className="pipeline-arrow" aria-hidden="true">→</span>}
            </span>
          ))}
        </div>

        <form onSubmit={runResearch}>
          <div className="track-meta">
            <label>
              Kategori / Kata Kunci
              <input
                value={category}
                onChange={e => setCategory(e.target.value)}
                placeholder="Contoh: Skincare, Gadget, Home"
              />
            </label>
            <label>
              Min Komisi (0.10 = 10%)
              <input
                type="number"
                step="0.01"
                min="0"
                max="1"
                value={minCommission}
                onChange={e => setMinCommission(e.target.value)}
              />
            </label>
            <label>
              Maks Harga (IDR)
              <input
                type="number"
                min="0"
                value={maxPrice}
                onChange={e => setMaxPrice(e.target.value)}
              />
            </label>
          </div>
          <div className="settings-actions">
            <button disabled={busy}>{busy ? 'Meriset…' : 'Riset Produk (Danu)'}</button>
            <button type="button" onClick={() => void startProduction()} disabled={busy}>
              Mulai Produksi Track B
            </button>
            <button type="button" className="secondary" onClick={onOpenChat}>Chat Muse</button>
            <button type="button" className="secondary" onClick={onOpenWork}>Antrean Pekerjaan</button>
          </div>
        </form>

        {notice && <p role="status" className="notice">{notice}</p>}
        {error && <p role="alert" className="error">{error}</p>}
      </section>

      {!!candidates.length && (
        <section className="block">
          <h2>Ranking Produk ({researchSource})</h2>
          <div className="schedule-list">
            {candidates.map((item, idx) => (
              <article key={item.product_id} className="schedule-row">
                <div className="schedule-date">
                  <strong>#{idx + 1} · {item.score}/100</strong>
                  <span>{item.source}</span>
                </div>
                <div>
                  <h3>{item.name}</h3>
                  <p>
                    {item.category} · Rp{item.price_idr.toLocaleString('id-ID')} · Komisi{' '}
                    {Math.round(item.commission_rate * 100)}% (Rp{item.estimated_commission_idr.toLocaleString('id-ID')}) ·
                    Terjual {item.sales_volume.toLocaleString('id-ID')} · Rating {item.rating}
                  </p>
                </div>
                <span className="mono-badge">{item.product_id}</span>
              </article>
            ))}
          </div>
        </section>
      )}

      <section className="block">
        <h2>Riwayat Batch Track B ({batches.length})</h2>
        {!batches.length ? (
          <p>Belum ada batch Track B pada project ini.</p>
        ) : (
          <div className="schedule-list">
            {batches.map(batch => (
              <article key={batch.id} className="schedule-row">
                <div className="schedule-date">
                  <strong>{batch.status.toUpperCase()}</strong>
                  <span>{new Date(batch.created_at).toLocaleDateString('id-ID')}</span>
                </div>
                <div>
                  <h3>{batch.objective}</h3>
                  <p>Contracts: {batch.contracts?.length ?? 0}</p>
                </div>
                <span className="mono-badge">Step {batch.current_step + 1}</span>
              </article>
            ))}
          </div>
        )}
      </section>
    </section>
  )
}
