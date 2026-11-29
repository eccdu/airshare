import { RENDITIONS_FOLDER_NAME } from "../drive/syncEngine";
import type { RootGuard } from "../drive/rootGuard";
import {
  errorResponse,
  jsonResponse,
  safeDecodeParam,
  verifyOriginAndCsrf,
} from "../middleware/security";
import type { D1Repo } from "../repositories/d1Repo";
import type { KvStore } from "../repositories/kvStore";
import type { StorageProvider } from "../storage-provider/types";
import type {
  VideoQualityLabel,
  VideoRenditionRecord,
  VideoTranscodeStatus,
} from "../types/domain";
import type { Env } from "../types/env";
import type { AuthedRouteDeps } from "./driveRoutes";

const VIDEO_EXTENSIONS = new Set([
  "mp4",
  "mkv",
  "mov",
  "webm",
  "m4v",
  "avi",
  "wmv",
  "flv",
]);

const VALID_QUALITIES = new Set<VideoQualityLabel>(["360p", "480p", "720p"]);
const FOLDER_MIME = "application/vnd.google-apps.folder";

export function isTranscodableVideo(mimeType: string, name: string): boolean {
  if (mimeType.toLowerCase().startsWith("video/")) return true;
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return false;
  const ext = name.slice(dot + 1).toLowerCase();
  return VIDEO_EXTENSIONS.has(ext);
}

async function constantTimeSecretMatch(a: string, b: string): Promise<boolean> {
  if (!a || !b) return false;
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  const ba = new Uint8Array(ha);
  const bb = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < ba.length; i++) {
    diff |= ba[i]! ^ bb[i]!;
  }
  return diff === 0;
}

export async function ensureRenditionsFolder(
  kvStore: KvStore,
  provider: StorageProvider
): Promise<string> {
  const cachedId = await kvStore.getRenditionsFolderId();
  if (cachedId) {
    const existing = await provider.getItem(cachedId).catch(() => null);
    if (existing && !existing.trashed && existing.mimeType === FOLDER_MIME) {
      return existing.id;
    }
  }

  const cfg = await kvStore.getStorageConfig();
  let pageToken: string | undefined;
  do {
    const page = await provider.listChildren(cfg.rootFolderId, pageToken);
    for (const item of page.items) {
      if (
        !item.trashed &&
        item.mimeType === FOLDER_MIME &&
        (item.name === RENDITIONS_FOLDER_NAME || item.appProperties?.as_sys === "renditions")
      ) {
        await kvStore.setRenditionsFolderId(item.id);
        return item.id;
      }
    }
    pageToken = page.nextPageToken;
  } while (pageToken);

  const created = await provider.createFolder(RENDITIONS_FOLDER_NAME, cfg.rootFolderId, {
    as_sys: "renditions",
  });
  await kvStore.setRenditionsFolderId(created.id);
  return created.id;
}

export async function dispatchGitHubTranscode(
  env: Env,
  sourceDriveId: string,
  fetchFn?: typeof fetch
): Promise<{ dispatched: boolean; reason?: string }> {
  const ghToken = env.GITHUB_TRANSCODE_TOKEN?.trim();
  const callbackSecret = env.TRANSCODE_SECRET?.trim();
  if (!ghToken || !callbackSecret) {
    return {
      dispatched: false,
      reason:
        "Automatic transcode dispatch is not configured (set GITHUB_TRANSCODE_TOKEN and TRANSCODE_SECRET on the Worker).",
    };
  }

  const repo = (env.GITHUB_REPO || "eccdu/airshare").trim();
  const doFetch = fetchFn ?? ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init));
  const dispatchUrl = `https://api.github.com/repos/${repo}/actions/workflows/transcode-video.yml/dispatches`;

  const res = await doFetch(dispatchUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${ghToken}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "AirShare-Worker/4.0",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      ref: "main",
      inputs: {
        source_drive_id: sourceDriveId,
      },
    }),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    return {
      dispatched: false,
      reason: `GitHub Actions dispatch failed (${res.status}): ${text.slice(0, 200)}`,
    };
  }
  return { dispatched: true };
}

export async function cleanupVideoRenditions(
  sourceDriveIds: string[],
  d1: D1Repo,
  provider: StorageProvider
): Promise<void> {
  if (sourceDriveIds.length === 0) return;
  const removed = await d1.deleteVideoRenditionsForSources(sourceDriveIds);
  for (const r of removed) {
    await provider.deletePermanently(r.renditionDriveId).catch(() => undefined);
  }
}

export interface InternalTranscodeDeps {
  env: Env;
  kvStore: KvStore;
  d1: D1Repo;
  provider: StorageProvider;
  rootGuard: RootGuard;
  ip: string;
  ua: string;
}

/**
 * Internal endpoints called exclusively by the GitHub Actions FFmpeg transcoder workflow.
 * Protected by constant-time Bearer `TRANSCODE_SECRET` verification + RootGuard isolation.
 */
export async function handleInternalTranscodeRoutes(
  request: Request,
  deps: InternalTranscodeDeps
): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname;
  if (!path.startsWith("/api/internal/transcode/")) return null;

  const expectedSecret = deps.env.TRANSCODE_SECRET?.trim() || "";
  if (!expectedSecret) {
    return errorResponse(503, "Transcode service secret is not configured");
  }

  const authHeader = request.headers.get("Authorization") || "";
  const presented = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const matched = await constantTimeSecretMatch(presented, expectedSecret);
  if (!matched) {
    return errorResponse(401, "Unauthorized transcode worker request");
  }

  // POST /api/internal/transcode/begin
  if (path === "/api/internal/transcode/begin" && request.method === "POST") {
    const body = (await request.json().catch(() => ({}))) as { sourceDriveId?: string };
    const sourceDriveId = body.sourceDriveId?.trim();
    if (!sourceDriveId) return errorResponse(400, "Missing sourceDriveId");

    const { item } = await deps.rootGuard.assertInsideRoot(sourceDriveId);
    if (!isTranscodableVideo(item.mimeType, item.name)) {
      return errorResponse(400, "Target file is not a video");
    }

    const [renditionsFolderId, existingRenditions] = await Promise.all([
      ensureRenditionsFolder(deps.kvStore, deps.provider),
      deps.d1.listVideoRenditions(sourceDriveId),
    ]);

    await deps.d1.upsertTranscodeJob({
      sourceDriveId,
      sourceModifiedTime: item.modifiedTime,
      status: "processing",
      sourceWidth: 0,
      sourceHeight: 0,
      durationSec: 0,
      errorMessage: null,
      requestedBy: "github-actions",
      updatedAt: Date.now(),
    });

    return jsonResponse({
      source: {
        driveId: item.id,
        name: item.name,
        mimeType: item.mimeType,
        sizeBytes: item.sizeBytes,
        modifiedTime: item.modifiedTime,
      },
      renditionsFolderId,
      existingRenditions,
    });
  }

  // GET /api/internal/transcode/source/:id -> zero-copy stream for FFmpeg runner
  const sourceMatch = path.match(/^\/api\/internal\/transcode\/source\/([^/]+)$/);
  if (sourceMatch && request.method === "GET") {
    const sourceDriveId = safeDecodeParam(sourceMatch[1]!);
    await deps.rootGuard.assertInsideRoot(sourceDriveId);
    const rangeHeader = request.headers.get("Range");
    const upstream = await deps.provider.streamFile(sourceDriveId, rangeHeader);
    const headers = new Headers();
    for (const hName of ["Content-Type", "Content-Length", "Content-Range", "Accept-Ranges"]) {
      const v = upstream.headers.get(hName);
      if (v) headers.set(hName, v);
    }
    if (!headers.has("Accept-Ranges")) headers.set("Accept-Ranges", "bytes");
    return new Response(upstream.body, { status: upstream.status, headers });
  }

  // POST /api/internal/transcode/upload-session -> creates single-use Drive resumable upload URI inside .airshare_renditions
  if (path === "/api/internal/transcode/upload-session" && request.method === "POST") {
    const body = (await request.json().catch(() => ({}))) as {
      sourceDriveId?: string;
      quality?: VideoQualityLabel;
      sizeBytes?: number;
      existingRenditionDriveId?: string;
    };

    const sourceDriveId = body.sourceDriveId?.trim();
    const quality = body.quality;
    const sizeBytes = body.sizeBytes;
    if (!sourceDriveId || !quality || !VALID_QUALITIES.has(quality)) {
      return errorResponse(400, "Invalid sourceDriveId or quality");
    }
    if (
      typeof sizeBytes !== "number" ||
      !Number.isFinite(sizeBytes) ||
      !Number.isInteger(sizeBytes) ||
      sizeBytes <= 0
    ) {
      return errorResponse(400, "sizeBytes must be a positive integer");
    }

    await deps.rootGuard.assertInsideRoot(sourceDriveId);
    const renditionsFolderId = await ensureRenditionsFolder(deps.kvStore, deps.provider);
    const filename = `${sourceDriveId}_${quality}.mp4`;

    let overwriteId: string | undefined;
    if (body.existingRenditionDriveId) {
      const existing = await deps.d1.listVideoRenditions(sourceDriveId);
      const match = existing.find(
        (r) =>
          r.quality === quality && r.renditionDriveId === body.existingRenditionDriveId
      );
      if (match) {
        const live = await deps.provider.getItem(match.renditionDriveId).catch(() => null);
        if (live && !live.trashed) {
          overwriteId = match.renditionDriveId;
        }
      }
    }

    const origin = new URL(deps.env.DEFAULT_API_PUBLIC_URL || url.origin).origin;
    const { sessionUri } = await deps.provider.createResumableUploadSession({
      mode: overwriteId ? "overwrite" : "create",
      targetFileId: overwriteId,
      name: filename,
      mimeType: "video/mp4",
      parentId: renditionsFolderId,
      sizeBytes,
      origin,
      appProperties: {
        as_sys: "rendition",
        as_src: sourceDriveId,
        as_q: quality,
      },
    });

    return jsonResponse({
      sessionUri,
      mode: overwriteId ? "overwrite" : "create",
      filename,
      renditionsFolderId,
    });
  }

  // POST /api/internal/transcode/complete
  if (path === "/api/internal/transcode/complete" && request.method === "POST") {
    const body = (await request.json().catch(() => ({}))) as {
      sourceDriveId?: string;
      status?: VideoTranscodeStatus;
      sourceWidth?: number;
      sourceHeight?: number;
      durationSec?: number;
      errorMessage?: string | null;
      renditions?: Array<{
        quality: VideoQualityLabel;
        renditionDriveId: string;
        width?: number;
        height?: number;
        sizeBytes?: number;
        bitrateKbps?: number;
        durationSec?: number;
      }>;
    };

    const sourceDriveId = body.sourceDriveId?.trim();
    const status = body.status;
    if (!sourceDriveId || !status) {
      return errorResponse(400, "Missing sourceDriveId or status");
    }

    const { item } = await deps.rootGuard.assertInsideRoot(sourceDriveId);
    const now = Date.now();
    const validatedRenditions: VideoRenditionRecord[] = [];

    if (Array.isArray(body.renditions)) {
      for (const r of body.renditions) {
        if (!r || !VALID_QUALITIES.has(r.quality) || !r.renditionDriveId) continue;
        const { item: rendItem } = await deps.rootGuard.assertInsideRoot(r.renditionDriveId);
        validatedRenditions.push({
          sourceDriveId,
          quality: r.quality,
          renditionDriveId: rendItem.id,
          width: Math.max(0, Math.round(Number(r.width ?? 0))),
          height: Math.max(0, Math.round(Number(r.height ?? 0))),
          sizeBytes:
            Number(r.sizeBytes ?? 0) > 0
              ? Math.round(Number(r.sizeBytes))
              : rendItem.sizeBytes,
          bitrateKbps: Math.max(0, Math.round(Number(r.bitrateKbps ?? 0))),
          durationSec: Math.max(0, Number(r.durationSec ?? body.durationSec ?? 0)),
          updatedAt: now,
        });
      }
    }

    if (validatedRenditions.length > 0) {
      await deps.d1.upsertVideoRenditions(validatedRenditions);
    }

    await deps.d1.upsertTranscodeJob({
      sourceDriveId,
      sourceModifiedTime: item.modifiedTime,
      status,
      sourceWidth: Math.max(0, Math.round(Number(body.sourceWidth ?? 0))),
      sourceHeight: Math.max(0, Math.round(Number(body.sourceHeight ?? 0))),
      durationSec: Math.max(0, Number(body.durationSec ?? 0)),
      errorMessage: body.errorMessage ? String(body.errorMessage).slice(0, 500) : null,
      requestedBy: "github-actions",
      updatedAt: now,
    });

    await deps.kvStore.bumpCacheVersion();
    await deps.d1.recordAuditLog({
      userEmail: "system@airshare",
      action: "video_transcoded",
      targetId: sourceDriveId,
      targetName: item.name,
      details: {
        status,
        qualities: validatedRenditions.map((r) => ({
          quality: r.quality,
          sizeBytes: r.sizeBytes,
          bitrateKbps: r.bitrateKbps,
        })),
        errorMessage: body.errorMessage ?? null,
      },
      ipAddress: deps.ip,
      userAgent: deps.ua,
    });

    return jsonResponse({ ok: true, count: validatedRenditions.length });
  }

  return errorResponse(404, "Internal transcode endpoint not found");
}

/**
 * Authenticated user endpoints:
 * - GET  /api/files/:id/renditions
 * - POST /api/files/:id/transcode
 */
export async function handleVideoRenditionRoutes(
  request: Request,
  deps: AuthedRouteDeps,
  fetchFn?: typeof fetch
): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname;

  // GET /api/files/:id/renditions
  const listMatch = path.match(/^\/api\/files\/([^/]+)\/renditions$/);
  if (listMatch && request.method === "GET") {
    const id = safeDecodeParam(listMatch[1]!);

    // Fast path: if file is already indexed in D1 (synced strictly inside root), skip live Drive call
    const indexed = await deps.d1.getItemById(id);
    if (!indexed) {
      await deps.rootGuard.assertInsideRoot(id);
    }

    const [renditions, job] = await Promise.all([
      deps.d1.listVideoRenditions(id),
      deps.d1.getTranscodeJob(id),
    ]);

    return jsonResponse({
      sourceDriveId: id,
      job,
      renditions: renditions.map((r) => ({
        quality: r.quality,
        driveId: r.renditionDriveId,
        width: r.width,
        height: r.height,
        sizeBytes: r.sizeBytes,
        bitrateKbps: r.bitrateKbps,
        durationSec: r.durationSec,
        updatedAt: r.updatedAt,
      })),
      autoTranscodeConfigured: Boolean(
        deps.env.GITHUB_TRANSCODE_TOKEN?.trim() && deps.env.TRANSCODE_SECRET?.trim()
      ),
    });
  }

  // POST /api/files/:id/transcode
  const triggerMatch = path.match(/^\/api\/files\/([^/]+)\/transcode$/);
  if (triggerMatch && request.method === "POST") {
    const csrf = verifyOriginAndCsrf(request, deps.systemCfg, deps.auth.session);
    if (!csrf.ok) return errorResponse(403, csrf.reason || "CSRF validation failed");

    const id = safeDecodeParam(triggerMatch[1]!);
    const { item } = await deps.rootGuard.assertInsideRoot(id);
    if (!isTranscodableVideo(item.mimeType, item.name)) {
      return errorResponse(400, "Only video files can be transcoded");
    }

    const existingJob = await deps.d1.getTranscodeJob(id);
    const now = Date.now();
    if (
      existingJob &&
      (existingJob.status === "queued" || existingJob.status === "processing") &&
      now - existingJob.updatedAt < 5 * 60_000
    ) {
      return jsonResponse(
        { status: existingJob.status, job: existingJob, alreadyRunning: true },
        202
      );
    }

    const dispatch = await dispatchGitHubTranscode(deps.env, id, fetchFn);
    if (!dispatch.dispatched) {
      return errorResponse(503, dispatch.reason || "Transcode dispatch unavailable");
    }

    const job = {
      sourceDriveId: id,
      sourceModifiedTime: item.modifiedTime,
      status: "queued" as const,
      sourceWidth: existingJob?.sourceWidth ?? 0,
      sourceHeight: existingJob?.sourceHeight ?? 0,
      durationSec: existingJob?.durationSec ?? 0,
      errorMessage: null,
      requestedBy: deps.auth.email,
      updatedAt: now,
    };
    await deps.d1.upsertTranscodeJob(job);

    return jsonResponse({ status: "queued", job }, 202);
  }

  return null;
}
