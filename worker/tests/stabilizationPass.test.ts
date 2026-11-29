import { describe, expect, it } from "vitest";
import { signJwt } from "../src/auth/crypto";
import { createApp } from "../src/index";
import { CacheStore } from "../src/repositories/cacheStore";
import { D1Repo } from "../src/repositories/d1Repo";
import { KvStore } from "../src/repositories/kvStore";
import { GoogleDriveStorageProvider } from "../src/storage-provider/googleDriveProvider";
import type { StorageProvider } from "../src/storage-provider/types";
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
    JWT_SECRET: "stab-jwt-secret-0123456789abcdef",
    CONFIG_ENCRYPTION_KEY: "stab-enc-secret-0123456789abcdef",
    GOOGLE_LOGIN_CLIENT_ID: "login-client",
    GOOGLE_LOGIN_CLIENT_SECRET: "login-secret",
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

function makeIndexed(overrides: Partial<IndexedItem> & { driveId: string; name: string; parentId: string }): IndexedItem {
  const now = Date.now();
  return {
    extension: overrides.isFolder ? "" : "pdf",
    mimeType: overrides.isFolder ? "application/vnd.google-apps.folder" : "application/pdf",
    isFolder: false,
    driveSpaceId: null,
    sizeBytes: overrides.isFolder ? 0 : 1024,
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
    ...overrides,
  };
}

describe("Stabilization pass backend guarantees", () => {
  it("returns HTTP 400 (not 500) on malformed percent-encoded URL parameters", async () => {
    const kv = createMockKv();
    const { db } = createMockD1();
    const env = createTestEnv(kv, db);
    const kvStore = new KvStore(env);
    const headers = await authHeadersFor(kvStore, env, "alice@econ.du.ac.bd", "user");

    const app = createApp({
      createProvider: () => ({} as StorageProvider),
      cache: createMockCache(),
    });

    const badFolder = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/folders/%E0%A4%A/children", { headers }),
      env
    );
    expect(badFolder.status).toBe(400);

    const badFile = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/files/%ZZ", { headers }),
      env
    );
    expect(badFile.status).toBe(400);
  });

  it("rejects negative, NaN, and non-integer sizeBytes with HTTP 400 in POST /api/uploads/session", async () => {
    const kv = createMockKv();
    const { db } = createMockD1();
    const env = createTestEnv(kv, db);
    const kvStore = new KvStore(env);
    const headers = await authHeadersFor(kvStore, env, "alice@econ.du.ac.bd", "user");

    const fakeProvider = {
      getItem: async (id: string) =>
        id === ROOT_ID
          ? {
              id: ROOT_ID,
              name: "AirShare",
              mimeType: "application/vnd.google-apps.folder",
              parents: ["MY_DRIVE"],
              driveId: null,
              sizeBytes: 0,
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

    const app = createApp({
      createProvider: () => fakeProvider,
      cache: createMockCache(),
    });

    for (const invalidSize of [-1, -500, "not-a-number", 12.5, null]) {
      const res = await app.fetch(
        new Request("https://airshare-api.example.workers.dev/api/uploads/session", {
          method: "POST",
          headers,
          body: JSON.stringify({
            parentId: ROOT_ID,
            name: "test.pdf",
            mimeType: "application/pdf",
            sizeBytes: invalidSize,
          }),
        }),
        env
      );
      expect(res.status).toBe(400);
    }
  });

  it("returns actual total Drive storage used across AirShare even inside an empty subfolder", async () => {
    const kv = createMockKv();
    const { db } = createMockD1();
    const env = createTestEnv(kv, db);
    const kvStore = new KvStore(env);
    const d1 = new D1Repo(db);
    await kv.put("drive:sync_token", "sync-1");

    await d1.upsertItems([
      makeIndexed({ driveId: "empty_sub", name: "EmptySub", parentId: ROOT_ID, isFolder: true }),
      makeIndexed({ driveId: "big_file", name: "Archive.zip", parentId: ROOT_ID, sizeBytes: 5_000_000 }),
      makeIndexed({ driveId: "trashed_file", name: "Old.zip", parentId: ROOT_ID, sizeBytes: 2_500_000, isTrashed: true, trashedBy: "alice@econ.du.ac.bd", trashedAt: 1000 }),
    ]);

    const fakeProvider = {
      getItem: async (id: string) => ({
        id,
        name: id === ROOT_ID ? "AirShare" : "EmptySub",
        mimeType: "application/vnd.google-apps.folder",
        parents: id === ROOT_ID ? ["MY_DRIVE"] : [ROOT_ID],
        driveId: null,
        sizeBytes: 0,
        md5Checksum: null,
        createdTime: Date.now(),
        modifiedTime: Date.now(),
        trashed: false,
        webViewLink: null,
        webContentLink: null,
        thumbnailLink: null,
        hasThumbnail: false,
        appProperties: {},
      }),
      listChanges: async () => ({ changes: [], newStartPageToken: "sync-1" }),
    } as unknown as StorageProvider;

    const app = createApp({ createProvider: () => fakeProvider, cache: createMockCache() });
    const headers = await authHeadersFor(kvStore, env, "alice@econ.du.ac.bd", "user");

    const res = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/folders/empty_sub/children", { headers }),
      env
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as { items: unknown[]; totalStorageUsedBytes: number };
    expect(json.items).toHaveLength(0);
    expect(json.totalStorageUsedBytes).toBe(7_500_000);
  });

  it("searches deep folder subtrees (>120 nested folders) without hitting D1 SQL parameter limits", async () => {
    const { db } = createMockD1();
    const d1 = new D1Repo(db);
    const batch: IndexedItem[] = [];

    let parent = ROOT_ID;
    for (let i = 1; i <= 120; i++) {
      const id = `deep_dir_${i}`;
      batch.push(makeIndexed({ driveId: id, name: `Level ${i}`, parentId: parent, isFolder: true }));
      parent = id;
    }
    batch.push(makeIndexed({ driveId: "deep_target", name: "Needle.pdf", parentId: parent, sizeBytes: 512 }));
    await d1.upsertItems(batch);

    const res = await d1.searchItems({
      query: "Needle",
      folderId: "deep_dir_1",
      rootFolderId: ROOT_ID,
      userEmail: "alice@econ.du.ac.bd",
      sortField: "name",
      sortOrder: "asc",
      limit: 20,
      offset: 0,
    });
    expect(res.items.map((i) => i.driveId)).toEqual(["deep_target"]);
  });

  it("auto-detects Workers URL origin when DEFAULT_API_PUBLIC_URL is blank", async () => {
    const kv = createMockKv();
    const { db } = createMockD1();
    const env = { ...createTestEnv(kv, db), DEFAULT_API_PUBLIC_URL: "" };
    const app = createApp({
      createProvider: () => ({} as StorageProvider),
      cache: createMockCache(),
    });

    const health = await app.fetch(
      new Request("https://airshare-api.my-sub.workers.dev/health"),
      env
    );
    expect(health.status).toBe(200);

    const kvStore = new KvStore(env);
    const sys = await kvStore.getSystemConfig();
    expect(sys.apiPublicUrl).toBe("https://airshare-api.my-sub.workers.dev");
  });

  it("does not bind `this` to GoogleDriveStorageProvider when calling global fetch", async () => {
    const kv = createMockKv();
    const { db } = createMockD1();
    const env = {
      ...createTestEnv(kv, db),
      DRIVE_CLIENT_ID: "cid",
      DRIVE_CLIENT_SECRET: "csec",
      DRIVE_REFRESH_TOKEN: "rtok",
    };
    const kvStore = new KvStore(env);
    const origFetch = globalThis.fetch;
    let sawProviderAsThis = false;

    globalThis.fetch = function (this: unknown, url: RequestInfo | URL) {
      if (this instanceof GoogleDriveStorageProvider) {
        sawProviderAsThis = true;
      }
      if (String(url).includes("oauth2.googleapis.com/token")) {
        return Promise.resolve(
          new Response(JSON.stringify({ access_token: "tok", expires_in: 3600 }), { status: 200 })
        );
      }
      return Promise.resolve(
        new Response(JSON.stringify({ id: ROOT_ID, name: "AirShare", mimeType: "application/vnd.google-apps.folder" }), {
          status: 200,
        })
      );
    } as typeof fetch;

    try {
      const provider = new GoogleDriveStorageProvider(kvStore);
      const item = await provider.getItem(ROOT_ID);
      expect(sawProviderAsThis).toBe(false);
      expect(item?.name).toBe("AirShare");
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("caches 206 streams safely without Cache API 206 errors and bounds open-ended video ranges", async () => {
    const kv = createMockKv();
    const { db } = createMockD1();
    const env = createTestEnv(kv, db);
    const d1 = new D1Repo(db);
    await kv.put("drive:sync_token", "sync-1");

    const bigVideoSize = 458_707_271;
    await d1.upsertItems([
      makeIndexed({
        driveId: "vid_promo",
        name: "PROMO.mp4",
        extension: "mp4",
        mimeType: "video/mp4",
        parentId: ROOT_ID,
        sizeBytes: bigVideoSize,
      }),
    ]);

    const seenRanges: Array<string | null> = [];
    const fakeProvider = {
      getItem: async (id: string) => ({
        id,
        name: id === ROOT_ID ? "AirShare" : "PROMO.mp4",
        mimeType: id === ROOT_ID ? "application/vnd.google-apps.folder" : "video/mp4",
        parents: id === ROOT_ID ? ["MY_DRIVE"] : [ROOT_ID],
        driveId: null,
        sizeBytes: id === ROOT_ID ? 0 : bigVideoSize,
        md5Checksum: null,
        createdTime: 1000,
        modifiedTime: 2000,
        trashed: false,
        webViewLink: null,
        webContentLink: null,
        thumbnailLink: null,
        hasThumbnail: false,
        appProperties: {},
      }),
      streamFile: async (_id: string, rangeHeader?: string | null) => {
        seenRanges.push(rangeHeader ?? null);
        return new Response(new Uint8Array([1, 2, 3, 4]), {
          status: 206,
          headers: {
            "Content-Type": "video/mp4",
            "Content-Length": "4",
            "Content-Range": `bytes 0-4194303/${bigVideoSize}`,
            Vary: "*",
          },
        });
      },
    } as unknown as StorageProvider;

    // Strict Cloudflare-like Cache mock that rejects status 206 directly in put()
    const mem = new Map<string, Response>();
    const strictCache = {
      match: async (req: RequestInfo | URL) => {
        const key = typeof req === "string" ? req : req instanceof Request ? req.url : req.toString();
        return mem.get(key)?.clone();
      },
      put: async (req: RequestInfo | URL, res: Response) => {
        if (res.status === 206) {
          throw new TypeError("Partial responses (status code 206) cannot be put in cache");
        }
        const key = typeof req === "string" ? req : req instanceof Request ? req.url : req.toString();
        mem.set(key, res.clone());
      },
      delete: async () => true,
      add: async () => undefined,
      addAll: async () => undefined,
      keys: async () => [],
      matchAll: async () => [],
    } as unknown as Cache;

    // Direct CacheStore 206 roundtrip test
    const cs = new CacheStore("https://airshare-api.example.workers.dev", strictCache);
    await cs.putResponse(
      "k206",
      "1",
      new Response("abcd", { status: 206, headers: { "Content-Range": "bytes 0-3/10" } }),
      60
    );
    const restored = await cs.getResponse("k206", "1");
    expect(restored?.status).toBe(206);
    expect(restored?.headers.get("Content-Range")).toBe("bytes 0-3/10");

    const app = createApp({ createProvider: () => fakeProvider, cache: strictCache });
    const headers = await authHeadersFor(new KvStore(env), env, "alice@econ.du.ac.bd", "user");

    // 1. Open-ended Range: bytes=0- is bounded to 4 MiB and cached without throwing 500
    const first = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/files/vid_promo/stream", {
        headers: { ...headers, Range: "bytes=0-" },
      }),
      env
    );
    expect(first.status).toBe(206);
    expect(seenRanges[0]).toBe("bytes=0-4194303");
    expect(first.headers.get("Accept-Ranges")).toBe("bytes");

    // Second hit returns cached 206 cleanly
    const second = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/files/vid_promo/stream", {
        headers: { ...headers, Range: "bytes=0-" },
      }),
      env
    );
    expect(second.status).toBe(206);
    expect(second.headers.get("X-AirShare-Cache")).toBe("HIT");

    // HEAD probe works without fetching Drive body
    const headRes = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/files/vid_promo/stream", {
        method: "HEAD",
        headers,
      }),
      env
    );
    expect(headRes.status).toBe(200);
    expect(headRes.headers.get("Content-Length")).toBe(String(bigVideoSize));
  });
});
