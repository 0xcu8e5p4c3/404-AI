# Alur Kerja Majelis AI Memory

Sumber: `packages/agents/src/orchestrator.ts` (pipeline + `planJob` +
`buildIsolatedAgentInput` + `executeAgentStep`),
`apps/backend-api/src/orchestration-routes.ts` (`POST /orchestrate`),
`apps/telegram-mini-app/src/MemoryPanel.tsx`,
`packages/agents/src/track-a-pipeline.ts`,
`packages/agents/src/track-b-pipeline.ts`,
`docs/PHASE_2_MAJELIS.md`, `docs/PHASE_3_MAJELIS.md`,
`docs/PHASE_5_MAJELIS.md`.

## Alur 1 — Baca / tulis memory (Owner)

Dipakai saat Owner mengatur preferensi, gaya visual, aturan produksi,
atau konteks sebuah kanal sebelum (atau di sela) produksi.

```
Mini App → MemoryPanel → GET /memory/core + GET /memory/rooms
       → Owner mengedit → POST /memory/core atau POST /memory/rooms
       → upsert nexus.core_memory / nexus.room_memory → audit log
```

1. Buka panel Memory di Mini App (butuh login Owner).
2. Core Memory: isi `owner_preferences`, `visual_style`,
   `production_rules`. Ini berlaku untuk **semua** agent di project itu.
3. Room Memory: pilih `room_key` (`#majelis-umum`,
   `#track-a-animation`, `#track-b-affiliate`, `#qc-darma`), isi
   `context_summary` dan `pinned_facts` (1 baris per fakta).
4. Simpan. Perubahan langsung terbaca oleh langkah agent berikutnya
   — agent tidak menyimpan salinan memory sendiri; mereka selalu
   menerima Core/Room Memory terbaru sebagai bagian input terisolasi.

Jangan menulis fakta yang berubah-ubah tiap jam ke Core Memory.
Fakta yang hanya relevan untuk satu kanal masuk Room Memory kanal itu;
fakta yang relevan untuk satu job saja masuk `explicitContext` atau
`previousOutput`, bukan memory.

## Alur 2 — Orkestrasi satu perintah (Muse)

```
Owner: command ("Buat 5 video animasi horor tentang anak desa")
  → POST /orchestrate {command, track?, room_key?}
  → Muse.planJob() → track + pipeline_steps + next_agent
  → job nexus.orchestration_jobs (running, current_step 0)
  → envelope Muse (step_index 0, completed) di nexus.agent_contracts
  → dispatch langkah pertama saja (employee_runs, queued)
  → ai-worker memproses run itu dengan input terisolasi
```

Detail tiap langkah agent (`executeAgentStep`):

1. Bangun input terisolasi: Core Memory + Room Memory + persona +
   Output Contract + output langkah sebelumnya + konteks eksplisit.
   Riwayat percakapan penuh tidak dikirim.
2. Panggil `MuseProvider` dengan **key peran itu sendiri**.
3. Validasi teks balasan dengan schema Zod agent itu
   (`validateAgentOutput`). Valid → envelope `completed` dengan
   `output` tervalidasi. Tidak valid → envelope `failed` dengan
   `errors` berisi pesan Zod; output tidak dipakai.
4. Simpan envelope ke `nexus.agent_contracts` dan teruskan `output`
   sebagai `previousOutput` untuk langkah berikutnya.

Kalau suatu langkah gagal validasi, jangan "memperbaiki" outputnya
dengan menebak — kembalikan error dan biarkan agent (atau Owner)
mengulang langkah itu dengan input yang sama.

## Alur 3 — Track A (AI Animation)

Tujuan: 5 video animasi vertikal berbeda dari 1 topik — 9:16,
1080×1920, 30 FPS, 30–60 detik — untuk YouTube Shorts, Facebook
Reels, Instagram Reels.

Pipeline (slug agent, sesuai `TRACK_A_PIPELINE`):

```
Muse (rencana)
 → Arya (rencana produksi)
 → Danu (riset tren/kata kunci)
 → Rangga (5 naskah/cerita berbeda)
 → Nara (konsep visual + storyboard)
 → Bayu (Remotion Props JSON)
 → Tantra (render, deterministic — tanpa LLM)
 → Gading (judul/deskripsi/caption/hashtag)
 → Darma (QC: LULUS atau REVISI)
 → Surya (upload + verifikasi Drive + notifikasi Telegram, deterministic)
```

Folder Drive: `Majelis AI/Track A - AI Animation/YYYY/MM-DD/Video_01`
s.d. `Video_05` (masing-masing berisi `video.mp4`, `thumbnail.png`,
`caption.txt`, `metadata.json` — lihat `docs/PHASE_4_MAJELIS.md`
untuk struktur lengkap).

Memory yang relevan: Core Memory (gaya visual + aturan produksi
dipakai Nara/Bayu), Room Memory `#track-a-animation` (konteks serial/
tema yang sedang berjalan).

## Alur 4 — Track B (TikTok Affiliate)

Tujuan: 1 video promosi TikTok Affiliate yang lolos QC.

Pipeline (slug agent, sesuai `TRACK_B_PIPELINE`):

```
Muse (rencana)
 → Danu (riset produk/pasar — data tanpa sumber nyata = MOCK DATA)
 → Baskara (kelayakan bisnis, margin, risiko, klaim)
 → Kael (hook 3 detik + copy affiliate, hanya klaim terverifikasi)
 → Nara (konsep visual + storyboard)
 → Bayu (Remotion Props JSON)
 → Tantra (render, deterministic — tanpa LLM)
 → Gading (judul/deskripsi/caption/hashtag)
 → Darma (QC: LULUS atau REVISI — termasuk kepatuhan klaim affiliate)
 → Surya (upload + verifikasi Drive + notifikasi Telegram, deterministic)
```

Folder Drive: `Majelis AI/Track B - TikTok Affiliate/YYYY/MM-DD/
Product_Name/` (berisi `video.mp4`, `thumbnail.png`, `caption.txt`,
`product_research.json`, `script.txt`, `metadata.json`).

Memory yang relevan: Room Memory `#track-b-affiliate` (produk yang
sedang diproses, klaim yang boleh dipakai), Core Memory (aturan
produksi — mis. larangan klaim tanpa bukti). Perhatian: Darma
memeriksa `claims_compliant`; klaim yang tidak terverifikasi harus
menolak di QC, bukan diloloskan.

## Alur 5 — Menulis hasil kembali ke memory

Setelah sebuah job selesai (atau di tengah jalan, kalau ada fakta
baru yang tahan lama):

1. Fakta tentang Owner / gaya / aturan → `POST /memory/core`.
2. Fakta tentang satu kanal → `POST /memory/rooms` dengan
   `room_key` kanal itu.
3. Hasil tiap langkah → sudah tersimpan otomatis sebagai envelope di
   `nexus.agent_contracts`; jangan menduplikasi seluruh output
   langkah ke memory — memory menyimpan **fakta ringkas**, bukan
   dump output.
4. Kalau sebuah fakta ternyata salah, perbaiki lewat POST yang sama
   (upsert menimpa nilai lama) — jangan menambah baris baru dengan
   `room_key` berbeda untuk fakta yang sama.

## Yang tidak dilakukan skill ini

- Skill ini tidak menjalankan render, tidak mengunggah ke Drive, dan
  tidak memanggil Muse API sendiri. Skill ini menjelaskan **cara**
  sistem Memory + orkestrasi bekerja supaya agent (atau manusia) yang
  memakainya tidak salah memakai konteks, key, atau kontrak.
- Perubahan kode, migrasi, dan deployment tetap lewat repo
  404-AI seperti biasa (`npm run build`, `npm test`, PR ke `main`).
