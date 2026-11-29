import { randomToken } from "../auth/crypto";
import { canMutateItem } from "../auth/rbac";
import { errorResponse, jsonResponse, verifyOriginAndCsrf } from "../middleware/security";
import type { AuthedRouteDeps } from "./driveRoutes";

export async function handleShareRoutes(
  request: Request,
  deps: AuthedRouteDeps
): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname;

  // POST /api/shares -> generate native Google Drive public link
  if (path === "/api/shares" && request.method === "POST") {
    const csrf = verifyOriginAndCsrf(request, deps.systemCfg, deps.auth.session);
    if (!csrf.ok) return errorResponse(403, csrf.reason || "CSRF validation failed");

    const body = (await request.json().catch(() => ({}))) as { driveId?: string };
    if (!body.driveId) return errorResponse(400, "Missing driveId");

    await deps.rootGuard.assertInsideRoot(body.driveId);
    const item = await deps.d1.getItemById(body.driveId, deps.auth.email);
    if (!item) return errorResponse(404, "Item not found");

    if (!canMutateItem(item, deps.auth.email, deps.auth.role)) {
      return errorResponse(
        403,
        "Permission denied: only the uploader or an administrator can create public sharing links."
      );
    }

    const existingShare = await deps.d1.getShareByDriveId(body.driveId);
    if (existingShare) {
      return jsonResponse({ share: existingShare });
    }

    const { permissionId, webViewLink } = await deps.provider.createPublicPermission(
      body.driveId
    );
    const share = {
      id: randomToken(16),
      driveId: body.driveId,
      targetType: (item.isFolder ? "folder" : "file") as "file" | "folder",
      driveLink: webViewLink,
      permissionId,
      createdBy: deps.auth.email,
      createdAt: Date.now(),
    };

    await deps.d1.upsertShare(share);
    await deps.kvStore.bumpCacheVersion();
    await deps.d1.recordAuditLog({
      userEmail: deps.auth.email,
      action: "permission_change",
      targetId: body.driveId,
      targetName: item.name,
      details: { shareAction: "create_public_link", driveLink: webViewLink },
      ipAddress: deps.ip,
      userAgent: deps.ua,
    });

    return jsonResponse({ share }, 201);
  }

  // DELETE /api/shares/:driveId -> revoke public link
  const revokeMatch = path.match(/^\/api\/shares\/([^/]+)$/);
  if (revokeMatch && request.method === "DELETE") {
    const csrf = verifyOriginAndCsrf(request, deps.systemCfg, deps.auth.session);
    if (!csrf.ok) return errorResponse(403, csrf.reason || "CSRF validation failed");

    const driveId = decodeURIComponent(revokeMatch[1]!);
    await deps.rootGuard.assertInsideRoot(driveId);
    const item = await deps.d1.getItemById(driveId, deps.auth.email);
    if (!item) return errorResponse(404, "Item not found");

    if (!canMutateItem(item, deps.auth.email, deps.auth.role)) {
      return errorResponse(
        403,
        "Permission denied: only the uploader or an administrator can revoke public sharing links."
      );
    }

    const share = await deps.d1.getShareByDriveId(driveId);
    if (share) {
      await deps.provider.revokePermission(driveId, share.permissionId);
      await deps.d1.deleteShareByDriveId(driveId);
      await deps.kvStore.bumpCacheVersion();
      await deps.d1.recordAuditLog({
        userEmail: deps.auth.email,
        action: "permission_change",
        targetId: driveId,
        targetName: item.name,
        details: { shareAction: "revoke_public_link" },
        ipAddress: deps.ip,
        userAgent: deps.ua,
      });
    }

    return jsonResponse({ ok: true });
  }

  return null;
}
