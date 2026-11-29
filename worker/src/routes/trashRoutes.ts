import {
  canPermanentlyDelete,
  canRestoreFromTrash,
  canSoftDeleteItem,
  isAdminRole,
} from "../auth/rbac";
import { resolveVerifiedItem } from "../drive/resolveItem";
import { mapStorageItemToIndexed } from "../drive/syncEngine";
import {
  errorResponse,
  jsonResponse,
  safeDecodeParam,
  verifyOriginAndCsrf,
} from "../middleware/security";
import type { SortField, SortOrder } from "../repositories/d1Repo";
import type { AuthedRouteDeps } from "./driveRoutes";
import { cleanupVideoRenditions } from "./transcodeRoutes";

export async function handleTrashRoutes(
  request: Request,
  deps: AuthedRouteDeps
): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname;
  const isTrashRoute =
    path === "/api/trash" ||
    path.startsWith("/api/trash/") ||
    (request.method === "DELETE" && /^\/api\/items\/[^/]+$/.test(path));
  if (!isTrashRoute) return null;

  const storageCfg = await deps.kvStore.getStorageConfig();

  // DELETE /api/items/:id -> soft delete to Trash
  const softDeleteMatch = path.match(/^\/api\/items\/([^/]+)$/);
  if (softDeleteMatch && request.method === "DELETE") {
    const csrf = verifyOriginAndCsrf(request, deps.systemCfg, deps.auth.session);
    if (!csrf.ok) return errorResponse(403, csrf.reason || "CSRF validation failed");

    const id = safeDecodeParam(softDeleteMatch[1]!);
    if (id === storageCfg.rootFolderId) {
      return errorResponse(403, "Cannot delete the AirShare root folder");
    }

    const item = await resolveVerifiedItem(id, deps.rootGuard, deps.d1, deps.auth.email);
    if (item.isFolder && !isAdminRole(deps.auth.role)) {
      await deps.syncEngine.deltaSync().catch(() => undefined);
    }

    const check = await canSoftDeleteItem(item, deps.auth.email, deps.auth.role, deps.d1);
    if (!check.allowed) {
      return errorResponse(check.status, check.message);
    }

    const now = Date.now();
    const trashedDriveItem = await deps.provider.trashItem(id, {
      as_up: item.uploadedBy || "",
      as_tb: deps.auth.email,
      as_ta: String(now),
    });
    const indexed = mapStorageItemToIndexed(trashedDriveItem, item.parentId, now);
    indexed.isTrashed = true;
    indexed.trashedBy = deps.auth.email;
    indexed.trashedAt = now;
    indexed.uploadedBy = item.uploadedBy;

    const affectedIds = [id];
    if (item.isFolder) {
      const descendants = await deps.d1.listActiveDescendants(id);
      for (const d of descendants) affectedIds.push(d.driveId);
    }

    await deps.d1.upsertItems([indexed]);
    await deps.d1.markTrashed(affectedIds, deps.auth.email, now);
    await deps.kvStore.bumpCacheVersion();
    await Promise.all([
      deps.d1.recordAuditLog({
        userEmail: deps.auth.email,
        action: "delete",
        targetId: id,
        targetName: item.name,
        details: { softDelete: true, affectedCount: affectedIds.length },
        ipAddress: deps.ip,
        userAgent: deps.ua,
      }),
      deps.d1.recordActivity({
        driveId: id,
        itemName: item.name,
        isFolder: item.isFolder,
        eventType: "delete",
        actorEmail: deps.auth.email,
      }),
    ]);

    return jsonResponse({ deletedIds: affectedIds });
  }

  // GET /api/trash -> scoped for regular users, cumulative for Admin / Super Admin
  if (path === "/api/trash" && request.method === "GET") {
    await deps.syncEngine.deltaSync({ minIntervalMs: 2000 }).catch(() => undefined);
    const sortField = (url.searchParams.get("sort") || "modified") as SortField;
    const sortOrder: SortOrder = url.searchParams.get("order") === "asc" ? "asc" : "desc";
    const limit = Math.max(1, Math.min(250, Number(url.searchParams.get("limit") || "100")));
    const offset = Math.max(0, Number(url.searchParams.get("offset") || "0"));

    const [res, totalStorageUsedBytes] = await Promise.all([
      deps.d1.listTrash({
        userEmail: deps.auth.email,
        isAdmin: isAdminRole(deps.auth.role),
        sortField,
        sortOrder,
        limit,
        offset,
      }),
      deps.d1.getTotalStorageUsedBytes(),
    ]);
    return jsonResponse({ ...res, totalStorageUsedBytes });
  }

  // POST /api/trash/:id/restore
  const restoreMatch = path.match(/^\/api\/trash\/([^/]+)\/restore$/);
  if (restoreMatch && request.method === "POST") {
    const csrf = verifyOriginAndCsrf(request, deps.systemCfg, deps.auth.session);
    if (!csrf.ok) return errorResponse(403, csrf.reason || "CSRF validation failed");

    const id = safeDecodeParam(restoreMatch[1]!);
    const item = await resolveVerifiedItem(id, deps.rootGuard, deps.d1, deps.auth.email);
    if (!item.isTrashed) {
      return errorResponse(404, "Trashed item not found");
    }

    if (!canRestoreFromTrash(item, deps.auth.email, deps.auth.role)) {
      return errorResponse(
        403,
        "Permission denied: you can only restore items from your own Trash."
      );
    }

    const restoredDriveItem = await deps.provider.restoreItem(id);
    const indexed = mapStorageItemToIndexed(restoredDriveItem, item.parentId);
    indexed.isTrashed = false;
    indexed.trashedBy = null;
    indexed.trashedAt = null;
    indexed.uploadedBy = item.uploadedBy;

    const idsToRestore = [id];
    if (item.isFolder) {
      const descendants = await deps.d1.listDescendantsAnyState(
        id,
        item.trashedAt ?? undefined
      );
      for (const d of descendants) idsToRestore.push(d.driveId);
    }

    await deps.d1.upsertItems([indexed]);
    await deps.d1.restoreFromTrash(idsToRestore);
    await deps.kvStore.bumpCacheVersion();
    await Promise.all([
      deps.d1.recordAuditLog({
        userEmail: deps.auth.email,
        action: "restore",
        targetId: id,
        targetName: item.name,
        ipAddress: deps.ip,
        userAgent: deps.ua,
      }),
      deps.d1.recordActivity({
        driveId: id,
        itemName: item.name,
        isFolder: item.isFolder,
        eventType: "restore",
        actorEmail: deps.auth.email,
      }),
    ]);

    return jsonResponse({ item: indexed });
  }

  // DELETE /api/trash/:id/permanent -> Admin & Super Admin ONLY
  const permDeleteMatch = path.match(/^\/api\/trash\/([^/]+)\/permanent$/);
  if (permDeleteMatch && request.method === "DELETE") {
    const csrf = verifyOriginAndCsrf(request, deps.systemCfg, deps.auth.session);
    if (!csrf.ok) return errorResponse(403, csrf.reason || "CSRF validation failed");

    if (!canPermanentlyDelete(deps.auth.role)) {
      return errorResponse(
        403,
        "Permission denied: only Admins and Super Admin may permanently delete items from Trash."
      );
    }

    const id = safeDecodeParam(permDeleteMatch[1]!);
    if (id === storageCfg.rootFolderId) {
      return errorResponse(403, "Cannot delete the AirShare root folder");
    }

    const item = await resolveVerifiedItem(id, deps.rootGuard, deps.d1, deps.auth.email);
    const idsToDelete = [id];
    if (item.isFolder) {
      const descendants = await deps.d1.listDescendantsAnyState(id);
      for (const d of descendants) idsToDelete.push(d.driveId);
    }

    await deps.provider.deletePermanently(id);
    await cleanupVideoRenditions(idsToDelete, deps.d1, deps.provider);
    await deps.d1.deletePermanently(idsToDelete);
    await deps.kvStore.bumpCacheVersion();
    await deps.d1.recordAuditLog({
      userEmail: deps.auth.email,
      action: "permanent_delete",
      targetId: id,
      targetName: item.name,
      ipAddress: deps.ip,
      userAgent: deps.ua,
    });

    return jsonResponse({ permanentlyDeletedId: id });
  }

  return null;
}
