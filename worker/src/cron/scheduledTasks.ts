import type { SyncEngine } from "../drive/syncEngine";
import type { D1Repo } from "../repositories/d1Repo";
import type { KvStore } from "../repositories/kvStore";
import { cleanupVideoRenditions } from "../routes/transcodeRoutes";
import type { StorageProvider } from "../storage-provider/types";
import type { Env } from "../types/env";

export async function runAutoPurgeTrash(
  _env: Env,
  kvStore: KvStore,
  d1: D1Repo,
  provider: StorageProvider
): Promise<number> {
  const systemCfg = await kvStore.getSystemConfig();
  const retentionMs = systemCfg.trashRetentionDays * 86_400_000;
  const cutoff = Date.now() - retentionMs;

  const expiredItems = await d1.listDueAutoPurge(cutoff);
  if (expiredItems.length === 0) return 0;

  const purgedIds: string[] = [];
  for (const item of expiredItems) {
    try {
      await provider.deletePermanently(item.driveId);
      purgedIds.push(item.driveId);
      await d1.recordAuditLog({
        userEmail: "system@airshare",
        action: "auto_purge",
        targetId: item.driveId,
        targetName: item.name,
        details: {
          trashedAt: item.trashedAt,
          trashedBy: item.trashedBy,
          retentionDays: systemCfg.trashRetentionDays,
        },
        ipAddress: "127.0.0.1",
        userAgent: "Cloudflare-Cron",
      });
    } catch (err) {
      console.error("Failed to auto-purge item", item.driveId, err);
    }
  }

  if (purgedIds.length > 0) {
    await cleanupVideoRenditions(purgedIds, d1, provider);
    await d1.deletePermanently(purgedIds);
    await kvStore.bumpCacheVersion();
  }

  return purgedIds.length;
}

export async function handleScheduledTask(
  cron: string,
  env: Env,
  kvStore: KvStore,
  d1: D1Repo,
  provider: StorageProvider,
  syncEngine: SyncEngine
): Promise<void> {
  if (cron === "0 3 * * *") {
    await runAutoPurgeTrash(env, kvStore, d1, provider);
    return;
  }

  await syncEngine.deltaSync().catch((err) => {
    console.error("Scheduled delta sync error", err);
  });
}
