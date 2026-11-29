# AirShare Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans or superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build AirShare from scratch for `https://eccdu.github.io/airshare`: a Google Drive Web–faithful React + TypeScript + Vite SPA backed by a configurable Cloudflare Worker (`*.workers.dev` or optional custom domain), KV, D1, Edge Cache, and Google Drive API storage strictly isolated to the `AirShare` folder.

**Architecture:** All file and folder operations go through a `StorageProvider` abstraction (`GoogleDriveStorageProvider` passing `supportsAllDrives`, `includeItemsFromAllDrives`, `driveId`, and `corpora`) using immutable Google Drive File IDs (`drive_id`) as permanent identity and dynamically computing display breadcrumbs. The browser uploads chunks directly to Worker-brokered Google Drive resumable upload URIs, while Cloudflare KV holds config/sessions/allowlists, D1 holds searchable index/stars/shares/activity/audit logs/stats, and `caches.default` caches thumbnails, listings, search responses, and HTTP 206 media ranges.

**Tech Stack:** React 19, TypeScript, Vite, Lucide Icons, `@tanstack/react-virtual`, `pdfjs-dist`, `mammoth`, `xlsx`, `jszip`, `marked`, `dompurify`, `three`, `dxf-parser`; Cloudflare Workers (TypeScript), Wrangler, Cloudflare KV, Cloudflare D1, Web Crypto API, Vitest.

**Spec:** [2026-11-30-airshare-design.md](file:///C:/Users/Admin/.gemini/antigravity/scratch/airshare/docs/superpowers/specs/2026-11-30-airshare-design.md)

## Global Constraints

- **Target Frontend URL:** `https://eccdu.github.io/airshare` (`base: "/airshare/"`)
- **Configurable API URL:** `VITE_API_BASE_URL` and KV `config:system.apiPublicUrl` (defaults to `*.workers.dev` / auto-detected origin or optional custom domain; `@eccdu.com` is an auth email domain only).
- **Theme & Branding:** Material Design 3 with Primary `#005A7E`, Secondary `#000000` & `#FFFFFF`, Light/Dark/System themes, calm neutral surfaces (no gradients/glows/emoji badges), preserving existing `frontend/public/` logo/PWA icon assets, footer `© 2026 Ashikul Islam Khan | Khan Inc. All rights reserved.`
- **Storage Provider Configuration:** Configurable via Admin Dashboard/KV; defaults to Google account `mail.airshare@gmail.com`, Root Folder `AirShare`, Folder ID `1cTgIVBWMxXsTSf2O_YndeaiL2LKu_E8v`, optional `driveId`.
- **Immutable Identity & Shared Drive Readiness:** Every internal operation uses Google Drive `drive_id` (never path/name); display paths are built dynamically; all Drive calls go through `StorageProvider` passing `supportsAllDrives`, `includeItemsFromAllDrives`, `driveId`, and `corpora`.
- **Auth & Access Rules:** Single `Continue with Google` CTA (Google OAuth 2.0 + PKCE), Remember Me (90-day session), auto-refresh, cookie + bearer/CSRF fallback. Default domain whitelist `@econ.du.ac.bd`, `@eccdu.com`; independent domain/user whitelists & blocklists where blocklist ALWAYS overrides whitelist.
- **Roles & RBAC:**
  - Super Admin `inboxashikulislam@gmail.com` (immutable, cannot be deleted).
  - Admin Panel requires active Google session + exact email match (`session.email === enteredAdminEmail`) + PBKDF2 password hash.
  - Regular `user`: full control over own uploads EXCEPT no permanent delete; read-only + copy ONLY on other users' uploads or pre-existing Drive files; blocked from soft-deleting a folder containing active items by other users.
  - `admin` / `super_admin`: cumulative trash, restore/permanently delete any item, override mixed folder delete block, view logs/stats; `super_admin` alone manages admins, whitelists/blocklists, storage config, and system settings.
  - 30-day automatic permanent deletion from Trash via Cron Trigger.

## Review Focus

1. **Blocklist overrides Whitelist + Immediate Revocation:** A user whose domain `@econ.du.ac.bd` is whitelisted but whose email (or domain) is also in blocklist must be denied both at OAuth callback AND on subsequent API requests if added while holding a valid 90-day session.
2. **Mixed-Ownership Folder Deletion & Read-Only Pre-Existing Files:** A regular `user` attempting to soft-delete a folder they created containing one active file uploaded by another user (or pre-existing unattributed Drive file) must receive `409` with a clear explanation, and regular users attempting rename/move/overwrite/version-restore/share on pre-existing Drive files must receive `403`.
3. **Root Folder Boundary Escape Prevention:** Any attempt to pass a Drive `fileId` or `folderId` outside `1cTgIVBWMxXsTSf2O_YndeaiL2LKu_E8v` (e.g. parent outside `AirShare`, root `root`, or another folder ID) must fail closed with `403` before returning metadata or issuing upload/stream tickets.
4. **Admin Panel Email-Match Privilege Escalation Guard:** A logged-in regular user (`bob@econ.du.ac.bd`) entering `inboxashikulislam@gmail.com` + valid Super Admin password must be rejected (`403`), and `inboxashikulislam@gmail.com` cannot be deleted via admin management.
5. **Resumable Upload Conflict & Direct URI Ownership:** Uploading a duplicate filename without `conflictPolicy` must return `409` (`canOverwrite: false` if existing file belongs to another user), and `PATCH` overwrite must never be issued to a user who does not own the target file.

---

## File Structure Map

- `worker/migrations/0001_init.sql` — D1 tables & indices keyed by `drive_id`.
- `worker/src/types/domain.ts`, `worker/src/types/env.ts` — Shared Worker interfaces, RBAC/config types, Env bindings.
- `worker/src/auth/crypto.ts` — PBKDF2, HS256 JWT, AES-GCM config encryption, PKCE helpers.
- `worker/src/auth/accessControl.ts` — Whitelist/blocklist evaluation & Super Admin safety guards.
- `worker/src/auth/rbac.ts` — Complete RBAC matrix & mixed-folder deletion guard.
- `worker/src/repositories/kvStore.ts` — KV accessors for storage/access/system/admin config, sessions, rate-limit, Drive token/sync cursor.
- `worker/src/repositories/d1Repo.ts` — Prepared SQLite queries for `files_index`, dynamic breadcrumb chain resolution, `user_stars`, `public_shares`, `audit_logs`, `activity_feed`, `daily_stats`, `users`.
- `worker/src/repositories/cacheStore.ts` — `caches.default` wrapper with KV cache-version busting.
- `worker/src/storage-provider/types.ts` — Abstract `StorageProvider` contract.
- `worker/src/storage-provider/googleDriveProvider.ts` — `GoogleDriveStorageProvider` implementing Shared-Drive-ready Google Drive API v3 calls.
- `worker/src/drive/rootGuard.ts` — Recursive ancestry check ensuring every `drive_id` stays inside `rootFolderId`.
- `worker/src/drive/syncEngine.ts` — Write-through indexing + Drive `changes.list` delta sync + BFS full resync.
- `worker/src/middleware/security.ts` — CORS, CSP/security headers, rate limit, CSRF + Origin validation, auth + admin auth middleware.
- `worker/src/routes/{auth,adminAuth,drive,upload,trash,share,admin}Routes.ts` — Modular route handlers.
- `worker/src/cron/scheduledTasks.ts` — 5-minute sync + daily 30-day trash purge.
- `worker/src/index.ts` — Worker HTTP + scheduled entry point.
- `frontend/src/styles/{tokens,global}.css` — Material Design 3 tokens (`#005A7E`, `#000000`, `#FFFFFF`, Light/Dark/System).
- `frontend/src/api/{client,resumableUploader}.ts` — Auto-refreshing API client + IndexedDB-persisted direct Google Drive chunk uploader.
- `frontend/src/context/{Theme,Auth,Toast,Transfer,Clipboard}Context.tsx` — App-wide state providers.
- `frontend/src/hooks/{useSelection,useKeyboardShortcuts,useExternalDrop,usePullToRefresh}.ts` — Google Drive Web interactions.
- `frontend/src/components/layout/{AppShell,Sidebar,TopBar,MobileDrawer,Footer}.tsx` — Chrome & navigation.
- `frontend/src/components/drive/*` — Workspace, virtualized Grid/List/Compact/LargeThumb views, Breadcrumbs, SearchFilterBar, ContextMenu, DetailsDrawer, VersionHistoryModal, ShareModal, MoveModal, ConflictModal.
- `frontend/src/components/preview/*` — Lazy-loaded PDF, Office (`.docx`/`.xlsx`/`.pptx`), Text/Markdown, Image/SVG, MediaPlayer (Video/Audio), ZIP, CAD viewers.
- `frontend/src/components/admin/*` & `frontend/src/pages/*` — Login, OAuth callback, Admin login modal, Admin Dashboard, Privacy/Terms if needed.

---

### Task 1: Workspace Foundation, D1 Schema & Preserved Branding Config

**Files:**
- Create: `worker/package.json`, `worker/tsconfig.json`, `worker/vitest.config.ts`, `worker/wrangler.toml`, `worker/.dev.vars.example`, `worker/migrations/0001_init.sql`
- Create: `frontend/package.json`, `frontend/tsconfig.json`, `frontend/vite.config.ts`, `frontend/index.html`, `frontend/public/manifest.json`, `frontend/public/404.html`, `.github/workflows/deploy-pages.yml`, `README.md`

- [ ] **Step 1:** Create `worker/package.json`, `worker/tsconfig.json`, `worker/vitest.config.ts`, `worker/wrangler.toml` (with `AIRSHARE_KV`, `AIRSHARE_DB`, and cron triggers `*/5 * * * *` and `0 3 * * *`), and `worker/migrations/0001_init.sql`.
- [ ] **Step 2:** Create `frontend/package.json`, `frontend/tsconfig.json`, `frontend/vite.config.ts` (`base: "/airshare/"`), updated `frontend/public/manifest.json` (`#005A7E` theme color, preserving existing icon filenames), `frontend/public/404.html` (GitHub Pages SPA redirect preserving path), and `frontend/index.html` with strict CSP meta & preserved favicon links.
- [ ] **Step 3:** Create `.github/workflows/deploy-pages.yml` and `README.md`, install dependencies in `worker/` and `frontend/`, and verify `npm --prefix worker exec tsc -- --noEmit` works on empty baseline.
- [ ] **Step 4:** Commit baseline workspace configuration and preserved branding assets.

---

### Task 2: Crypto Utilities, Access Control Rules & KV Configuration Store

**Files:**
- Create: `worker/src/types/domain.ts`, `worker/src/types/env.ts`, `worker/src/auth/crypto.ts`, `worker/src/auth/accessControl.ts`, `worker/src/repositories/kvStore.ts`
- Test: `worker/tests/authCryptoAndAccess.test.ts`

**Interfaces:**
- Produces: `signJwt`, `verifyJwt`, `hashPassword`, `verifyPassword`, `encryptSecret`, `decryptSecret`, `generatePkcePair`, `evaluateEmailAccess`, `KvStore`.

- [ ] **Step 1:** Write failing unit tests in `worker/tests/authCryptoAndAccess.test.ts` covering:
  - JWT signing/verification & expiry rejection
  - PBKDF2 hash & verify (`inboxashikulislam@gmail.com` password verification)
  - AES-GCM roundtrip for Google Drive refresh token & client secret
  - `evaluateEmailAccess`: `@econ.du.ac.bd` / `@eccdu.com` allowed; non-whitelisted rejected; user in BOTH domain whitelist AND user blocklist is DENIED; user in BOTH user whitelist AND domain blocklist is DENIED; `inboxashikulislam@gmail.com` protected Super Admin guard.
- [ ] **Step 2:** Run `npm --prefix worker test` -> verify FAIL.
- [ ] **Step 3:** Implement `domain.ts`, `env.ts`, `crypto.ts`, `accessControl.ts`, and `kvStore.ts`.
- [ ] **Step 4:** Run `npm --prefix worker test` -> verify PASS.
- [ ] **Step 5:** Commit.

---

### Task 3: D1 Repository Layer & Edge Cache Wrapper

**Files:**
- Create: `worker/src/repositories/d1Repo.ts`, `worker/src/repositories/cacheStore.ts`
- Test: `worker/tests/d1AndCache.test.ts`

**Interfaces:**
- Consumes: `IndexedItem`, `AuditLogInput`, `ActivityEventInput`, `Env`
- Produces: `D1Repo` (`upsertItems`, `markTrashed`, `restoreItem`, `deleteItemPermanently`, `listFolderChildren`, `searchItems`, `getDynamicBreadcrumbs`, `hasMixedActiveDescendants`, `toggleStar`, `listStarred`, `listTrash`, `listDueAutoPurge`, `upsertShare`, `deleteShare`, `recordAuditLog`, `listAuditLogs`, `recordActivity`, `listActivity`, `incrementDailyStat`, `getDashboardStats`, `upsertUser`), `CacheStore`.

- [ ] **Step 1:** Write failing tests in `worker/tests/d1AndCache.test.ts` (using an in-memory SQLite D1 mock or lightweight `better-sqlite3`/mock D1 adapter) verifying:
  - Dynamic breadcrumbs resolve `AirShare > A > B` from `parent_id` chain and immediately reflect renamed ancestor `A -> Renamed A` without broken references.
  - `hasMixedActiveDescendants` returns `true` when folder contains an active file uploaded by another user or `uploaded_by IS NULL`, and `false` when all active descendants belong to caller (ignoring already-trashed items).
  - `searchItems` filters by query, folder subtree, type/category, date range, owner, and extension.
  - Cache version bump invalidates stale folder/search keys.
- [ ] **Step 2:** Run tests -> verify FAIL.
- [ ] **Step 3:** Implement `d1Repo.ts` (100% prepared parameterized statements) and `cacheStore.ts`.
- [ ] **Step 4:** Run tests -> verify PASS.
- [ ] **Step 5:** Commit.

---

### Task 4: StorageProvider Abstraction, GoogleDriveStorageProvider, Root Guard & Sync Engine

**Files:**
- Create: `worker/src/storage-provider/types.ts`, `worker/src/storage-provider/googleDriveProvider.ts`, `worker/src/drive/rootGuard.ts`, `worker/src/drive/syncEngine.ts`
- Test: `worker/tests/storageProviderAndGuard.test.ts`

**Interfaces:**
- Consumes: `KvStore`, `D1Repo`, `StorageConfig`
- Produces: `StorageProvider`, `GoogleDriveStorageProvider`, `RootGuard` (`assertInsideRoot`, `resolveFolderPath`), `SyncEngine` (`deltaSync`, `fullResync`).

- [ ] **Step 1:** Write failing tests in `worker/tests/storageProviderAndGuard.test.ts` mocking `fetch` for Google Drive API v3:
  - Verifies every Drive API request sets `supportsAllDrives=true` & `includeItemsFromAllDrives=true`, passes `corpora=drive&driveId=<id>` when `driveId` is set, and `corpora=user` when `driveId` is null.
  - Verifies `RootGuard.assertInsideRoot` accepts `1cTgIVBWMxXsTSf2O_YndeaiL2LKu_E8v` and nested descendants, and rejects (`403`) an item whose parent chain escapes to My Drive root or an external folder.
  - Verifies `SyncEngine.deltaSync` processes `changes.list` additions/renames/moves/deletes inside root and drops changes outside root.
  - Verifies native Google Docs MIME mapping uses `files.export`.
- [ ] **Step 2:** Run tests -> verify FAIL.
- [ ] **Step 3:** Implement `storage-provider/types.ts`, `storage-provider/googleDriveProvider.ts`, `drive/rootGuard.ts`, and `drive/syncEngine.ts`.
- [ ] **Step 4:** Run tests -> verify PASS.
- [ ] **Step 5:** Commit.

---

### Task 5: RBAC Engine, Security Middleware & Auth / Admin Auth Routes

**Files:**
- Create: `worker/src/auth/rbac.ts`, `worker/src/middleware/security.ts`, `worker/src/routes/authRoutes.ts`, `worker/src/routes/adminAuthRoutes.ts`
- Test: `worker/tests/rbacAndAuthRoutes.test.ts`

**Interfaces:**
- Consumes: `KvStore`, `D1Repo`, `crypto`, `accessControl`
- Produces: `canPerformItemAction`, `requireAuth`, `requireAdminAuth`, `requireSuperAdmin`, `withSecurityMiddleware`, `handleAuthRoutes`, `handleAdminAuthRoutes`.

- [ ] **Step 1:** Write failing tests covering:
  - RBAC matrix: regular `user` cannot rename, move, overwrite, restore versions, share, or delete another user's or pre-existing (`uploadedBy = null`) Drive file (`403`), CANNOT permanently delete from Trash (`403`), CAN view/preview/download/copy/star those items, and CAN manage own uploads.
  - Admin Panel Auth: signed in as `bob@econ.du.ac.bd` entering `inboxashikulislam@gmail.com` + correct Super Admin password returns `403`; signed in as `inboxashikulislam@gmail.com` with matching email + correct password returns `200` + scoped `adminToken`.
  - CSRF header + Origin validation + Rate limit `429` + immediate session revocation when user added to blocklist.
- [ ] **Step 2:** Run tests -> verify FAIL.
- [ ] **Step 3:** Implement `rbac.ts`, `security.ts`, `authRoutes.ts`, and `adminAuthRoutes.ts`.
- [ ] **Step 4:** Run tests -> verify PASS.
- [ ] **Step 5:** Commit.

---

### Task 6: Worker File, Upload Session, Streaming, Trash, Share, Admin Routes & Cron Tasks

**Files:**
- Create: `worker/src/routes/driveRoutes.ts`, `worker/src/routes/uploadRoutes.ts`, `worker/src/routes/trashRoutes.ts`, `worker/src/routes/shareRoutes.ts`, `worker/src/routes/adminRoutes.ts`, `worker/src/cron/scheduledTasks.ts`, `worker/src/index.ts`
- Test: `worker/tests/routesIntegration.test.ts`

- [ ] **Step 1:** Write failing integration tests covering:
  - Resumable upload session creation (`409` duplicate check with `canOverwrite: false` for other user's file, `PATCH` overwrite for owner/admin, `Origin` forwarding, `appProperties.as_up` assignment).
  - Mixed-ownership folder soft-delete blocked (`409` with explanation) for regular user, succeeded for Admin.
  - Trash listing scoped per user vs cumulative for Admin/Super Admin; permanent delete blocked for regular user (`403`), allowed for Admin; 30-day cron purge removes expired trash.
  - Video/audio `GET /api/files/:id/stream` `206 Partial Content` range forwarding & Edge caching.
  - Admin routes: `super_admin` can add/remove admins (cannot delete `inboxashikulislam@gmail.com`), edit whitelists/blocklists, update Storage Provider config (incl. `driveId`); `admin` receives `403` on Super Admin routes while accessing stats/audit logs.
- [ ] **Step 2:** Run tests -> verify FAIL.
- [ ] **Step 3:** Implement all route modules, `scheduledTasks.ts`, and `index.ts`.
- [ ] **Step 4:** Run full `worker` test suite + `tsc --noEmit` -> verify PASS.
- [ ] **Step 5:** Commit.

---

### Task 7: Frontend Core Design System, Theme Provider, Auth & Resumable Uploader

**Files:**
- Create: `frontend/src/styles/tokens.css`, `frontend/src/styles/global.css`, `frontend/src/types/api.ts`, `frontend/src/api/client.ts`, `frontend/src/api/resumableUploader.ts`, `frontend/src/context/ThemeContext.tsx`, `frontend/src/context/AuthContext.tsx`, `frontend/src/context/ToastContext.tsx`
- Test: `frontend/tests/resumableUploaderAndAuth.test.ts`

- [ ] **Step 1:** Write failing Vitest tests for `resumableUploader` (chunking at 256 KiB-aligned 8 MB slices, IndexedDB resume persistence, conflict resolution retry) and `api/client` (automatic JWT refresh on expiry/`401`, CSRF header injection).
- [ ] **Step 2:** Run `npm --prefix frontend test` -> verify FAIL.
- [ ] **Step 3:** Implement Material Design 3 tokens (`#005A7E`, `#000000`, `#FFFFFF`, Light/Dark/System themes), API client, IndexedDB resumable uploader, and Auth/Theme/Toast contexts.
- [ ] **Step 4:** Run `npm --prefix frontend test` -> verify PASS.
- [ ] **Step 5:** Commit.

---

### Task 8: Frontend Shell, Login Screen, Left Navigation, Top Bar, Breadcrumbs & Search Filters

**Files:**
- Create: `frontend/src/pages/LoginPage.tsx`, `frontend/src/pages/AuthCallbackPage.tsx`, `frontend/src/components/layout/AppShell.tsx`, `frontend/src/components/layout/Sidebar.tsx`, `frontend/src/components/layout/TopBar.tsx`, `frontend/src/components/layout/MobileDrawer.tsx`, `frontend/src/components/layout/Footer.tsx`, `frontend/src/components/drive/Breadcrumbs.tsx`, `frontend/src/components/drive/SearchFilterBar.tsx`

- [ ] **Step 1:** Build `LoginPage` (sole `Continue with Google` CTA + 90-day Remember Me + preserved `logo.png` + footer), `AuthCallbackPage`.
- [ ] **Step 2:** Build Google Drive–style `AppShell`, `Sidebar` (large **New** button with `New Folder`, `File Upload`, `Folder Upload`; `Home`, `Starred`, `Trash`, `Activity`, Storage Used meter), `TopBar` (Search, View switcher, Sort dropdown, Theme toggle, Info drawer toggle, User menu, top-right **Admin Panel** button), `MobileDrawer`, `Breadcrumbs` (dynamic `drive_id` segments + drop target support), `SearchFilterBar` (Folder, Type, Date, Owner, Extension), and `Footer` (`© 2026 Ashikul Islam Khan | Khan Inc. All rights reserved.`).
- [ ] **Step 3:** Verify `tsc --noEmit` and component smoke tests pass.
- [ ] **Step 4:** Commit.

---

### Task 9: Drive Workspace, Selection, Shortcuts, Mouse/Touch Drag-Drop, Context Menu, Transfer Tray & Modals

**Files:**
- Create: `frontend/src/context/TransferContext.tsx`, `frontend/src/context/ClipboardContext.tsx`, `frontend/src/hooks/useSelection.ts`, `frontend/src/hooks/useKeyboardShortcuts.ts`, `frontend/src/hooks/useExternalDrop.ts`, `frontend/src/hooks/usePullToRefresh.ts`, `frontend/src/components/drive/DriveWorkspace.tsx`, `frontend/src/components/drive/ItemGrid.tsx`, `frontend/src/components/drive/ItemList.tsx`, `frontend/src/components/drive/ContextMenu.tsx`, `frontend/src/components/drive/DetailsDrawer.tsx`, `frontend/src/components/drive/VersionHistoryModal.tsx`, `frontend/src/components/drive/ShareModal.tsx`, `frontend/src/components/drive/MoveModal.tsx`, `frontend/src/components/drive/ConflictModal.tsx`, `frontend/src/components/drive/NewFolderModal.tsx`, `frontend/src/components/drive/RenameModal.tsx`, `frontend/src/components/transfer/TransferTray.tsx`
- Test: `frontend/tests/selectionAndShortcuts.test.ts`

- [ ] **Step 1:** Write failing unit tests for selection hook (Shift range select, Ctrl toggle, Ctrl+A, Arrow spatial navigation) and keyboard shortcut handler (`Ctrl+C`, `Ctrl+X`, `Ctrl+V`, `Delete`, `F2`, `Enter`, `Backspace`, `Escape`).
- [ ] **Step 2:** Run tests -> verify FAIL.
- [ ] **Step 3:** Implement virtualized Grid / List / Compact / Large Thumbnail views, infinite scroll, rubber-band drag selection, OS file/folder drag-and-drop (`webkitGetAsEntry`), multi-select internal drag-to-move onto folders/breadcrumbs, RBAC-aware Context Menu, Details Drawer, Version History modal, Share modal, Conflict modal, Transfer Tray, and mobile long-press/pull-to-refresh.
- [ ] **Step 4:** Run tests -> verify PASS.
- [ ] **Step 5:** Commit.

---

### Task 10: Lazy-Loaded File Preview Suite, Video/Audio Player & Admin Dashboard

**Files:**
- Create: `frontend/src/components/preview/{PreviewModal,PdfViewer,OfficeViewer,MediaPlayer,ImageSvgViewer,TextCodeViewer,ZipViewer,CadViewer}.tsx`
- Create: `frontend/src/components/admin/AdminLoginModal.tsx`, `frontend/src/pages/AdminDashboardPage.tsx`, `frontend/src/pages/ActivityPage.tsx`, `frontend/src/App.tsx`, `frontend/src/main.tsx`

- [ ] **Step 1:** Implement lazy-loaded preview viewers:
  - `PdfViewer` (`pdfjs-dist`), `OfficeViewer` (`mammoth`, `xlsx`, `pptx` XML slide viewer + Drive preview fallback), `TextCodeViewer` (Markdown via `marked` + `DOMPurify` + code formatting), `ImageSvgViewer` (zoom/pan/rotate + touch pinch-zoom + sanitized SVG), `MediaPlayer` (seeking, adaptive buffering status, resume playback persistence, fullscreen, PiP, `.vtt`/`.srt` subtitles), `ZipViewer` (`jszip` tree + extract), `CadViewer` (`three` STL/OBJ/GLTF + `dxf-parser` DXF).
- [ ] **Step 2:** Implement `AdminLoginModal` (Email + Password matched against active Google user) and `AdminDashboardPage` (Stats widgets, Domain/User Whitelist & Blocklist with override preview, Admins CRUD, Backend Storage Provider config + OAuth connect + Test/Sync, System Settings, Audit Logs table).
- [ ] **Step 3:** Wire `App.tsx` hash/SPA routes (`/`, `/drive/:folderId`, `/starred`, `/trash`, `/activity`, `/admin`, `/auth/callback`), error boundaries, and automatic retry logic.
- [ ] **Step 4:** Commit.

---

### Task 11: Full Verification, Production Build & Browser UI Inspection

- [ ] **Step 1:** Run `npm --prefix worker test` and `npm --prefix worker exec tsc -- --noEmit`.
- [ ] **Step 2:** Run `npm --prefix frontend test`, `npm --prefix frontend exec tsc -- --noEmit`, and `npm --prefix frontend run build`.
- [ ] **Step 3:** Start local `vite preview` + local mock/dev API server and visually inspect rendered Light Mode, Dark Mode, Login screen, Home Grid/List/Compact/Large Thumbnail views, Context Menu, Preview Modal, and Admin Dashboard via the `browser` subagent, verifying zero console errors, responsive mobile layout, `#005A7E` Material Design craft, and zero UI slop.
- [ ] **Step 4:** Commit any final fixes and verify `git status` is clean.
