import { describe, expect, it, vi } from "vitest";
import { ApiClient } from "../src/api/client";
import {
  computeChunkRange,
  uploadFileResumable,
  type PersistedUploadState,
} from "../src/api/resumableUploader";

describe("ApiClient auth refresh & CSRF fallback", () => {
  it("automatically refreshes expired JWT on 401 and retries original request", async () => {
    const tokens = {
      accessToken: "expired-jwt",
      refreshToken: "sid1.secret1",
      csrfToken: "csrf-123",
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input.toString();
      const headers = new Headers(init?.headers);

      if (url.endsWith("/api/folders/root/children")) {
        if (headers.get("Authorization") === "Bearer expired-jwt") {
          return new Response(JSON.stringify({ error: "Expired" }), { status: 401 });
        }
        return new Response(
          JSON.stringify({
            folderId: "root",
            rootFolderId: "root",
            breadcrumbs: [{ id: "root", name: "AirShare" }],
            items: [],
            total: 0,
            limit: 100,
            offset: 0,
          }),
          { status: 200 }
        );
      }

      if (url.endsWith("/api/auth/refresh")) {
        expect(headers.get("X-CSRF-Token")).toBe("csrf-123");
        return new Response(
          JSON.stringify({
            accessToken: "fresh-jwt",
            refreshToken: "sid1.secret2",
            csrfToken: "csrf-456",
            user: { email: "alice@econ.du.ac.bd", name: "Alice", avatarUrl: "", role: "user" },
          }),
          { status: 200 }
        );
      }

      return new Response("Not Found", { status: 404 });
    });

    const client = new ApiClient({
      baseUrl: "https://airshare-api.example.workers.dev",
      fetchFn: fetchMock as unknown as typeof fetch,
      getAuth: () => tokens,
      setAuth: (next) => {
        Object.assign(tokens, next);
      },
      clearAuth: () => {},
    });

    const data = await client.listFolderChildren("root");
    expect(data.breadcrumbs[0]?.name).toBe("AirShare");
    expect(tokens.accessToken).toBe("fresh-jwt");
    expect(tokens.refreshToken).toBe("sid1.secret2");
  });
});

describe("Resumable direct-to-Drive uploader", () => {
  it("computes Google Drive Content-Range headers aligned to 256 KiB chunks", () => {
    expect(computeChunkRange(0, 262144, 600000)).toEqual({
      start: 0,
      end: 262143,
      contentRange: "bytes 0-262143/600000",
    });
    expect(computeChunkRange(524288, 262144, 600000)).toEqual({
      start: 524288,
      end: 599999,
      contentRange: "bytes 524288-599999/600000",
    });
  });

  it("resumes interrupted upload from stored offset via Google Drive 308 status check", async () => {
    const fileBytes = new Uint8Array(600_000).fill(65);
    const file = new File([fileBytes], "dataset.csv", { type: "text/csv" });
    const storeMap = new Map<string, PersistedUploadState>();
    const fingerprint = `${file.name}:${file.size}:${file.lastModified}:parent1`;

    storeMap.set(fingerprint, {
      fingerprint,
      sessionUri: "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&id=u1",
      mode: "create",
      resolvedName: "dataset.csv",
      parentId: "parent1",
      chunkSizeBytes: 262_144,
      uploadedBytes: 262_144,
      updatedAt: Date.now(),
    });

    const uploadedRanges: string[] = [];
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const range = headers.get("Content-Range") || "";
      uploadedRanges.push(range);

      // First probe: Drive confirms bytes 0-262143 already received
      if (range === "bytes */600000") {
        return new Response(null, {
          status: 308,
          headers: { Range: "bytes=0-262143" },
        });
      }
      if (range.startsWith("bytes 262144-524287")) {
        return new Response(null, { status: 308, headers: { Range: "bytes=0-524287" } });
      }
      return new Response(JSON.stringify({ id: "drive_new_123" }), { status: 200 });
    });

    const progressUpdates: number[] = [];
    const result = await uploadFileResumable({
      file,
      parentId: "parent1",
      requestSession: async () => {
        throw new Error("Should resume existing session instead of creating a new one");
      },
      fetchFn: fetchMock as unknown as typeof fetch,
      storage: {
        get: async (k) => storeMap.get(k) ?? null,
        set: async (k, v) => {
          storeMap.set(k, v);
        },
        remove: async (k) => {
          storeMap.delete(k);
        },
      },
      onProgress: (uploaded) => progressUpdates.push(uploaded),
    });

    expect(result).toEqual({ driveId: "drive_new_123", mode: "create" });
    expect(uploadedRanges).toEqual([
      "bytes */600000",
      "bytes 262144-524287/600000",
      "bytes 524288-599999/600000",
    ]);
    expect(storeMap.has(fingerprint)).toBe(false);
    expect(progressUpdates[progressUpdates.length - 1]).toBe(600_000);
  });

  it("preserves persisted overwrite mode when resuming an interrupted upload", async () => {
    const file = new File([new Uint8Array(100).fill(66)], "existing.pdf", {
      type: "application/pdf",
    });
    const storeMap = new Map<string, PersistedUploadState>();
    const fingerprint = `${file.name}:${file.size}:${file.lastModified}:parent1`;

    storeMap.set(fingerprint, {
      fingerprint,
      sessionUri: "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&id=u2",
      mode: "overwrite",
      resolvedName: "existing.pdf",
      parentId: "parent1",
      chunkSizeBytes: 262_144,
      uploadedBytes: 0,
      updatedAt: Date.now(),
    });

    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const range = new Headers(init?.headers).get("Content-Range") || "";
      if (range === "bytes */100") {
        return new Response(null, { status: 308 });
      }
      return new Response(JSON.stringify({ id: "drive_existing_99" }), { status: 200 });
    });

    const result = await uploadFileResumable({
      file,
      parentId: "parent1",
      requestSession: async () => {
        throw new Error("Should not create a new session");
      },
      fetchFn: fetchMock as unknown as typeof fetch,
      storage: {
        get: async (k) => storeMap.get(k) ?? null,
        set: async (k, v) => {
          storeMap.set(k, v);
        },
        remove: async (k) => {
          storeMap.delete(k);
        },
      },
    });

    expect(result).toEqual({ driveId: "drive_existing_99", mode: "overwrite" });
  });
});
