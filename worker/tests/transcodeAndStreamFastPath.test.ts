import { describe, expect, it, vi } from "vitest";
import { signJwt } from "../src/auth/crypto";
import { RootGuard } from "../src/drive/rootGuard";
import { RENDITIONS_FOLDER_NAME, SyncEngine } from "../src/drive/syncEngine";
import { createApp } from "../src/index";
import { D1Repo } from "../src/repositories/d1Repo";
import { KvStore } from "../src/repositories/kvStore";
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
    GITHUB_REPO: "eccdu/airshare",
    JWT_SECRET: "transcode-jwt-secret-0123456789abcdef",
    CONFIG_ENCRYPTION_KEY: "transcode-enc-secret-0123456789abcdef",
    GOOGLE_LOGIN_CLIENT_ID: "login-client",
    GOOGLE_LOGIN_CLIENT_SECRET: "login-secret",
    BOOTSTRAP_SUPER_ADMIN_PASSWORD: "SuperPassword!2026",
    TRANSCODE_SECRET: "super-secret-transcode-token-2026",
    GITHUB_TRANSCODE_TOKEN: "ghp_test_token_actions_only",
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

function makeDriveFile(
  overrides: Partial<StorageItem> & { id: string; name: string; parents: string[] }
): StorageItem {
  const now = Date.now();
  return {
    mimeType: "video/mp4",
    driveId: null,
    sizeBytes: 458_707_271,
    md5Checksum: null,
    createdTime: now,
    modifiedTime: now,
    trashed: false,
    webViewLink: null,
    webContentLink: null,
    thumbnailLink: null,
    hasThumbnail: false,
    appProperties: {},
    ...overrides,
  };
}

describe("Video transcode pipeline & zero-overhead stream hot-path", () => {
  it("skips extra Drive getItem() calls on repeated Range seeks using signed stream ticket metadata while still enforcing instant blocklist revocation", async () => {
    const kv = createMockKv();
    const { db } = createMockD1();
    const env = createTestEnv(kv, db);
    const kvStore = new KvStore(env);

    const promoItem = makeDriveFile({
      id: "vid_promo",
      name: "PROMO.mp4",
      parents: [ROOT_ID],
      sizeBytes: 458_707_271,
    });

    const getItemSpy = vi.fn(async (id: string) =>
      id === "vid_promo" ? promoItem : null
    );
    const streamFileSpy = vi.fn(async (_id: string, range?: string | null) => {
      return new Response("CHUNKDATA", {
        status: range ? 206 : 200,
        headers: {
          "Content-Length": "9",
          ...(range ? { "Content-Range": "bytes 0-8/458707271" } : {}),
        },
      });
    });

    const provider = {
      getItem: getItemSpy,
      streamFile: streamFileSpy,
    } as unknown as StorageProvider;

    const app = createApp({
      createProvider: () => provider,
      cache: createMockCache(),
    });

    const headers = await authHeadersFor(kvStore, env, "alice@econ.du.ac.bd", "user");

    // 1. Issue stream ticket (runs RootGuard + Drive getItem ONCE)
    const ticketRes = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/auth/stream-ticket", {
        method: "POST",
        headers,
        body: JSON.stringify({ driveId: "vid_promo" }),
      }),
      env
    );
    expect(ticketRes.status).toBe(200);
    const { ticket } = (await ticketRes.json()) as { ticket: string };
    expect(getItemSpy).toHaveBeenCalledTimes(1);

    // 2. Perform 3 rapid Range seeks — ZERO additional Drive getItem() calls!
    for (const range of ["bytes=0-8", "bytes=1000000-1000008", "bytes=200000000-200000008"]) {
      const streamRes = await app.fetch(
        new Request(
          `https://airshare-api.example.workers.dev/api/files/vid_promo/stream?st=${encodeURIComponent(ticket)}`,
          { method: "GET", headers: { Range: range } }
        ),
        env
      );
      expect(streamRes.status).toBe(206);
      expect(await streamRes.text()).toBe("CHUNKDATA");
    }
    expect(getItemSpy).toHaveBeenCalledTimes(1);
    expect(streamFileSpy).toHaveBeenCalledTimes(3);

    // 3. Blocklist the user — the very next Range seek must fail immediately with 401
    const accessCfg = await kvStore.getAccessConfig();
    await kvStore.updateAccessConfig({
      ...accessCfg,
      userBlocklist: ["alice@econ.du.ac.bd"],
    });

    const blockedRes = await app.fetch(
      new Request(
        `https://airshare-api.example.workers.dev/api/files/vid_promo/stream?st=${encodeURIComponent(ticket)}`,
        { method: "GET", headers: { Range: "bytes=3000000-3000008" } }
      ),
      env
    );
    expect(blockedRes.status).toBe(401);
  });

  it("handles full internal transcode lifecycle, hides .airshare_renditions during sync, and cleans up renditions on permanent delete", async () => {
    const kv = createMockKv();
    const { db } = createMockD1();
    const env = createTestEnv(kv, db);
    const kvStore = new KvStore(env);
    const d1 = new D1Repo(db);

    const files = new Map<string, StorageItem>();
    files.set(
      ROOT_ID,
      makeDriveFile({
        id: ROOT_ID,
        name: "AirShare",
        mimeType: "application/vnd.google-apps.folder",
        parents: [],
        sizeBytes: 0,
      })
    );
    files.set(
      "vid_promo",
      makeDriveFile({
        id: "vid_promo",
        name: "PROMO.mp4",
        parents: [ROOT_ID],
        sizeBytes: 458_707_271,
        appProperties: { as_up: "inboxashikulislam@gmail.com" },
      })
    );
    files.set(
      "outside_vid",
      makeDriveFile({
        id: "outside_vid",
        name: "Secret.mp4",
        parents: ["some_other_root"],
        sizeBytes: 50_000_000,
      })
    );

    const deletedPermanently: string[] = [];

    const provider = {
      getItem: vi.fn(async (id: string) => files.get(id) ?? null),
      listChildren: vi.fn(async (folderId: string) => ({
        items: [...files.values()].filter((f) => f.parents.includes(folderId)),
      })),
      createFolder: vi.fn(
        async (name: string, parentId: string, appProperties: Record<string, string> = {}) => {
          const folder = makeDriveFile({
            id: "folder_renditions",
            name,
            mimeType: "application/vnd.google-apps.folder",
            parents: [parentId],
            sizeBytes: 0,
            appProperties,
          });
          files.set(folder.id, folder);
          return folder;
        }
      ),
      createResumableUploadSession: vi.fn(async (req: { name: string; parentId: string; sizeBytes: number; appProperties?: Record<string, string> }) => {
        const rendId = `rend_${req.appProperties?.as_q || "360p"}`;
        files.set(
          rendId,
          makeDriveFile({
            id: rendId,
            name: req.name,
            parents: [req.parentId],
            sizeBytes: req.sizeBytes,
            appProperties: req.appProperties ?? {},
          })
        );
        return { sessionUri: `https://upload.example/session/${rendId}` };
      }),
      streamFile: vi.fn(async () => new Response("RAWVIDEO", { status: 200 })),
      deletePermanently: vi.fn(async (id: string) => {
        deletedPermanently.push(id);
        files.delete(id);
      }),
      getStartPageToken: vi.fn(async () => "tok_1"),
    } as unknown as StorageProvider;

    const app = createApp({
      createProvider: () => provider,
      cache: createMockCache(),
    });

    // Rejects unauthorized internal call
    const unauth = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/internal/transcode/begin", {
        method: "POST",
        headers: { Authorization: "Bearer wrong-secret", "Content-Type": "application/json" },
        body: JSON.stringify({ sourceDriveId: "vid_promo" }),
      }),
      env
    );
    expect(unauth.status).toBe(401);

    // Rejects file outside AirShare root
    const escapeRes = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/internal/transcode/begin", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.TRANSCODE_SECRET}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ sourceDriveId: "outside_vid" }),
      }),
      env
    );
    expect(escapeRes.status).toBe(403);

    // 1. Begin transcode (creates .airshare_renditions folder inside AirShare root)
    const beginRes = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/internal/transcode/begin", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.TRANSCODE_SECRET}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ sourceDriveId: "vid_promo" }),
      }),
      env
    );
    expect(beginRes.status).toBe(200);
    const beginBody = (await beginRes.json()) as { renditionsFolderId: string };
    expect(beginBody.renditionsFolderId).toBe("folder_renditions");
    expect(files.get("folder_renditions")?.name).toBe(RENDITIONS_FOLDER_NAME);

    // 2. Request resumable upload session for 360p rendition
    const upRes = await app.fetch(
      new Request(
        "https://airshare-api.example.workers.dev/api/internal/transcode/upload-session",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${env.TRANSCODE_SECRET}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            sourceDriveId: "vid_promo",
            quality: "360p",
            sizeBytes: 18_000_000,
          }),
        }
      ),
      env
    );
    expect(upRes.status).toBe(200);

    // 3. Complete transcode callback
    const completeRes = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/internal/transcode/complete", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.TRANSCODE_SECRET}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          sourceDriveId: "vid_promo",
          status: "ready",
          sourceWidth: 1920,
          sourceHeight: 1080,
          durationSec: 209.2,
          renditions: [
            {
              quality: "360p",
              renditionDriveId: "rend_360p",
              width: 640,
              height: 360,
              sizeBytes: 18_000_000,
              bitrateKbps: 688,
              durationSec: 209.2,
            },
          ],
        }),
      }),
      env
    );
    expect(completeRes.status).toBe(200);

    // 4. SyncEngine fullResync MUST hide .airshare_renditions and rend_360p from user index
    const rootGuard = new RootGuard(kvStore, d1, provider);
    const syncEngine = new SyncEngine(kvStore, d1, provider, rootGuard);
    const syncRes = await syncEngine.fullResync();
    expect(syncRes.indexed).toBe(1); // Only PROMO.mp4, NOT .airshare_renditions or rend_360p
    expect(await d1.getItemById("folder_renditions")).toBeNull();
    expect(await d1.getItemById("rend_360p")).toBeNull();

    // 5. Authenticated user fetches renditions via GET /api/files/vid_promo/renditions
    const adminHeaders = await authHeadersFor(
      kvStore,
      env,
      "inboxashikulislam@gmail.com",
      "super_admin"
    );
    const listRendRes = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/files/vid_promo/renditions", {
        method: "GET",
        headers: adminHeaders,
      }),
      env
    );
    expect(listRendRes.status).toBe(200);
    const listRendBody = (await listRendRes.json()) as {
      renditions: Array<{ quality: string; driveId: string; sizeBytes: number }>;
      autoTranscodeConfigured: boolean;
    };
    expect(listRendBody.autoTranscodeConfigured).toBe(true);
    expect(listRendBody.renditions).toHaveLength(1);
    expect(listRendBody.renditions[0]).toMatchObject({
      quality: "360p",
      driveId: "rend_360p",
      sizeBytes: 18_000_000,
    });

    // 6. Issuing a stream ticket for rend_360p passes RootGuard (inside .airshare_renditions)
    const rendTicketRes = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/auth/stream-ticket", {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ driveId: "rend_360p" }),
      }),
      env
    );
    expect(rendTicketRes.status).toBe(200);

    // 7. Permanent delete of vid_promo also deletes rend_360p from Google Drive & D1
    const permDelRes = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/trash/vid_promo/permanent", {
        method: "DELETE",
        headers: adminHeaders,
      }),
      env
    );
    expect(permDelRes.status).toBe(200);
    expect(deletedPermanently).toContain("vid_promo");
    expect(deletedPermanently).toContain("rend_360p");
    expect(await d1.listVideoRenditions("vid_promo")).toHaveLength(0);
  });

  it("performs zero KV writes during idle /api/sync/live checks and instantly indexes newly uploaded Drive files and folders with nested children", async () => {
    const kv = createMockKv();
    const kvPutSpy = vi.spyOn(kv, "put");
    const { db } = createMockD1();
    const env = createTestEnv(kv, db);
    const kvStore = new KvStore(env);

    const files = new Map<string, StorageItem>();
    files.set(
      ROOT_ID,
      makeDriveFile({
        id: ROOT_ID,
        name: "AirShare",
        mimeType: "application/vnd.google-apps.folder",
        parents: [],
        sizeBytes: 0,
      })
    );

    let changeToken = "tok_100";
    let pendingChanges: Array<{ fileId: string; removed: boolean; file: StorageItem | null }> = [];

    const provider = {
      getItem: vi.fn(async (id: string) => files.get(id) ?? null),
      listChildren: vi.fn(async (folderId: string) => ({
        items: [...files.values()].filter((f) => f.parents.includes(folderId)),
      })),
      getStartPageToken: vi.fn(async () => changeToken),
      listChanges: vi.fn(async () => {
        const out = pendingChanges;
        pendingChanges = [];
        return { changes: out, newStartPageToken: changeToken };
      }),
    } as unknown as StorageProvider;

    const app = createApp({
      createProvider: () => provider,
      cache: createMockCache(),
    });

    const headers = await authHeadersFor(kvStore, env, "alice@econ.du.ac.bd", "user");

    // Initial folder load initializes sync token
    const initRes = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/folders/root/children", {
        method: "GET",
        headers,
      }),
      env
    );
    expect(initRes.status).toBe(200);
    const initBody = (await initRes.json()) as { items: unknown[]; syncVersion: string };
    expect(initBody.items).toHaveLength(0);
    expect(initBody.syncVersion).toBeTruthy();

    // Idle live sync check must NOT write to KV at all
    kvPutSpy.mockClear();
    const idleRes = await app.fetch(
      new Request(
        `https://airshare-api.example.workers.dev/api/sync/live?since=${encodeURIComponent(initBody.syncVersion)}&force=1`,
        { method: "GET", headers }
      ),
      env
    );
    expect(idleRes.status).toBe(200);
    const idleBody = (await idleRes.json()) as { changed: boolean; version: string };
    expect(idleBody.changed).toBe(false);
    expect(kvPutSpy).not.toHaveBeenCalled();

    // Simulate uploading a new file + moving/creating a folder with a nested file directly in Google Drive
    const driveDoc = makeDriveFile({
      id: "drive_direct_pdf",
      name: "UploadedFromDrive.pdf",
      mimeType: "application/pdf",
      parents: [ROOT_ID],
      sizeBytes: 24_000,
    });
    const driveFolder = makeDriveFile({
      id: "drive_new_folder",
      name: "Lecture Notes",
      mimeType: "application/vnd.google-apps.folder",
      parents: [ROOT_ID],
      sizeBytes: 0,
    });
    const nestedSlide = makeDriveFile({
      id: "nested_slide_1",
      name: "Week1.pptx",
      mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      parents: ["drive_new_folder"],
      sizeBytes: 512_000,
    });
    files.set(driveDoc.id, driveDoc);
    files.set(driveFolder.id, driveFolder);
    files.set(nestedSlide.id, nestedSlide);
    changeToken = "tok_101";
    // Notice Google Drive only emits folder change when a folder is moved in; nestedSlide must still be discovered!
    pendingChanges = [
      { fileId: driveDoc.id, removed: false, file: driveDoc },
      { fileId: driveFolder.id, removed: false, file: driveFolder },
    ];

    const liveRes = await app.fetch(
      new Request(
        `https://airshare-api.example.workers.dev/api/sync/live?since=${encodeURIComponent(idleBody.version)}&force=1`,
        { method: "GET", headers }
      ),
      env
    );
    expect(liveRes.status).toBe(200);
    const liveBody = (await liveRes.json()) as {
      changed: boolean;
      upserted: number;
      version: string;
    };
    expect(liveBody.changed).toBe(true);
    expect(liveBody.upserted).toBe(3); // driveDoc + driveFolder + nestedSlide
    expect(liveBody.version).not.toBe(idleBody.version);

    // Root listing and nested folder listing immediately show the new Drive uploads
    const rootAfter = await app.fetch(
      new Request("https://airshare-api.example.workers.dev/api/folders/root/children", {
        method: "GET",
        headers,
      }),
      env
    );
    const rootAfterBody = (await rootAfter.json()) as { items: Array<{ name: string }> };
    expect(rootAfterBody.items.map((i) => i.name)).toEqual([
      "Lecture Notes",
      "UploadedFromDrive.pdf",
    ]);

    const nestedAfter = await app.fetch(
      new Request(
        "https://airshare-api.example.workers.dev/api/folders/drive_new_folder/children",
        { method: "GET", headers }
      ),
      env
    );
    const nestedAfterBody = (await nestedAfter.json()) as { items: Array<{ name: string }> };
    expect(nestedAfterBody.items.map((i) => i.name)).toEqual(["Week1.pptx"]);
  });
});
