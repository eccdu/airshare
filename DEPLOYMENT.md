# AirShare Deployment Guide (v4.0.0)

This guide covers end-to-end provisioning of **AirShare** from scratch across Google Cloud, Google Drive, Cloudflare (Workers, KV, D1, Edge Cache, Cron Triggers, Custom Domain), and GitHub Pages.

- **Frontend URL:** `https://eccdu.github.io/airshare`
- **API Custom Domain:** `https://api.eccdu.com` (configurable)
- **Backend Storage Account:** `mail.airshare@gmail.com`
- **Root Folder Name / ID:** `AirShare` (`1cTgIVBWMxXsTSf2O_YndeaiL2LKu_E8v`)
- **Immutable Super Admin:** `inboxashikulislam@gmail.com`

---

## 1. Prerequisites

- Node.js `22+` and npm
- Git
- A GitHub repository at `eccdu/airshare` with GitHub Actions enabled
- A Cloudflare account with `eccdu.com` added as an active Cloudflare DNS zone (orange-cloud proxy enabled)
- Access to Google Cloud Console and the `mail.airshare@gmail.com` Google account

---

## 2. Google Drive Storage Root Preparation

1. Sign in to Google Drive as **`mail.airshare@gmail.com`**.
2. Locate or create the root folder named **`AirShare`** (initial folder ID: `1cTgIVBWMxXsTSf2O_YndeaiL2LKu_E8v`).
3. Confirm the folder URL (`https://drive.google.com/drive/folders/<FOLDER_ID>`) matches `DEFAULT_ROOT_FOLDER_ID` in [worker/wrangler.toml](worker/wrangler.toml).
4. Optional (Shared Drive migration): if provisioning against a Google Shared Drive later, capture both the Shared Drive ID (`DRIVE_ID`) and target root folder ID inside that Shared Drive.

---

## 3. Google Cloud Console Configuration

Create a Google Cloud project (or reuse an existing project), then enable APIs and create **two** OAuth 2.0 Web Application clients (one for user authentication, one for backend Drive storage — or use one combined client with both redirect URIs registered).

### 3.1 Enable Required APIs

1. Open **APIs & Services → Library** in Google Cloud Console.
2. Enable **Google Drive API** (`drive.googleapis.com`).

### 3.2 Configure the OAuth Consent Screen

1. Open **APIs & Services → OAuth consent screen** (or **Google Auth Platform → Audience / Branding**).
2. Choose **External** (unless using a Google Workspace internal organization only) and fill in:
   - **App name:** `AirShare`
   - **User support email / Developer contact:** administrative contact email
   - **Authorized domains:** `eccdu.com`, `eccdu.github.io`
3. Add scopes:
   - `openid`
   - `email`
   - `profile`
   - `https://www.googleapis.com/auth/drive` (required only for the Storage Provider account `mail.airshare@gmail.com`)
4. **Publish the OAuth Consent Screen to Production (`In production`).**
   > **Important:** Refresh tokens issued while an External OAuth app is in **Testing** mode expire automatically after **7 days**, which would break unattended `mail.airshare@gmail.com` Drive access. Ensure status is **In production** before authorizing `mail.airshare@gmail.com`.

### 3.3 Create OAuth Client 1 — User Login (`GOOGLE_LOGIN_CLIENT_*`)

- **Application type:** Web application
- **Name:** `AirShare User Login`
- **Authorized JavaScript origins:**
  - `https://eccdu.github.io`
  - `https://api.eccdu.com`
  - `http://localhost:5173` *(optional, local dev only)*
- **Authorized redirect URIs:**
  - `https://api.eccdu.com/api/auth/google/callback`
  - `http://127.0.0.1:8787/api/auth/google/callback` *(optional, local dev only)*
- Save the resulting **Client ID** (`GOOGLE_LOGIN_CLIENT_ID`) and **Client Secret** (`GOOGLE_LOGIN_CLIENT_SECRET`).

### 3.4 Create OAuth Client 2 — Backend Drive Storage (`DRIVE_CLIENT_*`)

- **Application type:** Web application
- **Name:** `AirShare Drive Storage Provider`
- **Authorized JavaScript origins:**
  - `https://api.eccdu.com`
- **Authorized redirect URIs:**
  - `https://api.eccdu.com/api/admin/storage/oauth/callback`
  - `http://127.0.0.1:8787/api/admin/storage/oauth/callback` *(optional, local dev only)*
- Save the resulting **Client ID** (`DRIVE_CLIENT_ID`) and **Client Secret** (`DRIVE_CLIENT_SECRET`).

> Note: You can either pre-generate `DRIVE_REFRESH_TOKEN` using `mail.airshare@gmail.com` and store it via `wrangler secret put DRIVE_REFRESH_TOKEN`, **or** deploy first, sign in to AirShare as `inboxashikulislam@gmail.com`, open the **Admin Dashboard → Storage Provider** tab, save `clientId`/`clientSecret`, and click **Connect Google Drive Account** (`POST /api/admin/storage/oauth/start`), completing Google OAuth while logged in as `mail.airshare@gmail.com`.

---

## 4. Cloudflare Infrastructure Provisioning

Install workspace dependencies and authenticate Wrangler:

```bash
cd worker
npm install
npx wrangler login
npx wrangler whoami
```

### 4.1 Create Cloudflare KV Namespace (`AIRSHARE_KV`)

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

### 4.2 Create Cloudflare D1 Database (`AIRSHARE_DB`)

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

### 4.3 Verify Non-Secret Environment Variables (`[vars]`)

Confirm `[vars]` in [worker/wrangler.toml](worker/wrangler.toml):

| Variable | Default Value | Purpose |
| --- | --- | --- |
| `DEFAULT_API_PUBLIC_URL` | `https://api.eccdu.com` | Public custom domain URL for OAuth callbacks & Edge Cache keys |
| `FRONTEND_URL` | `https://eccdu.github.io/airshare` | GitHub Pages origin + base path for OAuth redirects |
| `ALLOWED_ORIGINS` | `https://eccdu.github.io,http://localhost:5173,http://127.0.0.1:5173` | CORS allowlist seed |
| `DEFAULT_DRIVE_ACCOUNT_EMAIL` | `mail.airshare@gmail.com` | Initial storage account display email |
| `DEFAULT_ROOT_FOLDER_NAME` | `AirShare` | Root breadcrumb label |
| `DEFAULT_ROOT_FOLDER_ID` | `1cTgIVBWMxXsTSf2O_YndeaiL2LKu_E8v` | Strictly enforced Drive root folder boundary ID |
| `SUPER_ADMIN_EMAIL` | `inboxashikulislam@gmail.com` | Immutable Super Admin Google email |

### 4.4 Set Production Secrets (`wrangler secret put`)

Generate two strong random 64-character hex secrets (for example with `openssl rand -hex 32` or Node `crypto.randomBytes(32).toString('hex')`):

```bash
# Required cryptographic & auth secrets
npx wrangler secret put JWT_SECRET
npx wrangler secret put CONFIG_ENCRYPTION_KEY
npx wrangler secret put GOOGLE_LOGIN_CLIENT_ID
npx wrangler secret put GOOGLE_LOGIN_CLIENT_SECRET
npx wrangler secret put BOOTSTRAP_SUPER_ADMIN_PASSWORD

# Storage Provider secrets (optional here if configured via Super Admin UI later)
npx wrangler secret put DRIVE_CLIENT_ID
npx wrangler secret put DRIVE_CLIENT_SECRET
npx wrangler secret put DRIVE_REFRESH_TOKEN
npx wrangler secret put DRIVE_ID   # Leave empty for My Drive; Shared Drive ID for Shared Drives
```

### 4.5 Verify Cron Triggers

[worker/wrangler.toml](worker/wrangler.toml) already declares both required Cron triggers:

```toml
[triggers]
crons = ["*/5 * * * *", "0 3 * * *"]
```

- `*/5 * * * *` — Executes `syncEngine.deltaSync()` every 5 minutes to keep D1 synchronized with direct Google Drive edits.
- `0 3 * * *` — Executes `runAutoPurgeTrash()` daily at 03:00 UTC to permanently delete trashed items older than `trashRetentionDays` (default: `30`).

### 4.6 Deploy Worker & Attach Custom Domain (`api.eccdu.com`)

Deploy the Worker:

```bash
npm run deploy
```

Attach the custom domain **`api.eccdu.com`** (required for native `caches.default` Edge Cache; do **not** serve production traffic on `*.workers.dev`):

- **Option A — `wrangler.toml` Custom Domain route (recommended):**
  Uncomment or add to `worker/wrangler.toml` and re-run `npm run deploy`:
  ```toml
  routes = [
    { pattern = "api.eccdu.com", custom_domain = true }
  ]
  ```
- **Option B — Cloudflare Dashboard:**
  1. Go to **Workers & Pages → `airshare-api` → Settings → Domains & Routes**.
  2. Click **Add → Custom Domain**, enter **`api.eccdu.com`**, and save.
  3. Cloudflare automatically creates the proxied DNS record inside the `eccdu.com` zone and issues an Edge TLS certificate.

**Verify Worker health:**

```bash
curl -sS https://api.eccdu.com/health
```

Expected response: HTTP `200` JSON containing `"service":"AirShare API"`, `"version":"4.0.0"`, `"status":"ok"`.

---

## 5. GitHub Repository & GitHub Pages Configuration

### 5.1 Push Code & Tag

Push `main` and release tag `v4.0.0` to `https://github.com/eccdu/airshare`:

```bash
git push -u origin main
git push origin v4.0.0
```

### 5.2 Configure GitHub Pages & Variables

1. In GitHub, open **`eccdu/airshare` → Settings → Pages**.
2. Under **Build and deployment → Source**, select **GitHub Actions**.
3. *(Optional if changing API domain from `https://api.eccdu.com`)* Open **Settings → Secrets and variables → Actions → Variables** and add `VITE_API_BASE_URL` = `https://your-custom-api-domain`.
4. Confirm workflow [.github/workflows/deploy-pages.yml](.github/workflows/deploy-pages.yml) runs on `main` (or trigger it manually via **Actions → Deploy AirShare Frontend to GitHub Pages → Run workflow**).
5. Verify the published site loads at `https://eccdu.github.io/airshare/#/login`.

> Note on GitHub Pages custom DNS: `eccdu.github.io` is GitHub's organization pages host (`eccdu.github.io/airshare`), so no custom domain `CNAME` DNS record is needed unless you later move the frontend off `eccdu.github.io`. Keep `frontend/vite.config.ts` `VITE_BASE_PATH="/airshare/"` matching your GitHub Pages subpath.

---

## 6. Initial Seeding & Storage Connection Verification

AirShare automatically seeds KV defaults lazily on first access ([worker/src/repositories/kvStore.ts](worker/src/repositories/kvStore.ts)):

1. **Whitelist Defaults (`config:access`):**
   - **Domain Whitelist:** `@econ.du.ac.bd`, `@eccdu.com`
   - **User Whitelist:** `inboxashikulislam@gmail.com`
   - **Blocklists:** empty (`[]`)
2. **Super Admin Account (`config:admins`):**
   - `inboxashikulislam@gmail.com` seeded with `role: "super_admin"`, `immutable: true`, PBKDF2-SHA256 hash derived from `BOOTSTRAP_SUPER_ADMIN_PASSWORD`.
3. **System Config (`config:system`):**
   - `sessionDays = 90`, `trashRetentionDays = 30`, `uploadChunkBytes = 8388608` (8 MiB), `rateLimitPerMin = 180`, `apiPublicUrl = https://api.eccdu.com`, `allowedOrigins = ["https://eccdu.github.io", ...]`.
4. **First Sign-In & Drive OAuth Verification:**
   - Open `https://eccdu.github.io/airshare/#/login`.
   - Click **Continue with Google** (with **Keep me signed in for 90 days** checked) and sign in as `inboxashikulislam@gmail.com`.
   - Navigate to `#/admin`, enter `inboxashikulislam@gmail.com` + `BOOTSTRAP_SUPER_ADMIN_PASSWORD`.
   - Open **Storage Provider**:
     - If `DRIVE_REFRESH_TOKEN` wasn't pre-set, enter `DRIVE_CLIENT_ID` & `DRIVE_CLIENT_SECRET`, save, click **Connect Google Drive Account**, and authorize `mail.airshare@gmail.com`.
     - Click **Test Connection** (`/api/admin/storage/test`) to confirm access to root folder `AirShare` (`1cTgIVBWMxXsTSf2O_YndeaiL2LKu_E8v`).
     - Click **Run Full Resync** (`/api/admin/storage/sync`) to populate D1 `files_index`.
   - Open **My Security** in the Admin Dashboard and rotate the bootstrap password immediately if appropriate.

---

## 7. Production End-to-End Verification Checklist

Execute and verify every capability against `https://eccdu.github.io/airshare` and `https://api.eccdu.com`:

1. **Google Sign-In & Whitelist:** Allowed domain (`@econ.du.ac.bd`, `@eccdu.com`) or whitelisted email signs in; non-whitelisted or blocklisted user is rejected.
2. **Session Persistence (90-Day Remember Me):** With `Remember Me` checked, closing/reopening the browser retains authentication via rotating refresh cookie/token (`/api/auth/refresh`).
3. **Upload & Download:** Upload small & multi-chunk (`>8 MiB`) files directly to Google Drive (`mail.airshare@gmail.com` becomes Drive owner), test Pause/Resume/Skip/Overwrite, verify storage counter in sidebar, and download with `Content-Disposition: attachment`.
4. **Folder Upload:** Drop or select a multi-level folder; confirm nested subfolders synchronize and remain bounded inside `AirShare`.
5. **Drag-and-Drop:** Drag files/folders internally into destination folders (`POST /api/items/:id/move`) and drag external files onto empty space or a specific folder.
6. **Search:** Search by filename, category, extension, uploader, date range, and recursive subfolder scope.
7. **Preview Suite:** Open PDF (including in-PDF text search), Office (DOCX/XLSX), Markdown/Code, SVG/Images, ZIP archive inspection, CAD, and Audio/Video players.
8. **HTTP Range Streaming:** Inspect Network tab when scrubbing MP4/audio in Media Player; confirm `206 Partial Content` + `Accept-Ranges: bytes` + `X-AirShare-Cache` headers.
9. **Version History:** Overwrite a file uploaded by the user, open **Version History**, download a prior revision, and restore a previous revision.
10. **Public Sharing:** Generate a Google Drive public sharing link (`POST /api/shares`), open it anonymously, then revoke it (`DELETE /api/shares/:driveId`).
11. **Trash / Restore / Permanent Delete:** Regular user soft-deletes own upload (`DELETE /api/items/:id`) and restores (`POST /api/trash/:id/restore`); permanent delete button/endpoint returns `403` for regular users and succeeds for Admin/Super Admin.
12. **RBAC Matrix:** Regular user cannot rename/move/overwrite/delete/share pre-existing or other users' files (`403`), only view/download/copy; deleting a folder containing active items from another user is blocked (`409`).
13. **Activity Feed:** Confirm uploads, edits, renames, moves, deletes, restores, and downloads appear in the Activity Drawer.
14. **Admin Panel:** Verify mismatched Google email + Admin email is denied (`403`); verify Stats, Audit Logs, Access Lists, Admins CRUD, Storage Provider Test/Sync, System Settings (`uploadChunkBytes`), and `"My Security"` password change work cleanly.
15. **Mobile Responsiveness (`390×844`):** Verify mobile drawer opens, layout view switcher (`Grid`/`List`/`Compact`/`Large`) updates the workspace, long-press opens context menu without firing while scrolling, and zero horizontal overflow occurs.
16. **Automatic 30-Day Trash Purge:** Verify `crons = ["*/5 * * * *", "0 3 * * *"]` appears active in Cloudflare Dashboard → Workers → Triggers and test scheduled handler behavior via `wrangler dev --test-scheduled` or staged retention window in non-production.
