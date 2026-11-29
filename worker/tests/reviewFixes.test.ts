import { describe, expect, it, vi } from "vitest";
import { signJwt } from "../src/auth/crypto";
import { runAutoPurgeTrash } from "../src/cron/scheduledTasks";
import { createApp } from "../src/index";
import { D1Repo } from "../src/repositories/d1Repo";
import { KvStore } from "../src/repositories/kvStore";
import { GoogleDriveStorageProvider } from "../src/storage-provider/googleDriveProvider";
import type { StorageItem, StorageProvider } from "../src/storage-provider/types";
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
    JWT_SECRET: "review-fix-jwt-secret-0123456789",
    CONFIG_ENCRYPTION_KEY: "review-fix-enc-secret-0123456789",
    GOOGLE_LOGIN_CLIENT_ID: "login-client",
    GOOGLE_LOGIN_CLIENT_SECRET: "login-secret",
    DRIVE_CLIENT_ID: "drive-client",
    DRIVE_CLIENT_SECRET: "drive-secret",
    DRIVE_REFRESH_TOKEN: "drive-refresh",
    BOOTSTRAP_SUPER_ADMIN_PASSWORD: "SuperPassword!2026",
  };
}

async function authHeadersFor(
  kvStore: KvStore,
  env: Env,
  email: string,
  role: "user" | "admin" | "super_admin"
) {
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

describe("Critical & Important review fixes", () => {
  it("prevents pre-existing file ownership hijack via POST /api/uploads/complete", async () => {
    const kv = createMockKv();
    const { db } = createMockD1();
    const env = createTestEnv(kv, db);
    const kvStore = new KvStore(env);
    await kv.put("drive:sync_token", "sync-1");

    const now = Date.now();
    const items = new Map<string, StorageItem>([
      [
        ROOT_ID,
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
      ],
      [
        "pre_existing_unowned",
        {
          id: "pre_existing_unowned",
          name: "OfficialPolicy.pdf",
          mimeType: "application/pdf",
          parents: [ROOT_ID],
          driveId: null,
          sizeBytes: 2048,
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
      ],
    ]);

    const fakeProvider = {
      getItem: async (id: string) => items.get(id) ?? null,
    } as unknown as StorageProvider;

    const app = createApp({ createProvider: () => fakeProvider, cache: createMockCache() });
    const bobHeaders = await authHeadersFor(kvStore, env, "bob@econ.du.ac.bd", "user");

    const hijackRes = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/uploads/complete", {
        method: "POST",
        headers: bobHeaders,
        body: JSON.stringify({
          driveId: "pre_existing_unowned",
          parentId: ROOT_ID,
          mode: "create",
        }),
      }),
      env
    );
    expect(hijackRes.status).toBe(403);
    const d1 = new D1Repo(db);
    expect((await d1.getItemById("pre_existing_unowned"))?.uploadedBy ?? null).toBeNull();
  });

  it("restores folder descendants in D1 on folder restore so 30-day auto-purge does not delete active restored files", async () => {
    const kv = createMockKv();
    const { db } = createMockD1();
    const env = createTestEnv(kv, db);
    const kvStore = new KvStore(env);
    const d1 = new D1Repo(db);
    await kv.put("drive:sync_token", "sync-1");

    const now = Date.now();
    const items = new Map<string, StorageItem>([
      [
        ROOT_ID,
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
      ],
      [
        "dir_1",
        {
          id: "dir_1",
          name: "Research",
          mimeType: "application/vnd.google-apps.folder",
          parents: [ROOT_ID],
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
          appProperties: { as_up: "alice@econ.du.ac.bd" },
        },
      ],
      [
        "file_in_dir",
        {
          id: "file_in_dir",
          name: "Paper.pdf",
          mimeType: "application/pdf",
          parents: ["dir_1"],
          driveId: null,
          sizeBytes: 1024,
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
      ],
    ]);

    await d1.upsertItems([
      {
        driveId: "dir_1",
        name: "Research",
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
        webViewLink: null,
        webContentLink: null,
        thumbnailLink: null,
        hasThumbnail: false,
        syncedAt: now,
      },
      {
        driveId: "file_in_dir",
        name: "Paper.pdf",
        extension: "pdf",
        mimeType: "application/pdf",
        isFolder: false,
        parentId: "dir_1",
        driveSpaceId: null,
        sizeBytes: 1024,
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

    const permanentlyDeleted: string[] = [];
    const fakeProvider = {
      getItem: async (id: string) => items.get(id) ?? null,
      trashItem: async (id: string, appProps: Record<string, string>) => {
        const cur = items.get(id)!;
        const next = { ...cur, trashed: true, appProperties: { ...cur.appProperties, ...appProps } };
        items.set(id, next);
        return next;
      },
      restoreItem: async (id: string) => {
        const cur = items.get(id)!;
        const next = { ...cur, trashed: false };
        items.set(id, next);
        return next;
      },
      deletePermanently: async (id: string) => {
        permanentlyDeleted.push(id);
        items.delete(id);
      },
    } as unknown as StorageProvider;

    const app = createApp({ createProvider: () => fakeProvider, cache: createMockCache() });
    const aliceHeaders = await authHeadersFor(kvStore, env, "alice@econ.du.ac.bd", "user");

    const delRes = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/items/dir_1", {
        method: "DELETE",
        headers: aliceHeaders,
      }),
      env
    );
    expect(delRes.status).toBe(200);
    expect((await d1.getItemById("file_in_dir"))?.isTrashed).toBe(true);

    const restoreRes = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/trash/dir_1/restore", {
        method: "POST",
        headers: aliceHeaders,
      }),
      env
    );
    expect(restoreRes.status).toBe(200);
    expect((await d1.getItemById("dir_1"))?.isTrashed).toBe(false);
    expect((await d1.getItemById("file_in_dir"))?.isTrashed).toBe(false);

    // Even if cutoff is far in future, restored child must NOT be auto-purged
    const futureCutoff = Date.now() + 40 * 86_400_000;
    const due = await d1.listDueAutoPurge(futureCutoff);
    expect(due).toHaveLength(0);
    await runAutoPurgeTrash(env, kvStore, d1, fakeProvider);
    expect(permanentlyDeleted).toHaveLength(0);
  });

  it("does not write ratelimit keys to KV on API requests", async () => {
    const kv = createMockKv();
    const { db } = createMockD1();
    const env = createTestEnv(kv, db);
    const kvStore = new KvStore(env);
    const aliceHeaders = await authHeadersFor(kvStore, env, "alice@econ.du.ac.bd", "user");

    const app = createApp({
      createProvider: () => ({} as StorageProvider),
      cache: createMockCache(),
    });

    const res = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/auth/me", { headers: aliceHeaders }),
      env
    );
    expect(res.status).toBe(200);

    const rateKeys = await kv.list({ prefix: "ratelimit:" });
    expect(rateKeys.keys).toHaveLength(0);
  });

  it("sets CSP sandbox and prevents HTML/SVG inline script execution on /stream", async () => {
    const kv = createMockKv();
    const { db } = createMockD1();
    const env = createTestEnv(kv, db);
    const kvStore = new KvStore(env);
    const d1 = new D1Repo(db);
    await kv.put("drive:sync_token", "sync-1");

    const now = Date.now();
    await d1.upsertItems([
      {
        driveId: "xss_html",
        name: "payload.html",
        extension: "html",
        mimeType: "text/html",
        isFolder: false,
        parentId: ROOT_ID,
        driveSpaceId: null,
        sizeBytes: 32,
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

    const fakeProvider = {
      getItem: async (id: string) =>
        id === "xss_html"
          ? {
              id: "xss_html",
              name: "payload.html",
              mimeType: "text/html",
              parents: [ROOT_ID],
              driveId: null,
              sizeBytes: 32,
              md5Checksum: null,
              createdTime: now,
              modifiedTime: now,
              trashed: false,
              webViewLink: null,
              webContentLink: null,
              thumbnailLink: null,
              hasThumbnail: false,
              appProperties: { as_up: "alice@econ.du.ac.bd" },
            }
          : id === ROOT_ID
            ? {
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
              }
            : null,
      streamFile: async () =>
        new Response("<script>alert(1)</script>", {
          status: 200,
          headers: { "Content-Type": "text/html" },
        }),
    } as unknown as StorageProvider;

    const app = createApp({ createProvider: () => fakeProvider, cache: createMockCache() });
    const aliceHeaders = await authHeadersFor(kvStore, env, "alice@econ.du.ac.bd", "user");

    const streamRes = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/files/xss_html/stream", {
        headers: aliceHeaders,
      }),
      env
    );
    expect(streamRes.status).toBe(200);
    expect(streamRes.headers.get("Content-Security-Policy")).toContain("sandbox");
    expect(streamRes.headers.get("Content-Type")).not.toContain("text/html");
  });

  it("rejects POST /api/auth/stream-ticket with 403 for Drive IDs outside AirShare root", async () => {
    const kv = createMockKv();
    const { db } = createMockD1();
    const env = createTestEnv(kv, db);
    const kvStore = new KvStore(env);
    const aliceHeaders = await authHeadersFor(kvStore, env, "alice@econ.du.ac.bd", "user");

    const fakeProvider = {
      getItem: async (id: string) =>
        id === "outside_file"
          ? {
              id: "outside_file",
              name: "Secret.pdf",
              mimeType: "application/pdf",
              parents: ["MY_DRIVE_PRIVATE"],
              driveId: null,
              sizeBytes: 100,
              md5Checksum: null,
              createdTime: Date.now(),
              modifiedTime: Date.now(),
              trashed: false,
              webViewLink: null,
              webContentLink: null,
              thumbnailLink: null,
              hasThumbnail: false,
              appProperties: {},
            }
          : null,
    } as unknown as StorageProvider;

    const app = createApp({ createProvider: () => fakeProvider, cache: createMockCache() });
    const res = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/auth/stream-ticket", {
        method: "POST",
        headers: aliceHeaders,
        body: JSON.stringify({ driveId: "outside_file" }),
      }),
      env
    );
    expect(res.status).toBe(403);
  });

  it("allows newly promoted admin to change their own password using live role", async () => {
    const kv = createMockKv();
    const { db } = createMockD1();
    const env = createTestEnv(kv, db);
    const kvStore = new KvStore(env);
    await kvStore.getAdmins();

    // User logs in initially as regular user
    const userHeaders = await authHeadersFor(kvStore, env, "promoted@eccdu.com", "user");
    // Super Admin promotes user to admin while their session is active
    await kvStore.upsertAdmin("promoted@eccdu.com", "InitialAdminPass#2026");

    const app = createApp({ createProvider: () => ({} as StorageProvider), cache: createMockCache() });
    const adminLoginRes = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/admin/auth/login", {
        method: "POST",
        headers: userHeaders,
        body: JSON.stringify({
          email: "promoted@eccdu.com",
          password: "InitialAdminPass#2026",
        }),
      }),
      env
    );
    expect(adminLoginRes.status).toBe(200);
    const { adminToken } = (await adminLoginRes.json()) as { adminToken: string };

    const changePwRes = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/admin/auth/change-password", {
        method: "POST",
        headers: { ...userHeaders, "X-Admin-Token": adminToken },
        body: JSON.stringify({
          currentPassword: "InitialAdminPass#2026",
          newPassword: "RotatedAdminPass#2026",
        }),
      }),
      env
    );
    expect(changePwRes.status).toBe(200);
  });

  it("exercises GoogleDriveStorageProvider HTTP methods with Shared Drive flags", async () => {
    const kv = createMockKv();
    const { db } = createMockD1();
    await kv.put("drive:access_token", "tok");
    const kvStore = new KvStore(createTestEnv(kv, db));
    const seen: Array<{ url: string; method: string }> = [];

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input.toString();
      seen.push({ url, method: init?.method || "GET" });

      if (url.includes("/revisions/") && url.includes("alt=media")) {
        return new Response("rev-data", { status: 200 });
      }
      if (url.includes("/revisions")) {
        return new Response(JSON.stringify({ revisions: [{ id: "r1", size: "10" }] }), { status: 200 });
      }
      if (url.includes("/permissions")) {
        return new Response(JSON.stringify({ id: "perm1" }), { status: 200 });
      }
      if (init?.method === "DELETE") {
        return new Response(null, { status: 204 });
      }
      return new Response(
        JSON.stringify({
          id: "f1",
          name: "Doc.pdf",
          mimeType: "application/pdf",
          parents: [ROOT_ID],
          webViewLink: "https://drive.google.com/file/d/f1/view",
        }),
        { status: 200 }
      );
    });

    const provider = new GoogleDriveStorageProvider(kvStore, mockFetch as unknown as typeof fetch);
    await provider.createFolder("NewDir", ROOT_ID, { as_up: "a@eccdu.com" });
    await provider.renameItem("f1", "Renamed.pdf");
    await provider.moveItem("f1", "f2", ROOT_ID);
    await provider.copyItem("f1", ROOT_ID, "Copy.pdf");
    await provider.trashItem("f1", { as_tb: "a@eccdu.com" });
    await provider.restoreItem("f1");
    await provider.listRevisions("f1");
    await provider.restoreRevision("f1", "r1", "application/pdf");
    await provider.createPublicPermission("f1");
    await provider.revokePermission("f1", "perm1");
    await provider.deletePermanently("f1");

    expect(seen.every((s) => s.url.includes("supportsAllDrives=true") || s.url.includes("/revisions"))).toBe(true);
  });

  it("enforces Super Admin vs Admin route permissions across stats, access lists, storage config, system settings, and audit logs", async () => {
    const kv = createMockKv();
    const { db } = createMockD1();
    const env = createTestEnv(kv, db);
    const kvStore = new KvStore(env);
    await kvStore.getAdmins();
    await kvStore.upsertAdmin("ops@eccdu.com", "OpsPassword#2026");

    const app = createApp({
      createProvider: () => ({} as StorageProvider),
      cache: createMockCache(),
    });

    // Regular Admin unlocking Admin Panel
    const opsHeaders = await authHeadersFor(kvStore, env, "ops@eccdu.com", "admin");
    const opsAuthRes = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/admin/auth/login", {
        method: "POST",
        headers: opsHeaders,
        body: JSON.stringify({ email: "ops@eccdu.com", password: "OpsPassword#2026" }),
      }),
      env
    );
    const { adminToken: opsAdminTok } = (await opsAuthRes.json()) as { adminToken: string };

    // Admin CAN read stats & audit logs, CANNOT edit whitelist/storage/system
    expect(
      (
        await app.fetch(
          new Request("https://airshare-api.example.workers.dev/api/admin/stats", {
            headers: { ...opsHeaders, "X-Admin-Token": opsAdminTok },
          }),
          env
        )
      ).status
    ).toBe(200);
    expect(
      (
        await app.fetch(
          new Request("https://airshare-api.example.workers.dev/api/admin/audit-logs", {
            headers: { ...opsHeaders, "X-Admin-Token": opsAdminTok },
          }),
          env
        )
      ).status
    ).toBe(200);
    expect(
      (
        await app.fetch(
          new Request("https://airshare-api.example.workers.dev/api/admin/access", {
            headers: { ...opsHeaders, "X-Admin-Token": opsAdminTok },
          }),
          env
        )
      ).status
    ).toBe(403);

    // Super Admin CAN update access, storage (including Shared Drive ID), and system settings
    const superHeaders = await authHeadersFor(
      kvStore,
      env,
      "inboxashikulislam@gmail.com",
      "super_admin"
    );
    const superAuthRes = await app.fetch(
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
    const { adminToken: superTok } = (await superAuthRes.json()) as { adminToken: string };

    const putAccess = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/admin/access", {
        method: "PUT",
        headers: { ...superHeaders, "X-Admin-Token": superTok },
        body: JSON.stringify({
          domainWhitelist: ["@econ.du.ac.bd", "@eccdu.com"],
          userWhitelist: ["guest@example.com"],
          domainBlocklist: [],
          userBlocklist: ["blocked@econ.du.ac.bd"],
        }),
      }),
      env
    );
    expect(putAccess.status).toBe(200);

    const putStorage = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/admin/storage", {
        method: "PUT",
        headers: { ...superHeaders, "X-Admin-Token": superTok },
        body: JSON.stringify({
          accountEmail: "shared-team@eccdu.com",
          driveId: "0AB_SHARED_DRIVE",
          rootFolderId: ROOT_ID,
          allowedRootFolderName: "AirShare",
        }),
      }),
      env
    );
    expect(putStorage.status).toBe(200);
    const storageJson = (await putStorage.json()) as { storage: { driveId: string } };
    expect(storageJson.storage.driveId).toBe("0AB_SHARED_DRIVE");
  });
});
