import type { UploadSessionResponse } from "../types/api";

export interface PersistedUploadState {
  fingerprint: string;
  sessionUri: string;
  mode: "create" | "overwrite";
  resolvedName: string;
  parentId: string;
  chunkSizeBytes: number;
  uploadedBytes: number;
  updatedAt: number;
}

export interface UploadPersistenceAdapter {
  get: (key: string) => Promise<PersistedUploadState | null>;
  set: (key: string, value: PersistedUploadState) => Promise<void>;
  remove: (key: string) => Promise<void>;
}

const DB_NAME = "airshare_uploads";
const STORE_NAME = "sessions";

function openUploadsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE_NAME)) {
        req.result.createObjectStore(STORE_NAME, { keyPath: "fingerprint" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const indexedDbUploadStorage: UploadPersistenceAdapter = {
  async get(key) {
    if (typeof indexedDB === "undefined") return null;
    try {
      const db = await openUploadsDb();
      return await new Promise((resolve) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve((req.result as PersistedUploadState) || null);
        req.onerror = () => resolve(null);
      });
    } catch {
      return null;
    }
  },
  async set(_key, value) {
    if (typeof indexedDB === "undefined") return;
    try {
      const db = await openUploadsDb();
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).put(value);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {
      // ignore storage quota errors
    }
  },
  async remove(key) {
    if (typeof indexedDB === "undefined") return;
    try {
      const db = await openUploadsDb();
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch {
      // ignore
    }
  },
};

export function computeChunkRange(
  offset: number,
  chunkSizeBytes: number,
  totalBytes: number
): { start: number; end: number; contentRange: string } {
  const alignedChunk = Math.max(262_144, Math.floor(chunkSizeBytes / 262_144) * 262_144);
  const start = offset;
  const end = Math.min(totalBytes - 1, start + alignedChunk - 1);
  return {
    start,
    end,
    contentRange: `bytes ${start}-${end}/${totalBytes}`,
  };
}

function parseDriveRangeOffset(rangeHeader: string | null): number {
  if (!rangeHeader) return 0;
  const match = rangeHeader.match(/bytes=0-(\d+)/);
  return match ? Number(match[1]) + 1 : 0;
}

export interface ResumableUploadResult {
  driveId: string;
  mode: "create" | "overwrite";
}

export async function uploadFileResumable(params: {
  file: File;
  parentId: string;
  requestSession: () => Promise<UploadSessionResponse>;
  fetchFn?: typeof fetch;
  storage?: UploadPersistenceAdapter;
  signal?: AbortSignal;
  onProgress?: (uploadedBytes: number, totalBytes: number) => void;
}): Promise<ResumableUploadResult> {
  const fetchFn = params.fetchFn ?? fetch.bind(globalThis);
  const storage = params.storage ?? indexedDbUploadStorage;
  const fingerprint = `${params.file.name}:${params.file.size}:${params.file.lastModified}:${params.parentId}`;

  let state = await storage.get(fingerprint);
  let offset = 0;

  if (state) {
    try {
      const probeRes = await fetchFn(state.sessionUri, {
        method: "PUT",
        headers: { "Content-Range": `bytes */${params.file.size}` },
        signal: params.signal,
      });
      if (probeRes.status === 200 || probeRes.status === 201) {
        const done = (await probeRes.json()) as { id: string };
        await storage.remove(fingerprint);
        params.onProgress?.(params.file.size, params.file.size);
        return { driveId: done.id, mode: state.mode };
      }
      if (probeRes.status === 308) {
        offset = parseDriveRangeOffset(probeRes.headers.get("Range"));
      } else {
        state = null;
      }
    } catch (err) {
      if ((err as Error).name === "AbortError") throw err;
      state = null;
    }
  }

  if (!state) {
    const created = await params.requestSession();
    state = {
      fingerprint,
      sessionUri: created.sessionUri,
      mode: created.mode,
      resolvedName: created.resolvedName,
      parentId: params.parentId,
      chunkSizeBytes: created.chunkSizeBytes || 8 * 1024 * 1024,
      uploadedBytes: 0,
      updatedAt: Date.now(),
    };
    await storage.set(fingerprint, state);
  }

  // Handle zero-byte files cleanly in one PUT
  if (params.file.size === 0) {
    const emptyRes = await fetchFn(state.sessionUri, {
      method: "PUT",
      headers: {
        "Content-Type": params.file.type || "application/octet-stream",
      },
      body: new Blob([]),
      signal: params.signal,
    });
    if (!emptyRes.ok) {
      throw new Error(`Empty file upload failed (${emptyRes.status})`);
    }
    const created = (await emptyRes.json()) as { id: string };
    await storage.remove(fingerprint);
    params.onProgress?.(0, 0);
    return { driveId: created.id, mode: state.mode };
  }

  params.onProgress?.(offset, params.file.size);

  while (offset < params.file.size) {
    if (params.signal?.aborted) {
      throw new DOMException("Upload paused", "AbortError");
    }

    const { start, end, contentRange } = computeChunkRange(
      offset,
      state.chunkSizeBytes,
      params.file.size
    );
    const chunk = params.file.slice(start, end + 1);

    let chunkSuccess = false;
    let attempts = 0;
    while (!chunkSuccess) {
      try {
        const res = await fetchFn(state.sessionUri, {
          method: "PUT",
          headers: {
            "Content-Type": params.file.type || "application/octet-stream",
            "Content-Range": contentRange,
          },
          body: chunk,
          signal: params.signal,
        });

        if (res.status === 200 || res.status === 201) {
          const done = (await res.json()) as { id: string };
          await storage.remove(fingerprint);
          params.onProgress?.(params.file.size, params.file.size);
          return { driveId: done.id, mode: state.mode };
        }

        if (res.status === 308) {
          const confirmed = parseDriveRangeOffset(res.headers.get("Range"));
          offset = confirmed > offset ? confirmed : end + 1;
          state.uploadedBytes = offset;
          state.updatedAt = Date.now();
          await storage.set(fingerprint, state);
          params.onProgress?.(offset, params.file.size);
          chunkSuccess = true;
          continue;
        }

        if (res.status === 404 || res.status === 410) {
          await storage.remove(fingerprint);
          throw new Error("Resumable upload session expired; retry upload.");
        }

        if (res.status >= 500 || res.status === 429) {
          throw new Error(`Transient upload error (${res.status})`);
        }

        throw new Error(`Upload rejected by Google Drive (${res.status})`);
      } catch (err) {
        if ((err as Error).name === "AbortError") throw err;
        attempts++;
        if (attempts >= 4 || (err instanceof Error && err.message.includes("expired"))) {
          throw err;
        }
        await new Promise((r) => setTimeout(r, 800 * Math.pow(2, attempts - 1)));
      }
    }
  }

  throw new Error("Upload ended without Drive file confirmation");
}
