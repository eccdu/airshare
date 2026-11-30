import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ApiError } from "../api/client";
import {
  indexedDbUploadStorage,
  uploadFileResumable,
} from "../api/resumableUploader";
import type { DroppedFileEntry } from "../hooks/useExternalDrop";
import type { DriveItem } from "../types/api";
import { useAuth } from "./AuthContext";
import { useToast } from "./ToastContext";

export type TransferDirection = "upload" | "download";

export interface UploadTask {
  id: string;
  direction: TransferDirection;
  fileName: string;
  file?: File;
  driveId?: string;
  exportMode?: "pdf" | "office";
  relativePath: string;
  targetParentId: string;
  uploadedBytes: number;
  totalBytes: number;
  speedBytesPerSec: number;
  avgSpeedBytesPerSec?: number;
  etaSeconds: number | null;
  lastProgressAt: number;
  status: "queued" | "uploading" | "downloading" | "paused" | "completed" | "error";
  errorMessage?: string;
}

export type TransferTask = UploadTask;

export interface DownloadRequest {
  driveId: string;
  name: string;
  sizeBytes?: number;
  exportMode?: "pdf" | "office";
}

export interface ConflictPromptState {
  fileName: string;
  existingFile: DriveItem;
  canOverwrite: boolean;
  resolve: (choice: { policy: "overwrite" | "keep_both" | "skip"; applyAll: boolean }) => void;
}

export interface CumulativeEtaSummary {
  activeCount: number;
  remainingBytes: number;
  effectiveSpeedBytesPerSec: number;
  etaSeconds: number | null;
}

export function computeCumulativeEtaSeconds(params: {
  tasks: UploadTask[];
  direction: TransferDirection;
  batchSpeedBytesPerSec: number;
  perFileOverheadSec: number;
}): CumulativeEtaSummary {
  const active = params.tasks.filter(
    (t) =>
      t.direction === params.direction &&
      (t.status === "queued" || t.status === "uploading" || t.status === "downloading")
  );
  if (active.length === 0) {
    return {
      activeCount: 0,
      remainingBytes: 0,
      effectiveSpeedBytesPerSec: 0,
      etaSeconds: null,
    };
  }

  let remainingBytes = 0;
  let liveSpeed = 0;
  let queuedCount = 0;

  for (const t of active) {
    remainingBytes += Math.max(0, t.totalBytes - t.uploadedBytes);
    if (t.status === "queued") {
      queuedCount++;
    } else if (t.speedBytesPerSec > 0) {
      liveSpeed += t.speedBytesPerSec;
    }
  }

  // Blend instantaneous speed with persistent batch throughput so the cumulative ETA
  // never flickers to blank between consecutive files in a multi-file batch.
  const batchSpeed = params.batchSpeedBytesPerSec;
  const effectiveSpeedBytesPerSec =
    liveSpeed > 0
      ? batchSpeed > 0
        ? liveSpeed * 0.6 + batchSpeed * 0.4
        : liveSpeed
      : batchSpeed;

  if (effectiveSpeedBytesPerSec <= 32) {
    return {
      activeCount: active.length,
      remainingBytes,
      effectiveSpeedBytesPerSec: liveSpeed,
      etaSeconds: null,
    };
  }

  const transferSec = remainingBytes / effectiveSpeedBytesPerSec;
  const overheadSec = queuedCount * Math.max(0, params.perFileOverheadSec);
  return {
    activeCount: active.length,
    remainingBytes,
    effectiveSpeedBytesPerSec,
    etaSeconds: transferSec + overheadSec,
  };
}

interface TransferContextValue {
  tasks: UploadTask[];
  conflictPrompt: ConflictPromptState | null;
  uploadEtaSeconds: number | null;
  downloadEtaSeconds: number | null;
  uploadRemainingBytes: number;
  downloadRemainingBytes: number;
  enqueueUploads: (entries: DroppedFileEntry[], rootTargetParentId: string, onAllDone?: () => void) => void;
  enqueueDownloads: (items: DownloadRequest[]) => Promise<void>;
  startDownload: (item: DownloadRequest) => Promise<void>;
  pauseTask: (id: string) => void;
  resumeTask: (id: string) => void;
  retryTask: (id: string) => void;
  cancelTask: (id: string) => void;
  clearCompleted: () => void;
}

const TransferContext = createContext<TransferContextValue | null>(null);

class SkipUploadError extends Error {
  constructor() {
    super("Skipped duplicate upload");
    this.name = "SkipUploadError";
  }
}

const MAX_IN_MEMORY_DOWNLOAD_BYTES = 700 * 1024 * 1024; // 700 MiB safe in-browser Blob ceiling
const DEFAULT_UPLOAD_OVERHEAD_SEC = 0.35;
const DEFAULT_DOWNLOAD_OVERHEAD_SEC = 0.2;

function createSpeedTracker(initialBytes = 0) {
  let startedAt = Date.now();
  let startBytes = initialBytes;
  let lastSampleAt = startedAt;
  let lastSampleBytes = initialBytes;
  let smoothedSpeed = 0;

  return {
    reset(bytes = 0) {
      startedAt = Date.now();
      startBytes = bytes;
      lastSampleAt = startedAt;
      lastSampleBytes = bytes;
      smoothedSpeed = 0;
    },
    sample(currentBytes: number, totalBytes: number): {
      speedBytesPerSec: number;
      etaSeconds: number | null;
      shouldEmit: boolean;
    } {
      const now = Date.now();
      const dtMs = now - lastSampleAt;
      if (currentBytes < startBytes) {
        startBytes = currentBytes;
      }
      if (dtMs >= 140) {
        const deltaBytes = Math.max(0, currentBytes - lastSampleBytes);
        const instantSpeed = (deltaBytes * 1000) / dtMs;
        smoothedSpeed =
          smoothedSpeed === 0
            ? instantSpeed
            : smoothedSpeed * 0.65 + instantSpeed * 0.35;
        lastSampleAt = now;
        lastSampleBytes = currentBytes;
        const remaining = Math.max(0, totalBytes - currentBytes);
        const etaSeconds =
          smoothedSpeed > 64 && totalBytes > 0 ? remaining / smoothedSpeed : null;
        return { speedBytesPerSec: smoothedSpeed, etaSeconds, shouldEmit: true };
      }

      const elapsedMs = Math.max(1, now - startedAt);
      const fallbackSpeed =
        smoothedSpeed > 0
          ? smoothedSpeed
          : Math.max(0, currentBytes - startBytes) / (elapsedMs / 1000);
      const remaining = Math.max(0, totalBytes - currentBytes);
      const etaSeconds =
        fallbackSpeed > 64 && totalBytes > 0 ? remaining / fallbackSpeed : null;
      return { speedBytesPerSec: fallbackSpeed, etaSeconds, shouldEmit: false };
    },
    average(finalBytes: number): number {
      const elapsedSec = Math.max(0.05, (Date.now() - startedAt) / 1000);
      return Math.max(0, finalBytes - startBytes) / elapsedSec;
    },
  };
}

function triggerBrowserBlobDownload(blobUrl: string, filename: string) {
  const link = document.createElement("a");
  link.href = blobUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

export function TransferProvider({ children }: { children: React.ReactNode }) {
  const { api } = useAuth();
  const { pushToast } = useToast();
  const [tasks, setTasks] = useState<UploadTask[]>([]);
  const [conflictPrompt, setConflictPrompt] = useState<ConflictPromptState | null>(null);

  // Persistent batch-level throughput & per-file overhead so cumulative ETA stays rock-steady
  // across all files in a multi-file upload/download batch (e.g., 145 dragged files).
  const [uploadBatchSpeed, setUploadBatchSpeed] = useState(0);
  const [downloadBatchSpeed, setDownloadBatchSpeed] = useState(0);
  const [uploadOverheadSec, setUploadOverheadSec] = useState(DEFAULT_UPLOAD_OVERHEAD_SEC);
  const [downloadOverheadSec, setDownloadOverheadSec] = useState(DEFAULT_DOWNLOAD_OVERHEAD_SEC);

  const controllersRef = useRef<Map<string, AbortController>>(new Map());
  const cancelledIdsRef = useRef<Set<string>>(new Set());
  const folderCacheRef = useRef<Map<string, string>>(new Map());
  const policyOverrideRef = useRef<"overwrite" | "keep_both" | "skip" | null>(null);

  const updateTask = useCallback((id: string, patch: Partial<UploadTask>) => {
    setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  }, []);

  const hasActiveUpload = tasks.some(
    (t) => t.direction === "upload" && (t.status === "queued" || t.status === "uploading")
  );
  const hasActiveDownload = tasks.some(
    (t) => t.direction === "download" && (t.status === "queued" || t.status === "downloading")
  );

  // Reset persistent batch estimators cleanly once a direction's queue empties
  useEffect(() => {
    if (!hasActiveUpload) {
      setUploadBatchSpeed(0);
      setUploadOverheadSec(DEFAULT_UPLOAD_OVERHEAD_SEC);
    }
  }, [hasActiveUpload]);

  useEffect(() => {
    if (!hasActiveDownload) {
      setDownloadBatchSpeed(0);
      setDownloadOverheadSec(DEFAULT_DOWNLOAD_OVERHEAD_SEC);
    }
  }, [hasActiveDownload]);

  // Decay stale speed readings cleanly to 0 B/s if an active transfer stalls
  const hasActiveTransfer = tasks.some(
    (t) => t.status === "uploading" || t.status === "downloading"
  );
  useEffect(() => {
    if (!hasActiveTransfer) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setTasks((prev) =>
        prev.map((t) => {
          if (
            (t.status === "uploading" || t.status === "downloading") &&
            t.speedBytesPerSec > 0 &&
            now - t.lastProgressAt > 2500
          ) {
            return { ...t, speedBytesPerSec: 0, etaSeconds: null };
          }
          return t;
        })
      );
    }, 1000);
    return () => window.clearInterval(timer);
  }, [hasActiveTransfer]);

  const askConflict = useCallback(
    (
      fileName: string,
      existingFile: DriveItem,
      canOverwrite: boolean
    ): Promise<{ policy: "overwrite" | "keep_both" | "skip"; applyAll: boolean }> => {
      return new Promise((resolve) => {
        setConflictPrompt({
          fileName,
          existingFile,
          canOverwrite,
          resolve: (choice) => {
            setConflictPrompt(null);
            resolve(choice);
          },
        });
      });
    },
    []
  );

  const ensureFolderHierarchy = useCallback(
    async (baseParentId: string, dirSegments: string[]): Promise<string> => {
      let currentParent = baseParentId;
      for (const segment of dirSegments) {
        if (!segment) continue;
        const cacheKey = `${currentParent}/${segment}`;
        const cached = folderCacheRef.current.get(cacheKey);
        if (cached) {
          currentParent = cached;
          continue;
        }

        const children = await api.listFolderChildren(currentParent, { limit: 250 });
        const existing = children.items.find(
          (i) => i.isFolder && i.name === segment
        );
        if (existing) {
          folderCacheRef.current.set(cacheKey, existing.driveId);
          currentParent = existing.driveId;
        } else {
          const created = await api.createFolder(segment, currentParent);
          folderCacheRef.current.set(cacheKey, created.driveId);
          currentParent = created.driveId;
        }
      }
      return currentParent;
    },
    [api]
  );

  const runSingleTask = useCallback(
    async (task: UploadTask): Promise<boolean> => {
      if (!task.file || cancelledIdsRef.current.has(task.id)) return false;
      const uploadFile = task.file;
      const controller = new AbortController();
      controllersRef.current.set(task.id, controller);
      const taskWallStart = Date.now();
      const tracker = createSpeedTracker(task.uploadedBytes);
      let hasInitializedBaseline = false;
      let transferStartedAt = 0;

      updateTask(task.id, {
        status: "uploading",
        errorMessage: undefined,
        speedBytesPerSec: 0,
        etaSeconds: null,
        lastProgressAt: Date.now(),
      });

      try {
        const { driveId, mode } = await uploadFileResumable({
          file: uploadFile,
          parentId: task.targetParentId,
          signal: controller.signal,
          onProgress: (uploadedBytes, totalBytes) => {
            if (!hasInitializedBaseline) {
              hasInitializedBaseline = true;
              transferStartedAt = Date.now();
              tracker.reset(uploadedBytes);
              updateTask(task.id, {
                uploadedBytes,
                totalBytes,
                lastProgressAt: Date.now(),
              });
              return;
            }
            const sample = tracker.sample(uploadedBytes, totalBytes);
            if (sample.shouldEmit || uploadedBytes >= totalBytes) {
              if (sample.speedBytesPerSec > 0) {
                setUploadBatchSpeed((prev) =>
                  prev === 0
                    ? sample.speedBytesPerSec
                    : prev * 0.72 + sample.speedBytesPerSec * 0.28
                );
              }
              updateTask(task.id, {
                uploadedBytes,
                totalBytes,
                speedBytesPerSec: sample.speedBytesPerSec,
                etaSeconds: sample.etaSeconds,
                lastProgressAt: Date.now(),
              });
            }
          },
          requestSession: async () => {
            const preferred = policyOverrideRef.current ?? undefined;
            const initialPolicy = preferred === "skip" ? undefined : preferred;
            try {
              return await api.createUploadSession({
                parentId: task.targetParentId,
                name: uploadFile.name,
                mimeType: uploadFile.type || "application/octet-stream",
                sizeBytes: uploadFile.size,
                conflictPolicy: initialPolicy,
              });
            } catch (err) {
              if (err instanceof ApiError && err.status === 409 && err.data?.conflict) {
                if (preferred === "skip") {
                  throw new SkipUploadError();
                }
                const existingFile = err.data.existingFile as DriveItem;
                const canOverwrite = Boolean(err.data.canOverwrite);
                const choice = await askConflict(uploadFile.name, existingFile, canOverwrite);
                if (choice.applyAll) {
                  policyOverrideRef.current = choice.policy;
                }
                if (choice.policy === "skip") {
                  throw new SkipUploadError();
                }
                const resolvedPolicy =
                  choice.policy === "overwrite" && !canOverwrite
                    ? "keep_both"
                    : choice.policy;
                return await api.createUploadSession({
                  parentId: task.targetParentId,
                  name: uploadFile.name,
                  mimeType: uploadFile.type || "application/octet-stream",
                  sizeBytes: uploadFile.size,
                  conflictPolicy: resolvedPolicy,
                });
              }
              throw err;
            }
          },
        });

        const transferDoneAt = Date.now();
        await api.completeUpload({
          driveId,
          parentId: task.targetParentId,
          mode,
        });
        const taskWallEnd = Date.now();

        const avgSpeed = tracker.average(task.totalBytes);
        if (avgSpeed > 0) {
          setUploadBatchSpeed((prev) =>
            prev === 0 ? avgSpeed : prev * 0.65 + avgSpeed * 0.35
          );
        }

        // Measure real session+complete API overhead to calibrate tiny-file multi-upload ETAs
        const setupMs = transferStartedAt > 0 ? Math.max(0, transferStartedAt - taskWallStart) : 0;
        const completeMs = Math.max(0, taskWallEnd - transferDoneAt);
        const observedOverheadSec = Math.min(2.5, Math.max(0.15, (setupMs + completeMs) / 1000));
        setUploadOverheadSec((prev) => prev * 0.7 + observedOverheadSec * 0.3);

        updateTask(task.id, {
          status: "completed",
          uploadedBytes: task.totalBytes,
          speedBytesPerSec: 0,
          avgSpeedBytesPerSec: avgSpeed,
          etaSeconds: null,
        });
        pushToast(`Uploaded ${uploadFile.name}`, "success");
        return true;
      } catch (err) {
        if (err instanceof SkipUploadError) {
          setTasks((prev) => prev.filter((t) => t.id !== task.id));
          return false;
        }
        if ((err as Error).name === "AbortError") {
          if (!cancelledIdsRef.current.has(task.id)) {
            updateTask(task.id, {
              status: "paused",
              speedBytesPerSec: 0,
              etaSeconds: null,
            });
          }
          return false;
        }
        const message = err instanceof Error ? err.message : "Upload failed";
        updateTask(task.id, {
          status: "error",
          errorMessage: message,
          speedBytesPerSec: 0,
          etaSeconds: null,
        });
        pushToast(`Upload failed: ${uploadFile.name}`, "error");
        return false;
      } finally {
        controllersRef.current.delete(task.id);
      }
    },
    [api, askConflict, pushToast, updateTask]
  );

  const runSingleDownload = useCallback(
    async (task: UploadTask): Promise<boolean> => {
      if (!task.driveId || cancelledIdsRef.current.has(task.id)) return false;
      const controller = new AbortController();
      controllersRef.current.set(task.id, controller);
      const taskWallStart = Date.now();
      const tracker = createSpeedTracker(0);

      updateTask(task.id, {
        status: "downloading",
        uploadedBytes: 0,
        errorMessage: undefined,
        speedBytesPerSec: 0,
        etaSeconds: null,
        lastProgressAt: Date.now(),
      });

      try {
        const ticket = await api.createStreamTicket(task.driveId);
        const downloadUrl = api.buildStreamUrl(task.driveId, ticket, {
          download: true,
          export: task.exportMode,
        });

        // For very large files (>700 MiB) hand off directly to native browser download manager
        if (task.totalBytes > MAX_IN_MEMORY_DOWNLOAD_BYTES) {
          triggerBrowserBlobDownload(downloadUrl, task.fileName);
          updateTask(task.id, {
            status: "completed",
            uploadedBytes: task.totalBytes,
            speedBytesPerSec: 0,
            etaSeconds: null,
          });
          pushToast(`Started browser download for ${task.fileName}`, "info");
          return true;
        }

        const res = await fetch(downloadUrl, {
          method: "GET",
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(`Download failed (${res.status})`);
        }

        const streamStartedAt = Date.now();
        const headerLen = Number(res.headers.get("Content-Length") || "0");
        const totalBytes = headerLen > 0 ? headerLen : task.totalBytes;
        const contentType = res.headers.get("Content-Type") || "application/octet-stream";

        if (totalBytes > 0 && totalBytes !== task.totalBytes) {
          updateTask(task.id, { totalBytes });
        }

        let blob: Blob;
        let receivedBytes = 0;

        if (res.body && typeof res.body.getReader === "function") {
          const reader = res.body.getReader();
          const chunks: BlobPart[] = [];
          tracker.reset(0);

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              chunks.push(value);
              receivedBytes += value.byteLength;
              const sample = tracker.sample(receivedBytes, totalBytes || receivedBytes);
              if (sample.shouldEmit) {
                if (sample.speedBytesPerSec > 0) {
                  setDownloadBatchSpeed((prev) =>
                    prev === 0
                      ? sample.speedBytesPerSec
                      : prev * 0.72 + sample.speedBytesPerSec * 0.28
                  );
                }
                updateTask(task.id, {
                  uploadedBytes: receivedBytes,
                  totalBytes: totalBytes || receivedBytes,
                  speedBytesPerSec: sample.speedBytesPerSec,
                  etaSeconds: sample.etaSeconds,
                  lastProgressAt: Date.now(),
                });
              }
            }
          }

          blob = new Blob(chunks, { type: contentType });
        } else {
          blob = await res.blob();
          receivedBytes = blob.size;
        }

        const blobUrl = URL.createObjectURL(blob);
        triggerBrowserBlobDownload(blobUrl, task.fileName);
        window.setTimeout(() => URL.revokeObjectURL(blobUrl), 15_000);

        const finalBytes = Math.max(receivedBytes, totalBytes);
        const avgSpeed = tracker.average(finalBytes);
        if (avgSpeed > 0) {
          setDownloadBatchSpeed((prev) =>
            prev === 0 ? avgSpeed : prev * 0.65 + avgSpeed * 0.35
          );
        }
        const setupSec = Math.min(2.0, Math.max(0.1, (streamStartedAt - taskWallStart) / 1000));
        setDownloadOverheadSec((prev) => prev * 0.7 + setupSec * 0.3);

        updateTask(task.id, {
          status: "completed",
          uploadedBytes: finalBytes,
          totalBytes: finalBytes,
          speedBytesPerSec: 0,
          avgSpeedBytesPerSec: avgSpeed,
          etaSeconds: null,
        });
        pushToast(`Downloaded ${task.fileName}`, "success");
        return true;
      } catch (err) {
        if ((err as Error).name === "AbortError") {
          setTasks((prev) => prev.filter((t) => t.id !== task.id));
          return false;
        }
        const message = err instanceof Error ? err.message : "Download failed";
        updateTask(task.id, {
          status: "error",
          errorMessage: message,
          speedBytesPerSec: 0,
          etaSeconds: null,
        });
        pushToast(`Download failed: ${task.fileName}`, "error");
        return false;
      } finally {
        controllersRef.current.delete(task.id);
      }
    },
    [api, pushToast, updateTask]
  );

  const enqueueUploads = useCallback(
    async (
      entries: DroppedFileEntry[],
      rootTargetParentId: string,
      onAllDone?: () => void
    ) => {
      if (entries.length === 0) return;
      folderCacheRef.current.clear();
      policyOverrideRef.current = null;

      const prepared: UploadTask[] = [];
      const now = Date.now();
      for (const entry of entries) {
        const parts = entry.relativePath.split("/").filter(Boolean);
        const dirs = parts.slice(0, -1);
        let parentId = rootTargetParentId;
        if (dirs.length > 0) {
          parentId = await ensureFolderHierarchy(rootTargetParentId, dirs);
        }

        prepared.push({
          id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
          direction: "upload",
          fileName: entry.file.name,
          file: entry.file,
          relativePath: entry.relativePath,
          targetParentId: parentId,
          uploadedBytes: 0,
          totalBytes: entry.file.size,
          speedBytesPerSec: 0,
          etaSeconds: null,
          lastProgressAt: now,
          status: "queued",
        });
      }

      setTasks((prev) => [...prev, ...prepared]);

      let anySucceeded = false;
      for (const task of prepared) {
        if (cancelledIdsRef.current.has(task.id)) continue;
        const ok = await runSingleTask(task);
        if (ok) anySucceeded = true;
      }
      if (anySucceeded) onAllDone?.();
    },
    [ensureFolderHierarchy, runSingleTask]
  );

  const enqueueDownloads = useCallback(
    async (items: DownloadRequest[]) => {
      if (items.length === 0) return;
      const now = Date.now();
      const prepared: UploadTask[] = items.map((item) => ({
        id: `dl-${now}-${Math.random().toString(36).slice(2, 8)}`,
        direction: "download",
        fileName: item.name,
        driveId: item.driveId,
        exportMode: item.exportMode,
        relativePath: item.name,
        targetParentId: "",
        uploadedBytes: 0,
        totalBytes: item.sizeBytes ?? 0,
        speedBytesPerSec: 0,
        etaSeconds: null,
        lastProgressAt: now,
        status: "queued",
      }));

      setTasks((prev) => [...prev, ...prepared]);

      for (let i = 0; i < prepared.length; i++) {
        const task = prepared[i]!;
        if (cancelledIdsRef.current.has(task.id)) continue;
        await runSingleDownload(task);
        // Slight spacing between consecutive file saves prevents browser multi-download throttling
        if (i < prepared.length - 1) {
          await new Promise((r) => setTimeout(r, 150));
        }
      }
    },
    [runSingleDownload]
  );

  const startDownload = useCallback(
    async (item: DownloadRequest) => {
      await enqueueDownloads([item]);
    },
    [enqueueDownloads]
  );

  const pauseTask = useCallback((id: string) => {
    controllersRef.current.get(id)?.abort();
  }, []);

  const resumeTask = useCallback(
    (id: string) => {
      cancelledIdsRef.current.delete(id);
      const found = tasks.find((t) => t.id === id);
      if (!found) return;
      if (found.direction === "download") {
        void runSingleDownload(found);
      } else {
        void runSingleTask(found);
      }
    },
    [runSingleDownload, runSingleTask, tasks]
  );

  const retryTask = resumeTask;

  const cancelTask = useCallback((id: string) => {
    cancelledIdsRef.current.add(id);
    controllersRef.current.get(id)?.abort();
    setTasks((prev) => {
      const target = prev.find((t) => t.id === id);
      if (target && target.direction === "upload" && target.file) {
        const fingerprint = `${target.file.name}:${target.file.size}:${target.file.lastModified}:${target.targetParentId}`;
        void indexedDbUploadStorage.remove(fingerprint);
      }
      return prev.filter((t) => t.id !== id);
    });
  }, []);

  const clearCompleted = useCallback(() => {
    setTasks((prev) => prev.filter((t) => t.status !== "completed"));
  }, []);

  const uploadSummary = useMemo(
    () =>
      computeCumulativeEtaSeconds({
        tasks,
        direction: "upload",
        batchSpeedBytesPerSec: uploadBatchSpeed,
        perFileOverheadSec: uploadOverheadSec,
      }),
    [tasks, uploadBatchSpeed, uploadOverheadSec]
  );

  const downloadSummary = useMemo(
    () =>
      computeCumulativeEtaSeconds({
        tasks,
        direction: "download",
        batchSpeedBytesPerSec: downloadBatchSpeed,
        perFileOverheadSec: downloadOverheadSec,
      }),
    [tasks, downloadBatchSpeed, downloadOverheadSec]
  );

  return (
    <TransferContext.Provider
      value={{
        tasks,
        conflictPrompt,
        uploadEtaSeconds: uploadSummary.etaSeconds,
        downloadEtaSeconds: downloadSummary.etaSeconds,
        uploadRemainingBytes: uploadSummary.remainingBytes,
        downloadRemainingBytes: downloadSummary.remainingBytes,
        enqueueUploads,
        enqueueDownloads,
        startDownload,
        pauseTask,
        resumeTask,
        retryTask,
        cancelTask,
        clearCompleted,
      }}
    >
      {children}
    </TransferContext.Provider>
  );
}

export function useTransfer() {
  const ctx = useContext(TransferContext);
  if (!ctx) throw new Error("useTransfer must be used inside TransferProvider");
  return ctx;
}
