import { canMutateItem } from "../auth/rbac";
import { mapStorageItemToIndexed } from "../drive/syncEngine";
import { errorResponse, jsonResponse, verifyOriginAndCsrf } from "../middleware/security";
import type { AuthedRouteDeps } from "./driveRoutes";
import { dispatchGitHubTranscode, isTranscodableVideo } from "./transcodeRoutes";

function splitFilename(name: string): { base: string; ext: string } {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return { base: name, ext: "" };
  return { base: name.slice(0, dot), ext: name.slice(dot) };
}

async function resolveUniqueFilename(
  parentId: string,
  desiredName: string,
  deps: AuthedRouteDeps
): Promise<string> {
  const { base, ext } = splitFilename(desiredName);
  for (let i = 1; i <= 25; i++) {
    const candidate = `${base} (${i})${ext}`;
    const collision = await deps.d1.findActiveByNameInFolder(parentId, candidate);
    if (!collision) return candidate;
  }
  return `${base} (${Date.now()})${ext}`;
}

export async function handleUploadRoutes(
  request: Request,
  deps: AuthedRouteDeps
): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname;
  if (!path.startsWith("/api/uploads/")) return null;
  const storageCfg = await deps.kvStore.getStorageConfig();

  if (path === "/api/uploads/session" && request.method === "POST") {
    const csrf = verifyOriginAndCsrf(request, deps.systemCfg, deps.auth.session);
    if (!csrf.ok) return errorResponse(403, csrf.reason || "CSRF validation failed");

    const body = (await request.json().catch(() => ({}))) as {
      parentId?: string;
      name?: string;
      mimeType?: string;
      sizeBytes?: number;
      conflictPolicy?: "overwrite" | "keep_both";
    };

    const name = body.name?.trim();
    if (!name) return errorResponse(400, "Filename is required");

    const rawSize = body.sizeBytes === undefined ? 0 : body.sizeBytes;
    if (
      typeof rawSize !== "number" ||
      !Number.isFinite(rawSize) ||
      !Number.isInteger(rawSize) ||
      rawSize < 0
    ) {
      return errorResponse(400, "sizeBytes must be a non-negative integer");
    }
    const sizeBytes = rawSize;

    const parentId =
      !body.parentId || body.parentId === "root"
        ? storageCfg.rootFolderId
        : body.parentId;
    await deps.rootGuard.assertInsideRoot(parentId);

    const mimeType = body.mimeType || "application/octet-stream";
    const origin =
      request.headers.get("Origin") || new URL(deps.env.FRONTEND_URL).origin;

    const existing = await deps.d1.findActiveByNameInFolder(parentId, name);

    if (existing && !body.conflictPolicy) {
      const canOverwrite = canMutateItem(existing, deps.auth.email, deps.auth.role);
      return errorResponse(409, "A file with this name already exists in this folder", {
        conflict: true,
        existingFile: existing,
        canOverwrite,
      });
    }

    if (existing && body.conflictPolicy === "overwrite") {
      if (!canMutateItem(existing, deps.auth.email, deps.auth.role)) {
        return errorResponse(
          403,
          "Permission denied: regular users cannot overwrite another user's or pre-existing file."
        );
      }

      const { sessionUri } = await deps.provider.createResumableUploadSession({
        mode: "overwrite",
        targetFileId: existing.driveId,
        name: existing.name,
        mimeType,
        parentId,
        sizeBytes,
        origin,
        appProperties: {
          as_up: existing.uploadedBy || deps.auth.email,
        },
      });

      return jsonResponse({
        sessionUri,
        mode: "overwrite",
        resolvedName: existing.name,
        targetFileId: existing.driveId,
        chunkSizeBytes: deps.systemCfg.uploadChunkBytes,
      });
    }

    const resolvedName = existing
      ? await resolveUniqueFilename(parentId, name, deps)
      : name;

    const { sessionUri } = await deps.provider.createResumableUploadSession({
      mode: "create",
      name: resolvedName,
      mimeType,
      parentId,
      sizeBytes,
      origin,
      appProperties: {
        as_up: deps.auth.email,
      },
    });

    return jsonResponse({
      sessionUri,
      mode: "create",
      resolvedName,
      parentId,
      chunkSizeBytes: deps.systemCfg.uploadChunkBytes,
    });
  }

  if (path === "/api/uploads/complete" && request.method === "POST") {
    const csrf = verifyOriginAndCsrf(request, deps.systemCfg, deps.auth.session);
    if (!csrf.ok) return errorResponse(403, csrf.reason || "CSRF validation failed");

    const body = (await request.json().catch(() => ({}))) as {
      driveId?: string;
      parentId?: string;
      mode?: "create" | "overwrite";
    };

    if (!body.driveId) return errorResponse(400, "Missing uploaded driveId");
    const { item } = await deps.rootGuard.assertInsideRoot(body.driveId);

    if (item.mimeType === "application/vnd.google-apps.folder") {
      return errorResponse(400, "Folders cannot be completed via file upload completion");
    }

    const driveOwner = item.appProperties.as_up?.trim().toLowerCase() || null;
    if (deps.auth.role === "user") {
      if (!driveOwner || driveOwner !== deps.auth.email) {
        return errorResponse(
          403,
          "Permission denied: cannot claim ownership of pre-existing or another user's Drive file."
        );
      }
    }

    const fallbackParent =
      !body.parentId || body.parentId === "root"
        ? storageCfg.rootFolderId
        : body.parentId;
    const indexed = mapStorageItemToIndexed(item, fallbackParent);
    if (!indexed.uploadedBy && deps.auth.role !== "user") {
      indexed.uploadedBy = driveOwner;
    }

    await deps.d1.upsertItems([indexed]);
    await deps.kvStore.bumpCacheVersion();
    await Promise.all([
      deps.d1.incrementDailyStat("uploads", deps.auth.email),
      deps.d1.recordActivity({
        driveId: indexed.driveId,
        itemName: indexed.name,
        isFolder: indexed.isFolder,
        eventType: body.mode === "overwrite" ? "modify" : "upload",
        actorEmail: deps.auth.email,
      }),
      deps.d1.recordAuditLog({
        userEmail: deps.auth.email,
        action: body.mode === "overwrite" ? "upload_overwrite" : "upload",
        targetId: indexed.driveId,
        targetName: indexed.name,
        details: { sizeBytes: indexed.sizeBytes, parentId: indexed.parentId },
        ipAddress: deps.ip,
        userAgent: deps.ua,
      }),
    ]);

    // Automatically trigger background 360p/480p/720p FFmpeg transcoding for uploaded videos
    if (
      isTranscodableVideo(indexed.mimeType, indexed.name) &&
      deps.env.GITHUB_TRANSCODE_TOKEN?.trim() &&
      deps.env.TRANSCODE_SECRET?.trim()
    ) {
      const triggerTranscode = async () => {
        const res = await dispatchGitHubTranscode(deps.env, indexed.driveId);
        if (res.dispatched) {
          await deps.d1.upsertTranscodeJob({
            sourceDriveId: indexed.driveId,
            sourceModifiedTime: indexed.modifiedTime,
            status: "queued",
            sourceWidth: 0,
            sourceHeight: 0,
            durationSec: 0,
            errorMessage: null,
            requestedBy: deps.auth.email,
            updatedAt: Date.now(),
          });
        }
      };
      if (deps.waitUntil) deps.waitUntil(triggerTranscode().catch(() => undefined));
      else await triggerTranscode().catch(() => undefined);
    }

    return jsonResponse({ item: indexed });
  }

  return null;
}
