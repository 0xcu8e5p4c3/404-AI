import { ApiError } from './database.js'

// Skill animasi Track A dari GitHub — fetch-only.
// Server TIDAK menjalankan git clone, shell, atau kode apa pun dari repo:
// yang diambil hanya teks SKILL.md + file pendukung (build.py /
// template.html) lewat GitHub Contents API + raw.githubusercontent.com,
// lalu disimpan sebagai data di nexus.agent_skills.

export type GitHubRepoRef = { owner: string; repo: string; branch: string; subpath: string }
export type FetchedSkill = { name: string; title: string; description: string; content: string; files: Record<string, string>; path: string }
export type GitHubFetch = typeof fetch

export const MAX_SKILL_CONTENT_BYTES = 102_400 // 100KB per SKILL.md
export const MAX_SUPPORT_FILE_BYTES = 200 * 1024 // 200KB per file pendukung
export const MAX_SUPPORT_TOTAL_BYTES = 2 * 1024 * 1024 // 2MB total file pendukung
export const MAX_SKILLS_PER_REPO = 50
const SUPPORT_FILES = ['build.py', 'template.html'] as const
const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/
const SLUG = /^[A-Za-z0-9]([A-Za-z0-9_.-]*[A-Za-z0-9])?$/

function joinPath(base: string, name: string) {
  return base ? `${base}/${name}` : name
}

function encodePath(path: string) {
  return path.split('/').map(encodeURIComponent).join('/')
}

export function parseGitHubUrl(input: string): GitHubRepoRef {
  const invalid = (message: string) => new ApiError(400, 'INVALID_GITHUB_URL', message)
  const raw = input.trim()
  if (!raw) throw invalid('Link GitHub tidak boleh kosong.')
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw invalid('Link GitHub tidak valid.')
  }
  if (url.protocol !== 'https:' || url.hostname !== 'github.com') {
    throw invalid('Link harus mengarah ke github.com (https).')
  }
  const parts = url.pathname.split('/').filter(Boolean)
  if (parts.length < 2) throw invalid('Link harus berisi owner dan nama repo.')
  const owner = parts[0]
  let repo = parts[1]
  if (repo.endsWith('.git')) repo = repo.slice(0, -4)
  if (!SLUG.test(owner) || !SLUG.test(repo)) throw invalid('Owner atau nama repo tidak valid.')
  let branch = 'main'
  let subpath = ''
  if (parts.length > 2) {
    // Bentuk /tree/<branch>/<path>. Branch dengan '/' di namanya
    // tidak didukung (ambigu dengan path) — pakai branch satu segmen.
    if (parts[2] !== 'tree' || parts.length < 4) {
      throw invalid('Link harus berbentuk https://github.com/owner/repo atau /tree/<branch>/<path>.')
    }
    branch = parts[3]
    if (!SLUG.test(branch)) throw invalid('Nama branch tidak valid.')
    subpath = parts.slice(4).join('/')
  }
  return { owner, repo, branch, subpath }
}

export function validateSkillMarkdown(name: string, content: string): { name: string; description: string } {
  const invalid = (message: string) => new ApiError(400, 'SKILL_INVALID', message)
  if (!KEBAB.test(name)) throw invalid(`Nama skill "${name}" harus kebab-case (huruf kecil, angka, tanda "-").`)
  if (Buffer.byteLength(content, 'utf8') > MAX_SKILL_CONTENT_BYTES) {
    throw invalid(`SKILL.md "${name}" melebihi 100KB.`)
  }
  const match = /^---\n([\s\S]*?)\n---\n/.exec(content)
  if (!match) throw invalid(`SKILL.md "${name}" wajib memakai frontmatter YAML (name + description).`)
  const fields: Record<string, string> = {}
  for (const line of match[1].split('\n')) {
    const sep = line.indexOf(':')
    if (sep <= 0) continue
    const key = line.slice(0, sep).trim()
    if (!(key in fields)) fields[key] = line.slice(sep + 1).trim()
  }
  if (!fields.name || !fields.description) {
    throw invalid(`SKILL.md "${name}" wajib berisi name dan description di frontmatter.`)
  }
  if (fields.name !== name) {
    throw invalid(`Frontmatter name "${fields.name}" tidak sama dengan nama folder "${name}".`)
  }
  if (fields.description.length < 10 || fields.description.length > 500) {
    throw invalid(`Deskripsi skill "${name}" harus 10–500 karakter.`)
  }
  return { name, description: fields.description }
}

type ContentsEntry = { type: string; name: string; path: string }

async function githubGet(fetchImpl: GitHubFetch, url: string): Promise<Response> {
  let res: Response
  try {
    res = await fetchImpl(url, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': '404-ai-skills-installer' },
    })
  } catch {
    throw new ApiError(502, 'GITHUB_FETCH_FAILED', 'GitHub tidak dapat dihubungi.')
  }
  if (res.ok) return res
  if (res.status === 404) throw new ApiError(404, 'GITHUB_REPO_NOT_FOUND', 'Repo atau path GitHub tidak ditemukan.')
  if (res.status === 403) {
    throw new ApiError(429, 'GITHUB_RATE_LIMITED', 'Rate limit GitHub API tercapai (60/jam tanpa token). Coba lagi nanti.')
  }
  throw new ApiError(502, 'GITHUB_FETCH_FAILED', 'GitHub tidak dapat dihubungi.')
}

async function listContents(fetchImpl: GitHubFetch, ref: GitHubRepoRef, path: string): Promise<ContentsEntry[]> {
  const url =
    `https://api.github.com/repos/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}` +
    `/contents/${encodePath(path)}?ref=${encodeURIComponent(ref.branch)}`
  const res = await githubGet(fetchImpl, url)
  const body: unknown = await res.json()
  if (Array.isArray(body)) return body as ContentsEntry[]
  if (body && typeof body === 'object' && (body as ContentsEntry).type === 'file') return [body as ContentsEntry]
  throw new ApiError(404, 'SKILL_NOT_FOUND', 'Tidak ada skill (folder berisi SKILL.md) di path tersebut.')
}

async function fetchRaw(fetchImpl: GitHubFetch, ref: GitHubRepoRef, path: string): Promise<string | null> {
  const url =
    `https://raw.githubusercontent.com/${encodeURIComponent(ref.owner)}/${encodeURIComponent(ref.repo)}` +
    `/${encodeURIComponent(ref.branch)}/${encodePath(path)}`
  let res: Response
  try {
    res = await fetchImpl(url, { headers: { 'User-Agent': '404-ai-skills-installer' } })
  } catch {
    throw new ApiError(502, 'GITHUB_FETCH_FAILED', 'GitHub tidak dapat dihubungi.')
  }
  if (res.status === 404) return null
  if (!res.ok) throw new ApiError(502, 'GITHUB_FETCH_FAILED', 'GitHub tidak dapat dihubungi.')
  return res.text()
}

export async function fetchSkillRepo(fetchImpl: GitHubFetch, ref: GitHubRepoRef): Promise<FetchedSkill[]> {
  let rootPath = ref.subpath
  let entries = await listContents(fetchImpl, ref, rootPath)
  // Repo skill umumnya menaruh skill di direktori skills/ (mis.
  // artemnovitckii/claude-animation-skills). Masuk ke sana bila ada.
  if (rootPath === '' && entries.some(e => e.type === 'dir' && e.name === 'skills')) {
    rootPath = 'skills'
    entries = await listContents(fetchImpl, ref, rootPath)
  }

  const skills: FetchedSkill[] = []
  const invalid: string[] = []

  const collect = async (dirName: string, dirPath: string) => {
    const content = await fetchRaw(fetchImpl, ref, joinPath(dirPath, 'SKILL.md'))
    if (content === null) return
    try {
      const { description } = validateSkillMarkdown(dirName, content)
      const title = /^#\s+(.+)$/m.exec(content)?.[1]?.trim() || dirName
      const files: Record<string, string> = {}
      let total = 0
      const dirEntries = await listContents(fetchImpl, ref, dirPath)
      for (const file of SUPPORT_FILES) {
        if (!dirEntries.some(e => e.type === 'file' && e.name === file)) continue
        const body = await fetchRaw(fetchImpl, ref, joinPath(dirPath, file))
        if (body === null) continue
        const size = Buffer.byteLength(body, 'utf8')
        // File pendukung di luar batas dilewati (tidak menggagalkan skill).
        if (size > MAX_SUPPORT_FILE_BYTES || total + size > MAX_SUPPORT_TOTAL_BYTES) continue
        files[file] = body
        total += size
      }
      skills.push({ name: dirName, title, description, content, files, path: dirPath })
    } catch (error) {
      if (error instanceof ApiError && error.code === 'SKILL_INVALID') {
        invalid.push(dirName)
        return
      }
      throw error
    }
  }

  // Repo yang root-nya sendiri satu skill (SKILL.md langsung di root).
  if (entries.some(e => e.type === 'file' && e.name === 'SKILL.md')) {
    await collect(ref.repo, rootPath)
  }
  const dirs = entries.filter(e => e.type === 'dir').slice(0, MAX_SKILLS_PER_REPO)
  for (const dir of dirs) {
    await collect(dir.name, joinPath(rootPath, dir.name))
  }

  if (!skills.length) {
    throw new ApiError(
      404,
      'SKILL_NOT_FOUND',
      invalid.length
        ? `Tidak ada skill valid di repo ini (SKILL.md tidak valid: ${invalid.join(', ')}).`
        : 'Tidak ada skill (folder berisi SKILL.md) di repo ini.',
    )
  }
  return skills
}
