import { signJwt } from "../auth/crypto";
import { canMutateItem } from "../auth/rbac";
import { resolveVerifiedItem } from "../drive/resolveItem";
import { mapStorageItemToIndexed } from "../drive/syncEngine";
import type { RootGuard } from "../drive/rootGuard";
import type { SyncEngine } from "../drive/syncEngine";
import {
  type AuthenticatedContext,
  errorResponse,
  jsonResponse,
  safeDecodeParam,
  verifyOriginAndCsrf,
} from "../middleware/security";
import type { CacheStore } from "../repositories/cacheStore";
import type { D1Repo, SortField, SortOrder } from "../repositories/d1Repo";
import type { KvStore } from "../repositories/kvStore";
import { getGoogleExportMime } from "../storage-provider/googleDriveProvider";
import type { StorageProvider } from "../storage-provider/types";
import type { IndexedItem, SystemConfig } from "../types/domain";
import type { Env } from "../types/env";
import { dispatchGitHubTranscode } from "./transcodeRoutes";

export interface AuthedRouteDeps {
  env: Env;
  kvStore: KvStore;
  d1: D1Repo;
  cacheStore: CacheStore;
  provider: StorageProvider;
  rootGuard: RootGuard;
  syncEngine: SyncEngine;
  systemCfg: SystemConfig;
  auth: AuthenticatedContext;
  ip: string;
  ua: string;
  waitUntil?: (promise: Promise<unknown>) => void;
}

const VALID_SORTS: SortField[] = ["name", "modified", "created", "size", "type"];

function parseSort(url: URL): { sortField: SortField; sortOrder: SortOrder } {
  const rawField = (url.searchParams.get("sort") || "name") as SortField;
  const sortField = VALID_SORTS.includes(rawField) ? rawField : "name";
  const sortOrder: SortOrder = url.searchParams.get("order") === "desc" ? "desc" : "asc";
  return { sortField, sortOrder };
}

function parsePagination(url: URL): { limit: number; offset: number } {
  const limitRaw = Number(url.searchParams.get("limit") || "100");
  const offsetRaw = Number(url.searchParams.get("offset") || "0");
  const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(250, limitRaw)) : 100;
  const offset = Number.isFinite(offsetRaw) ? Math.max(0, offsetRaw) : 0;
  return { limit, offset };
}

function safeFileName(name: string): string {
  return name.replace(/["\r\n]/g, "_");
}

const ACTIVE_SCRIPT_MIMES = new Set([
  "text/html",
  "application/xhtml+xml",
  "image/svg+xml",
  "text/xml",
  "application/xml",
  "application/javascript",
  "text/javascript",
]);

function sanitizeStreamMime(mimeType: string, isDownload: boolean): string {
  const base = (mimeType || "application/octet-stream").split(";")[0]!.trim().toLowerCase();
  if (!isDownload && ACTIVE_SCRIPT_MIMES.has(base)) {
    return "text/plain; charset=utf-8";
  }
  return mimeType || "application/octet-stream";
}

async function copyFolderRecursive(
  srcFolderId: string,
  destParentId: string,
  newName: string | undefined,
  deps: AuthedRouteDeps,
  collected: IndexedItem[]
): Promise<IndexedItem> {
  const srcFolder = await deps.provider.getItem(srcFolderId);
  if (!srcFolder) throw new Error("Source folder not found");

  const createdFolder = await deps.provider.createFolder(
    newName || srcFolder.name,
    destParentId,
    { as_up: deps.auth.email }
  );
  const indexedFolder = mapStorageItemToIndexed(createdFolder, destParentId);
  collected.push(indexedFolder);

  let pageToken: string | undefined;
  do {
    const page = await deps.provider.listChildren(srcFolderId, pageToken);
    for (const child of page.items) {
      if (child.trashed) continue;
      if (child.mimeType === "application/vnd.google-apps.folder") {
        await copyFolderRecursive(child.id, createdFolder.id, child.name, deps, collected);
      } else {
        const copied = await deps.provider.copyItem(
          child.id,
          createdFolder.id,
          child.name,
          { as_up: deps.auth.email }
        );
        collected.push(mapStorageItemToIndexed(copied, createdFolder.id));
      }
    }
    pageToken = page.nextPageToken;
  } while (pageToken);

  return indexedFolder;
}

export async function handleDriveRoutes(
  request: Request,
  deps: AuthedRouteDeps
): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname;

  // POST /api/auth/stream-ticket (RootGuard verified BEFORE ticket issuance; embeds signed file metadata for zero-overhead Range seeks)
  if (path === "/api/auth/stream-ticket" && request.method === "POST") {
    const csrf = verifyOriginAndCsrf(request, deps.systemCfg, deps.auth.session);
    if (!csrf.ok) return errorResponse(403, csrf.reason || "CSRF validation failed");

    const body = (await request.json().catch(() => ({}))) as { driveId?: string };
    if (!body.driveId) return errorResponse(400, "Missing driveId");

    const { item } = await deps.rootGuard.assertInsideRoot(body.driveId);

    const nowSec = Math.floor(Date.now() / 1000);
    const ticket = await signJwt(
      {
        sub: deps.auth.email,
        name: deps.auth.name,
        avatarUrl: deps.auth.avatarUrl,
        role: deps.auth.role,
        sid: deps.auth.sid,
        scope: "stream",
        targetId: body.driveId,
        fName: item.name,
        fMime: item.mimeType,
        fSize: item.sizeBytes,
        fMod: item.modifiedTime,
        iat: nowSec,
        exp: nowSec + 14400,
      },
      deps.env.JWT_SECRET
    );
    return jsonResponse({ ticket, expiresIn: 14400 });
  }

  // Fast hot-path: GET / HEAD /api/files/:id/stream (supports HTTP Range 206, Export, and Edge Cache)
  // Placed before getStorageConfig() so Range seeks avoid unnecessary KV reads & extra Drive metadata round-trips.
  const streamMatch = path.match(/^\/api\/files\/([^/]+)\/stream$/);
  if (streamMatch && (request.method === "GET" || request.method === "HEAD")) {
    const id = safeDecodeParam(streamMatch[1]!);
    const claims = deps.auth.claims;
    const hasSignedMeta =
      claims.scope === "stream" &&
      claims.targetId === id &&
      typeof claims.fName === "string" &&
      typeof claims.fMime === "string" &&
      typeof claims.fSize === "number" &&
      typeof claims.fMod === "number";

    const item = hasSignedMeta
      ? {
          id,
          name: claims.fName!,
          mimeType: claims.fMime!,
          sizeBytes: claims.fSize!,
          modifiedTime: claims.fMod!,
        }
      : (await deps.rootGuard.assertInsideRoot(id)).item;

    const isDownload = url.searchParams.get("download") === "1";
    const exportPref = url.searchParams.get("export") === "office" ? "office" : "pdf";
    const rangeHeader = request.headers.get("Range");

    const exportSpec = getGoogleExportMime(item.mimeType, exportPref);
    const downloadName = exportSpec
      ? `${item.name}.${exportSpec.extension}`
      : item.name;
    const safeName = safeFileName(downloadName);
    const disposition = isDownload
      ? `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(downloadName)}`
      : `inline; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(downloadName)}`;

    const effectiveMime = exportSpec
      ? exportSpec.mimeType
      : sanitizeStreamMime(item.mimeType, isDownload);

    if (request.method === "HEAD") {
      const headHeaders = new Headers();
      headHeaders.set("Content-Type", effectiveMime);
      headHeaders.set("Content-Disposition", disposition);
      headHeaders.set("Accept-Ranges", exportSpec ? "none" : "bytes");
      if (!exportSpec && item.sizeBytes > 0) {
        headHeaders.set("Content-Length", String(item.sizeBytes));
      }
      return new Response(null, { status: 200, headers: headHeaders });
    }

    const isMedia =
      item.mimeType.startsWith("video/") || item.mimeType.startsWith("audio/");

    let isSmallBoundedRange = false;
    if (!isDownload && !exportSpec && item.sizeBytes > 0 && rangeHeader) {
      const match = rangeHeader.match(/^bytes=(\d+)-(\d*)$/i);
      if (match) {
        const start = Number(match[1]);
        const rawEnd = match[2] ? Number(match[2]) : null;
        if (start >= item.sizeBytes || (rawEnd !== null && rawEnd < start)) {
          return new Response(null, {
            status: 416,
            headers: {
              "Content-Range": `bytes */${item.sizeBytes}`,
              "Accept-Ranges": "bytes",
            },
          });
        }
        const effectiveEnd = rawEnd !== null ? Math.min(rawEnd, item.sizeBytes - 1) : item.sizeBytes - 1;
        isSmallBoundedRange = effectiveEnd - start + 1 <= 2 * 1024 * 1024;
      }
    }

    const effectiveRange = rangeHeader;
    const shouldCheckEdgeCache =
      !isMedia || isSmallBoundedRange || item.sizeBytes <= 2 * 1024 * 1024;
    const cacheVersion = shouldCheckEdgeCache ? await deps.kvStore.getCacheVersion() : "0";
    const cacheKey = `stream:${id}:${item.modifiedTime}:${exportSpec ? exportPref : effectiveRange || "full"}:${isDownload ? "dl" : "in"}`;
    const cachedRes = shouldCheckEdgeCache
      ? await deps.cacheStore.getResponse(cacheKey, cacheVersion)
      : null;

    if (isDownload || !effectiveRange || effectiveRange.startsWith("bytes=0-")) {
      const recordPromises = [
        deps.d1.incrementDailyStat("downloads", deps.auth.email),
        deps.d1.recordActivity({
          driveId: id,
          itemName: item.name,
          isFolder: false,
          eventType: "download",
          actorEmail: deps.auth.email,
        }),
      ];
      if (deps.waitUntil) deps.waitUntil(Promise.all(recordPromises));
      else await Promise.all(recordPromises);
    }

    if (cachedRes) {
      const headers = new Headers(cachedRes.headers);
      headers.set("X-AirShare-Cache", "HIT");
      headers.set("Content-Type", effectiveMime);
      headers.set("Content-Disposition", disposition);
      headers.set("Accept-Ranges", exportSpec ? "none" : "bytes");
      headers.set("Content-Security-Policy", "sandbox; default-src 'none'");
      if (isMedia && !isDownload) {
        headers.set("Cache-Control", "private, max-age=60");
      }
      return new Response(cachedRes.body, { status: cachedRes.status, headers });
    }

    const upstream = exportSpec
      ? await deps.provider.exportFile(id, exportSpec.mimeType)
      : await deps.provider.streamFile(id, effectiveRange);

    const headers = new Headers();
    for (const hName of ["Content-Length", "Content-Range", "ETag", "Last-Modified"]) {
      const v = upstream.headers.get(hName);
      if (v) headers.set(hName, v);
    }
    headers.set("Content-Type", effectiveMime);
    headers.set("Content-Disposition", disposition);
    headers.set("Content-Security-Policy", "sandbox; default-src 'none'");
    headers.set("Accept-Ranges", exportSpec ? "none" : "bytes");
    headers.set("X-AirShare-Cache", "MISS");
    if (isMedia && !isDownload) {
      headers.set("Cache-Control", "private, max-age=60");
    }

    const response = new Response(upstream.body, {
      status: upstream.status,
      headers,
    });

    const contentLength = Number(headers.get("Content-Length") || "0");
    // Only tee/cache small payloads (<= 2 MiB) so large video streams pass through zero-copy without isolate backpressure
    if (
      shouldCheckEdgeCache &&
      (upstream.status === 200 || upstream.status === 206) &&
      contentLength > 0 &&
      contentLength <= 2 * 1024 * 1024
    ) {
      const cacheWrite = deps.cacheStore.putResponse(
        cacheKey,
        cacheVersion,
        response.clone(),
        1800
      );
      if (deps.waitUntil) deps.waitUntil(cacheWrite);
      else await cacheWrite;
    }

    return response;
  }

  const storageCfg = await deps.kvStore.getStorageConfig();

  // Trigger initial sync automatically if index has never synced yet
  const ensureInitialSync = async () => {
    const token = await deps.kvStore.getSyncToken();
    if (!token) {
      await deps.syncEngine.fullResync().catch(() => undefined);
    }
  };

  const queueAutoTranscodeForVideos = (videoIds: string[]) => {
    if (
      videoIds.length === 0 ||
      !deps.env.GITHUB_TRANSCODE_TOKEN?.trim() ||
      !deps.env.TRANSCODE_SECRET?.trim()
    ) {
      return;
    }
    const work = async () => {
      for (const vid of videoIds.slice(0, 5)) {
        const existingJob = await deps.d1.getTranscodeJob(vid);
        if (existingJob && (existingJob.status === "queued" || existingJob.status === "processing")) {
          continue;
        }
        const dispatch = await dispatchGitHubTranscode(deps.env, vid);
        if (dispatch.dispatched) {
          await deps.d1.upsertTranscodeJob({
            sourceDriveId: vid,
            sourceModifiedTime: Date.now(),
            status: "queued",
            sourceWidth: 0,
            sourceHeight: 0,
            durationSec: 0,
            errorMessage: null,
            requestedBy: "drive@sync",
            updatedAt: Date.now(),
          });
        }
      }
    };
    if (deps.waitUntil) deps.waitUntil(work().catch(() => undefined));
    else void work().catch(() => undefined);
  };

  // GET /api/sync/live -> low-latency real-time Drive change check (0 KV/D1 writes when unchanged)
  if (path === "/api/sync/live" && request.method === "GET") {
    await ensureInitialSync();
    const since = url.searchParams.get("since") || "";
    const force = url.searchParams.get("force") === "1";
    const summary = await deps.syncEngine
      .deltaSync({ minIntervalMs: force ? 0 : 2000 })
      .catch(() => ({
        upserted: 0,
        removed: 0,
        fullResync: false,
        changed: false,
        affectedParentIds: [] as string[],
        newVideoIds: [] as string[],
      }));
    queueAutoTranscodeForVideos(summary.newVideoIds);
    const version = await deps.kvStore.getCacheVersion();
    const changed = Boolean(summary.changed || (since && since !== version));
    return jsonResponse({
      version,
      changed,
      upserted: summary.upserted,
      removed: summary.removed,
      affectedParentIds: summary.affectedParentIds,
    });
  }

  // GET /api/folders/:id/children
  const folderChildrenMatch = path.match(/^\/api\/folders\/([^/]+)\/children$/);
  if (folderChildrenMatch && request.method === "GET") {
    await ensureInitialSync();
    const rawId = safeDecodeParam(folderChildrenMatch[1]!);
    const folderId = rawId === "root" ? storageCfg.rootFolderId : rawId;

    // Await coalesced live Drive deltaSync (at most once per 1.5s per isolate) BEFORE reading cache/D1
    // so files or folders uploaded directly in Google Drive appear immediately on first load.
    const liveDelta = await deps.syncEngine
      .deltaSync({ minIntervalMs: 1500 })
      .catch(() => null);
    if (liveDelta) {
      queueAutoTranscodeForVideos(liveDelta.newVideoIds);
    }

    await deps.rootGuard.assertInsideRoot(folderId);

    const { sortField, sortOrder } = parseSort(url);
    const { limit, offset } = parsePagination(url);
    const cacheVersion = await deps.kvStore.getCacheVersion();
    const cacheKey = `folder:${folderId}:${deps.auth.email}:${sortField}:${sortOrder}:${limit}:${offset}`;

    const cached = await deps.cacheStore.getJson<Record<string, unknown>>(cacheKey, cacheVersion);
    if (cached) {
      return jsonResponse(
        { ...cached, syncVersion: cacheVersion },
        200,
        { "X-AirShare-Cache": "HIT" }
      );
    }

    const [listing, breadcrumbs, totalStorageUsedBytes] = await Promise.all([
      deps.d1.listFolderChildren({
        parentId: folderId,
        userEmail: deps.auth.email,
        sortField,
        sortOrder,
        limit,
        offset,
      }),
      deps.d1.getDynamicBreadcrumbs(
        folderId,
        storageCfg.rootFolderId,
        storageCfg.allowedRootFolderName || "AirShare"
      ),
      deps.d1.getTotalStorageUsedBytes(),
    ]);

    const payload = {
      folderId,
      rootFolderId: storageCfg.rootFolderId,
      breadcrumbs,
      items: listing.items,
      total: listing.total,
      limit,
      offset,
      totalStorageUsedBytes,
      syncVersion: cacheVersion,
    };

    await deps.cacheStore.putJson(cacheKey, cacheVersion, payload, 30);

    return jsonResponse(payload, 200, { "X-AirShare-Cache": "MISS" });
  }

  // POST /api/folders
  if (path === "/api/folders" && request.method === "POST") {
    const csrf = verifyOriginAndCsrf(request, deps.systemCfg, deps.auth.session);
    if (!csrf.ok) return errorResponse(403, csrf.reason || "CSRF validation failed");

    const body = (await request.json().catch(() => ({}))) as {
      name?: string;
      parentId?: string;
    };
    const name = body.name?.trim();
    const parentId =
      !body.parentId || body.parentId === "root"
        ? storageCfg.rootFolderId
        : body.parentId;
    if (!name) return errorResponse(400, "Folder name is required");

    await deps.rootGuard.assertInsideRoot(parentId);
    const created = await deps.provider.createFolder(name, parentId, {
      as_up: deps.auth.email,
    });
    const indexed = mapStorageItemToIndexed(created, parentId);
    await deps.d1.upsertItems([indexed]);
    await deps.kvStore.bumpCacheVersion();
    await Promise.all([
      deps.d1.recordAuditLog({
        userEmail: deps.auth.email,
        action: "create_folder",
        targetId: indexed.driveId,
        targetName: indexed.name,
        details: { parentId },
        ipAddress: deps.ip,
        userAgent: deps.ua,
      }),
      deps.d1.recordActivity({
        driveId: indexed.driveId,
        itemName: indexed.name,
        isFolder: true,
        eventType: "upload",
        actorEmail: deps.auth.email,
      }),
    ]);

    return jsonResponse({ item: indexed }, 201);
  }

  // PATCH /api/items/:id/rename
  const renameMatch = path.match(/^\/api\/items\/([^/]+)\/rename$/);
  if (renameMatch && request.method === "PATCH") {
    const csrf = verifyOriginAndCsrf(request, deps.systemCfg, deps.auth.session);
    if (!csrf.ok) return errorResponse(403, csrf.reason || "CSRF validation failed");

    const id = safeDecodeParam(renameMatch[1]!);
    if (id === storageCfg.rootFolderId) {
      return errorResponse(403, "Cannot rename the AirShare root folder");
    }

    const body = (await request.json().catch(() => ({}))) as { name?: string };
    const newName = body.name?.trim();
    if (!newName) return errorResponse(400, "New name is required");

    const existing = await resolveVerifiedItem(id, deps.rootGuard, deps.d1, deps.auth.email);

    if (!canMutateItem(existing, deps.auth.email, deps.auth.role)) {
      return errorResponse(
        403,
        "Permission denied: regular users can only rename files or folders they uploaded."
      );
    }

    const updated = await deps.provider.renameItem(id, newName);
    const indexed = mapStorageItemToIndexed(updated, existing.parentId);
    indexed.uploadedBy = existing.uploadedBy;
    await deps.d1.upsertItems([indexed]);
    await deps.kvStore.bumpCacheVersion();
    await Promise.all([
      deps.d1.recordAuditLog({
        userEmail: deps.auth.email,
        action: "rename",
        targetId: id,
        targetName: newName,
        details: { oldName: existing.name, newName },
        ipAddress: deps.ip,
        userAgent: deps.ua,
      }),
      deps.d1.recordActivity({
        driveId: id,
        itemName: newName,
        isFolder: existing.isFolder,
        eventType: "rename",
        actorEmail: deps.auth.email,
      }),
    ]);

    return jsonResponse({ item: indexed });
  }

  // PATCH /api/items/:id/move
  const moveMatch = path.match(/^\/api\/items\/([^/]+)\/move$/);
  if (moveMatch && request.method === "PATCH") {
    const csrf = verifyOriginAndCsrf(request, deps.systemCfg, deps.auth.session);
    if (!csrf.ok) return errorResponse(403, csrf.reason || "CSRF validation failed");

    const id = safeDecodeParam(moveMatch[1]!);
    if (id === storageCfg.rootFolderId) {
      return errorResponse(403, "Cannot move the AirShare root folder");
    }

    const body = (await request.json().catch(() => ({}))) as {
      targetParentId?: string;
    };
    const targetParentId =
      !body.targetParentId || body.targetParentId === "root"
        ? storageCfg.rootFolderId
        : body.targetParentId;
    if (targetParentId === id) {
      return errorResponse(400, "Cannot move a folder into itself");
    }

    const [, existing] = await Promise.all([
      deps.rootGuard.assertInsideRoot(targetParentId),
      resolveVerifiedItem(id, deps.rootGuard, deps.d1, deps.auth.email),
    ]);

    if (!canMutateItem(existing, deps.auth.email, deps.auth.role)) {
      return errorResponse(
        403,
        "Permission denied: regular users can only move items they uploaded."
      );
    }

    if (existing.isFolder) {
      const subtree = await deps.d1.collectSubtreeFolderIds(id);
      if (subtree.includes(targetParentId)) {
        return errorResponse(400, "Cannot move a folder into one of its descendants");
      }
      if (deps.auth.role === "user") {
        const mixed = await deps.d1.hasMixedActiveDescendants(id, deps.auth.email);
        if (mixed.hasMixed) {
          return errorResponse(
            409,
            "Cannot move folder containing active items owned by other users."
          );
        }
      }
    }

    const updated = await deps.provider.moveItem(
      id,
      targetParentId,
      existing.parentId
    );
    const indexed = mapStorageItemToIndexed(updated, targetParentId);
    indexed.uploadedBy = existing.uploadedBy;
    await deps.d1.upsertItems([indexed]);
    await deps.kvStore.bumpCacheVersion();
    await Promise.all([
      deps.d1.recordAuditLog({
        userEmail: deps.auth.email,
        action: "move",
        targetId: id,
        targetName: existing.name,
        details: { fromParentId: existing.parentId, toParentId: targetParentId },
        ipAddress: deps.ip,
        userAgent: deps.ua,
      }),
      deps.d1.recordActivity({
        driveId: id,
        itemName: existing.name,
        isFolder: existing.isFolder,
        eventType: "move",
        actorEmail: deps.auth.email,
      }),
    ]);

    return jsonResponse({ item: indexed });
  }

  // POST /api/items/:id/copy
  const copyMatch = path.match(/^\/api\/items\/([^/]+)\/copy$/);
  if (copyMatch && request.method === "POST") {
    const csrf = verifyOriginAndCsrf(request, deps.systemCfg, deps.auth.session);
    if (!csrf.ok) return errorResponse(403, csrf.reason || "CSRF validation failed");

    const id = safeDecodeParam(copyMatch[1]!);
    const body = (await request.json().catch(() => ({}))) as {
      targetParentId?: string;
      name?: string;
    };
    const targetParentId =
      !body.targetParentId || body.targetParentId === "root"
        ? storageCfg.rootFolderId
        : body.targetParentId;

    const [{ item: srcItem }] = await Promise.all([
      deps.rootGuard.assertInsideRoot(id),
      deps.rootGuard.assertInsideRoot(targetParentId),
    ]);

    const copiedItems: IndexedItem[] = [];
    let primaryCopy: IndexedItem;

    if (srcItem.mimeType === "application/vnd.google-apps.folder") {
      const targetName = body.name?.trim() || `Copy of ${srcItem.name}`;
      primaryCopy = await copyFolderRecursive(
        id,
        targetParentId,
        targetName,
        deps,
        copiedItems
      );
    } else {
      const targetName = body.name?.trim() || `Copy of ${srcItem.name}`;
      const copied = await deps.provider.copyItem(id, targetParentId, targetName, {
        as_up: deps.auth.email,
      });
      primaryCopy = mapStorageItemToIndexed(copied, targetParentId);
      copiedItems.push(primaryCopy);
    }

    await deps.d1.upsertItems(copiedItems);
    await deps.kvStore.bumpCacheVersion();
    await Promise.all([
      deps.d1.recordAuditLog({
        userEmail: deps.auth.email,
        action: "copy",
        targetId: primaryCopy.driveId,
        targetName: primaryCopy.name,
        details: { sourceId: id, targetParentId, count: copiedItems.length },
        ipAddress: deps.ip,
        userAgent: deps.ua,
      }),
      deps.d1.recordActivity({
        driveId: primaryCopy.driveId,
        itemName: primaryCopy.name,
        isFolder: primaryCopy.isFolder,
        eventType: "upload",
        actorEmail: deps.auth.email,
      }),
    ]);

    return jsonResponse({ item: primaryCopy, count: copiedItems.length }, 201);
  }

  // GET /api/files/:id
  const fileMetaMatch = path.match(/^\/api\/files\/([^/]+)$/);
  if (fileMetaMatch && request.method === "GET") {
    const id = safeDecodeParam(fileMetaMatch[1]!);
    const item = await resolveVerifiedItem(id, deps.rootGuard, deps.d1, deps.auth.email);

    const breadcrumbs = await deps.d1.getDynamicBreadcrumbs(
      item.parentId,
      storageCfg.rootFolderId,
      storageCfg.allowedRootFolderName || "AirShare"
    );
    return jsonResponse({
      item,
      breadcrumbs,
      permissions: {
        canMutate: canMutateItem(item, deps.auth.email, deps.auth.role),
        canPermanentDelete: deps.auth.role !== "user",
      },
    });
  }

  // GET /api/files/:id/versions
  const versionsMatch = path.match(/^\/api\/files\/([^/]+)\/versions$/);
  if (versionsMatch && request.method === "GET") {
    const id = safeDecodeParam(versionsMatch[1]!);
    await deps.rootGuard.assertInsideRoot(id);
    const revisions = await deps.provider.listRevisions(id);
    return jsonResponse({ revisions });
  }

  // GET /api/files/:id/versions/:revId/download
  const revDownloadMatch = path.match(
    /^\/api\/files\/([^/]+)\/versions\/([^/]+)\/download$/
  );
  if (revDownloadMatch && request.method === "GET") {
    const id = safeDecodeParam(revDownloadMatch[1]!);
    const revId = safeDecodeParam(revDownloadMatch[2]!);
    const { item } = await deps.rootGuard.assertInsideRoot(id);
    const mediaRes = await deps.provider.getRevisionMedia(id, revId);
    const safeName = safeFileName(item.name);

    await Promise.all([
      deps.d1.incrementDailyStat("downloads", deps.auth.email),
      deps.d1.recordActivity({
        driveId: id,
        itemName: item.name,
        isFolder: false,
        eventType: "download",
        actorEmail: deps.auth.email,
      }),
    ]);

    const headers = new Headers(mediaRes.headers);
    headers.set(
      "Content-Disposition",
      `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(item.name)}`
    );
    return new Response(mediaRes.body, { status: 200, headers });
  }

  // POST /api/files/:id/versions/:revId/restore
  const revRestoreMatch = path.match(
    /^\/api\/files\/([^/]+)\/versions\/([^/]+)\/restore$/
  );
  if (revRestoreMatch && request.method === "POST") {
    const csrf = verifyOriginAndCsrf(request, deps.systemCfg, deps.auth.session);
    if (!csrf.ok) return errorResponse(403, csrf.reason || "CSRF validation failed");

    const id = safeDecodeParam(revRestoreMatch[1]!);
    const revId = safeDecodeParam(revRestoreMatch[2]!);
    const existing = await resolveVerifiedItem(id, deps.rootGuard, deps.d1, deps.auth.email);

    if (!canMutateItem(existing, deps.auth.email, deps.auth.role)) {
      return errorResponse(
        403,
        "Permission denied: only the uploader or an administrator can restore file versions."
      );
    }

    const updated = await deps.provider.restoreRevision(id, revId, existing.mimeType);
    const indexed = mapStorageItemToIndexed(updated, existing.parentId);
    indexed.uploadedBy = existing.uploadedBy;
    await deps.d1.upsertItems([indexed]);
    await deps.kvStore.bumpCacheVersion();
    await Promise.all([
      deps.d1.recordAuditLog({
        userEmail: deps.auth.email,
        action: "version_restore",
        targetId: id,
        targetName: existing.name,
        details: { revisionId: revId },
        ipAddress: deps.ip,
        userAgent: deps.ua,
      }),
      deps.d1.recordActivity({
        driveId: id,
        itemName: existing.name,
        isFolder: false,
        eventType: "modify",
        actorEmail: deps.auth.email,
      }),
    ]);

    return jsonResponse({ item: indexed });
  }

  // GET /api/files/:id/thumbnail
  const thumbMatch = path.match(/^\/api\/files\/([^/]+)\/thumbnail$/);
  if (thumbMatch && request.method === "GET") {
    const id = safeDecodeParam(thumbMatch[1]!);
    const { item } = await deps.rootGuard.assertInsideRoot(id);
    const cacheVersion = await deps.kvStore.getCacheVersion();
    const cacheKey = `thumb:${id}:${item.modifiedTime}`;
    const cached = await deps.cacheStore.getResponse(cacheKey, cacheVersion);
    if (cached) {
      const headers = new Headers(cached.headers);
      headers.set("X-AirShare-Cache", "HIT");
      headers.set("Content-Security-Policy", "sandbox; default-src 'none'");
      return new Response(cached.body, { status: 200, headers });
    }

    const upstream = await deps.provider.fetchThumbnail(id, item.thumbnailLink);
    const out = new Response(upstream.body, {
      status: 200,
      headers: {
        "Content-Type": upstream.headers.get("Content-Type") || "image/png",
        "Content-Security-Policy": "sandbox; default-src 'none'",
        "X-AirShare-Cache": "MISS",
      },
    });
    await deps.cacheStore.putResponse(cacheKey, cacheVersion, out.clone(), 3600);
    return out;
  }

  // GET /api/search
  if (path === "/api/search" && request.method === "GET") {
    await ensureInitialSync();
    const liveDelta = await deps.syncEngine
      .deltaSync({ minIntervalMs: 2000 })
      .catch(() => null);
    if (liveDelta) {
      queueAutoTranscodeForVideos(liveDelta.newVideoIds);
    }
    const { sortField, sortOrder } = parseSort(url);
    const { limit, offset } = parsePagination(url);

    const query = url.searchParams.get("q") || undefined;
    const rawFolderId = url.searchParams.get("folderId") || undefined;
    const folderId =
      rawFolderId === "root" ? storageCfg.rootFolderId : rawFolderId;
    if (folderId) {
      await deps.rootGuard.assertInsideRoot(folderId);
    }

    const category = url.searchParams.get("category") || undefined;
    const extension = url.searchParams.get("extension") || undefined;
    const owner = url.searchParams.get("owner") || undefined;
    const dateFromRaw = url.searchParams.get("dateFrom");
    const dateToRaw = url.searchParams.get("dateTo");
    const dateFrom = dateFromRaw ? Number(dateFromRaw) : undefined;
    const dateTo = dateToRaw ? Number(dateToRaw) : undefined;

    const cacheVersion = await deps.kvStore.getCacheVersion();
    const cacheKey = `search:${deps.auth.email}:${url.search}:${sortField}:${sortOrder}`;
    const cached = await deps.cacheStore.getJson(cacheKey, cacheVersion);
    if (cached) {
      return jsonResponse(cached, 200, { "X-AirShare-Cache": "HIT" });
    }

    const [res, totalStorageUsedBytes] = await Promise.all([
      deps.d1.searchItems({
        query,
        folderId,
        rootFolderId: storageCfg.rootFolderId,
        category,
        extension,
        owner,
        dateFrom: Number.isFinite(dateFrom) ? dateFrom : undefined,
        dateTo: Number.isFinite(dateTo) ? dateTo : undefined,
        userEmail: deps.auth.email,
        sortField,
        sortOrder,
        limit,
        offset,
      }),
      deps.d1.getTotalStorageUsedBytes(),
    ]);

    const payload = { ...res, totalStorageUsedBytes };
    await deps.cacheStore.putJson(cacheKey, cacheVersion, payload, 15);
    return jsonResponse(payload, 200, { "X-AirShare-Cache": "MISS" });
  }

  // GET /api/activity
  if (path === "/api/activity" && request.method === "GET") {
    const eventType = url.searchParams.get("type") || undefined;
    const { limit, offset } = parsePagination(url);
    const events = await deps.d1.listActivity({ eventType, limit, offset });
    return jsonResponse({ events });
  }

  // GET /api/stars
  if (path === "/api/stars" && request.method === "GET") {
    const { sortField, sortOrder } = parseSort(url);
    const { limit, offset } = parsePagination(url);
    const [result, totalStorageUsedBytes] = await Promise.all([
      deps.d1.listStarred({
        userEmail: deps.auth.email,
        sortField,
        sortOrder,
        limit,
        offset,
      }),
      deps.d1.getTotalStorageUsedBytes(),
    ]);
    return jsonResponse({ ...result, totalStorageUsedBytes });
  }

  // POST / DELETE /api/stars/:id
  const starMatch = path.match(/^\/api\/stars\/([^/]+)$/);
  if (starMatch && (request.method === "POST" || request.method === "DELETE")) {
    const csrf = verifyOriginAndCsrf(request, deps.systemCfg, deps.auth.session);
    if (!csrf.ok) return errorResponse(403, csrf.reason || "CSRF validation failed");

    const id = safeDecodeParam(starMatch[1]!);
    await deps.rootGuard.assertInsideRoot(id);
    const starred = request.method === "POST";
    await deps.d1.toggleStar(deps.auth.email, id, starred);
    await deps.kvStore.bumpCacheVersion();
    return jsonResponse({ driveId: id, starred });
  }

  // POST or GET /api/sync
  if (path === "/api/sync" && (request.method === "POST" || request.method === "GET")) {
    if (request.method === "POST") {
      const csrf = verifyOriginAndCsrf(request, deps.systemCfg, deps.auth.session);
      if (!csrf.ok) return errorResponse(403, csrf.reason || "CSRF validation failed");
    }
    const summary = await deps.syncEngine.deltaSync();
    queueAutoTranscodeForVideos(summary.newVideoIds);
    const version = await deps.kvStore.getCacheVersion();
    return jsonResponse({ ...summary, version });
  }

  return null;
}
