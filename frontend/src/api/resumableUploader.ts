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

interface ChunkPutResult {
  status: number;
  rangeHeader: string | null;
  responseText: string;
}

function sendChunkWithXhr(params: {
  url: string;
  contentType: string;
  contentRange: string;
  body: Blob;
  signal?: AbortSignal;
  onChunkProgress?: (loadedBytes: number) => void;
}): Promise<ChunkPutResult> {
  return new Promise((resolve, reject) => {
    if (params.signal?.aborted) {
      reject(new DOMException("Upload paused", "AbortError"));
      return;
    }

    const xhr = new XMLHttpRequest();
    xhr.open("PUT", params.url, true);
    xhr.setRequestHeader("Content-Type", params.contentType);
    xhr.setRequestHeader("Content-Range", params.contentRange);

    const onAbort = () => {
      xhr.abort();
      reject(new DOMException("Upload paused", "AbortError"));
    };
    params.signal?.addEventListener("abort", onAbort, { once: true });

    const cleanup = () => {
      params.signal?.removeEventListener("abort", onAbort);
    };

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable) {
        params.onChunkProgress?.(evt.loaded);
      }
    };

    xhr.onload = () => {
      cleanup();
      resolve({
        status: xhr.status,
        rangeHeader: xhr.getResponseHeader("Range"),
        responseText: xhr.responseText || "",
      });
    };

    xhr.onerror = () => {
      cleanup();
      reject(new Error("Network error while uploading chunk"));
    };

    xhr.onabort = () => {
      cleanup();
      reject(new DOMException("Upload paused", "AbortError"));
    };

    xhr.send(params.body);
  });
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
    const isJsdom =
      typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent || "");
    const useXhrProgress =
      !params.fetchFn && !isJsdom && typeof XMLHttpRequest !== "undefined";
    while (!chunkSuccess) {
      try {
        let status: number;
        let rangeHeader: string | null;
        let bodyText = "";

        if (useXhrProgress) {
          const xhrRes = await sendChunkWithXhr({
            url: state.sessionUri,
            contentType: params.file.type || "application/octet-stream",
            contentRange,
            body: chunk,
            signal: params.signal,
            onChunkProgress: (loadedInChunk) => {
              const currentUploaded = Math.min(params.file.size, start + loadedInChunk);
              params.onProgress?.(currentUploaded, params.file.size);
            },
          });
          status = xhrRes.status;
          rangeHeader = xhrRes.rangeHeader;
          bodyText = xhrRes.responseText;
        } else {
          const res = await fetchFn(state.sessionUri, {
            method: "PUT",
            headers: {
              "Content-Type": params.file.type || "application/octet-stream",
              "Content-Range": contentRange,
            },
            body: chunk,
            signal: params.signal,
          });
          status = res.status;
          rangeHeader = res.headers.get("Range");
          if (status === 200 || status === 201) {
            bodyText = await res.text();
          }
        }

        if (status === 200 || status === 201) {
          const done = JSON.parse(bodyText || "{}") as { id: string };
          await storage.remove(fingerprint);
          params.onProgress?.(params.file.size, params.file.size);
          return { driveId: done.id, mode: state.mode };
        }

        if (status === 308) {
          const confirmed = parseDriveRangeOffset(rangeHeader);
          offset = confirmed > offset ? confirmed : end + 1;
          state.uploadedBytes = offset;
          state.updatedAt = Date.now();
          await storage.set(fingerprint, state);
          params.onProgress?.(offset, params.file.size);
          chunkSuccess = true;
          continue;
        }

        if (status === 404 || status === 410) {
          await storage.remove(fingerprint);
          throw new Error("Resumable upload session expired; retry upload.");
        }

        if (status >= 500 || status === 429) {
          throw new Error(`Transient upload error (${status})`);
        }

        throw new Error(`Upload rejected by Google Drive (${status})`);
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
