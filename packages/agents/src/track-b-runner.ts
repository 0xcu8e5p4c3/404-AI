// Majelis AI — Phase 5: Track B step advancer (Muse orchestration loop).
// File BARU. Tujuan repo: packages/agents/src/track-b-runner.ts
//
// MASALAH YANG DISELESAIKAN:
// `track-b-routes.ts` (Phase 3/4) hanya mendispatch langkah pertama
// (Danu) sebagai employee_run. Tidak ada kode yang memajukan job ke
// Baskara -> Kael -> Nara -> Bayu -> Gading -> Darma setelah satu
// langkah selesai. Runner ini adalah loop itu.
//
// CARA PAKAI (lihat APPLY.md langkah 5):
// Setelah ai-worker menyelesaikan satu employee_run orkestrasi dan
// Owner menyetujui hasilnya, panggil advanceTrackBJob() di dalam
// transaksi yang sama dengan persetujuan tersebut. Runner:
//  1. Memvalidasi output langkah yang selesai lewat AGENT_OUTPUT_SCHEMAS.
//  2. Menyimpan agent_contract (AgentEnvelope) untuk langkah itu.
//  3. Memajukan orchestration_jobs.current_step / status.
//  4. Mendispatch employee_run berikutnya (LLM saja).
//  5. Bila langkah yang selesai adalah Darma:
//     - LULUS  -> status 'review_required' TIDAK dipakai; job masuk
//       handoff deterministik Tantra/Surya (render + delivery).
//       Runner mengembalikan { next: 'deterministic_handoff' } dan
//       TIDAK membuat employee_run untuk Tantra/Surya, karena keduanya
//       dilarang dipanggil melalui LLM (orchestrator.ts).
//     - REVISI -> status 'review_required', tidak ada dispatch lanjutan.
//  6. Bila output tidak valid / langkah gagal -> status 'failed'
//     dengan alasan di agent_contract, tanpa dispatch buta.
import type pg from 'pg'
import { AgentEnvelopeSchema, validateAgentOutput } from '../../schemas/src/index.js'
import { TRACK_B_PIPELINE } from './orchestrator.js'
import { evaluateQcGate } from './track-b-deliverables.js'

export const TRACK_B_LLM_STEPS = [
  'danu',
  'baskara',
  'kael',
  'nara',
  'bayu',
  'gading',
  'darma',
] as const

export type AdvanceResult =
  | { next: 'dispatched'; nextAgent: string; runId: string }
  | { next: 'deterministic_handoff'; reason: string }
  | { next: 'review_required'; reason: string }
  | { next: 'failed'; reason: string }

type JobRow = {
  id: string
  project_id: string
  owner_id: string
  track: string
  status: string
  current_step: number
  pipeline_steps: string[]
  objective: string
}

/**
 * Memajukan satu job Track B setelah satu langkah LLM selesai.
 * `client` HARUS sudah berada di dalam transaksi pemanggil.
 * `dispatchNext` disuplai pemanggil (route approval) karena pembuatan
 * employee_run membutuhkan task + conversation — pola yang sama
 * dengan orchestration-routes.ts. Runner tidak membuat task sendiri
 * agar tidak menduplikasi logika dispatch yang sudah ada.
 */
export async function advanceTrackBJob(params: {
  client: pg.PoolClient
  jobId: string
  completedAgentSlug: string
  stepInput: Record<string, unknown>
  /** Teks draft mentah dari provider LLM untuk langkah yang selesai. */
  draftText: string
  /** Dipanggil hanya bila ada langkah LLM berikutnya. */
  dispatchNext: (args: {
    job: JobRow
    nextAgentSlug: string
    previousOutput: Record<string, unknown>
  }) => Promise<{ runId: string }>
}): Promise<AdvanceResult> {
  const { client, jobId } = params
  const { rows } = await client.query<JobRow>(
    'select * from nexus.orchestration_jobs where id=$1 and track=$2 for update',
    [jobId, 'B'],
  )
  const job = rows[0]
  if (!job) return { next: 'failed', reason: `Job Track B ${jobId} tidak ditemukan.` }
  if (job.status === 'completed' || job.status === 'cancelled') {
    return { next: 'failed', reason: `Job sudah ${job.status}; tidak dapat dimajukan.` }
  }

  const stepIndex = TRACK_B_PIPELINE.indexOf(params.completedAgentSlug as (typeof TRACK_B_PIPELINE)[number])
  if (stepIndex < 0) {
    return { next: 'failed', reason: `Agent ${params.completedAgentSlug} bukan bagian pipeline Track B.` }
  }

  // 1. Validasi output langkah yang selesai (JSON Contract).
  const validation = validateAgentOutput(params.completedAgentSlug, params.draftText)
  const envelope = AgentEnvelopeSchema.parse({
    job_id: jobId,
    track: 'B',
    agent: params.completedAgentSlug,
    status: validation.ok ? 'completed' : 'failed',
    input: params.stepInput,
    output: validation.ok ? validation.data : {},
    errors: validation.ok ? [] : validation.errors,
    created_at: new Date().toISOString(),
  })
  await client.query(
    `insert into nexus.agent_contracts(project_id, job_id, step_index, track, agent_slug, status, envelope)
     values ($1, $2, $3, 'B', $4, $5, $6::jsonb)`,
    [job.project_id, jobId, stepIndex, params.completedAgentSlug, envelope.status, JSON.stringify(envelope)],
  )
  if (!validation.ok) {
    await client.query(
      "update nexus.orchestration_jobs set status='failed', updated_at=now() where id=$1",
      [jobId],
    )
    return { next: 'failed', reason: `Output ${params.completedAgentSlug} tidak valid: ${validation.errors.join('; ')}` }
  }

  // 2. QC gate khusus Darma — keputusan akhir sebelum handoff deterministik.
  if (params.completedAgentSlug === 'darma') {
    const gate = evaluateQcGate(validation.data)
    if (!gate.allowed) {
      await client.query(
        "update nexus.orchestration_jobs set status='review_required', current_step=$2, updated_at=now() where id=$1",
        [jobId, stepIndex],
      )
      return { next: 'review_required', reason: `QC Darma: ${gate.reasons.join(' ')}` }
    }
    await client.query(
      "update nexus.orchestration_jobs set status='running', current_step=$2, updated_at=now() where id=$1",
      [jobId, stepIndex + 1],
    )
    return {
      next: 'deterministic_handoff',
      reason: 'QC LULUS. Lanjut ke Tantra (render deterministik) lalu Surya (delivery Drive).',
    }
  }

  // 3. Langkah LLM berikutnya (lewati Tantra/Surya — deterministik).
  const nextAgent = TRACK_B_PIPELINE.slice(stepIndex + 1).find(slug =>
    (TRACK_B_LLM_STEPS as readonly string[]).includes(slug),
  )
  if (!nextAgent) {
    await client.query(
      "update nexus.orchestration_jobs set status='failed', updated_at=now() where id=$1",
      [jobId],
    )
    return { next: 'failed', reason: 'Tidak ada langkah LLM berikutnya sebelum Darma.' }
  }
  const { runId } = await params.dispatchNext({
    job,
    nextAgentSlug: nextAgent,
    previousOutput: validation.data,
  })
  await client.query(
    'update nexus.orchestration_jobs set current_step=$2, updated_at=now() where id=$1',
    [jobId, stepIndex + 1],
  )
  return { next: 'dispatched', nextAgent, runId }
}
