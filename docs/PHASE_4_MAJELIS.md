# PHASE 4 — Google Drive Hardening

## Ringkasan

Phase 4 mengeraskan integrasi Google Drive untuk struktur folder resmi **Majelis AI** (Track A & Track B), verifikasi file hasil upload, dan pengiriman notifikasi Telegram oleh **Surya** (Integration & Delivery Engineer — deterministik tanpa LLM).

## Struktur Folder Google Drive

```text
Majelis AI/
├── Track A - AI Animation/
│   └── YYYY/MM-DD/
│       ├── Video_01/
│       ├── Video_02/
│       ├── Video_03/
│       ├── Video_04/
│       └── Video_05/
└── Track B - TikTok Affiliate/
    └── YYYY/MM-DD/
        └── Product_Name/
            ├── video.mp4
            ├── thumbnail.png
            ├── caption.txt
            ├── product_research.json
            ├── script.txt
            └── metadata.json
```

## Komponen yang Ditambahkan / Diubah

1. **Google Drive Client (`apps/backend-api/src/google-drive.ts`)**
   - Menambahkan `findFolder()` dan `listFolderFiles()` agar pembuatan folder idempoten (tidak membuat duplikat) dan isi folder dapat diverifikasi.

2. **Majelis Drive Hierarchy & Verifier (`apps/backend-api/src/majelis-drive.ts`)**
   - `buildMajelisDriveSegments()`, `ensureDrivePath()`, `uploadAndVerifyDeliverables()`, `verifyDriveDeliverables()`.
   - Konstanta `TRACK_A_EXPECTED_FILES` dan `TRACK_B_EXPECTED_FILES`.

3. **Surya Delivery Engine (`workers/drive-worker/surya.ts`)**
   - `deliverToDriveAndNotify()`: memastikan folder Track A / Track B, mengunggah seluruh aset, memverifikasi kelengkapan & ukuran file, lalu mengirim notifikasi tautan Google Drive ke Telegram Owner melalui `sendTelegramDeliveryNotification()`.

4. **Backend Route & Mini App UI**
   - `apps/backend-api/src/drive-routes.ts`: Endpoint `GET /api/v1/integrations/google-drive/majelis-structure`.
   - `apps/telegram-mini-app/src/Profile.tsx`: Menampilkan pratinjau struktur folder Majelis AI pada pengaturan Google Drive.

## Verifikasi

```powershell
npm.cmd run build
node --env-file-if-exists=.env --test dist/tests/*.test.js
```
