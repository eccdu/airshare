import type { RootGuard } from "./rootGuard";
import { mapStorageItemToIndexed } from "./syncEngine";
import type { D1Repo, IndexedItemView } from "../repositories/d1Repo";

/**
 * Verifies the item resides strictly inside AirShare root, fetches it from D1,
 * and falls back to upserting the live Drive item if newly created outside delta sync.
 */
export async function resolveVerifiedItem(
  driveId: string,
  rootGuard: RootGuard,
  d1: D1Repo,
  userEmail: string
): Promise<IndexedItemView> {
  const { item: liveItem, rootFolderId } = await rootGuard.assertInsideRoot(driveId);
  const existing = await d1.getItemById(driveId, userEmail);
  if (existing) return existing;

  const indexed = mapStorageItemToIndexed(liveItem, rootFolderId);
  await d1.upsertItems([indexed]);
  return {
    ...indexed,
    starred: false,
    publicShareLink: null,
  };
}
