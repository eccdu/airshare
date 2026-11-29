# AirShare Deployment Guide (v4.0.0)

This guide covers end-to-end provisioning of **AirShare** from scratch across Google Cloud, Google Drive, Cloudflare (Workers, KV, D1, Cron Triggers, Cache), and GitHub Pages.

- **Frontend URL:** `https://eccdu.github.io/airshare`
- **Backend API URL:** Configurable — uses Cloudflare Workers' default `https://airshare-api.<your-workers-subdomain>.workers.dev` out of the box (or a custom domain **only** if you provide and control a domain on Cloudflare later).
  > **Clarification:** `@econ.du.ac.bd` and `@eccdu.com` are **user login email whitelist extensions only**. Do **not** configure `eccdu.com` DNS or `api.eccdu.com` unless you actually own and manage that domain.
- **Backend Storage Account:** `mail.airshare@gmail.com`
- **Root Folder Name / ID:** `AirShare` (`1cTgIVBWMxXsTSf2O_YndeaiL2LKu_E8v`)
- **Immutable Super Admin:** `inboxashikulislam@gmail.com`

---

## 1. Prerequisites

- Node.js `22+` and npm
- Git and GitHub CLI (`gh`)
- A GitHub repository at `eccdu/airshare` with GitHub Actions & GitHub Pages enabled
- A free or paid Cloudflare account (no custom domain required when using `*.workers.dev`)
- Access to Google Cloud Console and the `mail.airshare@gmail.com` Google account

---

## 2. Google Drive Storage Root Preparation

1. Sign in to Google Drive as **`mail.airshare@gmail.com`**.
2. Locate or create the root folder named **`AirShare`** (initial folder ID: `1cTgIVBWMxXsTSf2O_YndeaiL2LKu_E8v`).
3. Confirm the folder URL (`https://drive.google.com/drive/folders/<FOLDER_ID>`) matches `DEFAULT_ROOT_FOLDER_ID` in [worker/wrangler.toml](worker/wrangler.toml).
4. Optional (Shared Drive migration): if provisioning against a Google Shared Drive later, capture both the Shared Drive ID (`DRIVE_ID`) and target root folder ID inside that Shared Drive.

---

## 3. Cloudflare Infrastructure Provisioning

Deploy the Worker first so you know your exact `https://airshare-api.<your-workers-subdomain>.workers.dev` URL (or custom domain) before finalizing Google Cloud OAuth Redirect URIs and GitHub Actions variables.

```bash
cd worker
npm install
npx wrangler login
npx wrangler whoami
```

### 3.1 Create Cloudflare KV Namespace (`AIRSHARE_KV`)

```bash
npx wrangler kv namespace create AIRSHARE_KV
npx wrangler kv namespace create AIRSHARE_KV --preview
```

Record the returned `id` and `preview_id` and place them into `worker/wrangler.toml`:

```toml
[[kv_namespaces]]
binding = "AIRSHARE_KV"
id = "<YOUR_KV_NAMESPACE_ID>"
preview_id = "<YOUR_KV_PREVIEW_ID>"
```

### 3.2 Create Cloudflare D1 Database (`AIRSHARE_DB`)

```bash
npx wrangler d1 create airshare-db
```

Record the returned `database_id` and update `worker/wrangler.toml`:

```toml
[[d1_databases]]
binding = "AIRSHARE_DB"
database_name = "airshare-db"
database_id = "<YOUR_D1_DATABASE_ID>"
migrations_dir = "migrations"
```

Apply the SQL schema ([worker/migrations/0001_init.sql](worker/migrations/0001_init.sql)) to the remote production database:

```bash
npm run db:migrate:remote
```

Verify tables exist:

```bash
npx wrangler d1 execute airshare-db --remote --command "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name;"
```

Expected tables: `activity_feed`, `audit_logs`, `daily_stats`, `d1_migrations`, `files_index`, `public_shares`, `user_stars`, `users`.

### 3.3 Non-Secret Environment Variables (`[vars]` in `worker/wrangler.toml`)

| Variable | Default Value | Purpose |
| --- | --- | --- |
| `DEFAULT_API_PUBLIC_URL` | `""` *(empty = auto-detect from incoming Worker origin)* or `https://airshare-api.<subdomain>.workers.dev` | Public Worker base URL for OAuth callbacks & Edge Cache keys |
| `FRONTEND_URL` | `https://eccdu.github.io/airshare` | GitHub Pages origin + base path for OAuth redirects |
| `ALLOWED_ORIGINS` | `https://eccdu.github.io,http://localhost:5173,http://127.0.0.1:5173` | Allowed frontend CORS origins |
| `DEFAULT_DRIVE_ACCOUNT_EMAIL` | `mail.airshare@gmail.com` | Initial storage account display email |
| `DEFAULT_ROOT_FOLDER_NAME` | `AirShare` | Root breadcrumb label |
| `DEFAULT_ROOT_FOLDER_ID` | `1cTgIVBWMxXsTSf2O_YndeaiL2LKu_E8v` | Strictly enforced Drive root folder boundary ID |
| `SUPER_ADMIN_EMAIL` | `inboxashikulislam@gmail.com` | Immutable Super Admin Google email |

### 3.4 Verify Cron Triggers

[worker/wrangler.toml](worker/wrangler.toml) already declares both required Cron triggers:

```toml
[triggers]
crons = ["*/5 * * * *", "0 3 * * *"]
```

- `*/5 * * * *` — Executes `syncEngine.deltaSync()` every 5 minutes to keep D1 synchronized with direct Google Drive edits.
- `0 3 * * *` — Executes `runAutoPurgeTrash()` daily at 03:00 UTC to permanently delete trashed items older than `trashRetentionDays` (default: `30`).

### 3.5 Deploy Worker (`*.workers.dev` or Optional Custom Domain)

Set `JWT_SECRET`, `CONFIG_ENCRYPTION_KEY`, and `BOOTSTRAP_SUPER_ADMIN_PASSWORD` right away (along with Google OAuth secrets in Section 4 once created):

```bash
# Generate 256-bit random secrets, then upload via `wrangler secret put`:
npx wrangler secret put JWT_SECRET
npx wrangler secret put CONFIG_ENCRYPTION_KEY
npx wrangler secret put BOOTSTRAP_SUPER_ADMIN_PASSWORD
```

Deploy the Worker:

```bash
npm run deploy
```

Wrangler prints your active Workers URL, e.g.:
`https://airshare-api.<your-workers-subdomain>.workers.dev`

Verify Worker health:

```bash
curl -sS https://airshare-api.<your-workers-subdomain>.workers.dev/health
```

Expected response: HTTP `200` JSON with `"service":"AirShare API"`, `"version":"4.0.0"`, `"status":"ok"`.

#### Optional: Attaching a Custom Domain Later

You **do not** need a custom domain to run AirShare—everything works over `https://airshare-api.<your-workers-subdomain>.workers.dev`. Note that Cloudflare's native `caches.default` acts as a safe pass-through on `*.workers.dev` and activates full edge caching automatically if you later attach a custom domain you own and zone in Cloudflare:

1. Add your own domain to Cloudflare (active DNS zone with Orange-Cloud Proxy).
2. Add `routes = [{ pattern = "api.yourdomain.com", custom_domain = true }]` to `worker/wrangler.toml` (or attach in **Dashboard → Workers & Pages → `airshare-api` → Settings → Domains & Routes → Add Custom Domain**).
3. Update `DEFAULT_API_PUBLIC_URL` (and Admin **System Settings → API Public Base URL**), add the new OAuth redirect URIs in Google Cloud Console, and update GitHub repo variable `VITE_API_BASE_URL`.

---

## 4. Google Cloud Console Configuration

Let `<WORKER_URL>` be your deployed `https://airshare-api.<your-workers-subdomain>.workers.dev` URL (or custom domain if attached).

### 4.1 Enable Required APIs

1. Open [Google Cloud Console](https://console.cloud.google.com/) → **APIs & Services → Library**.
2. Enable **Google Drive API** (`drive.googleapis.com`).

### 4.2 Configure OAuth Consent Screen

1. Open **APIs & Services → OAuth consent screen** (or **Google Auth Platform → Audience / Branding**).
2. Choose **External** (unless strictly internal to a single Google Workspace org):
   - **App name:** `AirShare`
   - **App domain / Authorized domains:** Leave **blank** when hosting on `github.io` / `workers.dev` *(Google rejects shared public-suffix domains like `github.io` and `workers.dev` in the Authorized domains field; full Redirect URIs on the OAuth Client still work cleanly without them, or add your own custom domain later if verified via Google Search Console)*.
3. Add scopes:
   - `openid`, `email`, `profile`
   - `https://www.googleapis.com/auth/drive` *(required for backend `mail.airshare@gmail.com` storage access; optionally keep Drive Storage in a separate Google Cloud project so User Login only requests basic `openid email profile` scopes)*
4. **Publish the OAuth Consent Screen to `In production`.**
   > **Important:** External OAuth apps left in **Testing** expire `mail.airshare@gmail.com` refresh tokens after **7 days** (whereas `In production` issues non-expiring refresh tokens, subject to Google's 100-user cap until app verification is completed with a custom verified domain if >100 external users sign in).

### 4.3 Create OAuth Clients & Redirect URIs

Create **two** Web Application OAuth 2.0 clients (or combine redirect URIs into one client):

1. **Client 1 — User Login (`GOOGLE_LOGIN_CLIENT_ID`, `GOOGLE_LOGIN_CLIENT_SECRET`):**
   - **Authorized JavaScript origins:**
     - `https://eccdu.github.io`
     - `<WORKER_URL>` *(e.g. `https://airshare-api.<your-workers-subdomain>.workers.dev`)*
     - `http://localhost:5173` *(optional, local dev only)*
   - **Authorized redirect URIs:**
     - `<WORKER_URL>/api/auth/google/callback`
     - `http://127.0.0.1:8787/api/auth/google/callback` *(optional, local dev only)*

2. **Client 2 — Backend Drive Storage (`DRIVE_CLIENT_ID`, `DRIVE_CLIENT_SECRET`):**
   - **Authorized JavaScript origins:**
     - `<WORKER_URL>`
   - **Authorized redirect URIs:**
     - `<WORKER_URL>/api/admin/storage/oauth/callback`
     - `http://127.0.0.1:8787/api/admin/storage/oauth/callback` *(optional, local dev only)*

### 4.4 Upload Google OAuth Secrets to Cloudflare Worker

```bash
cd worker
npx wrangler secret put GOOGLE_LOGIN_CLIENT_ID
npx wrangler secret put GOOGLE_LOGIN_CLIENT_SECRET
npx wrangler secret put DRIVE_CLIENT_ID
npx wrangler secret put DRIVE_CLIENT_SECRET
# Optional here (can instead connect in 1 click via Super Admin UI):
# npx wrangler secret put DRIVE_REFRESH_TOKEN
# npx wrangler secret put DRIVE_ID   # Only needed for a Google Shared Drive
```

Re-deploy if `worker/wrangler.toml` `[vars]` were edited (`npm run deploy`).

---

## 5. GitHub Repository & GitHub Pages Configuration

1. Push `main` and release tag `v4.0.0` to `https://github.com/eccdu/airshare`:
   ```bash
   git push -u origin main
   git push origin v4.0.0
   ```
2. In **`eccdu/airshare` → Settings → Pages**, set **Source** to **GitHub Actions**.
3. Open **`eccdu/airshare` → Settings → Secrets and variables → Actions → Variables** and set:
   - **`VITE_API_BASE_URL`** = `<WORKER_URL>` *(for example `https://airshare-api.<your-workers-subdomain>.workers.dev`)*
4. Re-run or dispatch workflow [.github/workflows/deploy-pages.yml](.github/workflows/deploy-pages.yml) so the built bundle embeds your live `VITE_API_BASE_URL`:
   ```bash
   gh workflow run deploy-pages.yml --ref main
   ```
5. Verify `https://eccdu.github.io/airshare/#/login` loads without errors.

---

## 6. Initial Seeding & Storage Connection Verification

AirShare automatically seeds KV defaults lazily on first request ([worker/src/repositories/kvStore.ts](worker/src/repositories/kvStore.ts)):

1. **Whitelist Defaults (`config:access`):**
   - **Domain Whitelist (login email extensions):** `@econ.du.ac.bd`, `@eccdu.com`
   - **User Whitelist:** `inboxashikulislam@gmail.com`
   - **Blocklists:** `[]`
2. **Super Admin Account (`config:admins`):**
   - `inboxashikulislam@gmail.com` seeded with `role: "super_admin"`, `immutable: true`, and PBKDF2-SHA256 hash derived from `BOOTSTRAP_SUPER_ADMIN_PASSWORD`.
3. **System Config (`config:system`):**
   - `apiPublicUrl = <WORKER_URL>`, `sessionDays = 90`, `trashRetentionDays = 30`, `uploadChunkBytes = 8388608` (8 MiB), `rateLimitPerMin = 180`, `allowedOrigins = ["https://eccdu.github.io", ...]`.
4. **First Sign-In & Drive OAuth Connection:**
   - Open `https://eccdu.github.io/airshare/#/login` and click **Continue with Google** as `inboxashikulislam@gmail.com`.
   - Open `#/admin`, verify `inboxashikulislam@gmail.com` + `BOOTSTRAP_SUPER_ADMIN_PASSWORD`.
   - Open **Storage Provider**:
     - If `DRIVE_REFRESH_TOKEN` was not pre-set via CLI, confirm `DRIVE_CLIENT_ID` / `DRIVE_CLIENT_SECRET`, click **Connect Google Drive Account**, and authorize `mail.airshare@gmail.com`.
     - Click **Test Connection** (`/api/admin/storage/test`) and **Run Full Resync** (`/api/admin/storage/sync`).
   - Open **My Security** and rotate `BOOTSTRAP_SUPER_ADMIN_PASSWORD`.

---

## 7. Production End-to-End Verification Checklist

Verify every capability against `https://eccdu.github.io/airshare` and `<WORKER_URL>`:

1. **Google Sign-In & Email Whitelist:** Allowed domain emails (`user@econ.du.ac.bd`, `tamim@eccdu.com`) and whitelisted emails succeed; non-whitelisted emails (e.g. arbitrary `@gmail.com`) and blocklisted accounts are denied.
2. **Session Persistence (90-Day Remember Me):** Refreshing/reopening browser restores session via rotating refresh cookie/token (`/api/auth/refresh`).
3. **Upload & Download:** Direct multi-chunk upload to Drive (owned by `mail.airshare@gmail.com`), pause/resume/skip/overwrite, accurate sidebar quota, download with `Content-Disposition: attachment`.
4. **Folder Upload & Drag-and-Drop:** Recursive folder uploads, internal move (`POST /api/items/:id/move`), and external drop zones.
5. **Search, Sorting & Breadcrumbs:** Filename/category/extension/uploader/date filters, recursive subfolder search, column/direction sorting, dynamic `drive_id` breadcrumbs, keyboard shortcuts.
6. **Preview Suite & Streaming:** PDF (+ text search), Office, Markdown/Text, SVG/Images, ZIP, CAD, Media Player with HTTP `206 Partial Content` range seeking, subtitles, PiP, fullscreen, resume playback.
7. **Version History & Public Sharing:** Revision listing/download/restore; Drive link generation/anonymous verification/revocation.
8. **Trash, Restore & RBAC Matrix:** Regular users cannot permanently delete (`403`) or mutate others'/pre-existing files (`403`, copy/view/download only); folder deletion blocked (`409`) when active items belong to other users.
9. **Admin Panel, Activity Feed & Maintenance:** Matching-email Admin login enforcement (`403` on mismatch), Audit Logs, Activity Feed, Dashboard stats, Access List immediate revocation, System Settings (`uploadChunkBytes`), `"My Security"` password update, `30`-day Trash auto-purge cron, and mobile (`390×844`) layout/drawer view switcher.
