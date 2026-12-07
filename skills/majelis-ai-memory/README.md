# Skill Muse: majelis-ai-memory

Skill untuk Muse Code tentang sistem Memory Majelis AI (Core Memory +
Room Memory, Phase 2) di repo 404-AI — beserta pengetahuan proyek yang
dibutuhkan untuk memakainya: 12 agent, orkestrasi Muse dengan context
isolation dan JSON Contract Zod, provider Muse AI, dan pipeline
Track A / Track B.

Isi folder:

```
skills/majelis-ai-memory/
├── SKILL.md                  # Skill (entry point, <500 baris)
├── README.md                 # File ini — cara install
└── references/
    ├── memory-schema.md      # Skema Core/Room Memory, job, kontrak, RLS
    ├── agents.md             # Tabel 12 agent, key, output contract
    ├── api.md                # Endpoint memory/orchestrate + contoh
    └── workflows.md          # Alur Track A, Track B, baca/tulis memory
```

Skill ini **tidak berisi secret apa pun**: tidak ada API key, bot
token, `DATABASE_URL`, atau data pribadi. Semua contoh memakai nilai
fiktif.

## Install dari GitHub (Muse Code)

Cara install resmi Muse Code (dokumentasi Meta:
https://dev.meta.ai/docs/muse-code/extending) memakai perintah
`muse skills install` terhadap **folder lokal** — bukan URL GitHub
langsung. Jadi langkahnya: clone dulu, lalu install.

```bash
git clone https://github.com/0xcu8e5p4c3/404-AI.git
cd 404-AI
muse skills validate ./skills/majelis-ai-memory   # cek dulu sebelum install
muse skills install ./skills/majelis-ai-memory --scope user
muse skills list                                    # pastikan majelis-ai-memory muncul
```

- `--scope user` memasang skill untuk semua project di akun itu
  (disimpan di `$XDG_CONFIG_HOME/muse/skills` atau
  `~/.agents/skills`, sesuai dokumentasi di atas).
- Untuk memasang hanya di satu project, ganti `--scope user` dengan
  `--scope project`, atau salin folder ini ke
  `<project>/.agents/skills/majelis-ai-memory/` — Muse Code
  menemukan skill project di `<repo>/.agents/skills/<skill-id>/SKILL.md`.
- Di sesi interaktif, panggil skill dengan slash shortcut-nya
  (`/majelis-ai-memory`) atau biarkan Muse Code memuatnya saat tugas
  menyentuh memory/orkestrasi Majelis AI.

### Cara manual (tanpa `muse` CLI)

```bash
git clone https://github.com/0xcu8e5p4c3/404-AI.git
cp -r 404-AI/skills/majelis-ai-memory ~/.agents/skills/
muse skills list   # verifikasi
```

## Yang skill ini butuhkan

Skill ini hanya dokumentasi + referensi. Untuk **menjalankan**
sistemnya (bukan sekadar membaca skill), dibutuhkan repo 404-AI yang
sudah di-deploy: backend Fastify + Supabase (PostgreSQL) + Google
Drive, login Telegram Mini App sebagai Owner, dan key Muse per peran
(`API_KEY_MUSE_01`..`10`, satu key per peran, tanpa key bersama).
Lihat README repo bagian "Supabase dan Render" dan
"Percakapan Muse AI".

## Status

- Instalasi skill ini dari GitHub **belum dicoba** di sini — perintah
  di atas mengikuti dokumentasi resmi Muse Code, tapi belum ada yang
  menjalankannya terhadap repo ini. Kalau perintah install gagal di
  versi Muse Code kamu, pakai cara manual di atas dan laporkan.
- Skill ini tidak mengubah kode produksi apa pun di repo.
