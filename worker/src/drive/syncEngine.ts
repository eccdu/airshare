import type { D1Repo } from "../repositories/d1Repo";
import type { KvStore } from "../repositories/kvStore";
import type { StorageItem, StorageProvider } from "../storage-provider/types";
import type { IndexedItem } from "../types/domain";
import type { RootGuard } from "./rootGuard";

const FOLDER_MIME = "application/vnd.google-apps.folder";
export const RENDITIONS_FOLDER_NAME = ".airshare_renditions";

const VIDEO_EXTS = new Set(["mp4", "mkv", "mov", "webm", "m4v", "avi", "wmv", "flv"]);

export interface DeltaSyncResult {
  upserted: number;
  removed: number;
  fullResync: boolean;
  changed: boolean;
  skipped?: boolean;
  affectedParentIds: string[];
  newVideoIds: string[];
}

interface IsolateSyncState {
  lastRunAt: number;
  inFlight: Promise<DeltaSyncResult> | null;
}

const SYNC_STATE = new WeakMap<KVNamespace, IsolateSyncState>();

function getSyncState(kv: KVNamespace): IsolateSyncState {
  let state = SYNC_STATE.get(kv);
  if (!state) {
    state = { lastRunAt: 0, inFlight: null };
    SYNC_STATE.set(kv, state);
  }
  return state;
}

export function isHiddenSystemRendition(
  item: StorageItem,
  renditionsFolderId?: string | null
): boolean {
  const sysTag = item.appProperties?.as_sys;
  if (sysTag === "renditions" || sysTag === "rendition") return true;
  if (item.mimeType === FOLDER_MIME && item.name === RENDITIONS_FOLDER_NAME) return true;
  if (renditionsFolderId) {
    if (item.id === renditionsFolderId) return true;
    if (item.parents.includes(renditionsFolderId)) return true;
  }
  return false;
}

export function extractExtension(name: string, isFolder: boolean): string {
  if (isFolder) return "";
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) return "";
  return name.slice(dot + 1).toLowerCase();
}

export function mapStorageItemToIndexed(
  item: StorageItem,
  fallbackParentId: string,
  syncedAt = Date.now()
): IndexedItem {
  const isFolder = item.mimeType === FOLDER_MIME;
  const uploadedBy = item.appProperties.as_up?.trim()
    ? item.appProperties.as_up.trim().toLowerCase()
    : null;
  const trashedBy = item.appProperties.as_tb?.trim()
    ? item.appProperties.as_tb.trim().toLowerCase()
    : null;
  const trashedAtRaw = item.appProperties.as_ta ? Number(item.appProperties.as_ta) : NaN;
  const trashedAt =
    item.trashed && !Number.isNaN(trashedAtRaw) && trashedAtRaw > 0
      ? trashedAtRaw
      : item.trashed
        ? item.modifiedTime
        : null;

  return {
    driveId: item.id,
    name: item.name,
    extension: extractExtension(item.name, isFolder),
    mimeType: item.mimeType,
    isFolder,
    parentId: item.parents[0] ?? fallbackParentId,
    driveSpaceId: item.driveId,
    sizeBytes: isFolder ? 0 : item.sizeBytes,
    md5Checksum: item.md5Checksum,
    createdTime: item.createdTime,
    modifiedTime: item.modifiedTime,
    uploadedBy,
    isTrashed: item.trashed,
    trashedBy,
    trashedAt,
    webViewLink: item.webViewLink,
    webContentLink: item.webContentLink,
    thumbnailLink: item.thumbnailLink,
    hasThumbnail: item.hasThumbnail,
    syncedAt,
  };
}

function isVideoItem(item: IndexedItem): boolean {
  if (item.isFolder || item.isTrashed) return false;
  if (item.mimeType.toLowerCase().startsWith("video/")) return true;
  return VIDEO_EXTS.has(item.extension.toLowerCase());
}

export class SyncEngine {
  constructor(
    private readonly kvStore: KvStore,
    private readonly d1: D1Repo,
    private readonly provider: StorageProvider,
    private readonly rootGuard: RootGuard
  ) {}

  private async collectSubtreeChildren(
    startFolderId: string,
    now: number,
    renditionsFolderId: string | null
  ): Promise<IndexedItem[]> {
    const collected: IndexedItem[] = [];
    const queue: string[] = [startFolderId];
    const seen = new Set<string>([startFolderId]);

    while (queue.length > 0) {
      const folderId = queue.shift()!;
      let pageToken: string | undefined;
      do {
        const page = await this.provider.listChildren(folderId, pageToken);
        for (const child of page.items) {
          if (isHiddenSystemRendition(child, renditionsFolderId)) continue;
          collected.push(mapStorageItemToIndexed(child, folderId, now));
          if (child.mimeType === FOLDER_MIME && !seen.has(child.id)) {
            seen.add(child.id);
            queue.push(child.id);
          }
        }
        pageToken = page.nextPageToken;
      } while (pageToken);
    }

    return collected;
  }

  async fullResync(): Promise<{ indexed: number }> {
    const cfg = await this.kvStore.getStorageConfig();
    const rootId = cfg.rootFolderId;
    const now = Date.now();

    const collected: IndexedItem[] = [];
    const queue: string[] = [rootId];
    const seenFolders = new Set<string>([rootId]);
    let renditionsFolderId = await this.kvStore.getRenditionsFolderId();

    while (queue.length > 0) {
      const folderId = queue.shift()!;
      let pageToken: string | undefined;

      do {
        const page = await this.provider.listChildren(folderId, pageToken);
        for (const item of page.items) {
          if (
            folderId === rootId &&
            item.mimeType === FOLDER_MIME &&
            !item.trashed &&
            (item.name === RENDITIONS_FOLDER_NAME || item.appProperties?.as_sys === "renditions")
          ) {
            renditionsFolderId = item.id;
            await this.kvStore.setRenditionsFolderId(item.id);
            continue;
          }
          if (isHiddenSystemRendition(item, renditionsFolderId)) {
            continue;
          }
          collected.push(mapStorageItemToIndexed(item, folderId, now));
          if (item.mimeType === FOLDER_MIME && !seenFolders.has(item.id)) {
            seenFolders.add(item.id);
            queue.push(item.id);
          }
        }
        pageToken = page.nextPageToken;
      } while (pageToken);
    }

    await this.d1.replaceAllIndex(collected);
    const startToken = await this.provider.getStartPageToken();
    await this.kvStore.setSyncToken(startToken);
    await this.kvStore.bumpCacheVersion();
    getSyncState(this.kvStore.namespace).lastRunAt = Date.now();

    return { indexed: collected.length };
  }

  async deltaSync(options?: {
    forceFull?: boolean;
    minIntervalMs?: number;
  }): Promise<DeltaSyncResult> {
    const state = getSyncState(this.kvStore.namespace);

    if (options?.forceFull) {
      const full = await this.fullResync();
      return {
        upserted: full.indexed,
        removed: 0,
        fullResync: true,
        changed: true,
        affectedParentIds: [],
        newVideoIds: [],
      };
    }

    // Coalesce concurrent deltaSync calls inside the same Worker isolate
    if (state.inFlight) {
      return state.inFlight;
    }

    const minIntervalMs = options?.minIntervalMs ?? 0;
    if (minIntervalMs > 0 && Date.now() - state.lastRunAt < minIntervalMs) {
      return {
        upserted: 0,
        removed: 0,
        fullResync: false,
        changed: false,
        skipped: true,
        affectedParentIds: [],
        newVideoIds: [],
      };
    }

    const run = this.executeDeltaSync().finally(() => {
      state.inFlight = null;
      state.lastRunAt = Date.now();
    });
    state.inFlight = run;
    return run;
  }

  private async executeDeltaSync(): Promise<DeltaSyncResult> {
    const syncToken = await this.kvStore.getSyncToken();
    if (!syncToken) {
      const full = await this.fullResync();
      return {
        upserted: full.indexed,
        removed: 0,
        fullResync: true,
        changed: true,
        affectedParentIds: [],
        newVideoIds: [],
      };
    }

    const cfg = await this.kvStore.getStorageConfig();
    const renditionsFolderId = await this.kvStore.getRenditionsFolderId();
    const now = Date.now();
    let cursor: string | undefined = syncToken;
    let latestStartToken: string | undefined;
    let upserted = 0;
    let removed = 0;

    const toUpsertMap = new Map<string, IndexedItem>();
    const toRemoveSet = new Set<string>();
    const affectedParents = new Set<string>();
    const newVideoIds = new Set<string>();

    while (cursor) {
      const page = await this.provider.listChanges(cursor);
      for (const change of page.changes) {
        if (change.removed || !change.file) {
          const existing = await this.d1.getItemById(change.fileId);
          if (existing) {
            toRemoveSet.add(change.fileId);
            affectedParents.add(existing.parentId);
            if (existing.isFolder) {
              const descendants = await this.d1.listDescendantsAnyState(change.fileId);
              for (const d of descendants) {
                toRemoveSet.add(d.driveId);
                affectedParents.add(d.parentId);
              }
            }
            removed++;
          }
          continue;
        }

        if (change.file.id === cfg.rootFolderId) {
          continue;
        }

        if (isHiddenSystemRendition(change.file, renditionsFolderId)) {
          continue;
        }

        const inside = await this.rootGuard.isItemInsideRoot(change.file);
        const existingBefore = await this.d1.getItemById(change.fileId);

        if (inside) {
          const mapped = mapStorageItemToIndexed(change.file, cfg.rootFolderId, now);
          toUpsertMap.set(mapped.driveId, mapped);
          affectedParents.add(mapped.parentId);
          if (existingBefore && existingBefore.parentId !== mapped.parentId) {
            affectedParents.add(existingBefore.parentId);
          }
          upserted++;

          if (
            isVideoItem(mapped) &&
            (!existingBefore || existingBefore.modifiedTime !== mapped.modifiedTime)
          ) {
            newVideoIds.add(mapped.driveId);
          }

          if (mapped.isFolder) {
            if (mapped.isTrashed) {
              const children = await this.d1.listActiveDescendants(mapped.driveId);
              if (children.length > 0) {
                await this.d1.markTrashed(
                  children.map((c) => c.driveId),
                  mapped.trashedBy || "drive@sync",
                  mapped.trashedAt || now
                );
              }
            } else if (!existingBefore) {
              // Newly created/uploaded or moved-in folder from Drive: index any existing nested children immediately
              const subtreeItems = await this.collectSubtreeChildren(
                mapped.driveId,
                now,
                renditionsFolderId
              );
              for (const child of subtreeItems) {
                toUpsertMap.set(child.driveId, child);
                affectedParents.add(child.parentId);
                if (isVideoItem(child)) newVideoIds.add(child.driveId);
              }
              upserted += subtreeItems.length;
            } else if (existingBefore.isTrashed && !mapped.isTrashed) {
              // Folder restored directly in Google Drive: restore its previously trashed D1 children
              const descendants = await this.d1.listDescendantsAnyState(
                mapped.driveId,
                existingBefore.trashedAt ?? undefined
              );
              if (descendants.length > 0) {
                await this.d1.restoreFromTrash(descendants.map((d) => d.driveId));
              }
            }
          }
        } else if (existingBefore) {
          // Item moved outside AirShare root: remove it and any folder descendants from index
          toRemoveSet.add(change.fileId);
          affectedParents.add(existingBefore.parentId);
          if (existingBefore.isFolder) {
            const descendants = await this.d1.listDescendantsAnyState(change.fileId);
            for (const d of descendants) {
              toRemoveSet.add(d.driveId);
              affectedParents.add(d.parentId);
            }
          }
          removed++;
        }
      }

      if (page.newStartPageToken) {
        latestStartToken = page.newStartPageToken;
      }
      cursor = page.nextPageToken;
    }

    const toUpsert = [...toUpsertMap.values()];
    const toRemove = [...toRemoveSet.values()];

    if (toUpsert.length > 0) {
      await this.d1.upsertItems(toUpsert);
    }
    if (toRemove.length > 0) {
      await this.d1.deletePermanently(toRemove);
    }
    // Critical for Cloudflare KV Free Tier (1k writes/day): ONLY write sync token when Google Drive actually advanced it
    if (latestStartToken && latestStartToken !== syncToken) {
      await this.kvStore.setSyncToken(latestStartToken);
    }
    const changed = upserted > 0 || removed > 0;
    if (changed) {
      await this.kvStore.bumpCacheVersion();
    }

    return {
      upserted,
      removed,
      fullResync: false,
      changed,
      affectedParentIds: [...affectedParents],
      newVideoIds: [...newVideoIds],
    };
  }
}
