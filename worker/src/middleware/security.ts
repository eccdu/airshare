import { evaluateEmailAccess, normalizeEmail } from "../auth/accessControl";
import { verifyJwt } from "../auth/crypto";
import { isAdminRole, isSuperAdminRole } from "../auth/rbac";
import type { KvStore } from "../repositories/kvStore";
import type { JwtClaims, SessionRecord, SystemConfig, UserRole } from "../types/domain";
import type { Env } from "../types/env";

export interface AuthenticatedContext {
  sid: string;
  email: string;
  name: string;
  avatarUrl: string;
  role: UserRole;
  session: SessionRecord;
  claims: JwtClaims;
}

export function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

export class BadRequestError extends Error {
  constructor(message = "Invalid request parameter") {
    super(message);
    this.name = "BadRequestError";
  }
}

/**
 * Decodes a percent-encoded URL path segment safely, throwing BadRequestError (HTTP 400)
 * rather than letting malformed `%` sequences surface as HTTP 500 URIError.
 */
export function safeDecodeParam(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new BadRequestError("Malformed URL-encoded parameter");
  }
}

export function errorResponse(
  status: number,
  message: string,
  details?: Record<string, unknown>
): Response {
  return jsonResponse({ error: message, ...(details ?? {}) }, status);
}

export function getClientMeta(request: Request): { ip: string; ua: string } {
  const ip =
    request.headers.get("CF-Connecting-IP") ||
    request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ||
    "0.0.0.0";
  const ua = (request.headers.get("User-Agent") || "Unknown").slice(0, 256);
  return { ip, ua };
}

export function parseCookies(request: Request): Record<string, string> {
  const cookieHeader = request.headers.get("Cookie");
  if (!cookieHeader) return {};
  const result: Record<string, string> = {};
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

export function isAllowedOrigin(origin: string | null, system: SystemConfig): boolean {
  if (!origin) return false;
  return system.allowedOrigins.some(
    (allowed) => allowed.toLowerCase() === origin.toLowerCase()
  );
}

export function applyCorsAndSecurityHeaders(
  response: Response,
  requestOrigin: string | null,
  system: SystemConfig
): Response {
  const headers = new Headers(response.headers);
  if (requestOrigin && isAllowedOrigin(requestOrigin, system)) {
    headers.set("Access-Control-Allow-Origin", requestOrigin);
    headers.set("Access-Control-Allow-Credentials", "true");
    headers.set("Vary", "Origin");
  }
  headers.set(
    "Access-Control-Allow-Methods",
    "GET, POST, PATCH, PUT, DELETE, OPTIONS"
  );
  headers.set(
    "Access-Control-Allow-Headers",
    "Authorization, Content-Type, X-CSRF-Token, X-Admin-Token, Range"
  );
  headers.set(
    "Access-Control-Expose-Headers",
    "Content-Length, Content-Range, Content-Type, Content-Disposition, Accept-Ranges, X-AirShare-Cache"
  );
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function verifyOriginAndCsrf(
  request: Request,
  system: SystemConfig,
  session?: SessionRecord | null
): { ok: boolean; reason?: string } {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return { ok: true };
  }

  const origin = request.headers.get("Origin");
  const apiOrigin = new URL(system.apiPublicUrl).origin;
  if (origin && origin !== apiOrigin && !isAllowedOrigin(origin, system)) {
    return { ok: false, reason: "Origin not allowed" };
  }

  if (session) {
    const csrfHeader = request.headers.get("X-CSRF-Token") || "";
    if (!csrfHeader || csrfHeader !== session.csrfSecret) {
      return { ok: false, reason: "Invalid or missing CSRF token" };
    }
  }

  return { ok: true };
}

export async function authenticateRequest(
  request: Request,
  env: Env,
  kvStore: KvStore,
  options: { allowStreamTicket?: boolean; targetIdForStream?: string } = {}
): Promise<AuthenticatedContext | null> {
  const authHeader = request.headers.get("Authorization") || "";
  const url = new URL(request.url);
  let token = "";
  let usedStreamTicket = false;

  if (authHeader.startsWith("Bearer ")) {
    token = authHeader.slice(7).trim();
  } else if (options.allowStreamTicket) {
    token = url.searchParams.get("st")?.trim() || "";
    usedStreamTicket = Boolean(token);
  }

  if (!token) return null;

  const claims = await verifyJwt(token, env.JWT_SECRET);
  if (!claims) return null;

  if (usedStreamTicket) {
    if (claims.scope !== "stream") return null;
    if (options.targetIdForStream && claims.targetId !== options.targetIdForStream) {
      return null;
    }
  } else if (claims.scope !== "session") {
    return null;
  }

  // Run session, access-control, and admin-role KV reads in a single parallel round-trip
  const [session, accessCfg, admins] = await Promise.all([
    kvStore.getSession(claims.sid),
    kvStore.getAccessConfig(),
    kvStore.getAdmins(),
  ]);
  if (!session) return null;

  // Immediate blocklist & whitelist revocation check
  const superAdminEmail = normalizeEmail(
    env.SUPER_ADMIN_EMAIL || "inboxashikulislam@gmail.com"
  );
  const decision = evaluateEmailAccess(session.email, accessCfg, superAdminEmail);
  if (!decision.allowed) {
    await kvStore.deleteSession(session.sid);
    return null;
  }

  const normalizedEmail = normalizeEmail(session.email);
  const liveRole: UserRole =
    normalizedEmail === superAdminEmail
      ? "super_admin"
      : admins[normalizedEmail]?.role ?? "user";

  return {
    sid: session.sid,
    email: normalizedEmail,
    name: session.name,
    avatarUrl: session.avatarUrl,
    role: liveRole,
    session,
    claims,
  };
}

export async function authenticateAdminSession(
  request: Request,
  env: Env,
  kvStore: KvStore,
  auth: AuthenticatedContext,
  requireSuper = false
): Promise<{ ok: true; role: "admin" | "super_admin" } | { ok: false; response: Response }> {
  const adminToken = request.headers.get("X-Admin-Token")?.trim() || "";
  if (!adminToken) {
    return {
      ok: false,
      response: errorResponse(401, "Admin Panel verification required"),
    };
  }

  const claims = await verifyJwt(adminToken, env.JWT_SECRET);
  if (!claims || claims.scope !== "admin") {
    return {
      ok: false,
      response: errorResponse(401, "Invalid or expired Admin token"),
    };
  }

  if (
    normalizeEmail(claims.sub) !== auth.email ||
    claims.sid !== auth.sid
  ) {
    return {
      ok: false,
      response: errorResponse(403, "Admin token does not match signed-in Google session"),
    };
  }

  const admins = await kvStore.getAdmins();
  const adminRecord = admins[auth.email];
  if (!adminRecord || !isAdminRole(auth.role)) {
    return {
      ok: false,
      response: errorResponse(403, "Account is not authorized as an Administrator"),
    };
  }

  if (requireSuper && !isSuperAdminRole(adminRecord.role)) {
    return {
      ok: false,
      response: errorResponse(403, "Super Admin privileges required for this action"),
    };
  }

  return { ok: true, role: adminRecord.role };
}
