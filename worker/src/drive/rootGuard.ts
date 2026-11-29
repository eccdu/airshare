import type { D1Repo } from "../repositories/d1Repo";
import type { KvStore } from "../repositories/kvStore";
import type { StorageItem, StorageProvider } from "../storage-provider/types";

export class RootBoundaryError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
    this.name = "RootBoundaryError";
  }
}

export class RootGuard {
  constructor(
    private readonly kvStore: KvStore,
    private readonly d1: D1Repo,
    private readonly provider: StorageProvider
  ) {}

  /**
   * Verifies that `targetId` (file or folder) resides strictly inside the configured
   * AirShare root folder subtree (`rootFolderId`) and matches `driveId` when configured.
   * Fails closed with 403 on any escape attempt or orphaned ancestor chain.
   */
  async assertInsideRoot(
    targetId: string,
    prefetchedItem?: StorageItem | null
  ): Promise<{ item: StorageItem; rootFolderId: string }> {
    const cfg = await this.kvStore.getStorageConfig();
    const rootId = cfg.rootFolderId;

    const item = prefetchedItem ?? (await this.provider.getItem(targetId));
    if (!item) {
      throw new RootBoundaryError(404, "Requested file or folder not found");
    }

    if (cfg.driveId && item.driveId && item.driveId !== cfg.driveId) {
      throw new RootBoundaryError(403, "Access denied: item belongs to a different Drive");
    }

    if (item.id === rootId) {
      if (
        cfg.allowedRootFolderName &&
        item.name !== cfg.allowedRootFolderName
      ) {
        throw new RootBoundaryError(
          403,
          `Access denied: root folder does not match "${cfg.allowedRootFolderName}"`
        );
      }
      return { item, rootFolderId: rootId };
    }

    const renditionsFolderId = await this.kvStore.getRenditionsFolderId();
    const visited = new Set<string>([item.id]);
    let currentParents = item.parents;
    let hops = 0;

    while (currentParents.length > 0 && hops < 32) {
      if (
        currentParents.includes(rootId) ||
        (renditionsFolderId && currentParents.includes(renditionsFolderId))
      ) {
        return { item, rootFolderId: rootId };
      }

      const parentId = currentParents[0]!;
      if (visited.has(parentId)) break;
      visited.add(parentId);

      // Prefer D1 index for parent lookup, falling back to live Drive metadata
      const indexedParent = await this.d1.getItemById(parentId);
      if (indexedParent) {
        if (cfg.driveId && indexedParent.driveSpaceId && indexedParent.driveSpaceId !== cfg.driveId) {
          throw new RootBoundaryError(403, "Access denied: ancestor outside configured Drive");
        }
        currentParents = [indexedParent.parentId];
      } else {
        const liveParent = await this.provider.getItem(parentId);
        if (!liveParent) break;
        if (cfg.driveId && liveParent.driveId && liveParent.driveId !== cfg.driveId) {
          throw new RootBoundaryError(403, "Access denied: ancestor outside configured Drive");
        }
        currentParents = liveParent.parents;
      }

      hops++;
    }

    throw new RootBoundaryError(
      403,
      "Access denied: item is outside the configured AirShare root folder"
    );
  }

  /**
   * Lightweight check used by background sync to filter changes strictly inside root.
   */
  async isItemInsideRoot(item: StorageItem): Promise<boolean> {
    try {
      await this.assertInsideRoot(item.id, item);
      return true;
    } catch {
      return false;
    }
  }
}
