import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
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

interface TransferContextValue {
  tasks: UploadTask[];
  conflictPrompt: ConflictPromptState | null;
  enqueueUploads: (entries: DroppedFileEntry[], rootTargetParentId: string, onAllDone?: () => void) => void;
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

  const controllersRef = useRef<Map<string, AbortController>>(new Map());
  const folderCacheRef = useRef<Map<string, string>>(new Map());
  const policyOverrideRef = useRef<"overwrite" | "keep_both" | "skip" | null>(null);

  const updateTask = useCallback((id: string, patch: Partial<UploadTask>) => {
    setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  }, []);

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
      if (!task.file) return false;
      const uploadFile = task.file;
      const controller = new AbortController();
      controllersRef.current.set(task.id, controller);
      const tracker = createSpeedTracker(task.uploadedBytes);
      let hasInitializedBaseline = false;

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

        await api.completeUpload({
          driveId,
          parentId: task.targetParentId,
          mode,
        });

        const avgSpeed = tracker.average(task.totalBytes);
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
          updateTask(task.id, {
            status: "paused",
            speedBytesPerSec: 0,
            etaSeconds: null,
          });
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
      if (!task.driveId) return false;
      const controller = new AbortController();
      controllersRef.current.set(task.id, controller);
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
        const ok = await runSingleTask(task);
        if (ok) anySucceeded = true;
      }
      if (anySucceeded) onAllDone?.();
    },
    [ensureFolderHierarchy, runSingleTask]
  );

  const startDownload = useCallback(
    async (item: DownloadRequest) => {
      const now = Date.now();
      const task: UploadTask = {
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
        status: "downloading",
      };
      setTasks((prev) => [...prev, task]);
      await runSingleDownload(task);
    },
    [runSingleDownload]
  );

  const pauseTask = useCallback((id: string) => {
    controllersRef.current.get(id)?.abort();
  }, []);

  const resumeTask = useCallback(
    (id: string) => {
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

  return (
    <TransferContext.Provider
      value={{
        tasks,
        conflictPrompt,
        enqueueUploads,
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
