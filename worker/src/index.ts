import { handleScheduledTask } from "./cron/scheduledTasks";
import { RootBoundaryError, RootGuard } from "./drive/rootGuard";
import { SyncEngine } from "./drive/syncEngine";
import { InMemoryRateLimiter } from "./middleware/rateLimiter";
import {
  applyCorsAndSecurityHeaders,
  authenticateRequest,
  BadRequestError,
  errorResponse,
  getClientMeta,
  jsonResponse,
  safeDecodeParam,
} from "./middleware/security";
import { CacheStore } from "./repositories/cacheStore";
import { D1Repo } from "./repositories/d1Repo";
import { KvStore } from "./repositories/kvStore";
import { handleAdminAuthRoutes } from "./routes/adminAuthRoutes";
import {
  handleAdminRoutes,
  handleAdminStorageOAuthCallback,
} from "./routes/adminRoutes";
import { handleAuthRoutes } from "./routes/authRoutes";
import { handleDriveRoutes } from "./routes/driveRoutes";
import { handleShareRoutes } from "./routes/shareRoutes";
import {
  handleInternalTranscodeRoutes,
  handleVideoRenditionRoutes,
} from "./routes/transcodeRoutes";
import { handleTrashRoutes } from "./routes/trashRoutes";
import { handleUploadRoutes } from "./routes/uploadRoutes";
import {
  DriveApiError,
  GoogleDriveStorageProvider,
} from "./storage-provider/googleDriveProvider";
import type { StorageProvider } from "./storage-provider/types";
import type { Env } from "./types/env";

export interface AppOverrides {
  createProvider?: (kvStore: KvStore) => StorageProvider;
  cache?: Cache;
  fetchFn?: typeof fetch;
}

export function createApp(overrides: AppOverrides = {}) {
  const rateLimiter = new InMemoryRateLimiter();
  return {
    async fetch(
      request: Request,
      env: Env,
      ctx?: ExecutionContext
    ): Promise<Response> {
      const kvStore = new KvStore(env);
      const d1 = new D1Repo(env.AIRSHARE_DB);
      const url = new URL(request.url);
      const systemCfg = await kvStore.getSystemConfig(url.origin);
      const requestOrigin = request.headers.get("Origin");
      const { ip, ua } = getClientMeta(request);

      if (request.method === "OPTIONS") {
        return applyCorsAndSecurityHeaders(
          new Response(null, { status: 204 }),
          requestOrigin,
          systemCfg
        );
      }

      const wrap = (res: Response) =>
        applyCorsAndSecurityHeaders(res, requestOrigin, systemCfg);

      try {
        const path = url.pathname;

        // Health endpoint
        if (path === "/" || path === "/health") {
          return wrap(
            jsonResponse({
              service: "AirShare API",
              version: "4.0.0",
              status: "ok",
              timestamp: Date.now(),
            })
          );
        }

        // Rate limit check per IP (in-isolate to preserve KV 1k writes/day free-tier cap)
        const isLiveSyncPath = path === "/api/sync/live";
        const effectiveRateLimit = isLiveSyncPath
          ? Math.max(systemCfg.rateLimitPerMin, 600)
          : systemCfg.rateLimitPerMin;
        const rl = rateLimiter.check(isLiveSyncPath ? `${ip}:live` : ip, effectiveRateLimit);
        if (!rl.allowed) {
          return wrap(
            jsonResponse(
              { error: "Rate limit exceeded. Please retry shortly." },
              429,
              { "Retry-After": "60" }
            )
          );
        }

        // Public Auth routes (/api/auth/*)
        const authRouteRes = await handleAuthRoutes(request, {
          env,
          kvStore,
          d1,
          ip,
          ua,
          fetchFn: overrides.fetchFn,
        });
        if (authRouteRes) return wrap(authRouteRes);

        // Super Admin Drive OAuth callback (authenticated via KV PKCE state)
        if (path === "/api/admin/storage/oauth/callback" && request.method === "GET") {
          return wrap(
            await handleAdminStorageOAuthCallback(request, {
              env,
              kvStore,
              d1,
              ip,
              ua,
              fetchFn: overrides.fetchFn,
            })
          );
        }

        // Internal FFmpeg transcode runner endpoints (authenticated via constant-time TRANSCODE_SECRET)
        if (path.startsWith("/api/internal/transcode/")) {
          const internalProvider = overrides.createProvider
            ? overrides.createProvider(kvStore)
            : new GoogleDriveStorageProvider(kvStore, overrides.fetchFn);
          const internalGuard = new RootGuard(kvStore, d1, internalProvider);
          const internalRes = await handleInternalTranscodeRoutes(request, {
            env,
            kvStore,
            d1,
            provider: internalProvider,
            rootGuard: internalGuard,
            ip,
            ua,
          });
          if (internalRes) return wrap(internalRes);
        }

        // Protected API routes below require verified JWT + active non-blocklisted KV session
        const streamTargetId = path.match(/^\/api\/files\/([^/]+)\/(?:stream|thumbnail)$/)?.[1];
        const auth = await authenticateRequest(request, env, kvStore, {
          allowStreamTicket: Boolean(streamTargetId),
          targetIdForStream: streamTargetId ? safeDecodeParam(streamTargetId) : undefined,
        });

        if (!auth) {
          return wrap(errorResponse(401, "Authentication required"));
        }

        // Admin Panel email+password verification & password rotation
        const adminAuthRes = await handleAdminAuthRoutes(request, {
          env,
          kvStore,
          d1,
          session: auth.session,
          auth,
          liveRole: auth.role,
          ip,
          ua,
        });
        if (adminAuthRes) return wrap(adminAuthRes);

        const provider = overrides.createProvider
          ? overrides.createProvider(kvStore)
          : new GoogleDriveStorageProvider(kvStore, overrides.fetchFn);
        const rootGuard = new RootGuard(kvStore, d1, provider);
        const syncEngine = new SyncEngine(kvStore, d1, provider, rootGuard);
        const cacheStore = new CacheStore(
          systemCfg.apiPublicUrl,
          overrides.cache
        );

        const deps = {
          env,
          kvStore,
          d1,
          cacheStore,
          provider,
          rootGuard,
          syncEngine,
          systemCfg,
          auth,
          ip,
          ua,
          waitUntil: ctx ? (p: Promise<unknown>) => ctx.waitUntil(p) : undefined,
        };

        const routeHandlers = [
          handleAdminRoutes,
          handleUploadRoutes,
          handleTrashRoutes,
          handleShareRoutes,
          (req: Request, routeDeps: typeof deps) =>
            handleVideoRenditionRoutes(req, routeDeps, overrides.fetchFn),
          handleDriveRoutes,
        ];

        for (const handler of routeHandlers) {
          const res = await handler(request, deps);
          if (res) return wrap(res);
        }

        return wrap(errorResponse(404, "Endpoint not found"));
      } catch (err) {
        if (err instanceof BadRequestError) {
          return wrap(errorResponse(400, err.message));
        }
        if (err instanceof RootBoundaryError) {
          return wrap(errorResponse(err.status, err.message));
        }
        if (err instanceof DriveApiError) {
          return wrap(errorResponse(err.status >= 400 && err.status < 600 ? err.status : 502, err.message));
        }
        console.error("Unhandled Worker error:", err);
        return wrap(errorResponse(500, "Internal server error"));
      }
    },

    async scheduled(
      controller: ScheduledController,
      env: Env,
      ctx: ExecutionContext
    ): Promise<void> {
      const kvStore = new KvStore(env);
      const d1 = new D1Repo(env.AIRSHARE_DB);
      const provider = overrides.createProvider
        ? overrides.createProvider(kvStore)
        : new GoogleDriveStorageProvider(kvStore, overrides.fetchFn);
      const rootGuard = new RootGuard(kvStore, d1, provider);
      const syncEngine = new SyncEngine(kvStore, d1, provider, rootGuard);

      ctx.waitUntil(
        handleScheduledTask(controller.cron, env, kvStore, d1, provider, syncEngine)
      );
    },
  };
}

export default createApp();
