import React, {
  createContext,
  useCallback,
  useContext,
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

export interface UploadTask {
  id: string;
  file: File;
  relativePath: string;
  targetParentId: string;
  uploadedBytes: number;
  totalBytes: number;
  status: "queued" | "uploading" | "paused" | "completed" | "error";
  errorMessage?: string;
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
      const controller = new AbortController();
      controllersRef.current.set(task.id, controller);
      updateTask(task.id, { status: "uploading", errorMessage: undefined });

      try {
        const { driveId, mode } = await uploadFileResumable({
          file: task.file,
          parentId: task.targetParentId,
          signal: controller.signal,
          onProgress: (uploadedBytes) => updateTask(task.id, { uploadedBytes }),
          requestSession: async () => {
            const preferred = policyOverrideRef.current ?? undefined;
            const initialPolicy = preferred === "skip" ? undefined : preferred;
            try {
              return await api.createUploadSession({
                parentId: task.targetParentId,
                name: task.file.name,
                mimeType: task.file.type || "application/octet-stream",
                sizeBytes: task.file.size,
                conflictPolicy: initialPolicy,
              });
            } catch (err) {
              if (err instanceof ApiError && err.status === 409 && err.data?.conflict) {
                if (preferred === "skip") {
                  throw new SkipUploadError();
                }
                const existingFile = err.data.existingFile as DriveItem;
                const canOverwrite = Boolean(err.data.canOverwrite);
                const choice = await askConflict(task.file.name, existingFile, canOverwrite);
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
                  name: task.file.name,
                  mimeType: task.file.type || "application/octet-stream",
                  sizeBytes: task.file.size,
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

        updateTask(task.id, {
          status: "completed",
          uploadedBytes: task.totalBytes,
        });
        pushToast(`Uploaded ${task.file.name}`, "success");
        return true;
      } catch (err) {
        if (err instanceof SkipUploadError) {
          setTasks((prev) => prev.filter((t) => t.id !== task.id));
          return false;
        }
        if ((err as Error).name === "AbortError") {
          updateTask(task.id, { status: "paused" });
          return false;
        }
        const message = err instanceof Error ? err.message : "Upload failed";
        updateTask(task.id, { status: "error", errorMessage: message });
        pushToast(`Upload failed: ${task.file.name}`, "error");
        return false;
      } finally {
        controllersRef.current.delete(task.id);
      }
    },
    [api, askConflict, pushToast, updateTask]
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
      for (const entry of entries) {
        const parts = entry.relativePath.split("/").filter(Boolean);
        const dirs = parts.slice(0, -1);
        let parentId = rootTargetParentId;
        if (dirs.length > 0) {
          parentId = await ensureFolderHierarchy(rootTargetParentId, dirs);
        }

        prepared.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          file: entry.file,
          relativePath: entry.relativePath,
          targetParentId: parentId,
          uploadedBytes: 0,
          totalBytes: entry.file.size,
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

  const pauseTask = useCallback((id: string) => {
    controllersRef.current.get(id)?.abort();
  }, []);

  const resumeTask = useCallback(
    (id: string) => {
      const found = tasks.find((t) => t.id === id);
      if (found) void runSingleTask(found);
    },
    [runSingleTask, tasks]
  );

  const retryTask = resumeTask;

  const cancelTask = useCallback((id: string) => {
    controllersRef.current.get(id)?.abort();
    setTasks((prev) => {
      const target = prev.find((t) => t.id === id);
      if (target) {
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
