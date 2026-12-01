# Register keputusan dan audit Phase 0

Versi 0.2.0 · 1 Desember 2026 · Rekonsiliasi selesai. Menunggu persetujuan Owner.

## Hasil audit

- Lampiran teramati berisi Master Development Prompt v1.2, 1.910 baris. Lampiran v1.1 yang diterima berisi 1.754 baris dan menyertakan baseline v1.0 di bagian awal. Urutan keputusan untuk rekonsiliasi adalah instruksi terbaru Owner, v1.2, v1.1, lalu baseline.
- Workspace berisi lampiran dan direktori sistem. `git status --short --branch` gagal karena tidak ada checkout Git yang valid. Belum ada paket aplikasi, migrasi, CI, implementasi atau suite proyek untuk diaudit.
- Node.js 24.22.3, npm 11.19.1, Git 2.56.1, Python 3.12.14, Docker 29.9.2 dan server Docker, FFmpeg/FFprobe 7.1.5 terdeteksi. Supabase CLI dan psql tidak ditemukan pada PATH. Kompatibilitas versi paket dengan Node dan Chromium tetap perlu diuji pada Phase 1 atau 3 sesuai kebutuhan.
- Dependensi build yang direncanakan mencakup TypeScript, Fastify, tooling lint/format/test, Supabase client, dan React/Vite pada fase UI. Pipeline video membutuhkan Chromium/Remotion, FFmpeg, FFprobe, font yang dapat direproduksi, dan ruang disk sementara. n8n serta akses layanan eksternal diverifikasi pada fase masing-masing.
- Audit workspace dan dokumen rancangan tersedia. Dokumen Phase 0 telah direkonsiliasi dan menunggu persetujuan Owner. Implementasi Phase 1–11 berstatus NOT STARTED. Belum ada biaya, deployment atau pengujian integrasi.

## Keputusan

| ID | Status | Ketetapan dan alasan |
| --- | --- | --- |
| ADR-001 | Mandat v1.2 | Modular monolith dan independent workers. Kurangi beban operasi sambil membatasi tanggung jawab proses render. |
| ADR-002 | Mandat v1.2 | Supabase PostgreSQL sebagai sumber state, Drive privat diskalakan melalui adapter, Render Free untuk HTTP testing, worker render di mesin Owner. |
| ADR-003 | Usulan | Fastify dengan kontrak typed dan plugin boundaries, npm workspaces serta lockfile. Buktikan versi Node dan kompatibilitas tooling saat bootstrap. |
| ADR-004 | Usulan | PostgreSQL queue dengan lease, fencing token, retry bounded dan outbox. Pilihan ini sesuai tahap awal tanpa Redis wajib. |
| ADR-005 | Usulan | Pengguna dipetakan ke UUID internal. Uji Supabase Auth/RLS untuk request scoped serta pemetaan Telegram yang bertanda tangan. |
| ADR-006 | Usulan | Drive OAuth per akun Owner dengan scope minimum, ID Drive yang dialokasikan sebelum upload, upload resumable dan rekonsiliasi. |
| ADR-007 | Mandat v1.2 | Publikasi semi-otomatis di awal. Persetujuan Owner dan QC menjadi syarat yang terikat versi. Aksi ambigu diverifikasi sebelum retry. |
| ADR-008 | Mandat v1.2 | Claude Pro dipakai interaktif. Ollama dan API resmi melalui router untuk automasi. Satu bot, satu dispatcher, delapan peran yang diaktifkan bertahap. |
| ADR-010 | Instruksi Owner terbaru | OpenRouter menjadi provider awal worker. Adapter Anthropic disiapkan dan dipilih secara eksplisit. |
| ADR-009 | Usulan | Workflow n8n memanggil API versioned. Host n8n dan target monitoring diputuskan saat kebutuhan dan biaya terlihat. |

Persetujuan Owner diterima setelah audit ini. Lihat [status Phase 1](PHASE_1.md) untuk implementasi dan bukti terbaru.

## Rekonsiliasi spesifikasi

| Area dan sumber | Resolusi dan konsekuensi |
| --- | --- |
| v1.0 §11 dan v1.1 §32.3 menggunakan object storage; v1.2 §8 menetapkan Drive | Drive privat menjadi penyimpanan utama tahap awal. Kebutuhan API resumable, OAuth Owner dan rekonsiliasi menggantikan asumsi bucket. Storage produksi lanjutan tetap terbuka. |
| v1.0 §2.4/§11 menargetkan VPS; v1.2 §8.3–8.5 menempatkan HTTP di Render Free dan render berat di mesin Owner | Gunakan Render Free untuk uji awal, Docker Compose untuk pengembangan, serta konfigurasi portabel untuk VPS setelah hardening. Cold start dan worker offline masuk acceptance. |
| v1.0 §11 menyebut Redis/BullMQ; v1.2 §8.4 mengizinkan antrean database | PostgreSQL queue diusulkan untuk MVP dengan lease dan hasil gagal yang persisten. Redis/BullMQ tetap opsi saat kapasitas menuntutnya. |
| v1.1 §35 mendahulukan visual prototype; v1.2 §24 menetapkan fondasi, Drive dan worker lebih dulu | Gunakan urutan fase v1.2. Pertahankan visual prototype sebagai checkpoint sebelum video end-to-end di Phase 4. |
| v1.0 §14–15 mendefinisikan kontrak API/event | Gunakan /api/v1, envelope respons dan nama event baseline. Scope project, idempotency dan field versi ditambahkan dalam desain. |
| v1.0 §5–6 dan v1.1 §33 mengatur approval sebelum produksi | Pertahankan approval kalender, approval versi naskah, QC, dan approval final. Publikasi awal semi-otomatis sesuai v1.2 §22. |
| v1.1 §28–31 menambah scope global, reuse, karakter kanonis dan revisi scene | Pertahankan scope global/izin lisensi, pencatatan usage per scene, alasan keputusan, review aset dan manifest produksi berversi. |

## Pemeriksaan Owner

Tinjau ADR usulan dan scope Phase 1. Jika ada repository, sertakan lokasi dan branch. Jika proyek dimulai dari workspace ini, fondasi dibuat setelah persetujuan. Keputusan prototipe yang masih terbuka meliputi niche, audiens, brand, style guide, desain karakter, metode animasi, provider/model gambar, lisensi, voice ID, anggaran dan target kapasitas. Threshold reuse diputuskan setelah data tersedia. Daftar credential per fase tersedia di [DEPLOYMENT.md](DEPLOYMENT.md).

## Indeks dokumen

- [Arsitektur, struktur monorepo dan API](ARCHITECTURE.md)
- [Skema, ERD dan RLS](DATABASE_DESIGN.md)
- [Drive dan reuse aset](STORAGE_DESIGN.md)
- [Deployment, worker dan credential](DEPLOYMENT.md)
- [Roadmap, testing, biaya dan risiko](DEVELOPMENT_ROADMAP.md)

## Riwayat

- 0.2.0 · Rekonsiliasi dengan v1.1 dan baseline v1.0 yang disertakan.

- 0.1.0 · Draft audit dan usulan awal berdasarkan Master Development Prompt v1.2.
