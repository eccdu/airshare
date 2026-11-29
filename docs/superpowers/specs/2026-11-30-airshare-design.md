# AirShare — System Architecture & Product Design Specification

**Target Frontend URL:** `https://eccdu.github.io/airshare`  
**Target API Base URL:** Configurable (`VITE_API_BASE_URL`, default Cloudflare Workers `*.workers.dev` URL or optional user-owned custom domain; note `@eccdu.com` is an allowed login email domain only)  
**Repository Target:** `github.com/eccdu/airshare` (replacing legacy local v3.0 files in `scratch/airshare` while preserving existing branding assets in `frontend/public/`)  
**Date:** 2026-11-30  
**Selected Architecture:** Approach 3 — Direct-Drive Overlay + Cloudflare Worker (`*.workers.dev` or optional Custom Domain) + KV + D1 + Cache

---

## 1. Intent & Why

AirShare delivers an institutional/team cloud drive experience visually and functionally faithful to **Google Drive (Web)**, hosted free on **GitHub Pages** and **Cloudflare Workers**, while using a single dedicated Google Drive folder (`AirShare`, ID `1cTgIVBWMxXsTSf2O_YndeaiL2LKu_E8v` on `mail.airshare@gmail.com`) as the sole binary storage backend. Every uploaded file becomes owned by the configured Drive storage account rather than individual users, while domain/user allowlists, overriding blocklists, strict per-uploader RBAC, scoped trash, versioning, previews, and audit logging provide controlled multi-user collaboration at zero recurring backend cost.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **Google Drive Web Fidelity:** Material Design 3 UI anchored on Primary `#005A7E`, Secondary `#000000` & `#FFFFFF`, with Light, Dark, and System themes; crisp hairline surfaces, consistent iconography, tabular numerals, and responsive desktop/tablet/mobile layouts.
- **Immutable Drive File ID Identity:** Every internal reference, route (`/drive/:folderId`), operation (rename, move, preview, version history, sharing, trash, restore), D1 row, star bookmark, audit record, and breadcrumb step identifies files and folders strictly by immutable Google Drive `drive_id`—never by path or name. Display paths are resolved dynamically by walking `parent_id` chains so renames and moves never break references.
- **Shared-Drive-Ready Storage Abstraction:** All storage operations flow through an explicit `StorageProvider` interface implemented by `GoogleDriveStorageProvider`, passing `driveId`, `supportsAllDrives`, `includeItemsFromAllDrives`, and `corpora` consistently so migrating from a personal Google Drive account (`mail.airshare@gmail.com`) to a Google Shared Drive requires only a configuration update.
- **Strict Root Isolation:** Every read, search, upload, move, rename, copy, preview, share, trash, and restore operation verifies ancestry inside the configured `AirShare` root folder (`1cTgIVBWMxXsTSf2O_YndeaiL2LKu_E8v`). Access outside that tree is denied fail-closed.
- **Zero-Proxy Large Uploads & Edge-Cached Range Streaming:** Browser uploads chunks directly to Google Drive resumable upload session URIs created by the Worker; video/audio playback streams through the configurable Worker (`*.workers.dev` by default, or optional custom domain) with HTTP `206 Partial Content` byte-range forwarding and native `caches.default` support when routed on a Cloudflare-zoned custom domain.
- **Configurable Storage & Access Control:** Storage credentials (Google OAuth Client/Secret/Refresh Token, Root Folder ID, Allowed Root Folder Name, optional Shared Drive ID), domain/user allowlists, overriding blocklists, admin accounts, and system settings live in Cloudflare KV and are editable at runtime from the Super Admin Dashboard.
- **Strict RBAC & Full Observability:** Regular users have full control only over their own uploads (minus permanent delete) and strictly read-only + copy access to other users' or pre-existing Drive files; every auth, file, and admin event writes audit records and analytics to Cloudflare D1.

### Non-Goals
- Paid cloud services, external object storage (S3/R2), Firebase/Firestore, or Telegram storage (all legacy v3.0 files are removed).
- Custom binary file hosting for public share links (public links use Google Drive native `webViewLink` / `webContentLink`).
- Real-time collaborative rich-text editing of `.docx`/`.xlsx` documents inside AirShare (previews are read-only; native Google Workspace files open via Drive links or export for preview/download).

### Anti-Goals
- Proxying multi-gigabyte upload payloads through Cloudflare Worker memory.
- Storing high-write audit logs or per-file indexes in Cloudflare KV (protecting KV's 1,000 writes/day free-tier cap).
- Allowing any client-supplied `fileId` or `folderId` without recursive root-ancestry validation.
- Allowing privilege escalation across mismatched Google and Admin emails, or letting user uploads retain uploader ownership in Google Drive.

---

## 3. Platform Constraints & Architectural Trade-Offs

1. **Configurable Worker Hosting (`*.workers.dev` or Optional Custom Domain):** The Worker deploys on Cloudflare's `*.workers.dev` domain by default (and supports attaching a custom domain later if provided). Note `caches.default` acts as a safe pass-through on `*.workers.dev` and activates full edge caching when a Cloudflare-zoned custom domain is attached. Because GitHub Pages (`eccdu.github.io`) and the Worker host are distinct origins, auth sets `HttpOnly; Secure; SameSite=None` refresh cookies **plus** a short-lived signed JWT (`Authorization: Bearer`) and KV-backed rotating refresh token + CSRF double-submit header fallback over HTTPS if any browser blocks third-party cookies.
2. **Cloudflare Free Tier Limits:** Workers free tier restricts CPU time per request (10 ms CPU; network I/O wait is excluded) and KV writes (1,000/day). Using **KV** strictly for configuration/sessions/allowlists/tokens and **D1** (100k writes/day free) for search indexing, audit logs, activity feed, and statistics avoids quota exhaustion.
3. **Google Drive `appProperties` Limits:** Drive caps each `appProperties` entry at 124 bytes (key + value UTF-8) and 100 entries per file. Per-file metadata uses compact keys (`as_up`, `as_tb`, `as_ta`) while full searchable metadata and per-user stars live in D1.
4. **Google Drive CORS on Resumable Uploads:** Google Drive resumable upload session URIs lock CORS permissions to the `Origin` header sent when initiating the session. The Worker validates the browser `Origin` against configurable allowed origins (`https://eccdu.github.io`, `http://localhost:5173`) and forwards it to Drive when creating the upload session.
5. **Native Google Docs & Pre-Existing Files *(Builder Call)*:** Pre-existing files in `AirShare` without `as_up` metadata are treated as unattributed (read-only + copy for regular `user`s; modifiable by `admin` / `super_admin`). Native Google Docs/Sheets/Slides (`application/vnd.google-apps.*`) download and preview via `files.export` (PDF/Office formats).

---

## 4. Approaches Considered & Chosen Design

- **Approach 1 (Drive Overlay + Batched KV):** Keeps config and daily-batched logs in KV only. Avoids D1, but complicates audit querying, admin statistics, and search filtering while risking KV write limits.
- **Approach 2 (Pure KV Mirror + Worker-Proxied Uploads):** Rejected due to KV 1,000 writes/day limit and Worker upload size constraints.
- **Approach 3 (Chosen — Direct-Drive Overlay + Custom-Domain Worker + KV Config + D1 Store + Edge Cache):** Google Drive serves as binary/hierarchy source of truth, KV handles hot configuration and auth sessions, D1 powers search, audit logs, activity feed, statistics, stars, and shares, and `caches.default` accelerates thumbnails, folder listings, search responses, and `206` byte-range streaming.

---

## 5. System Architecture

```text
+-------------------------------------------------------------------+
|  Frontend: React 19 + TypeScript + Vite (GitHub Pages)            |
|  https://eccdu.github.io/airshare                                 |
+-------------------+---------------------------+-------------------+
                    | HTTPS + JWT + CSRF        | Direct Chunk PUT
                    v                           | (Content-Range)
+-------------------------------------------+   |
|  Cloudflare Worker (Configurable URL)      |   |
|  *.workers.dev or optional custom domain  |   |
|  - Google OAuth 2.0 PKCE + JWT/Refresh    |   |
|  - Strict RBAC & Root Folder Guard        |   |
|  - Drive Resumable Session Broker         |   |
|  - HTTP 206 Byte-Range Media Streamer     |   |
|  - Cron Trigger (30-Day Purge & Sync)     |   |
+------+---------------+---------------+----+   |
       |               |               |        |
       v               v               v        v
+-------------+ +-------------+ +---------------------+
| Cloudflare  | | Cloudflare  | | Google Drive API v3 |
| KV          | | D1 (SQLite) | | mail.airshare@gmail |
| - Storage   | | - files_idx | | Root: AirShare      |
|   Provider  | | - audit_log | | (1cTgIVBWMxXsTS...) |
| - Allow/Blk | | - activity  | | - appProperties     |
| - Sessions  | | - stats     | | - revisions         |
| - Admins    | | - shares    | | - permissions       |
+-------------+ +-------------+ +---------------------+
       ^
       | Cloudflare Edge Cache (caches.default on custom domain)
```

---

## 6. Repository Cleanup & Target Layout

### Legacy Removal & Asset Preservation *(Builder Call: Clean Git Init)*
1. Preserve the 7 existing image assets from `frontend/public/`:
   `apple-touch-icon.png`, `favicon.ico`, `icon-192.png`, `icon-512.png`, `logo-120.png`, `logo.jpg`, `logo.png`.
2. Delete all legacy v3.0 files and directories (`backend/`, `cloudflare-worker/`, `frontend/`, `firestore.rules`, `README.md`, `.github/`) and remove the legacy `.git` directory pointing to `ashikulislamkhan/airshare.git`.
3. Re-initialize a clean `.git` repository targeting `eccdu/airshare` (so legacy Firebase/Telegram blobs and history do not carry over), restore the preserved image assets into the new `frontend/public/`, and update `manifest.json` (`theme_color: "#005A7E"`, `background_color: "#FFFFFF"`, `start_url: "/airshare/"`) and `index.html`.

### Directory Structure
```text
airshare/
├── .github/
│   └── workflows/
│       ├── deploy-pages.yml      # Builds Vite SPA (with VITE_API_BASE_URL) -> GitHub Pages
│       └── deploy-worker.yml     # Optional Wrangler deployment workflow
├── docs/
│   └── superpowers/specs/        # Design docs & implementation plans
├── frontend/                     # React 19 + TypeScript + Vite SPA
│   ├── public/                   # Preserved icons/logos, manifest.json, 404.html
│   ├── src/
│   │   ├── api/                  # Configurable API client, auto-refresh, resumable uploader
│   │   ├── components/           # Layout, Drive Grid/List/Compact/LargeThumb, Previews, Admin
│   │   ├── context/              # Auth, Theme, Transfer, Selection, Clipboard, Toast
│   │   ├── hooks/                # Keyboard shortcuts, drag-drop, infinite scroll, gestures
│   │   ├── pages/                # Login, Home/Drive, Starred, Trash, Activity, Admin
│   │   └── styles/               # Material 3 CSS tokens (#005A7E/#000000/#FFFFFF)
│   ├── index.html
│   ├── package.json
│   └── vite.config.ts
├── worker/                       # Cloudflare Worker (TypeScript + Wrangler)
│   ├── migrations/
│   │   └── 0001_init.sql         # Cloudflare D1 schema
│   ├── src/
│   │   ├── auth/                 # Login PKCE, JWT, Refresh, Whitelist/Blocklist, Admin auth
│   │   ├── storage-provider/     # StorageProvider interface + GoogleDriveStorageProvider (Shared-Drive-ready)
│   │   ├── drive/                # Root guard, dynamic parent-chain breadcrumbs, Sync engine
│   │   ├── middleware/           # CORS, Rate Limiter, CSRF, Security headers, RBAC guards
│   │   ├── routes/               # /auth, /files, /folders, /uploads, /trash, /shares, /admin
│   │   ├── repositories/         # KV config/session helpers & D1 repositories
│   │   ├── cron/                 # 30-day trash purge & periodic Drive delta sync
│   │   └── index.ts
│   ├── package.json
│   └── wrangler.toml
└── README.md
```

---

## 7. Data Storage Design (KV, D1, Drive, Cache)

### 7.1 Cloudflare KV (`AIRSHARE_KV`)
- `config:storage`: `{ provider: "google_drive", accountEmail, clientId, clientSecretEncrypted, refreshTokenEncrypted, rootFolderId, allowedRootFolderName, driveId }`
  - Default seed values (falling back to Worker env vars/secrets until overridden in Admin Dashboard): `accountEmail: "mail.airshare@gmail.com"`, `allowedRootFolderName: "AirShare"`, `rootFolderId: "1cTgIVBWMxXsTSf2O_YndeaiL2LKu_E8v"`, `driveId: null`.
  - Secrets (`clientSecret`, `refreshToken`) encrypted with AES-GCM via Worker secret `CONFIG_ENCRYPTION_KEY`.
- `config:access`: `{ domainWhitelist: ["@econ.du.ac.bd", "@eccdu.com"], userWhitelist: ["inboxashikulislam@gmail.com"], domainBlocklist: [], userBlocklist: [] }`.
- `config:system`: `{ apiPublicUrl, allowedOrigins, sessionDays: 90, trashRetentionDays: 30, uploadChunkBytes: 8388608, rateLimitPerMin: 180 }`.
- `config:admins`: Map of admin emails -> `{ email, role: "super_admin" | "admin", passwordHash, salt, immutable, createdAt, updatedAt }`. Super Admin `inboxashikulislam@gmail.com` has `immutable: true` and cannot be deleted.
- `drive:access_token`: Cached short-lived Google Drive OAuth access token (~50m TTL).
- `drive:sync_token`: Latest Google Drive `changes.getStartPageToken` / `nextPageToken`.
- `oauth:pkce:<state>`: 10m TTL `{ flow: "login" | "drive_connect", codeVerifier, rememberMe, redirectUri, initiatedBy }`.
- `session:<refreshId>`: Up to 90-day TTL `{ email, role, rememberMe, csrfSecret, createdAt, expiresAt, userAgent }`.
- `ratelimit:<ip>:<window>`: Fixed-window counter for rate limiting.

### 7.2 Cloudflare D1 (`AIRSHARE_DB`)
Core tables in `worker/migrations/0001_init.sql` (strictly keyed by immutable `drive_id`; **never** storing path strings as identity or foreign keys):
- `users`: `email TEXT PK, name TEXT, avatar_url TEXT, role TEXT, first_login_at INTEGER, last_login_at INTEGER, total_uploads INTEGER, total_downloads INTEGER`
- `files_index`: `drive_id TEXT PK, name TEXT, extension TEXT, mime_type TEXT, is_folder INTEGER, parent_id TEXT, size_bytes INTEGER, md5_checksum TEXT, created_time INTEGER, modified_time INTEGER, uploaded_by TEXT, is_trashed INTEGER, trashed_by TEXT, trashed_at INTEGER, web_view_link TEXT, web_content_link TEXT, thumbnail_link TEXT, has_thumbnail INTEGER, synced_at INTEGER`
  - Indexed on `(parent_id, is_trashed)`, `(is_trashed, trashed_at)`, `(uploaded_by)`, `(extension)`, `(modified_time)`, `(name)`.
  - Display breadcrumbs (`[{ id, name }]`) are dynamically resolved at query time by walking `parent_id -> drive_id` up to `rootFolderId`, guaranteeing renames and moves never break references or metadata.
- `user_stars`: `user_email TEXT, drive_id TEXT, starred_at INTEGER, PRIMARY KEY (user_email, drive_id)` *(Builder Call: keeps per-user Starred bookmarks isolated so users can star read-only shared files without mutating Drive metadata of other users' uploads).*
- `public_shares`: `id TEXT PK, drive_id TEXT, target_type TEXT, drive_link TEXT, permission_id TEXT, created_by TEXT, created_at INTEGER`
- `audit_logs`: `id INTEGER PK AUTOINCREMENT, user_email TEXT, action TEXT, target_id TEXT, target_name TEXT, details_json TEXT, ip_address TEXT, user_agent TEXT, created_at INTEGER`
- `activity_feed`: `id INTEGER PK AUTOINCREMENT, drive_id TEXT, item_name TEXT, is_folder INTEGER, event_type TEXT, actor_email TEXT, created_at INTEGER`
- `daily_stats`: `day TEXT, metric TEXT, count INTEGER, PRIMARY KEY (day, metric)`

### 7.3 Google Drive (`appProperties` + Hierarchy)
Every file/folder created through AirShare stores compact `appProperties`:
- `as_up`: uploader email (`<= 124` UTF-8 bytes combined key+val)
- `as_tb`: `trashedBy` email when soft-deleted
- `as_ta`: `trashedAt` epoch ms when soft-deleted
All Drive API writes authenticate as the configured storage account (`mail.airshare@gmail.com`), ensuring Drive ownership always remains with the storage account.

### 7.4 Cloudflare Cache (`caches.default`)
When running behind an optional custom domain attached on Cloudflare, `caches.default` activates native edge caching (and acts as a safe pass-through on `*.workers.dev`):
- Folder listing JSON responses (`GET /api/folders/:id/children`, short TTL 30s keyed with a `cacheVersion` bumped on mutations/sync).
- Search responses (15s TTL keyed by query + role + user + `cacheVersion`).
- Thumbnails (`/api/files/:id/thumbnail`, Edge-cached via `caches.default` after Worker authorization verification).
- Media byte-range slices (`206 Partial Content` responses cached by `drive_id + modified_time + Range`).

---

## 8. Authentication, Roles, RBAC & Security

### 8.1 Separated OAuth Clients *(Builder Call)*
- **End-User Login OAuth (`openid email profile`):** Configured via immutable Worker secrets (`GOOGLE_LOGIN_CLIENT_ID`, `GOOGLE_LOGIN_CLIENT_SECRET`), completely isolated from backend Drive storage credentials so changing the storage account in Admin Dashboard can never break user login.
- **Backend Drive Storage OAuth (`drive` scope):** Configured in KV (`config:storage`, initialized from Worker secrets on first run), editable via Admin Dashboard either by pasting OAuth credentials + Refresh Token OR using an optional in-Admin **"Connect Google Drive Account"** OAuth button (handling both Production and Testing-mode 7-day refresh tokens gracefully).

### 8.2 User Login Flow (Google OAuth 2.0 + PKCE)
1. Login page displays **only** `Continue with Google` plus a `Remember me for 90 days` option.
2. `GET /api/auth/google/start?rememberMe=true|false` generates PKCE `code_verifier`/`code_challenge` + `state` in KV (10m TTL) and redirects to Google OAuth.
3. `GET /api/auth/google/callback` exchanges code, verifies identity, and runs **Access Check**:
   - Normalize `email = rawEmail.trim().toLowerCase()` and `domain = "@" + email.split("@")[1]`.
   - **Blocklist overrides Whitelist:** If `email` in `userBlocklist` OR `domain` in `domainBlocklist` -> deny (`403`), log `login_blocked` in `audit_logs`. *(Safety guard: `inboxashikulislam@gmail.com` cannot be deleted or locked out of Super Admin via self-block.)*
   - **Whitelist check:** Allow only if `email` in `userWhitelist` OR `domain` in `domainWhitelist` (default `@econ.du.ac.bd`, `@eccdu.com`).
4. Role resolution: `inboxashikulislam@gmail.com` -> `super_admin`; emails in `config:admins` -> `admin`; all others -> `user`.
5. Session creation:
   - Creates KV refresh session `session:<sid>` (90 days if Remember Me, else 24 hours) + `csrfSecret`.
   - Issues short-lived HS256 JWT (`15m`).
   - Sets `HttpOnly; Secure; SameSite=None` refresh cookie when supported, and redirects with a single-use short-TTL auth code to `https://eccdu.github.io/airshare/#/auth/callback?code=...` which the SPA exchanges once (`POST /api/auth/exchange`) for `{ accessToken, refreshTokenFallback, csrfToken, user }`.
   - Automatic token refresh runs silently before JWT expiry and retries once on `401`.
6. **Immediate Session & Blocklist Enforcement *(Builder Call)*:** Authenticated middleware checks `config:access` and KV session existence (`session:<sid>`) on requests (within KV's 100k free reads/day), and blocklist/admin-removal mutations delete matching `session:*` keys immediately so revoked users or demoted admins lose access on the very next request.

### 8.3 Admin Panel Authentication (Exact Identity Match)
Clicking **Admin Panel** in the top-right corner requires **Email** and **Password**. `POST /api/admin/auth/login` enforces all four conditions:
1. Caller must already hold a valid authenticated Google session.
2. Entered `email` (normalized lowercase) must **exactly match** the currently signed-in Google session email (`session.email === enteredEmail`). Cross-email login is always rejected (`403`) even with a valid password.
3. `enteredEmail` must exist in `config:admins` (`super_admin` or `admin`).
4. Entered `password` must verify against the stored PBKDF2-SHA256 hash (`100,000` iterations).
Only when all checks pass does the Worker issue a short-lived (`30m`, memory-only) scoped `adminToken` JWT (`scope: "admin"`) and write `admin_login` to `audit_logs`. (Super Admin initial password hashes from `BOOTSTRAP_SUPER_ADMIN_PASSWORD` Worker secret or a secure first-boot setup check when `inboxashikulislam@gmail.com` is signed in.)

### 8.4 Complete RBAC Matrix

| Action / Capability | Regular `user` (Own Upload) | Regular `user` (Other User / Pre-Existing Drive File) | `admin` | `super_admin` |
|---|---|---|---|---|
| View / Preview / Download | Yes | Yes | Yes | Yes |
| Copy (creates new file owned/uploaded by actor) | Yes | Yes | Yes | Yes |
| Star / Unstar (personal Starred view in D1) | Yes | Yes | Yes | Yes |
| Upload new files / Create folders | Yes | N/A | Yes | Yes |
| Rename / Move | Yes | **No (403)** | Yes | Yes |
| Overwrite / Replace existing file | Yes | **No (403)** | Yes | Yes |
| Restore previous version | Yes | **No (403)** | Yes | Yes |
| Create / Revoke public Drive share links | Yes | **No (403)** | Yes | Yes |
| Soft delete (move to Trash) | Yes (blocked if folder contains active items by others) | **No (403)** | Yes (overrides mixed folder block) | Yes (overrides mixed folder block) |
| View Trash | Own trashed items only | **No** | Cumulative Trash (all) | Cumulative Trash (all) |
| Restore from Trash | Own trashed items only | **No (403)** | Any trashed item | Any trashed item |
| Permanently delete from Trash | **No (403)** | **No (403)** | Yes | Yes |
| View Admin Stats & Audit/Activity Logs | No | No | Yes | Yes |
| Manage Whitelists, Blocklists, Admins, Storage Provider, System Settings | No | No | **No (403)** | Yes |

*(Builder Call aligned with spec: Whitelists, Blocklists, Admin account management, Backend Storage Provider config, and System Settings are strictly `super_admin` only; `admin` manages files, cumulative trash, and reads analytics/logs.)*

### 8.5 Security Controls
- **Rate Limiting:** Per-IP and per-user KV sliding/fixed window (`429 Retry-After`).
- **CSRF Protection:** `X-CSRF-Token` validation + strict `Origin` verification against `allowedOrigins` on all mutating endpoints.
- **XSS & CSP:** Strict Content-Security-Policy (`script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`, `connect-src` dynamically bound to configurable API origin + `https://www.googleapis.com` + `https://oauth2.googleapis.com`), `DOMPurify` sanitization on Markdown/SVG previews, safe DOM rendering everywhere.
- **SQL Injection Protection:** 100% D1 prepared parameterized queries (`db.prepare(...).bind(...)`).
- **HTTPS Only & Secure Cookies:** Non-HTTPS origins rejected in production; cookies always `Secure; HttpOnly; SameSite=None`.

---

## 9. Storage Abstraction, Root Isolation, Sync Engine & Trash Behavior

### 9.1 Storage Abstraction & Shared Drive Readiness
- Every Drive interaction goes through a typed `StorageProvider` interface (`listChildren`, `getItem`, `createFolder`, `renameItem`, `moveItem`, `copyItem`, `trashItem`, `restoreItem`, `deletePermanently`, `createResumableUploadSession`, `streamRange`, `exportFile`, `listRevisions`, `getRevisionMedia`, `createPublicPermission`, `revokePermission`, `getStartPageToken`, `listChanges`), implemented by `GoogleDriveStorageProvider`.
- Every Google Drive API call explicitly passes `supportsAllDrives: "true"` and `includeItemsFromAllDrives: "true"` on reads/lists/mutations/permissions/changes. When `config:storage.driveId` is set, calls automatically supply `driveId` and `corpora: "drive"` (or `corpora: "user"` when operating on personal My Drive), making future migration to a Google Shared Drive purely a configuration update.

### 9.2 Root Folder Guard
Every endpoint accepting a `folderId` or `fileId` (immutable `drive_id`):
1. Loads configured `rootFolderId` (default `1cTgIVBWMxXsTSf2O_YndeaiL2LKu_E8v`), `allowedRootFolderName` (`AirShare`), and optional `driveId`.
2. Resolves metadata via `StorageProvider.getItem(id)` (`fields: id,name,parents,trashed,driveId`) and verifies ancestry walks up `parents` to `rootFolderId` within depth limit (30), checking `driveId` consistency when Shared Drive mode is active.
3. Any ID outside `rootFolderId` (including My Drive root, Shared Drive root outside configured `rootFolderId`, or sibling folders) fails closed with `403 Forbidden`.

### 9.3 Folder Synchronization
- **Write-through:** Every mutation immediately updates Google Drive, D1 `files_index`, and increments the Edge Cache version token.
- **Delta Sync:** `GET /api/sync` (plus automatic background `waitUntil` refresh when stale > 30s and 5-minute Cron Trigger) queries Drive `changes.list` using stored `startPageToken`, updating D1 `files_index` for new, renamed, deleted, moved, or updated files inside `AirShare` while ignoring changes outside the root folder.
- **Full Resync:** Super Admin `POST /api/admin/storage/sync` performs a bounded BFS traversal of `rootFolderId` to rebuild `files_index` cleanly (essential after changing Storage Provider Root Folder ID).

### 9.4 Trash, Folder Deletion Block & 30-Day Auto-Purge
- **Folder Deletion Guard:** Before soft-deleting a folder (`DELETE /api/folders/:id`), if the caller is a regular `user`, the Worker inspects all active (`is_trashed = 0`) descendants in D1 `files_index` (after fresh delta sync). If any descendant has `uploaded_by !== user.email` (including `NULL` pre-existing files), deletion is **blocked (`409 Conflict`)** with a clear message naming the reason (e.g., `"Cannot delete folder: contains X active item(s) uploaded by other users or pre-existing in Drive. Only an Admin or Super Admin can delete this folder."`). Only `admin` and `super_admin` may override and trash mixed-ownership folders.
- **Trash Scoping:** Soft-deleting sets `trashed: true` on Drive + `as_tb`/`as_ta` in `appProperties` and updates D1 `is_trashed = 1`. Regular users see and restore **only** `is_trashed = 1 AND trashed_by = user.email`, and **cannot** permanently delete anything. Admins and Super Admins view cumulative trash (`WHERE is_trashed = 1`), restore any item, and permanently delete (`files.delete` + D1 delete) any item.
- **30-Day Auto-Purge:** Daily Cron Trigger (`0 3 * * *`) permanently deletes items with `is_trashed = 1 AND trashed_at < now - (trashRetentionDays * 86400000)` from Google Drive and D1, recording `auto_purge` entries in `audit_logs`.

---

## 10. File Operations, Uploads, Streaming & Sharing

### 10.1 Direct Resumable Upload & Duplicate Handling
- `POST /api/uploads/session`: Checks RBAC on target folder, checks duplicate active filename in destination folder:
  - If duplicate exists and no `conflictPolicy` provided -> returns `409 Conflict` with `{ existingFile, canOverwrite }` (`canOverwrite` is `true` only if actor owns the existing file or is `admin`/`super_admin`; regular users cannot overwrite another user's or pre-existing file!).
  - Frontend shows Google Drive–style **Duplicate File** dialog (**Keep as separate file** vs **Replace existing file**, disabled with explanation if user lacks overwrite permission, plus **Apply to all**).
  - For `"overwrite"` (permitted only for uploader/admin/super_admin), Worker creates a `PATCH https://www.googleapis.com/upload/drive/v3/files/{existingId}?uploadType=resumable` session (creating a native Drive revision).
  - For new files or `"keep_both"`, Worker generates unique name `"name (1).ext"` if colliding and initiates `POST https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable` with `Origin` forwarded and `appProperties.as_up = user.email`.
- Browser slices into 8 MB chunks (256 KiB aligned), `PUT`s chunks directly to Google Drive's `sessionUri` with `Content-Range`, persists session URI + offset in IndexedDB for interrupted upload recovery, supports pause/resume/cancel/exponential retry, and on completion calls `POST /api/uploads/complete` to index in D1 + log activity/stats.
- **Folder Upload:** Preserves full nested folder hierarchy (`webkitRelativePath` / `webkitGetAsEntry`), creating missing subfolders sequentially/batched via Worker before uploading files directly into each target folder ID.

### 10.2 Copy, Move, Cut/Paste & Version History
- **Copy (`POST /api/files/:id/copy`, `POST /api/folders/:id/copy`):** Allowed for any authenticated user on any viewable item inside `AirShare`; copied files/folders receive `appProperties.as_up = actor.email` so the copier owns their copy. Folders copy recursively.
- **Move / Cut-Paste:** Allowed only for uploader, `admin`, or `super_admin` (enforced per item and recursively checked on folders if moving another user's items). Calls Drive `files.update` (`addParents` / `removeParents`).
- **Version History:** `GET /api/files/:id/versions` returns `revisions.list`. Downloading a previous revision proxies `revisions.get?alt=media`. Restoring a previous revision (permitted only for uploader, `admin`, `super_admin`) downloads revision bytes and writes them as the latest file revision via Drive `PATCH`.

### 10.3 Video/Audio Streaming & Public Sharing
- **Streaming (`GET /api/files/:id/stream`):** Authenticated via JWT or short-lived scoped stream ticket (`?st=...`) so native `<video>` / `<audio>` tags seek seamlessly. Forwards HTTP `Range` to Drive `files.get?alt=media`, supports edge range caching on custom domains, and returns `206 Partial Content` + `Accept-Ranges: bytes`.
- **Player Features:** Seeking, adaptive buffering indicator, resume playback timestamps (saved per user/file), fullscreen, Picture-in-Picture, speed control, and `.vtt`/`.srt` subtitle tracks (auto-detecting matching sidecar subtitle files in same folder or manual load).
- **Public Sharing (`POST /api/shares`, `DELETE /api/shares/:id`):** Allowed only for uploader, `admin`, or `super_admin`. Creates/removes Drive permission `{ type: "anyone", role: "reader" }`, records share in D1 `public_shares`, and returns native Google Drive `webViewLink` / `webContentLink` (zero custom binary hosting).

---

## 11. Frontend UX, Views, Shortcuts & Previews

### 11.1 Theme & Visual System
- **Palette:** Primary `#005A7E`, Secondary `#000000` / `#FFFFFF`, Material Design 3 neutral surfaces across **Light Mode**, **Dark Mode**, and **System Theme** (`prefers-color-scheme`). Zero AI slop (no purple/neon gradients, glowing blobs, gradient text, or emoji badges).
- **Navigation & Views:**
  - Left Sidebar: Elevated **New** button (`New Folder`, `File Upload`, `Folder Upload`), **Home** (`AirShare` root contents), **Starred**, **Trash**, plus **Activity** feed (`Recently Modified`, `Recently Uploaded`, `Recent Downloads`) and **Storage Used** indicator.
  - Top Bar: Instant Search + advanced filter menu (Folder, File Type, Date range, Owner, Extension), View Switcher (**Grid**, **List**, **Compact**, **Large Thumbnail**), Sort selector (**Name**, **Modified**, **Created**, **File Size**, **File Type** — Asc/Desc), Theme toggle, Info/Details drawer toggle, User menu, and top-right **Admin Panel** button.
  - Breadcrumbs: `AirShare > Semester 2 > Assignments > Presentation` (with drop-target support for drag-moving items).
  - File Details / Properties Panel: Preview, Size, Type, Created Date, Modified Date, Uploader, Drive ID, Version History, Activity.
  - Footer: `© 2026 Ashikul Islam Khan | Khan Inc. All rights reserved.`

### 11.2 Keyboard, Mouse, Touch & Drag-and-Drop
- **Keyboard:** `Ctrl+C`, `Ctrl+X`, `Ctrl+V`, `Ctrl+A`, `Delete`, `F2` (Rename), `Shift+Click`, `Ctrl/Cmd+Click`, `Double Click` / `Enter`, `Backspace` (Parent folder), Arrow key spatial navigation, `Escape`.
- **Mouse & Touch:** Click, double click, right-click context menu (`Open`, `Preview`, `Download`, `Rename`, `Move`, `Copy`, `Cut`, `Paste`, `Delete`, `Details`, `Properties`, `Share`, `Copy Link`, `Version History`, `Star`), click-and-hold, rubber-band drag selection box, multi-select drag onto folders/breadcrumbs, OS drag-and-drop for files and nested folders, mobile long-press selection, swipe navigation, pinch-to-zoom inside previews.
- Action items in Context Menu & Toolbar automatically respect RBAC (disabled with clear tooltip or omitted where unauthorized, e.g., Delete/Rename/Share disabled for regular users on someone else's file, Permanent Delete hidden for regular users in Trash).

### 11.3 File Preview Engine (Lazy-Loaded Code-Split Viewers)
- **PDF:** `pdfjs-dist` viewer (zoom, page navigation, text search).
- **Office (`.docx`, `.xlsx`, `.csv`, `.pptx`):** Client-side `mammoth`, `xlsx` (SheetJS), and `pptx` slide viewer + Google Drive preview fallback for native Google Docs/complex files.
- **Text & Markdown:** Sanitized Markdown (`marked` + `DOMPurify`) and syntax-highlighted code/text viewer.
- **Images & SVG:** Pan, zoom, rotate, pinch-zoom, sanitized SVG rendering.
- **Video & Audio:** Custom Material media player (seeking, resume playback, fullscreen, PiP, `.vtt`/`.srt` subtitles).
- **ZIP:** `jszip` interactive tree inspector + per-entry download.
- **CAD (`.stl`, `.obj`, `.gltf`, `.glb`, `.dxf`):** Lazy-loaded `three` / `dxf-parser` interactive viewer.

### 11.4 Performance & Reliability
- Virtualized Grid/List rendering (`@tanstack/react-virtual`), infinite cursor pagination, Edge-cached lazy thumbnails, optimistic UI updates with toast notifications (`Upload Complete`, `Deleted`, `Moved`, `Renamed`, `Errors`), and automatic retry with backoff for transient network failures.

---

## 12. Admin Dashboard (Protected by Google Session + Matching Email + Password)

- **Statistics Widgets:** Total Users, Total Admins, Storage Used, Number of Files, Uploads Today, Downloads Today, Most Active Users.
- **Access Control *(Super Admin only)*:** Independent **Domain Whitelist** (`@econ.du.ac.bd`, `@eccdu.com`), **User Whitelist**, **Domain Blocklist**, and **User Blocklist** (with live priority indicator showing blocklist override).
- **Admin Management *(Super Admin only)*:** Add/remove Admins (`inboxashikulislam@gmail.com` locked against deletion), reset Admin passwords.
- **Backend Storage Provider Configuration *(Super Admin only)*:** Google Account email label, OAuth Client ID, OAuth Client Secret (masked), Refresh Token (masked), optional "Authorize Drive Account via Google" OAuth flow, Root Folder Name (`AirShare`), Root Folder ID (`1cTgIVBWMxXsTSf2O_YndeaiL2LKu_E8v`), optional Shared Drive ID, plus `Test Connection & Force Resync`.
- **System Settings *(Super Admin only)*:** Configurable API public URL, allowed CORS origins, Trash retention days (default `30`), Session duration (default `90` days), Upload chunk size, Rate limit thresholds.
- **Audit Logs & Activity Logs *(Admin + Super Admin)*:** Filterable table showing `User`, `Action`, `Target`, `Timestamp`, `IP Address`, and `Browser` for Login, Logout, Upload, Delete, Rename, Move, Password Changes, Permission Changes, and Auto-Purges.

---

## 13. Left to the Builder

- Exact Material Design 3 CSS spacing/motion tokens and Google Drive layout proportions within `#005A7E` / `#000000` / `#FFFFFF`.
- Exact SQL indices, `changes.list` delta reconciliation edge cases, and D1 query pagination cursors.
- Automated test suite covering Root Guard isolation, Whitelist/Blocklist override priority, RBAC ownership matrix, mixed-folder deletion blocks, Admin email-match enforcement, JWT/CSRF refresh flows, and frontend selection/keyboard interactions.
