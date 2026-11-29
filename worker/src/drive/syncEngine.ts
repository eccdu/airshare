import type { D1Repo } from "../repositories/d1Repo";
import type { KvStore } from "../repositories/kvStore";
import type { StorageItem, StorageProvider } from "../storage-provider/types";
import type { IndexedItem } from "../types/domain";
import type { RootGuard } from "./rootGuard";

const FOLDER_MIME = "application/vnd.google-apps.folder";
export const RENDITIONS_FOLDER_NAME = ".airshare_renditions";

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

export class SyncEngine {
  constructor(
    private readonly kvStore: KvStore,
    private readonly d1: D1Repo,
    private readonly provider: StorageProvider,
    private readonly rootGuard: RootGuard
  ) {}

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

    return { indexed: collected.length };
  }

  async deltaSync(options?: { forceFull?: boolean }): Promise<{
    upserted: number;
    removed: number;
    fullResync: boolean;
  }> {
    if (options?.forceFull) {
      const full = await this.fullResync();
      return { upserted: full.indexed, removed: 0, fullResync: true };
    }

    const syncToken = await this.kvStore.getSyncToken();
    if (!syncToken) {
      const full = await this.fullResync();
      return { upserted: full.indexed, removed: 0, fullResync: true };
    }

    const cfg = await this.kvStore.getStorageConfig();
    const renditionsFolderId = await this.kvStore.getRenditionsFolderId();
    const now = Date.now();
    let cursor: string | undefined = syncToken;
    let latestStartToken: string | undefined;
    let upserted = 0;
    let removed = 0;

    const toUpsert: IndexedItem[] = [];
    const toRemove: string[] = [];

    while (cursor) {
      const page = await this.provider.listChanges(cursor);
      for (const change of page.changes) {
        if (change.removed || !change.file) {
          const existing = await this.d1.getItemById(change.fileId);
          if (existing) {
            toRemove.push(change.fileId);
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
        if (inside) {
          const mapped = mapStorageItemToIndexed(change.file, cfg.rootFolderId, now);
          toUpsert.push(mapped);
          upserted++;
          if (mapped.isFolder && mapped.isTrashed) {
            const children = await this.d1.listActiveDescendants(mapped.driveId);
            if (children.length > 0) {
              await this.d1.markTrashed(
                children.map((c) => c.driveId),
                mapped.trashedBy || "drive@sync",
                mapped.trashedAt || now
              );
            }
          }
        } else {
          // If an item moved outside AirShare root, remove it (and any folder descendants) from index
          const existing = await this.d1.getItemById(change.fileId);
          if (existing) {
            toRemove.push(change.fileId);
            if (existing.isFolder) {
              const descendants = await this.d1.listDescendantsAnyState(change.fileId);
              for (const d of descendants) toRemove.push(d.driveId);
            }
            removed++;
          }
        }
      }

      if (page.newStartPageToken) {
        latestStartToken = page.newStartPageToken;
      }
      cursor = page.nextPageToken;
    }

    if (toUpsert.length > 0) {
      await this.d1.upsertItems(toUpsert);
    }
    if (toRemove.length > 0) {
      await this.d1.deletePermanently(toRemove);
    }
    if (latestStartToken) {
      await this.kvStore.setSyncToken(latestStartToken);
    }
    if (upserted > 0 || removed > 0) {
      await this.kvStore.bumpCacheVersion();
    }

    return { upserted, removed, fullResync: false };
  }
}
