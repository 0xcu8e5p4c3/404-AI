import assert from 'node:assert/strict'
import test from 'node:test'
import { buildApp } from '../apps/backend-api/src/app.js'
import { createPool, ApiError } from '../apps/backend-api/src/database.js'
import {
  fetchSkillRepo,
  parseGitHubUrl,
  validateSkillMarkdown,
  type GitHubRepoRef,
} from '../apps/backend-api/src/github-skills.js'

function isApiError(code: string, status: number) {
  return (error: unknown) =>
    error instanceof ApiError && error.code === code && error.status === status
}

const LOW_POLY_MD = `---
name: low-poly
description: Makes a PS1-era low-poly 3D animation for a reel, with chunky pixels and wobbly vertices.
---

# /low-poly

Buat animasi low-poly untuk reels vertikal.
`

const GRAPH_MD = `---
name: graph
description: Makes a minimal line-graph animation for a reel with a number counting up.
---

# /graph

Buat grafik garis animasi.
`

function mockGitHubFetch(map: Record<string, { status: number; body: unknown }>): typeof fetch {
  return (async (input: unknown) => {
    const url = String(input)
    const entry = map[url]
    if (!entry) return new Response('Not Found', { status: 404 })
    const body = typeof entry.body === 'string' ? entry.body : JSON.stringify(entry.body)
    return new Response(body, { status: entry.status })
  }) as unknown as typeof fetch
}

const ARTEM_BASE = 'https://api.github.com/repos/artemnovitckii/claude-animation-skills/contents'
const ARTEM_RAW = 'https://raw.githubusercontent.com/artemnovitckii/claude-animation-skills/main'

function artemMock(): typeof fetch {
  return mockGitHubFetch({
    [`${ARTEM_BASE}/?ref=main`]: {
      status: 200,
      body: [
        { type: 'dir', name: 'skills', path: 'skills' },
        { type: 'file', name: 'README.md', path: 'README.md' },
      ],
    },
    [`${ARTEM_BASE}/skills?ref=main`]: {
      status: 200,
      body: [
        { type: 'dir', name: 'low-poly', path: 'skills/low-poly' },
        { type: 'dir', name: 'graph', path: 'skills/graph' },
      ],
    },
    [`${ARTEM_BASE}/skills/low-poly?ref=main`]: {
      status: 200,
      body: [
        { type: 'file', name: 'SKILL.md', path: 'skills/low-poly/SKILL.md' },
        { type: 'file', name: 'build.py', path: 'skills/low-poly/build.py' },
      ],
    },
    [`${ARTEM_BASE}/skills/graph?ref=main`]: {
      status: 200,
      body: [{ type: 'file', name: 'SKILL.md', path: 'skills/graph/SKILL.md' }],
    },
    [`${ARTEM_RAW}/skills/low-poly/SKILL.md`]: { status: 200, body: LOW_POLY_MD },
    [`${ARTEM_RAW}/skills/low-poly/build.py`]: { status: 200, body: 'print("build low-poly")\n' },
    [`${ARTEM_RAW}/skills/graph/SKILL.md`]: { status: 200, body: GRAPH_MD },
  })
}

test('Skills GitHub: parseGitHubUrl menerima .git, /tree/branch/path, dan trailing slash', () => {
  assert.deepEqual(parseGitHubUrl('https://github.com/artemnovitckii/claude-animation-skills.git'), {
    owner: 'artemnovitckii',
    repo: 'claude-animation-skills',
    branch: 'main',
    subpath: '',
  } satisfies GitHubRepoRef)
  assert.deepEqual(
    parseGitHubUrl('https://github.com/artemnovitckii/claude-animation-skills/tree/main/skills'),
    { owner: 'artemnovitckii', repo: 'claude-animation-skills', branch: 'main', subpath: 'skills' },
  )
  assert.deepEqual(parseGitHubUrl('https://github.com/owner/repo/'), {
    owner: 'owner',
    repo: 'repo',
    branch: 'main',
    subpath: '',
  })
})

test('Skills GitHub: parseGitHubUrl menolak host bukan github.com dan input kosong', () => {
  assert.throws(() => parseGitHubUrl('https://gitlab.com/owner/repo'), isApiError('INVALID_GITHUB_URL', 400))
  assert.throws(() => parseGitHubUrl('https://github.com/owner'), isApiError('INVALID_GITHUB_URL', 400))
  assert.throws(() => parseGitHubUrl(''), isApiError('INVALID_GITHUB_URL', 400))
  assert.throws(() => parseGitHubUrl('bukan-url'), isApiError('INVALID_GITHUB_URL', 400))
})

test('Skills GitHub: validateSkillMarkdown menerima SKILL.md valid', () => {
  assert.deepEqual(validateSkillMarkdown('low-poly', LOW_POLY_MD), {
    name: 'low-poly',
    description:
      'Makes a PS1-era low-poly 3D animation for a reel, with chunky pixels and wobbly vertices.',
  })
})

test('Skills GitHub: validateSkillMarkdown menolak tanpa frontmatter, nama tak cocok, deskripsi pendek', () => {
  assert.throws(
    () => validateSkillMarkdown('low-poly', '# tanpa frontmatter\n'),
    isApiError('SKILL_INVALID', 400),
  )
  assert.throws(
    () => validateSkillMarkdown('graph', LOW_POLY_MD),
    isApiError('SKILL_INVALID', 400),
  )
  assert.throws(
    () => validateSkillMarkdown('graph', '---\nname: graph\ndescription: pendek\n---\n\n# /graph\n'),
    isApiError('SKILL_INVALID', 400),
  )
  assert.throws(
    () => validateSkillMarkdown('graph', 'x'.repeat(102_401)),
    isApiError('SKILL_INVALID', 400),
  )
})

test('Skills GitHub: fetchSkillRepo mengambil 2 skill dari struktur repo artemnovitckii (mock)', async () => {
  const ref = parseGitHubUrl('https://github.com/artemnovitckii/claude-animation-skills.git')
  const skills = await fetchSkillRepo(artemMock(), ref)
  assert.equal(skills.length, 2)
  const lowPoly = skills.find(s => s.name === 'low-poly')
  const graph = skills.find(s => s.name === 'graph')
  assert.ok(lowPoly, 'low-poly harus ditemukan')
  assert.ok(graph, 'graph harus ditemukan')
  assert.equal(lowPoly.description, 'Makes a PS1-era low-poly 3D animation for a reel, with chunky pixels and wobbly vertices.')
  assert.equal(lowPoly.files['build.py'], 'print("build low-poly")\n')
  assert.equal(lowPoly.path, 'skills/low-poly')
  assert.deepEqual(graph.files, {})
  assert.equal(graph.path, 'skills/graph')
})

test('Skills GitHub: fetchSkillRepo menolak repo tanpa skill dan repo 404 (mock)', async () => {
  const empty = mockGitHubFetch({
    [`${ARTEM_BASE}/?ref=main`]: {
      status: 200,
      body: [{ type: 'file', name: 'README.md', path: 'README.md' }],
    },
  })
  const ref = parseGitHubUrl('https://github.com/artemnovitckii/claude-animation-skills.git')
  await assert.rejects(() => fetchSkillRepo(empty, ref), isApiError('SKILL_NOT_FOUND', 404))

  const missing = mockGitHubFetch({})
  await assert.rejects(() => fetchSkillRepo(missing, ref), isApiError('GITHUB_REPO_NOT_FOUND', 404))
})

test('Skills GitHub: GET /api/v1/projects/:id/skills tanpa token → 401', async t => {
  // Pool dummy: getActor menolak sebelum query DB bila tanpa Bearer token.
  const pool = createPool('postgresql://127.0.0.1:1/dummy')
  const app = buildApp(pool, { botToken: 'fixture:skills-test-token', ownerId: '12345' })
  t.after(async () => {
    await app.close()
    await pool.end()
  })
  const res = await app.inject('/api/v1/projects/11111111-1111-4111-8111-111111111111/skills')
  assert.equal(res.statusCode, 401)
  assert.equal((JSON.parse(res.body).error as { code: string }).code, 'UNAUTHORIZED')
})
