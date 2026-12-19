import { setTimeout as delay } from 'node:timers/promises'
import type pg from 'pg'
import { transaction } from '../../apps/backend-api/src/database.js'
import { decryptSecret, workerKeyAad } from '../../apps/backend-api/src/profile-secrets.js'
import { EmployeeEngine } from './engine.js'
import {
  isMuse2ApiConfigured,
  muse2ApiProviderForWorker,
  type DraftProvider,
  type ProviderResolutionFailure,
} from './provider.js'

// Runtime AI worker yang dipakai bersama oleh dua jalur jalan:
// 1. Tertanam di proses backend (apps/backend-api/src/main.ts) — jalur
//    default untuk deployment satu web service (mis. Render), agar
//    employee_runs yang dibuat dispatch chat benar-benar diproses dan
//    request benar-benar terkirim ke Muse2API.
// 2. Proses mandiri `npm run worker:ai` (workers/ai-worker/main.ts).
// Klaim run memakai skip locked + lease, jadi aman bila keduanya jalan
// bersamaan; tidak ada request ganda untuk satu run.
//
// Satu-satunya provider LLM: Muse2API (OpenAI-compatible). Base URL, API
// key, dan Model adalah konfigurasi masing-masing pekerja, diinput Owner
// per pekerja di tab Pekerja dan disimpan di nexus.employees (API key
// terenkripsi, didekripsi dengan PROFILE_ENCRYPTION_KEY). Tidak ada
// konfigurasi bersama dari environment dan tidak ada fallback
// antar-pekerja/provider/env.

export type AiWorkerBudget = { daily: number; monthly: number }

export type AiWorkerRuntimeOptions = {
  pool: pg.Pool
  ownerTelegramId: string
  profileEncryptionKey?: string
  budget: AiWorkerBudget
  /** Jeda polling saat antrean kosong (ms). Default 3000. */
  pollMs?: number
  log?: (message: string) => void
  errorLog?: (message: string) => void
  // Seam untuk test tanpa database asli.
  resolveActor?: () => Promise<string | null>
  processOne?: (actor: string, signal: AbortSignal) => Promise<boolean>
}

/** AI worker tertanam aktif secara default; matikan dengan AI_WORKER_EMBEDDED=false. */
export function embeddedAiWorkerEnabled(env: Record<string, string | undefined>): boolean {
  const value = env.AI_WORKER_EMBEDDED?.trim().toLowerCase()
  return value === undefined || value === '' || !['false', '0', 'no', 'off'].includes(value)
}

// Satu-satunya resolver provider: Base URL + API key terenkripsi + Model
// milik pekerja itu sendiri. Pekerja lama (12 peran tetap) atau pekerja
// terhapus tidak mendapat provider. Pekerja bebas yang konfigurasinya
// belum lengkap fail-closed PROVIDER_NOT_CONFIGURED — Owner
// melengkapinya di tab Pekerja; tidak ada fallback ke environment atau
// pekerja lain. Setiap kegagalan sebelum fetch dicatat alasannya (tanpa
// API key) agar titik berhentinya request terlihat di log.
export async function resolveWorkerProvider(
  pool: pg.Pool | pg.PoolClient,
  actor: string,
  employeeId: string,
  profileEncryptionKey: string | undefined,
  errorLog: (message: string) => void = message => console.error(message),
): Promise<DraftProvider | ProviderResolutionFailure | undefined> {
  const { rows } = await pool.query<{
    api_key_ciphertext: string | null
    base_url: string | null
    model: string | null
  }>(
    'select api_key_ciphertext, base_url, model from nexus.employees where id=$1 and is_custom and enabled',
    [employeeId],
  )
  const worker = rows[0]
  if (!worker) {
    errorLog(`[ai-worker] run gagal sebelum request: pekerja tidak ditemukan/nonaktif employee=${employeeId} alasan=NO_PROVIDER`)
    return undefined
  }
  const workerConfig = { baseUrl: worker.base_url ?? undefined, model: worker.model ?? undefined }
  if (!worker.api_key_ciphertext || !isMuse2ApiConfigured(workerConfig)) {
    errorLog(
      `[ai-worker] run gagal sebelum request: konfigurasi Muse2API pekerja belum lengkap ` +
        `(base_url=${worker.base_url ? 'ada' : 'kosong'} model=${worker.model ? 'ada' : 'kosong'} ` +
        `api_key=${worker.api_key_ciphertext ? 'ada' : 'kosong'}) employee=${employeeId} alasan=PROVIDER_NOT_CONFIGURED`,
    )
    return { failureReason: 'PROVIDER_NOT_CONFIGURED' }
  }
  if (!profileEncryptionKey) {
    errorLog('[ai-worker] run gagal sebelum request: PROFILE_ENCRYPTION_KEY belum diatur di proses ini, API key pekerja tidak bisa didekripsi. alasan=NO_PROVIDER')
    return undefined
  }
  let apiKey: string
  try {
    apiKey = decryptSecret(worker.api_key_ciphertext, profileEncryptionKey, workerKeyAad(actor, employeeId))
  } catch {
    errorLog(`[ai-worker] run gagal sebelum request: dekripsi API key pekerja gagal (PROFILE_ENCRYPTION_KEY tidak sama dengan backend?) employee=${employeeId} alasan=NO_PROVIDER`)
    return undefined
  }
  return muse2ApiProviderForWorker(apiKey, workerConfig)
}

/**
 * Mulai loop AI worker. Mengembalikan fungsi stop yang menunggu loop
 * berhenti (request yang sedang berjalan dibatalkan lewat AbortSignal).
 * Bila Owner belum pernah login, loop menunggu dan mencoba lagi alih-alih
 * mematikan proses — penting untuk jalur tertanam di backend.
 */
export function startAiWorkerLoop(options: AiWorkerRuntimeOptions): {
  stop: () => Promise<void>
  done: Promise<void>
} {
  const log = options.log ?? (message => console.log(message))
  const errorLog = options.errorLog ?? (message => console.error(message))
  const pollMs = options.pollMs ?? 3000
  const controller = new AbortController()
  const { signal } = controller

  const resolveActor =
    options.resolveActor ??
    (async () => {
      const { rows } = await options.pool.query<{ id: string }>(
        'select id from nexus.users where telegram_id=$1',
        [options.ownerTelegramId],
      )
      return rows[0]?.id ?? null
    })

  let engine: EmployeeEngine | undefined
  const processOne =
    options.processOne ??
    (async (actor: string, runSignal: AbortSignal) => {
      engine ??= new EmployeeEngine(options.pool, actor, options.budget, (employeeId, client) =>
        // Pakai client transaksi klaim yang sama: tidak menunggu koneksi
        // pool kedua dan konteks RLS-nya konsisten.
        resolveWorkerProvider(client, actor, employeeId, options.profileEncryptionKey, errorLog),
      )
      return engine.processOne(runSignal)
    })

  if (options.budget.daily <= 0 || options.budget.monthly <= 0) {
    errorLog(
      '[ai-worker] PERINGATAN: AI_DAILY_CALL_LIMIT/AI_MONTHLY_CALL_LIMIT masih 0 — ' +
        'semua run akan gagal USAGE_LIMIT sebelum request terkirim ke Muse2API. ' +
        'Atur keduanya lebih besar dari 0 di environment service ini.',
    )
  }
  if (!options.profileEncryptionKey) {
    errorLog(
      '[ai-worker] PERINGATAN: PROFILE_ENCRYPTION_KEY belum diatur — API key pekerja ' +
        'tidak bisa didekripsi dan request tidak akan terkirim ke Muse2API.',
    )
  }
  log(
    `[ai-worker] loop dimulai budget_harian=${options.budget.daily} budget_bulanan=${options.budget.monthly} ` +
      `profile_encryption_key=${options.profileEncryptionKey ? 'ada' : 'kosong'}`,
  )

  const done = (async () => {
    let actor: string | null = null
    let waitingLogged = false
    let idlePolls = 0
    while (!signal.aborted) {
      try {
        if (!actor) {
          actor = await resolveActor()
          if (!actor) {
            if (!waitingLogged) {
              log('[ai-worker] menunggu Owner login pertama kali sebelum memproses antrean…')
              waitingLogged = true
            }
            await delay(pollMs, undefined, { signal }).catch(() => {})
            continue
          }
          log('[ai-worker] Owner ditemukan, mulai memproses antrean employee_runs.')
        }
        if (await processOne(actor, signal)) {
          idlePolls = 0
          continue
        }
        // Antrean ada tapi tidak terambil (mis. project ter-pause) membuat
        // request tidak pernah terkirim tanpa jejak; catat berkala.
        if (++idlePolls % 20 === 0 && !options.processOne) {
          // Wajib lewat transaction ber-actor: query pool polos tidak punya
          // konteks RLS nexus.actor_id sehingga hitungannya selalu 0 dan
          // antrean yang tertahan tidak pernah tercatat di log.
          const { rows } = await transaction(
            options.pool,
            client =>
              client.query<{ queued: number; paused: number }>(
                `select count(*)::int queued,
                   count(*) filter (where p.paused_at is not null or p.archived_at is not null)::int paused
                 from nexus.employee_runs r join nexus.projects p on p.id = r.project_id
                 where r.owner_id = $1 and r.status = 'queued'`,
                [actor],
              ),
            actor,
          )
          if (rows[0]?.queued > 0) {
            errorLog(
              `[ai-worker] ${rows[0].queued} run masih antre tapi tidak terambil ` +
                `(${rows[0].paused} di project ter-pause/arsip). Request belum terkirim ke Muse2API.`,
            )
          }
        }
      } catch (error) {
        // Sertakan pesan/kode error aslinya (mis. kolom migrasi belum ada)
        // agar titik berhentinya request terlihat di log; pesan error DB
        // tidak memuat API key. Tanpa ini run antre selamanya tanpa jejak.
        if (!signal.aborted) {
          const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
          errorLog(`[ai-worker] gagal memproses antrean (${detail}). Mencoba kembali.`)
        }
      }
      await delay(pollMs, undefined, { signal }).catch(() => {})
    }
    log('[ai-worker] loop berhenti.')
  })()

  return {
    done,
    stop: async () => {
      controller.abort()
      await done
    },
  }
}
