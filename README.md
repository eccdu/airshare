# AirShare

Google Drive–backed cloud workspace hosted at **https://eccdu.github.io/airshare** with a Cloudflare Worker backend (`*.workers.dev` by default, or configurable custom domain), Cloudflare KV, Cloudflare D1, and Cloudflare Edge Cache.

> Note: `@econ.du.ac.bd` and `@eccdu.com` are allowed Google login email domains for authentication whitelist policy only.

## Architecture Overview

- **Frontend (`frontend/`)**: React 19, TypeScript, Vite, Material Design 3 (`#005A7E` / `#000000` / `#FFFFFF`, Light/Dark/System), virtualized Drive views, direct browser-to-Google-Drive chunked resumable uploads, keyboard/drag-and-drop parity, lazy-loaded file previews (PDF, Office, Markdown, Images/SVG, Video/Audio, ZIP, CAD), and Admin Dashboard.
- **Backend (`worker/`)**: Cloudflare Worker deployed on `*.workers.dev` (or a configurable custom domain), using:
  - **StorageProvider abstraction** (`GoogleDriveStorageProvider`) passing `driveId`, `supportsAllDrives`, `includeItemsFromAllDrives`, and `corpora` for seamless personal Drive or Shared Drive operation.
  - **Immutable Google Drive `drive_id` identity** across all operations and dynamically resolved parent-chain breadcrumbs.
  - **Cloudflare KV**: storage config, allowlists/blocklists, admin PBKDF2 hashes, 90-day refresh sessions, rate limits, Drive tokens/sync cursors.
  - **Cloudflare D1**: `files_index`, per-user stars, public shares, audit logs, activity feed, and daily statistics.
  - **Cloudflare Cache (`caches.default`)**: versioned caching helper for folder listings, search results, thumbnails, and HTTP 206 media ranges.

## Documentation

- See [DEPLOYMENT.md](DEPLOYMENT.md) for scratch provisioning (Cloudflare, Google Cloud OAuth, GitHub Pages, secrets, cron triggers, and E2E verification).
- See [OPERATIONS.md](OPERATIONS.md) for credential rotation, Admin management, Drive migration, Trash recovery, backups, and incident playbooks.

## Local Development

### 1. Cloudflare Worker
```bash
cd worker
npm install
cp .dev.vars.example .dev.vars
# Configure secrets in .dev.vars and KV/D1 IDs in wrangler.toml
npm run db:migrate:local
npm test
npm run dev
```

### 2. Frontend
```bash
cd frontend
npm install
# Optionally create .env.local with VITE_API_BASE_URL=http://127.0.0.1:8787
npm test
npm run dev
```

© 2026 Ashikul Islam Khan | Khan Inc. All rights reserved.
