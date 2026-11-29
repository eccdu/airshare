import { describe, expect, it, vi } from "vitest";
import { RootBoundaryError, RootGuard } from "../src/drive/rootGuard";
import { SyncEngine } from "../src/drive/syncEngine";
import { D1Repo } from "../src/repositories/d1Repo";
import { KvStore } from "../src/repositories/kvStore";
import {
  getGoogleExportMime,
  GoogleDriveStorageProvider,
} from "../src/storage-provider/googleDriveProvider";
import type { Env } from "../src/types/env";
import { createMockD1, createMockKv } from "./helpers/mockCloudflare";

const ROOT_ID = "1cTgIVBWMxXsTSf2O_YndeaiL2LKu_E8v";

function createTestEnv(kv: KVNamespace, db: D1Database, driveId?: string): Env {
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
    JWT_SECRET: "test-jwt-secret-1234567890",
    CONFIG_ENCRYPTION_KEY: "test-enc-key-1234567890",
    GOOGLE_LOGIN_CLIENT_ID: "login-client",
    GOOGLE_LOGIN_CLIENT_SECRET: "login-secret",
    DRIVE_CLIENT_ID: "drive-client",
    DRIVE_CLIENT_SECRET: "drive-secret",
    DRIVE_REFRESH_TOKEN: "drive-refresh",
    DRIVE_ID: driveId,
  };
}

describe("GoogleDriveStorageProvider Shared Drive abstraction", () => {
  it("passes supportsAllDrives and corpora=user for personal Drive and corpora=drive + driveId for Shared Drives", async () => {
    const kv = createMockKv();
    const { db } = createMockD1();
    await kv.put("drive:access_token", "mock-drive-token");

    const seenUrls: string[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      seenUrls.push(url);
      return new Response(JSON.stringify({ files: [], nextPageToken: undefined }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    // Personal My Drive mode
    const personalProvider = new GoogleDriveStorageProvider(
      new KvStore(createTestEnv(kv, db)),
      mockFetch as unknown as typeof fetch
    );
    await personalProvider.listChildren(ROOT_ID);
    const personalUrl = new URL(seenUrls[0]!);
    expect(personalUrl.searchParams.get("supportsAllDrives")).toBe("true");
    expect(personalUrl.searchParams.get("includeItemsFromAllDrives")).toBe("true");
    expect(personalUrl.searchParams.get("corpora")).toBe("user");
    expect(personalUrl.searchParams.get("driveId")).toBeNull();

    // Shared Drive mode via configuration update
    const kvShared = createMockKv();
    await kvShared.put("drive:access_token", "mock-drive-token");
    const sharedProvider = new GoogleDriveStorageProvider(
      new KvStore(createTestEnv(kvShared, db, "0AB_SHARED_DRIVE_ID")),
      mockFetch as unknown as typeof fetch
    );
    await sharedProvider.listChildren(ROOT_ID);
    const sharedUrl = new URL(seenUrls[1]!);
    expect(sharedUrl.searchParams.get("supportsAllDrives")).toBe("true");
    expect(sharedUrl.searchParams.get("includeItemsFromAllDrives")).toBe("true");
    expect(sharedUrl.searchParams.get("corpora")).toBe("drive");
    expect(sharedUrl.searchParams.get("driveId")).toBe("0AB_SHARED_DRIVE_ID");
  });

  it("maps native Google Docs/Sheets/Slides to export formats", () => {
    expect(getGoogleExportMime("application/vnd.google-apps.document", "pdf")).toEqual({
      mimeType: "application/pdf",
      extension: "pdf",
    });
    expect(getGoogleExportMime("application/vnd.google-apps.spreadsheet", "office")).toEqual({
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      extension: "xlsx",
    });
    expect(getGoogleExportMime("application/pdf")).toBeNull();
  });

  it("creates resumable upload session with forwarded Origin, supportsAllDrives, and appProperties.as_up", async () => {
    const kv = createMockKv();
    const { db } = createMockD1();
    await kv.put("drive:access_token", "mock-drive-token");

    let capturedRequest: { url: string; headers: Headers; body: string } | null = null;
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedRequest = {
        url: input.toString(),
        headers: new Headers(init?.headers),
        body: String(init?.body ?? ""),
      };
      return new Response(null, {
        status: 200,
        headers: {
          Location: "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=abc123",
        },
      });
    });

    const provider = new GoogleDriveStorageProvider(
      new KvStore(createTestEnv(kv, db)),
      mockFetch as unknown as typeof fetch
    );
    const { sessionUri } = await provider.createResumableUploadSession({
      mode: "create",
      name: "lecture.pdf",
      mimeType: "application/pdf",
      parentId: ROOT_ID,
      sizeBytes: 5_242_880,
      origin: "https://eccdu.github.io",
      appProperties: { as_up: "alice@econ.du.ac.bd" },
    });

    expect(sessionUri).toContain("upload_id=abc123");
    expect(capturedRequest!.url).toContain("supportsAllDrives=true");
    expect(capturedRequest!.headers.get("Origin")).toBe("https://eccdu.github.io");
    expect(JSON.parse(capturedRequest!.body)).toMatchObject({
      name: "lecture.pdf",
      parents: [ROOT_ID],
      appProperties: { as_up: "alice@econ.du.ac.bd" },
    });
  });
});

describe("RootGuard strict AirShare isolation", () => {
  it("allows items descending from AirShare root and rejects external Drive IDs with 403", async () => {
    const kv = createMockKv();
    const { db } = createMockD1();
    await kv.put("drive:access_token", "mock-drive-token");

    const fakeDriveItems: Record<string, Record<string, unknown>> = {
      [ROOT_ID]: {
        id: ROOT_ID,
        name: "AirShare",
        mimeType: "application/vnd.google-apps.folder",
        parents: ["MY_DRIVE_ROOT"],
      },
      sub_1: {
        id: "sub_1",
        name: "Semester 2",
        mimeType: "application/vnd.google-apps.folder",
        parents: [ROOT_ID],
      },
      file_inside: {
        id: "file_inside",
        name: "Slides.pdf",
        mimeType: "application/pdf",
        parents: ["sub_1"],
        size: "2048",
      },
      outside_file: {
        id: "outside_file",
        name: "PrivateTaxes.pdf",
        mimeType: "application/pdf",
        parents: ["OTHER_FOLDER"],
      },
      OTHER_FOLDER: {
        id: "OTHER_FOLDER",
        name: "Personal",
        mimeType: "application/vnd.google-apps.folder",
        parents: ["MY_DRIVE_ROOT"],
      },
      MY_DRIVE_ROOT: {
        id: "MY_DRIVE_ROOT",
        name: "My Drive",
        mimeType: "application/vnd.google-apps.folder",
        parents: [],
      },
    };

    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(input.toString());
      const id = url.pathname.split("/").pop()!;
      const found = fakeDriveItems[id];
      if (!found) return new Response("Not Found", { status: 404 });
      return new Response(JSON.stringify(found), { status: 200 });
    });

    const kvStore = new KvStore(createTestEnv(kv, db));
    const provider = new GoogleDriveStorageProvider(kvStore, mockFetch as unknown as typeof fetch);
    const guard = new RootGuard(kvStore, new D1Repo(db), provider);

    const allowed = await guard.assertInsideRoot("file_inside");
    expect(allowed.item.id).toBe("file_inside");

    await expect(guard.assertInsideRoot("outside_file")).rejects.toThrow(RootBoundaryError);
    await expect(guard.assertInsideRoot("MY_DRIVE_ROOT")).rejects.toThrow(RootBoundaryError);
  });
});

describe("SyncEngine Drive synchronization", () => {
  it("syncs changes inside AirShare root via changes.list and ignores external Drive changes", async () => {
    const kv = createMockKv();
    const { db } = createMockD1();
    await kv.put("drive:access_token", "mock-drive-token");
    await kv.put("drive:sync_token", "token-1");

    const kvStore = new KvStore(createTestEnv(kv, db));
    const d1 = new D1Repo(db);

    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(input.toString());
      if (url.pathname.endsWith("/changes")) {
        return new Response(
          JSON.stringify({
            newStartPageToken: "token-2",
            changes: [
              {
                fileId: "new_inside_doc",
                removed: false,
                file: {
                  id: "new_inside_doc",
                  name: "MacroExam.pdf",
                  mimeType: "application/pdf",
                  parents: [ROOT_ID],
                  size: "5120",
                  createdTime: "2026-11-29T10:00:00Z",
                  modifiedTime: "2026-11-29T10:05:00Z",
                  trashed: false,
                  appProperties: { as_up: "alice@econ.du.ac.bd" },
                },
              },
              {
                fileId: "outside_secret",
                removed: false,
                file: {
                  id: "outside_secret",
                  name: "Outside.txt",
                  mimeType: "text/plain",
                  parents: ["NOT_AIRSHARE"],
                  trashed: false,
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.pathname.endsWith("/NOT_AIRSHARE")) {
        return new Response(
          JSON.stringify({ id: "NOT_AIRSHARE", name: "Private", mimeType: "application/vnd.google-apps.folder", parents: [] }),
          { status: 200 }
        );
      }
      return new Response("Not Found", { status: 404 });
    });

    const provider = new GoogleDriveStorageProvider(kvStore, mockFetch as unknown as typeof fetch);
    const guard = new RootGuard(kvStore, d1, provider);
    const sync = new SyncEngine(kvStore, d1, provider, guard);

    const summary = await sync.deltaSync();
    expect(summary.upserted).toBe(1);
    expect(await kvStore.getSyncToken()).toBe("token-2");
    expect((await d1.getItemById("new_inside_doc"))?.name).toBe("MacroExam.pdf");
    expect(await d1.getItemById("outside_secret")).toBeNull();
  });
});
