# AirShare Operations & Runbook

Operational procedures for maintaining **AirShare** in production (`https://eccdu.github.io/airshare` frontend, Cloudflare Worker backend on `*.workers.dev` or optional custom domain, KV, D1, and Google Drive storage).

---

## 1. Architecture Data Stores at a Glance

| Store | What Lives Here | Source of Truth For |
| --- | --- | --- |
| **Google Drive** (`mail.airshare@gmail.com`) | Actual binary files, folders, native revisions, permissions, `appProperties` (`as_up`, `as_tb`, `as_ta`) | Canonical file content, hierarchy, ownership |
| **Cloudflare KV (`AIRSHARE_KV`)** | `config:storage` (encrypted Drive secrets), `config:access`, `config:system`, `config:admins`, `drive:access_token`, `drive:sync_token`, `cache:version`, `oauth:pkce:*`, `oauth:exchange:*`, `session:*`, `ratelimit:*` | Configuration, credentials, sessions, email whitelist/blocklists |
| **Cloudflare D1 (`AIRSHARE_DB`)** | `users`, `files_index`, `user_stars`, `public_shares`, `audit_logs`, `activity_feed`, `daily_stats` | Indexed search/listings, stars, public share tracking, analytics, audit trail |
| **Cloudflare Cache (`caches.default`)** | Versioned responses (`/v<cache:version>/...`) when a Cloudflare-zoned custom domain is attached; pass-through on `*.workers.dev` | Fast edge reads behind optional custom domain |

---

## 2. Managing Administrators

### Security Model Reminder
- Admin Panel access requires **two independent factors**:
  1. Active Google OAuth session (`session:*` in KV).
  2. Matching Admin Panel email + PBKDF2-SHA256 password hash (`config:admins` in KV). If Google email $\neq$ entered Admin email, access is denied and logged as `admin_login_denied`.
- Super Admin **`inboxashikulislam@gmail.com`** (`immutable: true`) cannot be deleted.

### Promoting / Adding an Admin
1. Sign in as Super Admin (`inboxashikulislam@gmail.com`) and unlock `#/admin`.
2. Open the **Admins** tab.
3. Enter the user's Google email (must pass domain/user whitelist) and assign an Admin password ($\ge 10$ characters).
4. Instruct the new Admin to rotate it immediately via **Admin Dashboard → My Security** (`POST /api/admin/auth/change-password`).

### Resetting Passwords or Removing an Admin
- **Super Admin Reset:** **Admins** tab → **Reset Password** (`PUT /api/admin/admins/:email/password`).
- **Self-Service:** **My Security** tab → Current + New password (`>= 10` chars).
- **Remove Admin:** **Admins** tab → **Remove** (`DELETE /api/admin/admins/:email`), which removes privileges in KV and immediately revokes their active sessions.

---

## 3. Rotating Credentials & OAuth Secrets

### 3.1 Rotating Google Login OAuth Client Secret (`GOOGLE_LOGIN_CLIENT_*`)
1. Generate a new client secret in Google Cloud Console on the `AirShare User Login` OAuth client.
2. Update the Worker secret:
   ```bash
   cd worker
   npx wrangler secret put GOOGLE_LOGIN_CLIENT_SECRET
   ```
3. Verify login at `https://eccdu.github.io/airshare/#/login`, then delete the old secret in Google Cloud Console. Existing user refresh sessions remain valid.

### 3.2 Rotating Google Drive Storage Refresh Token (`mail.airshare@gmail.com`)
**Method A (UI OAuth reconnect — recommended):**
1. Unlock Admin Dashboard as Super Admin → **Storage Provider**.
2. Click **Connect Google Drive Account**, sign in with `mail.airshare@gmail.com`, and grant consent.
3. AirShare encrypts the new refresh token with `CONFIG_ENCRYPTION_KEY`, saves it to KV `config:storage`, and clears `drive:access_token` + `drive:sync_token`.
4. Click **Test Connection**.

**Method B (CLI secret fallback):**
Update `DRIVE_REFRESH_TOKEN` via `npx wrangler secret put DRIVE_REFRESH_TOKEN`, then update/re-save via **Storage Provider → Save** so encrypted KV updates.

### 3.3 Rotating `JWT_SECRET`
- Run `npx wrangler secret put JWT_SECRET`.
- Active 15-minute JWTs and 30-minute Admin tokens expire immediately; active `session:*` users seamlessly obtain fresh JWTs via `POST /api/auth/refresh`.

### 3.4 Rotating `CONFIG_ENCRYPTION_KEY`
`CONFIG_ENCRYPTION_KEY` encrypts `clientSecretEncrypted` and `refreshTokenEncrypted` inside KV key `config:storage`:
1. Keep plaintext `DRIVE_CLIENT_SECRET` and `DRIVE_REFRESH_TOKEN` ready (or re-authorize via OAuth UI).
2. Run `npx wrangler secret put CONFIG_ENCRYPTION_KEY`.
3. Immediately re-save credentials in **Admin Dashboard → Storage Provider** (or delete `config:storage` in KV after setting `DRIVE_CLIENT_SECRET` / `DRIVE_REFRESH_TOKEN` secrets so KV re-seeds encrypted with the new key).

---

## 4. Changing API URL or Attaching a Custom Domain Later

1. If moving from `https://airshare-api.<subdomain>.workers.dev` to a custom domain you own and zone on Cloudflare:
   - Attach the custom domain in Cloudflare Worker **Settings → Domains & Routes**.
   - Add `<CUSTOM_API_URL>/api/auth/google/callback` and `<CUSTOM_API_URL>/api/admin/storage/oauth/callback` to Google Cloud Console OAuth Redirect URIs (and `<CUSTOM_API_URL>` to JS origins).
   - Update **Admin Dashboard → System Settings → API Public Base URL** (`config:system.apiPublicUrl`) and `DEFAULT_API_PUBLIC_URL` in `worker/wrangler.toml`.
   - Update GitHub repository variable `VITE_API_BASE_URL` and re-run [.github/workflows/deploy-pages.yml](.github/workflows/deploy-pages.yml).

---

## 5. Replacing the Backend Drive Account or Migrating to a Shared Drive

AirShare operates strictly on immutable Google Drive File IDs behind `GoogleDriveStorageProvider` (`supportsAllDrives=true`, `includeItemsFromAllDrives=true`, `corpora` / `driveId` support):

1. Locate or create the target root folder inside the new Google account or Google Shared Drive (`driveId`) and note its **Root Folder ID**.
2. Sign in as Super Admin → `#/admin` → **Storage Provider**.
3. Update **Account Email**, **Root Folder ID**, **Allowed Root Folder Name**, and optional **Shared Drive ID**, then click **Save Storage Settings**.
4. Click **Connect Google Drive Account** and authorize the target Google account.
5. Click **Test Connection** (`POST /api/admin/storage/test`) and **Run Full Resync** (`POST /api/admin/storage/sync`).

---

## 6. Email Whitelists, Blocklists & Session Revocation

- `@econ.du.ac.bd` and `@eccdu.com` are login email extensions only. Manage domain/user whitelists and blocklists under **Admin Dashboard → Access Control** (`PUT /api/admin/access`).
- Updates immediately revoke active KV sessions (`session:*`) for any user no longer permitted by `evaluateEmailAccess()`. Blocklists always override whitelists (except protected Super Admin `inboxashikulislam@gmail.com`).

---

## 7. Trash Recovery & Auto-Purge Operations

- **Soft Delete:** Moves items to Google Drive Trash, writes `appProperties.as_tb` / `as_ta`, and sets `is_trashed = 1` in D1.
- **Restore (`POST /api/trash/:id/restore`):** Allowed for the original uploader, Admin, or Super Admin. Direct restores inside Drive Web UI sync on the next 5-minute cron.
- **Permanent Delete (`DELETE /api/trash/:id/permanent`):** Admin / Super Admin only.
- **Automated Purge Cron (`0 3 * * *`):** Permanently removes trashed items older than `trashRetentionDays` (default 30) and logs `auto_purge` entries in `audit_logs`.

---

## 8. Backing Up & Restoring D1 and KV

```bash
cd worker

# Export D1 database
npx wrangler d1 export airshare-db --remote --output="backups/airshare-d1-$(date +%Y%m%d).sql"

# Restore D1 database (if needed)
npx wrangler d1 execute airshare-db --remote --file="backups/airshare-d1-YYYYMMDD.sql"

# Export KV config snapshots (treat config:admins & config:storage as sensitive)
npx wrangler kv key list --binding=AIRSHARE_KV > backups/kv-keys.json
npx wrangler kv key get config:access --binding=AIRSHARE_KV > backups/kv-access.json
npx wrangler kv key get config:system --binding=AIRSHARE_KV > backups/kv-system.json
npx wrangler kv key get config:admins --binding=AIRSHARE_KV > backups/kv-admins.json
```

---

## 9. Monitoring & Incident Recovery

- **Live Logs:** `npx --prefix worker wrangler tail --format=pretty`
- **Health Check:** `GET <WORKER_URL>/health` → HTTP `200`, `"status":"ok"`
- **Cache Header:** Check `X-AirShare-Cache` (`HIT` / `MISS`; active persistence when a custom domain is zoned on Cloudflare)
- **Drive OAuth Failure (`503` / `401`):** Confirm Consent Screen is **In production**, then reconnect in **Storage Provider → Connect Google Drive Account**.
- **Stale D1 Index:** Trigger **Sync** in TopBar (`POST /api/sync`) or **Run Full Resync** in Admin Dashboard (`POST /api/admin/storage/sync`).
- **Accidental CORS Lockout:** Fix `config:system.allowedOrigins` via `npx wrangler kv key get/put config:system --binding=AIRSHARE_KV`.
