# Roadmap dan kriteria penerimaan

Versi 0.2.0 · 1 Desember 2026 · Urutan eksekusi v1.2, dengan milestone visual dan reuse v1.1 dipertahankan.

| Phase | Lingkup | Bukti penerimaan |
| --- | --- | --- |
| 0 | Audit, arsitektur, data dan rencana integrasi | Enam dokumen dan laporan audit tersedia. Dokumen telah direkonsiliasi. Owner meninjau rancangan dan keputusan terbuka yang relevan. |
| 1 | Monorepo, Fastify, auth, Supabase, project/channel/task, logging, health, Render Free | Jalankan migration, uji CRUD dan isolasi, uji health live serta data yang bertahan setelah restart Render. |
| 2 | Drive OAuth, folder service, resumable upload dan metadata | Upload privat, baca metadata, uji interrupted upload, retry, revoke, dan rekonsiliasi. |
| 3 | Local worker, queue, lease, progress dan status | Dua worker memperebutkan job, hanya satu lease aktif. Uji stale settlement, crash dan retry. |
| 4 | Script input, Scene JSON, Remotion, aset awal, voice, subtitle, watermark, QC | Video 30–60 detik lolos pemeriksaan, tersimpan di Drive dan terhubung ke riwayat Supabase. |
| 5 | Library, versioning, search scoring, usage | Tunjukkan reuse aset lintas produksi dalam scope yang benar. Evaluasi semantic/visual similarity dengan data nyata bila diperlukan. |
| 6 | Dispatcher, roles, skill, context, approval, AI router, cost guard awal | Arka dan satu atau dua peran bekerja melalui kontrak tugas yang sama. Uji penambahan pekerja lewat registry dan lifecycle skill berversi. Uji review saat provider gagal, budget habis, atau akses ditolak. |
| 7 | Kalender 7 hari, riset, script, storyboard, revisi | Buktikan perencanaan 7 hari dan isolasi revisi tiap konten dengan versi historis. |
| 8 | Telegram Bot, chat, meeting, approval, Mini App, n8n bertahap | Uji initData, callback Owner, isolasi konteks, notifikasi, dan deduplikasi webhook. |
| 9 | Phaser Office, rooms, employee details, WebSocket | Status mengikuti task nyata, setelah reconnect kembali sinkron, layout responsif. |
| 10 | Publishing Center, jadwal, approval, platform resmi | Uji melalui akun yang disetujui. Hasil ambigu diperiksa sebelum tindakan upload berikutnya. Status posting dan external post ID tersimpan. |
| 11 | Monitoring, keamanan, backup, pemulihan, biaya dan kapasitas | Uji restore dan pemisahan multi-project, ukur baseline biaya dan performa, dokumentasikan opsi VPS. |

Phase 1 membutuhkan autentikasi inti dan role. Validasi initData otomatis diuji dari fixture server saat fondasi memerlukan jalur Telegram. Bot live dan Mini App penuh masuk Phase 8. Phase 4 menggunakan lookup aset minimum melalui kontrak yang sama dengan Phase 5. Validasi QC dan approval pada kontrak produksi tersedia sebelum akses publish diaktifkan.

## Pemetaan milestone v1.1

Stage 0 masuk Phase 0 dan keputusan yang diperlukan sebelum prototipe. Stage 1 dan 2 masuk Phase 4 sebagai dua checkpoint terpisah. Visual prototype membuktikan karakter kanonis, pose/ekspresi, properti, satu atau dua background on-demand, dan 5–10 preset animasi. Prototipe end-to-end membuktikan video pertama dan QC. Stage 3 dan 4 masuk Phase 5 setelah lookup minimum Phase 4. Stage 5 masuk Phase 6–9. Stage 6 masuk Phase 10–11. Stage 7 masuk benchmark Phase 11 dan kelanjutan setelah MVP. Target 90 video per bulan dinilai melalui waktu render, biaya per video, tingkat gagal, reuse dan QC.

## Strategi verifikasi

Setiap fase memiliki unit, integration, API, database, worker atau end-to-end tests sesuai batas modul. Provider mock diberi label dan fixture dipisah dari environment nyata. Gunakan status NOT STARTED, IN PROGRESS, IMPLEMENTED, TESTED, VERIFIED atau BLOCKED berdasarkan bukti. CI merekam command, hasil, versi runtime dan file uji. Uji konkurensi dan ketahanan untuk lease, budget, upload dan approval publishing. Jalankan smoke test dengan provider nyata hanya setelah credential terkait tersedia dan izin penggunaan disepakati. Untuk publishing, fixture serta akun tes mendahului posting yang harus mendapat approval Owner.

## Risiko, biaya, dan mitigasi

| Risiko atau biaya | Dampak dan tindakan |
| --- | --- |
| Keputusan channel dan biaya belum disetujui | Gunakan fixture untuk fondasi. Tentukan niche, audiens, brand, style guide, karakter, lisensi provider/media, voice, dan anggaran sebelum prototipe produksi nyata. |
| Render Free cold start dan batas kapasitas | Respons awal webhook atau WebSocket tertunda. Gunakan state DB, deduplikasi dan pemulihan koneksi. Periksa kuota paket saat provisioning. |
| Worker lokal offline, disk penuh, atau Chromium gagal | Queue menunggu dan TTL memungkinkan pemulihan. Ukur waktu render, disk sementara dan CPU untuk video vertikal pada mesin target. |
| Drive quota dan OAuth consent | Upload dapat terhenti. Uji jenis akun dan scope, sediakan reconnect, catat jumlah request serta GB tersimpan. |
| AI API, generasi gambar, TTS dan alignment | Hitung per video dari token input/output, gambar, karakter atau unit provider, dan retry. Simpan harga efektif, satuan serta mata uang. Catat biaya worker lokal dan penyimpanan secara terpisah. |
| Kualitas kreatif dan aset konsisten | Uji dengan satu channel, simpan master character berversi, dan sertakan review kreatif sebelum publish. |
| Platform app review, kuota dan upload ambigu | Gunakan API resmi dan akses minimum. Simpan attempt/remote IDs. Tahan kasus ambigu untuk verifikasi atau review manual. |
| Isolasi project dan secrets | Uji RLS dan composite FK, least privilege, redaksi log, rotasi token, serta audit. |

Biaya per video dapat dihitung sebagai biaya AI, TTS, alignment, generasi aset dan biaya render yang terukur. Jejak penyimpanan berasal dari ukuran artifact yang disimpan per project. Tetapkan daily/monthly budget, approval threshold dan kebijakan stop sebelum provider berbayar aktif. Harga vendor dan limit akun masih perlu diverifikasi. Tidak ada estimasi angka sebelum akun, model dan volume diketahui.
