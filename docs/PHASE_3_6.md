# Phase 3–6 — Render, produksi video, aset, dan AI Employee

Versi 0.6.0.

## Setup

Jalankan migration `003_render.sql` sampai `006_production_controls.sql` dengan `npm run migrate`, lalu `npm run build`. Owner login sekali agar worker dapat memetakan `TELEGRAM_OWNER_ID` ke pengguna internal. Jalankan worker dari root checkout dalam lingkungan tepercaya. Worker mengakses PostgreSQL melalui role aplikasi non-bypass serta transaksi RLS dengan identitas Owner. Worker render mengakses Drive langsung sehingga media hasil tidak melewati Render Free. Simpan konfigurasi worker dan kunci Drive hanya di lingkungan backend/komputer Owner yang dikelola.

### Phase 3 — Local Render Worker

- Jalankan `npm run worker:render`. Worker membutuhkan `DATABASE_URL`, `TELEGRAM_OWNER_ID`, pengaturan Drive Phase 2 yang sama, `ELEVENLABS_API_KEY`, FFmpeg, FFprobe dan Chromium yang kompatibel. `CHROMIUM_PATH` opsional jika memakai Chromium yang sudah terpasang.
- Job mengunci lease dengan `FOR UPDATE SKIP LOCKED`. Heartbeat setiap 15 detik memperpanjang lease hingga 90 detik. Token lease melindungi progress dan settlement. Job dengan lease habis diklaim ulang. Kegagalan sementara memakai backoff hingga tiga attempt. Progress monoton di dalam attempt, dan kembali 0 pada attempt berikutnya.
- `GET /api/v1/render-jobs/:id` mengembalikan status, progres dan riwayat. `POST /api/v1/render-jobs/:id/retry` membuat job penerus dari snapshot gagal; referensi aset ikut disalin.
- Keberhasilan/kegagalan terminal membuat notifikasi persisten yang tersedia melalui `GET /api/v1/projects/:id/notifications`. Integrasi pengiriman ke Telegram mengikuti fase Telegram.
- Worker memakai direktori temporer per attempt. Reclaim mengulang render dari snapshot. Artifact upload terikat ke attempt, sehingga sebagian output lama mungkin tetap tersimpan sebagai riwayat. Hanya hasil settlement aktif yang menjadi output resmi. Batas file worker 256 MiB per artifact dengan buffer di memori lokal.

### Phase 4 — Video Production MVP

`POST /api/v1/render-jobs` memerlukan project/channel/content UUID, Scene JSON, dan `script_approved: true`. Permintaan terautentikasi Owner mengesahkan snapshot naskah untuk job tersebut. Nomor versi naskah disimpan pada manifest. Sistem kalender, versi naskah yang dikelola terpisah, dan editor revisi mengikuti Content Factory.

Contoh upload manifest ringkas:

```json
{
  "project_id": "<project-uuid>",
  "channel_id": "<channel-uuid>",
  "content_id": "<content-uuid>",
  "script_approved": true,
  "scene": {
    "schemaVersion": 1,
    "scriptVersion": "naskah-1",
    "voiceId": "<elevenlabs-voice-id>",
    "watermark": "NEXUS",
    "scenes": [
      {
        "id": "intro",
        "durationFrames": 450,
        "narration": "Mari kita mulai.",
        "background": "#243151",
        "camera": "slow_zoom",
        "transition": "fade"
      },
      {
        "id": "closing",
        "durationFrames": 450,
        "narration": "Sampai jumpa.",
        "background": "#46564e",
        "transition": "slide"
      }
    ]
  }
}
```

Schema berada di `video/scene.ts`. Gunakan 900–1800 frame total pada 30 FPS. Layer karakter dan prop menggunakan posisi dan ukuran ternormalisasi serta `media: {assetId, version, artifactId, sha256}`. Background dapat memakai referensi aset yang sama atau warna. Preset mencakup idle, talking, walking, pointing, pop, kamera slow zoom, fade, dan slide. Watermark menerima teks atau `null` sesuai izin Owner.

Worker mengunduh dan memverifikasi checksum aset, meminta voice-over per scene ke ElevenLabs beserta alignment karakter, membentuk cue SRT/ASS Bahasa Indonesia tanpa estimasi waktu berdasarkan panjang naskah, lalu merender H.264/AAC 1080 × 1920. FFprobe memeriksa codec, format, resolusi, FPS, serta durasi audio/video. FFmpeg mendekode seluruh video. Saat lolos QC teknis, worker menyimpan MP4, WAV, SRT dan ASS ke Drive serta hasil QC persisten. Review kreatif tetap pending. Publishing tidak dikonfigurasi di fase ini.

### Phase 5 — Asset Library

1. Upload PNG/JPEG yang telah ditinjau melalui API Phase 2 pada kategori `CHARACTERS`, `BACKGROUNDS`, `PROPS`, atau `ILLUSTRATIONS`.
2. Daftarkan dengan `POST /api/v1/assets`. Sertakan project/channel, kategori, style, tags, context, dimensi dan sumber/lisensi. Tindakan Owner membuat versi yang disetujui. `POST /api/v1/assets/:id/versions` menambahkan versi tanpa menimpa versi lama. Satu master kanonis per channel/style.
3. Panggil `POST /api/v1/assets/match` dengan project/channel, kategori, style, tags, context dan rasio opsional. Hasil hanya mempertimbangkan aset channel yang sama serta filter konteks. Bila cocok, respons memberi ID versi, artifact dan SHA-256 yang bisa dipasang ke scene. Jika kosong, Owner menerima permintaan pembuatan aset berstatus review.
4. Selesaikan permintaan lewat `POST /api/v1/assets/generation-requests/:id/decision` dengan aset yang sudah didaftarkan atau putusan penolakan. Pengadaan aset dilakukan oleh Owner. Belum ada pemanggilan image-generation berbayar otomatis.
5. `GET /api/v1/assets/:id` menampilkan versi dan jumlah penggunaan. Riwayat reuse dan fallback direkam di audit, penggunaan diikat ke job dan scene. Pencarian semantic/visual dan berbagi aset lintas-project masih ditunda.

### Phase 6 — AI Employee Engine

1. Ambil daftar melalui `GET /api/v1/employees?project_id=...`. Worker awal yang bisa ditugaskan adalah Arka, Sasa, dan Fajar. Jalankan `POST /api/v1/employees/:id/assignment` dengan `project_id` dan `enabled`.
2. Buat skill teks lewat `POST /api/v1/skills`. Gunakan `POST /api/v1/skills/:id/versions` untuk revisi dan `POST /api/v1/employees/:id/skills` untuk menugaskan versi yang ditinjau.
3. Buat task dan percakapan melalui `POST /api/v1/tasks` dan `POST /api/v1/conversations`. Kirim `task_id` dan `text` ke `POST /api/v1/conversations/:id/messages`. Dispatcher membekukan konteks, versi skill, dan riwayat relevan per project dan Owner.
4. Jalankan `npm run worker:ai`. Untuk draft otomatis, gunakan `AI_PROVIDER=openrouter`, `OPENROUTER_API_KEY` dan `OPENROUTER_MODEL` berupa ID model dari katalog OpenRouter, misalnya model Claude dengan awalan `anthropic/`. Isi `AI_DAILY_CALL_LIMIT` dan `AI_MONTHLY_CALL_LIMIT` positif per project di UTC. Limit nol memblokir pemanggilan. Jika key dan model kosong, task masuk review manual. Worker mengirim brief, skill dan riwayat yang dibatasi ke provider melalui API resmi. Panggilan dapat menggunakan saldo akun provider. Adapter Claude langsung tersedia melalui `AI_PROVIDER=anthropic`, `ANTHROPIC_API_KEY` dan `ANTHROPIC_MODEL`. Claude langsung baru digunakan setelah dipilih secara eksplisit.
5. Cek `GET /api/v1/employee-runs/:id`. Pekerjaan dengan draft atau provider yang tidak tersedia masuk review. Gunakan `POST /api/v1/approvals/:id/decision` dengan `decision: approved|rejected`. Saat menyetujui tanpa draft, sertakan `manual_output`. Keputusan tercatat bersama transisi task. Tidak ada output AI yang diteruskan ke publikasi.

Semua endpoint mutasi aplikasi memakai bearer session dan `Idempotency-Key`. Persetujuan berada di tangan Owner. Chat Telegram, diskusi tim, dan UI Skills Manager mengikuti fase antarmuka.

## Pengujian

Gunakan database disposable dengan migrasi aktif. Set `TEST_DATABASE_URL` ke connection string dengan role aplikasi. `npm test` menjalankan unit dan integrasi. Untuk mengikutsertakan render 30 detik, set `NEXUS_TEST_RENDER=1` dan pasang FFmpeg/FFprobe/Chromium. Fixture voice memakai audio lokal dan alignment deterministik. Skenario layanan Google dan perilaku provider dalam integrasi menggunakan mock. Verifikasi akun Drive/Supabase resmi, ElevenLabs nyata, dan provider AI nyata masih memerlukan credential atau konfigurasi Owner.

Pada workspace pengembangan, migrasi 001–006 berhasil dari database kosong dan migrasi baru berhasil pada database Phase 2. Tujuh pengujian lulus saat opsi render diaktifkan. Uji produksi menghasilkan klip dua scene berdurasi 30 detik dengan H.264/AAC, layer karakter fixture, watermark, serta subtitle terpisah SRT/ASS. Uji integrasi memeriksa perebutan lease, settlement dari lease kedaluwarsa, referensi aset lintas-channel, dan review draft serta limit panggilan.
