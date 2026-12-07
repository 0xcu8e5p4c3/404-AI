# Skill Animasi Track A dari GitHub

Owner menempel link repo GitHub berisi skill animasi di Mini App, skill-skill
itu terpasang, lalu bisa dipilih sebagai gaya animasi saat menjalankan job
Track A. Ini fitur skill install — bukan Phase baru (tidak ada Phase 8).

## Cara pakai (Mini App)

1. Buka Mini App → panel **Skill Animasi**.
2. Tempel link repo GitHub, contoh:
   `https://github.com/artemnovitckii/claude-animation-skills.git`
   (11 skill animasi reels: low-poly, minecraft, kurzgesagt, dan-koe,
   stick-figure, minimalistic-graphics, map-route, breakdown, graph,
   zach-d-films, zach-3d-films; 1080×1920, 30 FPS).
   Tombol "Isi contoh" mengisi link ini.
3. Pilih Track (A untuk animasi) → **Pasang Skill**. Daftar skill terpasang
   muncul di bawah, lengkap dengan deskripsi, repo, dan file pendukung.
   Klik **Detail** untuk membaca isi SKILL.md, **Hapus** untuk mencopot.
4. Buka panel **Track A** → dropdown **Gaya Animasi (Skill GitHub)** →
   pilih mis. `low-poly` → **Mulai Produksi Track A**. Gaya itu diteruskan
   sebagai brief konteks ke Nara (Visual) dan Bayu (Remotion Mapper).

## API

Semua endpoint owner-only (Bearer token sesi Telegram Owner).

| Method | Endpoint | Keterangan |
|---|---|---|
| GET | `/api/v1/projects/:id/skills?track=A` | Daftar skill (metadata + nama file, tanpa isi SKILL.md penuh) |
| POST | `/api/v1/projects/:id/skills/install` | Body `{github_url, track?}` — pasang semua skill valid dari repo |
| GET | `/api/v1/projects/:id/skills/:skillId` | Detail + isi SKILL.md + daftar file |
| DELETE | `/api/v1/projects/:id/skills/:skillId` | Hapus skill |

`POST /api/v1/projects/:id/track-a/produce` menerima field opsional
`animation_skill` (nama skill, kebab-case). Backend menolak (404
`SKILL_NOT_FOUND`) bila skill itu tidak terpasang / tidak aktif di project
untuk Track A.

## Format URL yang diterima

- `https://github.com/owner/repo`
- `https://github.com/owner/repo.git`
- `https://github.com/owner/repo/tree/<branch>/<path>` (branch satu segmen;
  branch dengan `/` di nama tidak didukung)
- Trailing slash diperbolehkan.

Host selain `github.com` ditolak (`INVALID_GITHUB_URL`, 400).

## Struktur repo yang dikenali

- Bila root berisi direktori `skills/`, skill diambil dari sana.
- Tiap subdirektori yang berisi `SKILL.md` dianggap satu skill.
- Repo yang root-nya sendiri berisi `SKILL.md` dianggap satu skill
  bernama sama dengan repo.
- `SKILL.md` wajib ber-frontmatter `name` + `description`; `name` harus
  sama dengan nama folder (kebab-case); deskripsi 10–500 karakter; isi
  maks 100KB. Skill yang tidak valid dilewati; bila tidak ada satu pun
  skill valid → `SKILL_NOT_FOUND` (404).
- File pendukung `build.py` dan `template.html` ikut diambil bila ada,
  masing-masing maks 200KB, total maks 2MB (file di luar batas dilewati).
- Nama skill yang sudah terpasang di project yang sama → `409
  SKILL_ALREADY_INSTALLED` (tidak ada update otomatis; hapus dulu, lalu
  pasang ulang untuk memperbarui).

## Keamanan & batasan

- **Fetch-only.** Server hanya melakukan HTTP GET ke GitHub Contents API
  dan `raw.githubusercontent.com`. Tidak ada `git clone`, tidak ada
  eksekusi shell, dan kode repo tidak pernah dijalankan di server.
- **Owner-only.** Semua endpoint memakai `getActor` (sesi Owner).
- **Tanpa token GitHub.** Panggilan API GitHub tanpa autentikasi, rate
  limit 60 permintaan/jam. Bila limit tercapai → `429
  GITHUB_RATE_LIMITED`. Repo 404 → `GITHUB_REPO_NOT_FOUND`.
- **Tidak ada secret** yang diminta atau disimpan untuk fitur ini.

## Batasan JUJUR

- Skill tersimpan sebagai **instruksi + template** (`SKILL.md`,
  `build.py`, `template.html`) dan bisa dipilih sebagai gaya Track A.
- Saat job Track A berjalan, gaya itu hanya menjadi **brief konteks**
  untuk Nara dan Bayu (tersimpan di payload job / `explicitContext` dan
  diteruskan sebagai `animationStyle` ke `runTrackAPipeline`).
- **Rendering via engine skill itu (HyperFrames / three.js / Playwright)
  BELUM terhubung** — renderer Track A tetap Remotion
  (`mapToSceneDocument`, template StoryVertical/HorrorVertical/
  EduFactVertical). Integrasi engine adalah pekerjaan lanjutan yang
  terpisah.
- Migrasi `025_majelis_skills.sql` belum dijalankan di Postgres asli
  (hanya lolos build + test unit/mock); install end-to-end ke GitHub asli
  belum dicoba — hanya mock fetch di test.
