import { describe, expect, it, vi } from "vitest";
import { signJwt } from "../src/auth/crypto";
import { runAutoPurgeTrash } from "../src/cron/scheduledTasks";
import { createApp } from "../src/index";
import { D1Repo } from "../src/repositories/d1Repo";
import { KvStore } from "../src/repositories/kvStore";
import type { StorageProvider, StorageItem } from "../src/storage-provider/types";
import type { IndexedItem } from "../src/types/domain";
import type { Env } from "../src/types/env";
import { createMockCache, createMockD1, createMockKv } from "./helpers/mockCloudflare";

const ROOT_ID = "1cTgIVBWMxXsTSf2O_YndeaiL2LKu_E8v";

function createTestEnv(kv: KVNamespace, db: D1Database): Env {
  return {
    AIRSHARE_KV: kv,
    AIRSHARE_DB: db,
    DEFAULT_API_PUBLIC_URL: "https://airshare-api.example.workers.dev",
    FRONTEND_URL: "https://eccdu.github.io/airshare",
    ALLOWED_ORIGINS: "https://eccdu.github.io,http://localhost:5173",
    DEFAULT_DRIVE_ACCOUNT_EMAIL: "mail.airshare@gmail.com",
    DEFAULT_ROOT_FOLDER_NAME: "AirShare",
    DEFAULT_ROOT_FOLDER_ID: ROOT_ID,
    SUPER_ADMIN_EMAIL: "inboxashikulislam@gmail.com",
    JWT_SECRET: "integration-jwt-secret-0123456789",
    CONFIG_ENCRYPTION_KEY: "integration-enc-secret-0123456789",
    GOOGLE_LOGIN_CLIENT_ID: "login-client",
    GOOGLE_LOGIN_CLIENT_SECRET: "login-secret",
    DRIVE_CLIENT_ID: "drive-client",
    DRIVE_CLIENT_SECRET: "drive-secret",
    DRIVE_REFRESH_TOKEN: "drive-refresh",
    BOOTSTRAP_SUPER_ADMIN_PASSWORD: "SuperPassword!2026",
  };
}

function createFakeStorageProvider(initialItems: StorageItem[]): {
  provider: StorageProvider;
  items: Map<string, StorageItem>;
  calls: { resumable: unknown[]; permanentlyDeleted: string[] };
} {
  const items = new Map<string, StorageItem>(initialItems.map((i) => [i.id, i]));
  const calls: { resumable: unknown[]; permanentlyDeleted: string[] } = {
    resumable: [],
    permanentlyDeleted: [],
  };

  const provider: StorageProvider = {
    async getAccessToken() {
      return "fake-drive-token";
    },
    async getItem(fileId) {
      return items.get(fileId) ?? null;
    },
    async listChildren(folderId) {
      return {
        items: [...items.values()].filter((i) => i.parents.includes(folderId)),
      };
    },
    async createFolder(name, parentId, appProperties = {}) {
      const id = `folder_${items.size + 1}`;
      const created: StorageItem = {
        id,
        name,
        mimeType: "application/vnd.google-apps.folder",
        parents: [parentId],
        driveId: null,
        sizeBytes: 0,
        md5Checksum: null,
        createdTime: Date.now(),
        modifiedTime: Date.now(),
        trashed: false,
        webViewLink: `https://drive.google.com/drive/folders/${id}`,
        webContentLink: null,
        thumbnailLink: null,
        hasThumbnail: false,
        appProperties,
      };
      items.set(id, created);
      return created;
    },
    async renameItem(fileId, newName) {
      const item = items.get(fileId)!;
      const updated = { ...item, name: newName, modifiedTime: Date.now() };
      items.set(fileId, updated);
      return updated;
    },
    async moveItem(fileId, addParentId) {
      const item = items.get(fileId)!;
      const updated = { ...item, parents: [addParentId], modifiedTime: Date.now() };
      items.set(fileId, updated);
      return updated;
    },
    async copyItem(fileId, targetParentId, newName, appProperties = {}) {
      const src = items.get(fileId)!;
      const id = `copy_${items.size + 1}`;
      const copy: StorageItem = {
        ...src,
        id,
        name: newName ?? `Copy of ${src.name}`,
        parents: [targetParentId],
        appProperties,
      };
      items.set(id, copy);
      return copy;
    },
    async trashItem(fileId, appProperties = {}) {
      const item = items.get(fileId)!;
      const updated = { ...item, trashed: true, appProperties: { ...item.appProperties, ...appProperties } };
      items.set(fileId, updated);
      return updated;
    },
    async restoreItem(fileId) {
      const item = items.get(fileId)!;
      const updated = { ...item, trashed: false };
      items.set(fileId, updated);
      return updated;
    },
    async deletePermanently(fileId) {
      calls.permanentlyDeleted.push(fileId);
      items.delete(fileId);
    },
    async createResumableUploadSession(req) {
      calls.resumable.push(req);
      return {
        sessionUri: `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&mode=${req.mode}&id=${req.targetFileId ?? "new"}`,
      };
    },
    async streamFile(fileId, rangeHeader) {
      const payload = "0123456789ABCDEF";
      if (rangeHeader === "bytes=0-3") {
        return new Response(payload.slice(0, 4), {
          status: 206,
          headers: {
            "Content-Type": "video/mp4",
            "Content-Range": "bytes 0-3/16",
            "Content-Length": "4",
          },
        });
      }
      return new Response(payload, {
        status: 200,
        headers: { "Content-Type": "video/mp4", "Content-Length": "16" },
      });
    },
    async exportFile() {
      return new Response("pdf-bytes", { status: 200, headers: { "Content-Type": "application/pdf" } });
    },
    async fetchThumbnail() {
      return new Response("png-bytes", { status: 200, headers: { "Content-Type": "image/png" } });
    },
    async listRevisions() {
      return [];
    },
    async getRevisionMedia() {
      return new Response("rev-bytes", { status: 200 });
    },
    async restoreRevision(fileId) {
      return items.get(fileId)!;
    },
    async createPublicPermission(fileId) {
      const item = items.get(fileId)!;
      return {
        permissionId: "anyoneWithLink",
        webViewLink: item.webViewLink || `https://drive.google.com/file/d/${fileId}/view`,
        webContentLink: item.webContentLink,
      };
    },
    async revokePermission() {},
    async getStartPageToken() {
      return "sync-1";
    },
    async listChanges() {
      return { changes: [], newStartPageToken: "sync-1" };
    },
    async verifyConnection() {
      return { ok: true, rootFolder: items.get(ROOT_ID) ?? null };
    },
  };

  return { provider, items, calls };
}

async function createAuthedHeaders(
  kvStore: KvStore,
  env: Env,
  email: string,
  role: "user" | "admin" | "super_admin"
): Promise<Record<string, string>> {
  const { session } = await kvStore.createSession({
    email,
    name: email.split("@")[0]!,
    avatarUrl: "",
    role,
    rememberMe: true,
    userAgent: "vitest",
    sessionDays: 90,
  });
  const now = Math.floor(Date.now() / 1000);
  const jwt = await signJwt(
    {
      sub: email,
      name: email.split("@")[0]!,
      avatarUrl: "",
      role,
      sid: session.sid,
      scope: "session",
      iat: now,
      exp: now + 900,
    },
    env.JWT_SECRET
  );
  return {
    Authorization: `Bearer ${jwt}`,
    "X-CSRF-Token": session.csrfSecret,
    Origin: "https://eccdu.github.io",
    "Content-Type": "application/json",
  };
}

describe("Worker API integration routes", () => {
  it("handles resumable upload conflict check, overwrite RBAC, and Drive session initiation", async () => {
    const kv = createMockKv();
    const { db } = createMockD1();
    const env = createTestEnv(kv, db);
    const kvStore = new KvStore(env);
    const d1 = new D1Repo(db);
    await kv.put("drive:sync_token", "sync-1");

    const now = Date.now();
    await d1.upsertItems([
      {
        driveId: "existing_bob",
        name: "Report.pdf",
        extension: "pdf",
        mimeType: "application/pdf",
        isFolder: false,
        parentId: ROOT_ID,
        driveSpaceId: null,
        sizeBytes: 1000,
        md5Checksum: null,
        createdTime: now,
        modifiedTime: now,
        uploadedBy: "bob@eccdu.com",
        isTrashed: false,
        trashedBy: null,
        trashedAt: null,
        webViewLink: "https://drive.google.com/file/d/existing_bob/view",
        webContentLink: null,
        thumbnailLink: null,
        hasThumbnail: false,
        syncedAt: now,
      },
    ]);

    const { provider, calls } = createFakeStorageProvider([
      {
        id: ROOT_ID,
        name: "AirShare",
        mimeType: "application/vnd.google-apps.folder",
        parents: ["MY_DRIVE"],
        driveId: null,
        sizeBytes: 0,
        md5Checksum: null,
        createdTime: now,
        modifiedTime: now,
        trashed: false,
        webViewLink: null,
        webContentLink: null,
        thumbnailLink: null,
        hasThumbnail: false,
        appProperties: {},
      },
    ]);

    const app = createApp({
      createProvider: () => provider,
      cache: createMockCache(),
    });

    const aliceHeaders = await createAuthedHeaders(kvStore, env, "alice@econ.du.ac.bd", "user");

    // 1. Conflict check without policy -> 409 with canOverwrite=false since Bob owns it
    const conflictRes = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/uploads/session", {
        method: "POST",
        headers: aliceHeaders,
        body: JSON.stringify({
          parentId: ROOT_ID,
          name: "Report.pdf",
          mimeType: "application/pdf",
          sizeBytes: 2048,
        }),
      }),
      env
    );
    expect(conflictRes.status).toBe(409);
    const conflictJson = (await conflictRes.json()) as { canOverwrite: boolean };
    expect(conflictJson.canOverwrite).toBe(false);

    // 2. Alice attempting overwrite on Bob's file -> 403
    const forbiddenOverwrite = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/uploads/session", {
        method: "POST",
        headers: aliceHeaders,
        body: JSON.stringify({
          parentId: ROOT_ID,
          name: "Report.pdf",
          mimeType: "application/pdf",
          sizeBytes: 2048,
          conflictPolicy: "overwrite",
        }),
      }),
      env
    );
    expect(forbiddenOverwrite.status).toBe(403);

    // 3. Alice keeping both -> succeeds with unique name and appProperties.as_up = alice
    const keepBothRes = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/uploads/session", {
        method: "POST",
        headers: aliceHeaders,
        body: JSON.stringify({
          parentId: ROOT_ID,
          name: "Report.pdf",
          mimeType: "application/pdf",
          sizeBytes: 2048,
          conflictPolicy: "keep_both",
        }),
      }),
      env
    );
    expect(keepBothRes.status).toBe(200);
    expect((calls.resumable[0] as { name: string; appProperties: Record<string, string> }).name).toBe("Report (1).pdf");
    expect((calls.resumable[0] as { appProperties: Record<string, string> }).appProperties.as_up).toBe("alice@econ.du.ac.bd");
  });

  it("blocks regular users from permanent trash deletion and supports 30-day cron purge", async () => {
    const kv = createMockKv();
    const { db } = createMockD1();
    const env = createTestEnv(kv, db);
    const kvStore = new KvStore(env);
    const d1 = new D1Repo(db);
    await kv.put("drive:sync_token", "sync-1");

    const oldTime = Date.now() - 35 * 86400_000;
    const oldItem: IndexedItem = {
      driveId: "old_trash",
      name: "Expired.pdf",
      extension: "pdf",
      mimeType: "application/pdf",
      isFolder: false,
      parentId: ROOT_ID,
      driveSpaceId: null,
      sizeBytes: 100,
      md5Checksum: null,
      createdTime: oldTime,
      modifiedTime: oldTime,
      uploadedBy: "alice@econ.du.ac.bd",
      isTrashed: true,
      trashedBy: "alice@econ.du.ac.bd",
      trashedAt: oldTime,
      webViewLink: null,
      webContentLink: null,
      thumbnailLink: null,
      hasThumbnail: false,
      syncedAt: oldTime,
    };
    await d1.upsertItems([oldItem]);

    const { provider, calls } = createFakeStorageProvider([
      {
        id: ROOT_ID,
        name: "AirShare",
        mimeType: "application/vnd.google-apps.folder",
        parents: ["MY_DRIVE"],
        driveId: null,
        sizeBytes: 0,
        md5Checksum: null,
        createdTime: oldTime,
        modifiedTime: oldTime,
        trashed: false,
        webViewLink: null,
        webContentLink: null,
        thumbnailLink: null,
        hasThumbnail: false,
        appProperties: {},
      },
      {
        id: "old_trash",
        name: "Expired.pdf",
        mimeType: "application/pdf",
        parents: [ROOT_ID],
        driveId: null,
        sizeBytes: 100,
        md5Checksum: null,
        createdTime: oldTime,
        modifiedTime: oldTime,
        trashed: true,
        webViewLink: null,
        webContentLink: null,
        thumbnailLink: null,
        hasThumbnail: false,
        appProperties: { as_up: "alice@econ.du.ac.bd", as_tb: "alice@econ.du.ac.bd", as_ta: String(oldTime) },
      },
    ]);

    const app = createApp({
      createProvider: () => provider,
      cache: createMockCache(),
    });

    const aliceHeaders = await createAuthedHeaders(kvStore, env, "alice@econ.du.ac.bd", "user");
    const permDelRes = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/trash/old_trash/permanent", {
        method: "DELETE",
        headers: aliceHeaders,
      }),
      env
    );
    expect(permDelRes.status).toBe(403);

    const purgedCount = await runAutoPurgeTrash(env, kvStore, d1, provider);
    expect(purgedCount).toBe(1);
    expect(calls.permanentlyDeleted).toEqual(["old_trash"]);
    expect(await d1.getItemById("old_trash")).toBeNull();
  });

  it("streams HTTP 206 byte-range video responses and enforces Super Admin protections", async () => {
    const kv = createMockKv();
    const { db } = createMockD1();
    const env = createTestEnv(kv, db);
    const kvStore = new KvStore(env);
    const d1 = new D1Repo(db);
    await kvStore.getAdmins();
    await kv.put("drive:sync_token", "sync-1");

    const now = Date.now();
    await d1.upsertItems([
      {
        driveId: "vid_1",
        name: "Lecture.mp4",
        extension: "mp4",
        mimeType: "video/mp4",
        isFolder: false,
        parentId: ROOT_ID,
        driveSpaceId: null,
        sizeBytes: 16,
        md5Checksum: null,
        createdTime: now,
        modifiedTime: now,
        uploadedBy: "alice@econ.du.ac.bd",
        isTrashed: false,
        trashedBy: null,
        trashedAt: null,
        webViewLink: null,
        webContentLink: null,
        thumbnailLink: null,
        hasThumbnail: false,
        syncedAt: now,
      },
    ]);

    const { provider } = createFakeStorageProvider([
      {
        id: ROOT_ID,
        name: "AirShare",
        mimeType: "application/vnd.google-apps.folder",
        parents: ["MY_DRIVE"],
        driveId: null,
        sizeBytes: 0,
        md5Checksum: null,
        createdTime: now,
        modifiedTime: now,
        trashed: false,
        webViewLink: null,
        webContentLink: null,
        thumbnailLink: null,
        hasThumbnail: false,
        appProperties: {},
      },
      {
        id: "vid_1",
        name: "Lecture.mp4",
        mimeType: "video/mp4",
        parents: [ROOT_ID],
        driveId: null,
        sizeBytes: 16,
        md5Checksum: null,
        createdTime: now,
        modifiedTime: now,
        trashed: false,
        webViewLink: null,
        webContentLink: null,
        thumbnailLink: null,
        hasThumbnail: false,
        appProperties: { as_up: "alice@econ.du.ac.bd" },
      },
    ]);

    const app = createApp({
      createProvider: () => provider,
      cache: createMockCache(),
    });

    const userHeaders = await createAuthedHeaders(kvStore, env, "alice@econ.du.ac.bd", "user");
    const streamRes = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/files/vid_1/stream", {
        headers: {
          ...userHeaders,
          Range: "bytes=0-3",
        },
      }),
      env
    );
    expect(streamRes.status).toBe(206);
    expect(streamRes.headers.get("Content-Range")).toBe("bytes 0-3/16");
    expect(await streamRes.text()).toBe("0123");

    // Super Admin login and admin management checks
    const superHeaders = await createAuthedHeaders(kvStore, env, "inboxashikulislam@gmail.com", "super_admin");
    const adminAuthRes = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/admin/auth/login", {
        method: "POST",
        headers: superHeaders,
        body: JSON.stringify({
          email: "inboxashikulislam@gmail.com",
          password: "SuperPassword!2026",
        }),
      }),
      env
    );
    const { adminToken } = (await adminAuthRes.json()) as { adminToken: string };

    // Attempt to delete Super Admin -> 403
    const delSuperRes = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/admin/admins/inboxashikulislam@gmail.com", {
        method: "DELETE",
        headers: { ...superHeaders, "X-Admin-Token": adminToken },
      }),
      env
    );
    expect(delSuperRes.status).toBe(403);
  });

  it("enforces read-only pre-existing files, blocks mixed-folder delete, and supports Drive-link public sharing and copy", async () => {
    const kv = createMockKv();
    const { db } = createMockD1();
    const env = createTestEnv(kv, db);
    const kvStore = new KvStore(env);
    const d1 = new D1Repo(db);
    await kv.put("drive:sync_token", "sync-1");

    const now = Date.now();
    await d1.upsertItems([
      {
        driveId: "dir_alice",
        name: "TeamFolder",
        extension: "",
        mimeType: "application/vnd.google-apps.folder",
        isFolder: true,
        parentId: ROOT_ID,
        driveSpaceId: null,
        sizeBytes: 0,
        md5Checksum: null,
        createdTime: now,
        modifiedTime: now,
        uploadedBy: "alice@econ.du.ac.bd",
        isTrashed: false,
        trashedBy: null,
        trashedAt: null,
        webViewLink: "https://drive.google.com/drive/folders/dir_alice",
        webContentLink: null,
        thumbnailLink: null,
        hasThumbnail: false,
        syncedAt: now,
      },
      {
        driveId: "pre_existing",
        name: "Archive.pdf",
        extension: "pdf",
        mimeType: "application/pdf",
        isFolder: false,
        parentId: "dir_alice",
        driveSpaceId: null,
        sizeBytes: 512,
        md5Checksum: null,
        createdTime: now,
        modifiedTime: now,
        uploadedBy: null,
        isTrashed: false,
        trashedBy: null,
        trashedAt: null,
        webViewLink: "https://drive.google.com/file/d/pre_existing/view",
        webContentLink: null,
        thumbnailLink: null,
        hasThumbnail: false,
        syncedAt: now,
      },
    ]);

    const { provider } = createFakeStorageProvider([
      {
        id: ROOT_ID,
        name: "AirShare",
        mimeType: "application/vnd.google-apps.folder",
        parents: ["MY_DRIVE"],
        driveId: null,
        sizeBytes: 0,
        md5Checksum: null,
        createdTime: now,
        modifiedTime: now,
        trashed: false,
        webViewLink: null,
        webContentLink: null,
        thumbnailLink: null,
        hasThumbnail: false,
        appProperties: {},
      },
      {
        id: "dir_alice",
        name: "TeamFolder",
        mimeType: "application/vnd.google-apps.folder",
        parents: [ROOT_ID],
        driveId: null,
        sizeBytes: 0,
        md5Checksum: null,
        createdTime: now,
        modifiedTime: now,
        trashed: false,
        webViewLink: "https://drive.google.com/drive/folders/dir_alice",
        webContentLink: null,
        thumbnailLink: null,
        hasThumbnail: false,
        appProperties: { as_up: "alice@econ.du.ac.bd" },
      },
      {
        id: "pre_existing",
        name: "Archive.pdf",
        mimeType: "application/pdf",
        parents: ["dir_alice"],
        driveId: null,
        sizeBytes: 512,
        md5Checksum: null,
        createdTime: now,
        modifiedTime: now,
        trashed: false,
        webViewLink: "https://drive.google.com/file/d/pre_existing/view",
        webContentLink: null,
        thumbnailLink: null,
        hasThumbnail: false,
        appProperties: {},
      },
    ]);

    const app = createApp({ createProvider: () => provider, cache: createMockCache() });
    const aliceHeaders = await createAuthedHeaders(kvStore, env, "alice@econ.du.ac.bd", "user");

    // Pre-existing file cannot be renamed, moved, shared, or deleted by regular user
    expect((await app.fetch(new Request("https://airshare-api.example.workers.dev/api/items/pre_existing/rename", { method: "PATCH", headers: aliceHeaders, body: JSON.stringify({ name: "Hack.pdf" }) }), env)).status).toBe(403);
    expect((await app.fetch(new Request("https://airshare-api.example.workers.dev/api/items/pre_existing/move", { method: "PATCH", headers: aliceHeaders, body: JSON.stringify({ targetParentId: ROOT_ID }) }), env)).status).toBe(403);
    expect((await app.fetch(new Request("https://airshare-api.example.workers.dev/api/shares", { method: "POST", headers: aliceHeaders, body: JSON.stringify({ driveId: "pre_existing" }) }), env)).status).toBe(403);
    expect((await app.fetch(new Request("https://airshare-api.example.workers.dev/api/items/pre_existing", { method: "DELETE", headers: aliceHeaders }), env)).status).toBe(403);

    // Copy IS allowed and gives Alice ownership of the copy
    const copyRes = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/items/pre_existing/copy", {
        method: "POST",
        headers: aliceHeaders,
        body: JSON.stringify({ targetParentId: ROOT_ID }),
      }),
      env
    );
    expect(copyRes.status).toBe(201);
    const copied = (await copyRes.json()) as { item: IndexedItem };
    expect(copied.item.uploadedBy).toBe("alice@econ.du.ac.bd");

    // Alice can create public Google Drive share link on her own copy
    const shareRes = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/shares", {
        method: "POST",
        headers: aliceHeaders,
        body: JSON.stringify({ driveId: copied.item.driveId }),
      }),
      env
    );
    expect(shareRes.status).toBe(201);
    const shareJson = (await shareRes.json()) as { share: { driveLink: string } };
    expect(shareJson.share.driveLink).toContain("drive.google.com");

    // Alice cannot delete her folder while it contains pre_existing active file -> 409
    const folderDelRes = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/items/dir_alice", {
        method: "DELETE",
        headers: aliceHeaders,
      }),
      env
    );
    expect(folderDelRes.status).toBe(409);
  });
});
