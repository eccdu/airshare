# AirShare

Google Drive–backed cloud workspace hosted at **https://eccdu.github.io/airshare** with a Cloudflare Worker backend (`https://api.eccdu.com` configurable), Cloudflare KV, Cloudflare D1, and Cloudflare Edge Cache.

## Architecture Overview

- **Frontend (`frontend/`)**: React 19, TypeScript, Vite, Material Design 3 (`#005A7E` / `#000000` / `#FFFFFF`, Light/Dark/System), virtualized Drive views, direct browser-to-Google-Drive chunked resumable uploads, keyboard/drag-and-drop parity, lazy-loaded file previews (PDF, Office, Markdown, Images/SVG, Video/Audio, ZIP, CAD), and Admin Dashboard.
- **Backend (`worker/`)**: Cloudflare Worker behind a configurable custom domain (`api.eccdu.com`), using:
  - **StorageProvider abstraction** (`GoogleDriveStorageProvider`) passing `driveId`, `supportsAllDrives`, `includeItemsFromAllDrives`, and `corpora` for seamless personal Drive or Shared Drive operation.
  - **Immutable Google Drive `drive_id` identity** across all operations and dynamically resolved parent-chain breadcrumbs.
  - **Cloudflare KV**: storage config, allowlists/blocklists, admin PBKDF2 hashes, 90-day refresh sessions, rate limits, Drive tokens/sync cursors.
  - **Cloudflare D1**: `files_index`, per-user stars, public shares, audit logs, activity feed, and daily statistics.
  - **Cloudflare Cache (`caches.default`)**: folder listings, search results, thumbnails, and HTTP 206 media ranges.

## Local Development

### 1. Cloudflare Worker
```bash
cd worker
npm install
cp .dev.vars.example .dev.vars
# Configure secrets in .dev.vars and IDs in wrangler.toml
npm run db:migrate:local
npm test
npm run dev
```

### 2. Frontend
```bash
cd frontend
npm install
# Optionally create .env.local with VITE_API_BASE_URL=http://localhost:8787
npm test
npm run dev
```

## Production Deployment

1. Create KV namespace (`AIRSHARE_KV`) and D1 database (`AIRSHARE_DB`) in Cloudflare, update `worker/wrangler.toml`, and attach custom domain `api.eccdu.com`.
2. Run `npm --prefix worker run db:migrate:remote`.
3. Set secrets via `wrangler secret put`: `JWT_SECRET`, `CONFIG_ENCRYPTION_KEY`, `GOOGLE_LOGIN_CLIENT_ID`, `GOOGLE_LOGIN_CLIENT_SECRET`, `DRIVE_CLIENT_ID`, `DRIVE_CLIENT_SECRET`, `DRIVE_REFRESH_TOKEN`, `BOOTSTRAP_SUPER_ADMIN_PASSWORD`.
4. Deploy Worker: `npm --prefix worker run deploy`.
5. Push `main` to `github.com/eccdu/airshare` to deploy `frontend/dist` to GitHub Pages.

© 2026 Ashikul Islam Khan | Khan Inc. All rights reserved.
