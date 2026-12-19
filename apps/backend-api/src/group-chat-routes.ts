import type { FastifyInstance } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { audit, projectForWrite, requireRow, taskEvent } from './core.js'
import { ApiError } from './database.js'
import { ownerHttp } from './owner-http.js'

// Grup Chat bersama: satu timeline grup per project. Owner kirim pesan ke
// grup, pekerja membalas di timeline yang sama dengan API key-nya sendiri
// dan melihat riwayat grup sebagai konteks. Chat pribadi per pekerja tetap
// memakai conversations/messages yang sudah ada (employee-routes).
// Pekerja hanya membalas dipicu pesan Owner — tidak ngobrol sendiri.

export type MentionWorker = { id: string; name: string }

/**
 * Pekerja yang disebut lewat @Nama di pesan. Nama dicocokkan
 * case-insensitive dan nama terpanjang dicoba dulu karena nama pekerja
 * bisa mengandung spasi (mis. "@Kapten Konten"). Mention nama yang tidak
 * dikenal diabaikan. Urutan hasil mengikuti urutan mention di teks.
 */
export function parseGroupMentions<T extends MentionWorker>(text: string, workers: T[]): T[] {
  const sorted = [...workers].sort((a, b) => b.name.trim().length - a.name.trim().length)
  const lower = text.toLowerCase()
  const found: T[] = []
  const seen = new Set<string>()
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '@') continue
    for (const worker of sorted) {
      const name = worker.name.trim().toLowerCase()
      if (!name || !lower.startsWith(name, i + 1)) continue
      // Karakter sesudah nama tidak boleh huruf/angka, supaya "@Budi"
      // tidak ikut mengenai pekerja bernama "Budiman" dan sebaliknya.
      const after = text[i + 1 + name.length]
      if (after !== undefined && /[\p{L}\p{N}_]/u.test(after)) continue
      if (!seen.has(worker.id)) {
        seen.add(worker.id)
        found.push(worker)
      }
      i += name.length
      break
    }
  }
  return found
}

/** Target balasan grup: yang disebut @Nama, atau semua pekerja aktif. */
export function resolveGroupTargets<T extends MentionWorker>(text: string, workers: T[]): T[] {
  const mentioned = parseGroupMentions(text, workers)
  return mentioned.length ? mentioned : workers
}

export const groupChatInput = z.strictObject({
  text: z.string().trim().min(1).max(5000),
})

const params = z.object({ id: z.uuid() })

type ActiveWorker = { id: string; slug: string; name: string; desk_slot: number | null }

export function registerGroupChat(app: FastifyInstance, pool: pg.Pool, ownerId: string) {
  const http = ownerHttp(pool, ownerId)

  app.get('/api/v1/projects/:id/group-chat/messages', request => {
    const { id } = params.parse(request.params)
    return http.read(request, async client => {
      await requireRow(client, 'select id from nexus.projects where id=$1', [id])
      const { rows } = await client.query(
        `select m.id, m.sender, m.worker_id, m.body, m.created_at,
                e.name as worker_name, e.desk_slot
         from nexus.group_chat_messages m
         left join nexus.employees e on e.id = m.worker_id
         where m.project_id = $1
         order by m.created_at desc, m.id desc
         limit 100`,
        [id],
      )
      return rows.reverse()
    })
  })

  app.post('/api/v1/projects/:id/group-chat/messages', (request, reply) => {
    const { id: projectId } = params.parse(request.params)
    const input = groupChatInput.parse(request.body)
    return http.write(request, reply, `group_chat.send:${projectId}`, input, async (client, actor) => {
      await projectForWrite(client, projectId)
      const { rows: workers } = await client.query<ActiveWorker>(
        `select e.id, e.slug, e.name, e.desk_slot
         from nexus.employees e
         join nexus.employee_assignments a on a.employee_id = e.id and a.project_id = $1
         where e.is_custom and e.enabled and a.enabled and 'draft' = any(a.permissions)
         order by e.desk_slot nulls last, e.created_at`,
        [projectId],
      )
      if (!workers.length) {
        throw new ApiError(409, 'NO_WORKERS', 'Tambah pekerja dulu di tab Pekerja.')
      }
      const targets = resolveGroupTargets(input.text, workers)

      // Riwayat grup terakhir sebagai konteks bersama, sebelum pesan ini.
      const { rows: historyRows } = await client.query<{ sender: string; body: string; worker_name: string | null }>(
        `select m.sender, left(m.body, 1500) as body, e.name as worker_name
         from nexus.group_chat_messages m
         left join nexus.employees e on e.id = m.worker_id
         where m.project_id = $1
         order by m.created_at desc, m.id desc
         limit 20`,
        [projectId],
      )
      const history = historyRows.reverse().map(row =>
        row.sender === 'owner'
          ? { sender: 'owner', body: row.body }
          : { sender: 'employee', body: `${row.worker_name ?? 'Pekerja'}: ${row.body}` },
      )

      const message = await requireRow(
        client,
        `insert into nexus.group_chat_messages(project_id, sender, body)
         values ($1, 'owner', $2) returning id`,
        [projectId, input.text],
      )

      const dispatched: { worker_id: string; name: string; run_id: string }[] = []
      for (const worker of targets) {
        // Satu conversation 'Grup Chat' per pekerja dipakai ulang sebagai
        // wadah employee_runs (FK mewajibkan conversation_id), terpisah
        // dari conversation chat pribadi pekerja itu.
        const existing = await client.query<{ id: string }>(
          `select id from nexus.conversations
           where project_id = $1 and employee_id = $2 and user_id = $3 and title = 'Grup Chat'
           order by created_at limit 1`,
          [projectId, worker.id, actor],
        )
        const conversationId =
          existing.rows[0]?.id ??
          (
            await requireRow(
              client,
              `insert into nexus.conversations(project_id, employee_id, user_id, title)
               values ($1, $2, $3, 'Grup Chat') returning id`,
              [projectId, worker.id, actor],
            )
          ).id
        const task = await requireRow(
          client,
          "insert into nexus.tasks(project_id,title,status) values($1,$2,'queued') returning *",
          [projectId, `Grup Chat · ${worker.name}`],
        )
        const run = await requireRow(
          client,
          `insert into nexus.employee_runs(project_id,task_id,employee_id,conversation_id,owner_id,input)
           values($1,$2,$3,$4,$5,$6) returning id`,
          [
            projectId,
            task.id,
            worker.id,
            conversationId,
            actor,
            {
              employee: { slug: worker.slug, name: worker.name },
              skills: [],
              history,
              text: input.text,
              purpose: 'group',
            },
          ],
        )
        await taskEvent(client, actor, task, 'task.dispatched')
        dispatched.push({ worker_id: worker.id, name: worker.name, run_id: run.id })
      }
      await audit(client, actor, projectId, 'group_chat.message', message.id, request.id)
      // Diagnostik jalur request (tanpa isi pesan/API key): run antre di
      // sini, lalu AI worker yang mengambilnya dan memanggil Muse2API.
      console.log(
        `[chat] dispatch run dibuat purpose=group target=${dispatched.length} ` +
          `run=${dispatched.map(item => item.run_id).join(',')} status=queued`,
      )
      return { message_id: message.id, dispatched }
    })
  })
}
