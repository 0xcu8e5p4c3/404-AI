import type { FastifyInstance } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { audit, projectForWrite, requireRow } from './core.js'
import { ApiError } from './database.js'
import { fetchSkillRepo, parseGitHubUrl, type GitHubFetch } from './github-skills.js'
import { ownerHttp } from './owner-http.js'

const params = z.object({ id: z.uuid() })
const skillParams = z.object({ id: z.uuid(), skillId: z.uuid() })
const listQuery = z.object({ track: z.enum(['A', 'B']).optional() })
const installInput = z.strictObject({
  github_url: z.string().trim().min(1).max(2000),
  track: z.enum(['A', 'B']).default('A'),
})

type SkillRow = {
  id: string
  project_id: string
  name: string
  title: string | null
  description: string | null
  track: string
  source_type: string
  repo_url: string
  repo_owner: string | null
  repo_name: string | null
  branch: string
  skill_path: string | null
  content: string
  files: Record<string, string>
  status: string
  installed_by: string | null
  created_at: string
  updated_at: string
}

function toListItem(row: SkillRow) {
  const { content: _content, files, ...rest } = row
  return { ...rest, files: Object.keys(files ?? {}) }
}

export function registerSkills(app: FastifyInstance, pool: pg.Pool, ownerId: string, githubFetch: GitHubFetch = fetch) {
  const http = ownerHttp(pool, ownerId)

  app.get('/api/v1/projects/:id/skills', request => {
    const { id } = params.parse(request.params)
    const { track } = listQuery.parse(request.query)
    return http.read(request, async client => {
      await requireRow(client, 'select id from nexus.projects where id=$1', [id])
      const { rows } = await client.query<SkillRow>(
        `select * from nexus.agent_skills where project_id=$1
         ${track ? 'and track=$2' : ''} order by name`,
        track ? [id, track] : [id],
      )
      return rows.map(toListItem)
    })
  })

  app.post('/api/v1/projects/:id/skills/install', async (request, reply) => {
    const { id } = params.parse(request.params)
    const input = installInput.parse(request.body)
    // Autentikasi dulu (owner-only), lalu fetch GitHub DI LUAR transaksi
    // agar koneksi pool tidak tertahan selama panggilan jaringan.
    await http.actor(request)
    const ref = parseGitHubUrl(input.github_url)
    const skills = await fetchSkillRepo(githubFetch, ref)
    return http.write(request, reply, `skills.install:${id}`, input, async (client, actor) => {
      await projectForWrite(client, id)
      const installed = []
      for (const skill of skills) {
        const existing = await client.query(
          'select id from nexus.agent_skills where project_id=$1 and name=$2',
          [id, skill.name],
        )
        if (existing.rowCount) {
          throw new ApiError(409, 'SKILL_ALREADY_INSTALLED', `Skill "${skill.name}" sudah terpasang di project ini.`)
        }
        const row = await requireRow(
          client,
          `insert into nexus.agent_skills
             (project_id, name, title, description, track, source_type, repo_url, repo_owner, repo_name,
              branch, skill_path, content, files, installed_by)
           values ($1,$2,$3,$4,$5,'github',$6,$7,$8,$9,$10,$11,$12::jsonb,$13) returning *`,
          [
            id, skill.name, skill.title, skill.description, input.track,
            `https://github.com/${ref.owner}/${ref.repo}`, ref.owner, ref.repo,
            ref.branch, skill.path || null, skill.content, JSON.stringify(skill.files), actor,
          ],
        )
        await audit(client, actor, id, 'skills.installed', row.id, request.id)
        installed.push(toListItem(row as unknown as SkillRow))
      }
      return { installed, count: installed.length }
    })
  })

  app.get('/api/v1/projects/:id/skills/:skillId', request => {
    const { id, skillId } = skillParams.parse(request.params)
    return http.read(request, async client => {
      const row = await requireRow(
        client,
        'select * from nexus.agent_skills where project_id=$1 and id=$2',
        [id, skillId],
      )
      return { ...row, files: Object.keys((row as unknown as SkillRow).files ?? {}) }
    })
  })

  app.delete('/api/v1/projects/:id/skills/:skillId', (request, reply) => {
    const { id, skillId } = skillParams.parse(request.params)
    // Mini App mengirim body {} agar Idempotency-Key terkirim (pola apiWithMethod).
    return http.write(request, reply, `skills.delete:${id}:${skillId}`, {}, async (client, actor) => {
      await projectForWrite(client, id)
      const row = await requireRow(
        client,
        'delete from nexus.agent_skills where project_id=$1 and id=$2 returning id, name',
        [id, skillId],
      )
      await audit(client, actor, id, 'skills.deleted', row.id, request.id)
      return row
    }, 200)
  })
}
