# AirShare Operations & Runbook

Operational procedures for maintaining **AirShare** in production (`https://eccdu.github.io/airshare` frontend, `https://api.eccdu.com` Cloudflare Worker backend, KV, D1, and Google Drive storage).

---

## 1. Architecture Data Stores at a Glance

| Store | What Lives Here | Source of Truth For |
| --- | --- | --- |
| **Google Drive** (`mail.airshare@gmail.com`) | Actual binary files, folders, native revisions, permissions, `appProperties` (`as_up`, `as_tb`, `as_ta`) | Canonical file content, hierarchy, ownership |
| **Cloudflare KV (`AIRSHARE_KV`)** | `config:storage` (encrypted Drive secrets), `config:access`, `config:system`, `config:admins`, `drive:access_token`, `drive:sync_token`, `cache:version`, `oauth:pkce:*`, `oauth:exchange:*`, `session:*`, `ratelimit:*` | Configuration, credentials, sessions, access rules |
| **Cloudflare D1 (`AIRSHARE_DB`)** | `users`, `files_index`, `user_stars`, `public_shares`, `audit_logs`, `activity_feed`, `daily_stats` | Indexed search/listings, stars, public share tracking, analytics, audit trail |
| **Cloudflare Cache (`caches.default`)** | Versioned responses (`/v<cache:version>/...`) for folder listings, search, thumbnails, and ≤10 MiB media range chunks | Fast edge reads behind custom domain `api.eccdu.com` |

---

## 2. Managing Administrators

### Security Model Reminder
- Admin Panel access requires **two independent factors**:
  1. Active Google OAuth session (`session:*` in KV).
  2. Matching Admin Panel email + PBKDF2-SHA256 password hash (`config:admins` in KV). If Google email $\neq$ entered Admin email, access is denied and logged as `admin_login_denied`.
- Super Admin **`inboxashikulislam@gmail.com`** (`immutable: true`) cannot be removed via API or UI.

### Promoting / Adding an Admin
1. Sign in as Super Admin (`inboxashikulislam@gmail.com`) and unlock `#/admin`.
2. Open the **Admins** tab.
3. Enter the user's Google email (must pass domain/user whitelist) and assign an Admin password ($\ge 10$ characters).
4. Share the temporary password securely; instruct the new Admin to immediately rotate it via **Admin Dashboard → My Security** (`POST /api/admin/auth/change-password`).

### Resetting Another Admin's Password
- **Super Admin:** Open **Admins** tab → click **Reset Password** on the admin row (`PUT /api/admin/admins/:email/password`).
- **Self-Service (Admin or Super Admin):** Open **My Security** tab → enter Current password + New password (`>= 10` characters).

### Removing an Admin
- Open **Admins** tab → click **Remove** next to the admin (`DELETE /api/admin/admins/:email`).
- This removes admin privileges in KV **and immediately revokes all active KV sessions** for that user (`revokeSessionsByFilter`).

---

## 3. Rotating Credentials & OAuth Secrets

### 3.1 Rotating Google Login OAuth Client Secret (`GOOGLE_LOGIN_CLIENT_*`)
1. Generate a new client secret in Google Cloud Console on the `AirShare User Login` OAuth client (keep old secret active briefly during rollout).
2. Update the Worker secret:
   ```bash
   cd worker
   npx wrangler secret put GOOGLE_LOGIN_CLIENT_SECRET
   ```
3. Verify login flow cleanly at `https://eccdu.github.io/airshare/#/login`, then delete the old secret in Google Cloud Console. Existing user refresh sessions remain valid.

### 3.2 Rotating Google Drive Storage Refresh Token (`mail.airshare@gmail.com`)
**Method A (Zero-downtime UI flow — recommended):**
1. Unlock Admin Dashboard as Super Admin → **Storage Provider**.
2. Click **Connect Google Drive Account**, sign in with `mail.airshare@gmail.com`, and grant consent.
3. AirShare automatically encrypts the new refresh token with `CONFIG_ENCRYPTION_KEY`, stores it in KV `config:storage`, and clears `drive:access_token` + `drive:sync_token`.
4. Click **Test Connection** to confirm health.

**Method B (CLI secret fallback):**
Update `DRIVE_REFRESH_TOKEN` via `wrangler secret put DRIVE_REFRESH_TOKEN`, then delete KV cached `config:storage` or update via **Storage Provider → Save** so encrypted KV reflects the new token.

### 3.3 Rotating `JWT_SECRET`
- Run `npx wrangler secret put JWT_SECRET`.
- All existing 15-minute JWT access tokens and 30-minute Admin tokens are immediately invalidated; logged-in users with active `session:*` records in KV will transparently obtain new JWTs via `POST /api/auth/refresh` on next request.

### 3.4 Rotating `CONFIG_ENCRYPTION_KEY` (Careful!)
`CONFIG_ENCRYPTION_KEY` encrypts `clientSecretEncrypted` and `refreshTokenEncrypted` inside KV key `config:storage`.
If you rotate `CONFIG_ENCRYPTION_KEY`:
1. Have your plaintext `DRIVE_CLIENT_SECRET` and `DRIVE_REFRESH_TOKEN` ready (or be ready to reconnect via OAuth UI).
2. Run `npx wrangler secret put CONFIG_ENCRYPTION_KEY`.
3. Immediately re-save Drive credentials in **Admin Dashboard → Storage Provider** (or delete `config:storage` in KV after setting `DRIVE_CLIENT_SECRET` + `DRIVE_REFRESH_TOKEN` as Worker secrets so `KvStore.getStorageConfig()` re-seeds cleanly encrypted with the new key).

---

## 4. Replacing the Backend Drive Account or Migrating to a Shared Drive

AirShare uses Drive File IDs cleanly isolated behind `GoogleDriveStorageProvider` (`supportsAllDrives=true`, `includeItemsFromAllDrives=true`, `corpora` / `driveId` support):

1. Ensure the target root folder exists in the new Google account (`new-account@domain`) or Google Shared Drive (`driveId`), and note its immutable **Root Folder ID**.
2. Sign in to AirShare as Super Admin (`inboxashikulislam@gmail.com`) → `#/admin` → **Storage Provider**.
3. Update:
   - **Account Email** (informational display + audit label)
   - **Root Folder ID** (the new Drive root folder ID)
   - **Allowed Root Folder Name** (root breadcrumb name, e.g. `AirShare`)
   - **Shared Drive ID** (leave blank for My Drive; enter Shared Drive ID when migrating to a Shared Drive)
   - Click **Save Storage Settings**.
4. Click **Connect Google Drive Account** and authorize with the new Google storage account (`https://www.googleapis.com/auth/drive` scope).
5. Click **Test Connection** (`POST /api/admin/storage/test`).
6. Click **Run Full Resync** (`POST /api/admin/storage/sync`) to rebuild D1 `files_index` from the new storage root.
7. Update defaults in `worker/wrangler.toml` (`DEFAULT_DRIVE_ACCOUNT_EMAIL`, `DEFAULT_ROOT_FOLDER_ID`) if you ever recreate KV from scratch.

---

## 5. Whitelists, Blocklists & Session Revocation

- Manage under **Admin Dashboard → Access Control** (`PUT /api/admin/access`).
- Updates take effect **immediately** and automatically revoke active KV sessions (`session:*`) for any email that no longer satisfies `evaluateEmailAccess()`.
- User blocklist and domain blocklist **always** override domain/user whitelists (except `inboxashikulislam@gmail.com`, which cannot be locked out).

---

## 6. Trash Recovery & Auto-Purge Operations

- **User/Admin Soft Delete:** Moves items to Google Drive Trash, sets `appProperties.as_tb` and `appProperties.as_ta`, and marks `is_trashed = 1` in D1. Files continue counting toward Google Drive quota until purged.
- **Restoring from Trash:** Open **Trash** in AirShare → right-click → **Restore** (`POST /api/trash/:id/restore`). Note: only the original uploader, Admin, or Super Admin can restore. If restored directly inside Google Drive Web UI, the next 5-minute cron delta sync (`*/5 * * * *`) reflects the restore in D1.
- **Permanent Delete:** Restricted exclusively to `admin` and `super_admin` (`DELETE /api/trash/:id/permanent`). Removes item permanently from Google Drive and D1.
- **Automated Purge Cron:** Runs daily at `03:00 UTC` (`0 3 * * *`) and deletes any trashed item where `trashed_at <= now - trashRetentionDays` (default 30 days, configurable in **System Settings**). Each purged item writes an `auto_purge` entry to `audit_logs`.

---

## 7. Backing Up & Restoring D1 and KV

> Note: Binary files and folders always remain backed up in Google Drive (`mail.airshare@gmail.com`). Backing up D1 protects audit logs, activity history, public share links, user stars, and usage counters.

### 7.1 Backup Cloudflare D1

```bash
cd worker
npx wrangler d1 export airshare-db --remote --output="backups/airshare-d1-$(date +%Y%m%d).sql"
```

### 7.2 Restore Cloudflare D1

```bash
npx wrangler d1 execute airshare-db --remote --file="backups/airshare-d1-YYYYMMDD.sql"
```

If rebuilding only the file index from Google Drive (`files_index`), simply trigger **Admin Dashboard → Storage Provider → Run Full Resync** (`POST /api/admin/storage/sync`).

### 7.3 Export Cloudflare KV Config Keys

```bash
cd worker
npx wrangler kv key list --binding=AIRSHARE_KV > backups/kv-keys.json
npx wrangler kv key get config:access --binding=AIRSHARE_KV > backups/kv-access.json
npx wrangler kv key get config:system --binding=AIRSHARE_KV > backups/kv-system.json
npx wrangler kv key get config:admins --binding=AIRSHARE_KV > backups/kv-admins.json
```

*(Treat `config:storage` and `config:admins` backups as sensitive even though secrets are encrypted/hashed.)*

---

## 8. Monitoring & Diagnostics

- **Live Worker Logs:**
  ```bash
  cd worker
  npx wrangler tail --format=pretty
  ```
- **Edge Health Check:**
  `GET https://api.eccdu.com/health` → expect HTTP `200`, `"status":"ok"`.
- **Edge Cache Verification:**
  Inspect HTTP response header `X-AirShare-Cache` (`HIT` / `MISS`) on `/api/folders/:id/children`, `/api/search`, `/api/files/:id/stream`, and `/api/files/:id/thumbnail`.
- **Audit Trail:**
  View **Admin Dashboard → Audit Logs** filtered by `action` (`login`, `admin_login`, `admin_login_denied`, `permission_change`, `storage_config_change`, `auto_purge`, etc.) or by `userEmail`.

---

## 9. Incident Recovery Playbooks

### Scenario A: Users Receive `503 Backend Google Drive storage credentials are not configured yet` or `DriveApiError 401/403`
- Cause: `mail.airshare@gmail.com` password changed, app access revoked in Google Account Security, or OAuth Consent Screen stayed in Testing (>7 days).
- Fix: Ensure OAuth Consent Screen is **In production**, re-authorize Drive storage in **Admin Dashboard → Storage Provider → Connect Google Drive Account**, then click **Test Connection**.

### Scenario B: Stale Listings or Missing Directly-Uploaded Drive Files
- Wait up to 5 minutes for `*/5 * * * *` delta sync, click the **Refresh / Sync** button (`POST /api/sync`) in TopBar, or run **Admin Dashboard → Storage Provider → Run Full Resync** (`POST /api/admin/storage/sync`) which clears and rebuilds the D1 mirror for active/trashed root items.

### Scenario C: Compromised Admin Account
1. Immediately delete or blocklist the user in **Admin Dashboard → Access Control → User Blocklist**, or remove them from **Admins** tab (auto-revokes all their KV sessions).
2. Review **Audit Logs** filtered by that user's email.
3. If the compromised account also knew Drive credentials or `CONFIG_ENCRYPTION_KEY`, rotate `JWT_SECRET`, `DRIVE_REFRESH_TOKEN`, and all Admin passwords.

### Scenario D: Accidental Lockout via `config:system` (`allowedOrigins` typo)
- Users see CORS blocks from `https://eccdu.github.io`.
- Fix directly via Wrangler KV:
  ```bash
  npx wrangler kv key get config:system --binding=AIRSHARE_KV
  # Fix allowedOrigins JSON locally into fix-system.json, then write back:
  npx wrangler kv key put config:system --binding=AIRSHARE_KV --path=fix-system.json
  ```
