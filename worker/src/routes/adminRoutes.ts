import { evaluateEmailAccess, normalizeEmail } from "../auth/accessControl";
import { generatePkcePair, randomToken } from "../auth/crypto";
import {
  authenticateAdminSession,
  errorResponse,
  jsonResponse,
  safeDecodeParam,
  verifyOriginAndCsrf,
} from "../middleware/security";
import type { D1Repo } from "../repositories/d1Repo";
import type { KvStore } from "../repositories/kvStore";
import type { AccessControlConfig, SystemConfig } from "../types/domain";
import type { Env } from "../types/env";
import type { AuthedRouteDeps } from "./driveRoutes";

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";

export async function handleAdminRoutes(
  request: Request,
  deps: AuthedRouteDeps
): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname;
  if (!path.startsWith("/api/admin/")) return null;

  // Read-only / Admin + Super Admin endpoints
  if (path === "/api/admin/stats" && request.method === "GET") {
    const check = await authenticateAdminSession(
      request,
      deps.env,
      deps.kvStore,
      deps.auth,
      false
    );
    if (!check.ok) return check.response;

    const admins = await deps.kvStore.getAdmins();
    const stats = await deps.d1.getDashboardStats(Object.keys(admins).length);
    return jsonResponse({ stats });
  }

  if (path === "/api/admin/audit-logs" && request.method === "GET") {
    const check = await authenticateAdminSession(
      request,
      deps.env,
      deps.kvStore,
      deps.auth,
      false
    );
    if (!check.ok) return check.response;

    const action = url.searchParams.get("action") || undefined;
    const userEmail = url.searchParams.get("user") || undefined;
    const limit = Math.max(1, Math.min(200, Number(url.searchParams.get("limit") || "50")));
    const offset = Math.max(0, Number(url.searchParams.get("offset") || "0"));
    const result = await deps.d1.listAuditLogs({ action, userEmail, limit, offset });
    return jsonResponse(result);
  }

  // Super Admin ONLY routes below
  const requireSuper = async () => {
    const csrf = verifyOriginAndCsrf(request, deps.systemCfg, deps.auth.session);
    if (!csrf.ok) {
      return {
        ok: false as const,
        response: errorResponse(403, csrf.reason || "CSRF validation failed"),
      };
    }
    return authenticateAdminSession(request, deps.env, deps.kvStore, deps.auth, true);
  };

  if (path === "/api/admin/access" && request.method === "GET") {
    const check = await authenticateAdminSession(
      request,
      deps.env,
      deps.kvStore,
      deps.auth,
      true
    );
    if (!check.ok) return check.response;
    const access = await deps.kvStore.getAccessConfig();
    return jsonResponse({ access });
  }

  if (path === "/api/admin/access" && request.method === "PUT") {
    const check = await requireSuper();
    if (!check.ok) return check.response;

    const body = (await request.json().catch(() => ({}))) as Partial<AccessControlConfig>;
    const current = await deps.kvStore.getAccessConfig();
    const updated = await deps.kvStore.updateAccessConfig({
      domainWhitelist: body.domainWhitelist ?? current.domainWhitelist,
      userWhitelist: body.userWhitelist ?? current.userWhitelist,
      domainBlocklist: body.domainBlocklist ?? current.domainBlocklist,
      userBlocklist: body.userBlocklist ?? current.userBlocklist,
    });

    const superEmail = deps.env.SUPER_ADMIN_EMAIL || "inboxashikulislam@gmail.com";
    await deps.kvStore.revokeSessionsByFilter(
      (s) => !evaluateEmailAccess(s.email, updated, superEmail).allowed
    );

    await deps.d1.recordAuditLog({
      userEmail: deps.auth.email,
      action: "permission_change",
      targetName: "access_lists",
      details: {
        domainWhitelistCount: updated.domainWhitelist.length,
        userWhitelistCount: updated.userWhitelist.length,
        domainBlocklistCount: updated.domainBlocklist.length,
        userBlocklistCount: updated.userBlocklist.length,
      },
      ipAddress: deps.ip,
      userAgent: deps.ua,
    });

    return jsonResponse({ access: updated });
  }

  if (path === "/api/admin/admins" && request.method === "GET") {
    const check = await authenticateAdminSession(
      request,
      deps.env,
      deps.kvStore,
      deps.auth,
      true
    );
    if (!check.ok) return check.response;

    const adminsMap = await deps.kvStore.getAdmins();
    const admins = Object.values(adminsMap).map((a) => ({
      email: a.email,
      role: a.role,
      immutable: a.immutable,
      hasPassword: Boolean(a.passwordHash),
      createdAt: a.createdAt,
      updatedAt: a.updatedAt,
    }));
    return jsonResponse({ admins });
  }

  if (path === "/api/admin/admins" && request.method === "POST") {
    const check = await requireSuper();
    if (!check.ok) return check.response;

    const body = (await request.json().catch(() => ({}))) as {
      email?: string;
      password?: string;
    };
    const email = normalizeEmail(body.email || "");
    const password = body.password || "";
    if (!email || !email.includes("@") || password.length < 10) {
      return errorResponse(
        400,
        "Valid email and password (minimum 10 characters) are required"
      );
    }

    const record = await deps.kvStore.upsertAdmin(email, password);
    await deps.d1.recordAuditLog({
      userEmail: deps.auth.email,
      action: "admin_upsert",
      targetName: record.email,
      details: { role: record.role },
      ipAddress: deps.ip,
      userAgent: deps.ua,
    });

    return jsonResponse(
      {
        admin: {
          email: record.email,
          role: record.role,
          immutable: record.immutable,
          hasPassword: true,
          createdAt: record.createdAt,
          updatedAt: record.updatedAt,
        },
      },
      201
    );
  }

  const adminPassMatch = path.match(/^\/api\/admin\/admins\/([^/]+)\/password$/);
  if (adminPassMatch && request.method === "PUT") {
    const check = await requireSuper();
    if (!check.ok) return check.response;

    const targetEmail = normalizeEmail(safeDecodeParam(adminPassMatch[1]!));
    const body = (await request.json().catch(() => ({}))) as { password?: string };
    if (!body.password || body.password.length < 10) {
      return errorResponse(400, "New password must be at least 10 characters");
    }

    try {
      await deps.kvStore.setAdminPassword(targetEmail, body.password);
    } catch (err) {
      return errorResponse(404, err instanceof Error ? err.message : "Admin not found");
    }

    await deps.d1.recordAuditLog({
      userEmail: deps.auth.email,
      action: "password_change",
      targetName: targetEmail,
      ipAddress: deps.ip,
      userAgent: deps.ua,
    });
    return jsonResponse({ ok: true });
  }

  const adminDelMatch = path.match(/^\/api\/admin\/admins\/([^/]+)$/);
  if (adminDelMatch && request.method === "DELETE") {
    const check = await requireSuper();
    if (!check.ok) return check.response;

    const targetEmail = normalizeEmail(safeDecodeParam(adminDelMatch[1]!));
    const superEmail = normalizeEmail(
      deps.env.SUPER_ADMIN_EMAIL || "inboxashikulislam@gmail.com"
    );
    if (targetEmail === superEmail) {
      return errorResponse(403, "Super Admin account cannot be deleted");
    }

    try {
      await deps.kvStore.deleteAdmin(targetEmail);
    } catch (err) {
      return errorResponse(404, err instanceof Error ? err.message : "Admin not found");
    }

    await deps.d1.recordAuditLog({
      userEmail: deps.auth.email,
      action: "admin_delete",
      targetName: targetEmail,
      ipAddress: deps.ip,
      userAgent: deps.ua,
    });
    return jsonResponse({ deletedEmail: targetEmail });
  }

  if (path === "/api/admin/storage" && request.method === "GET") {
    const check = await authenticateAdminSession(
      request,
      deps.env,
      deps.kvStore,
      deps.auth,
      true
    );
    if (!check.ok) return check.response;

    const cfg = await deps.kvStore.getStorageConfig();
    const secrets = await deps.kvStore.getDecryptedDriveSecrets();
    return jsonResponse({
      storage: {
        provider: cfg.provider,
        accountEmail: cfg.accountEmail,
        clientId: secrets.clientId,
        hasClientSecret: Boolean(secrets.clientSecret),
        hasRefreshToken: Boolean(secrets.refreshToken),
        rootFolderId: cfg.rootFolderId,
        allowedRootFolderName: cfg.allowedRootFolderName,
        driveId: cfg.driveId,
      },
    });
  }

  if (path === "/api/admin/storage" && request.method === "PUT") {
    const check = await requireSuper();
    if (!check.ok) return check.response;

    const body = (await request.json().catch(() => ({}))) as {
      accountEmail?: string;
      clientId?: string;
      clientSecret?: string;
      refreshToken?: string;
      rootFolderId?: string;
      allowedRootFolderName?: string;
      driveId?: string | null;
    };

    const updated = await deps.kvStore.updateStorageConfig(body);
    await deps.d1.recordAuditLog({
      userEmail: deps.auth.email,
      action: "storage_config_change",
      targetId: updated.rootFolderId,
      targetName: updated.accountEmail,
      details: {
        allowedRootFolderName: updated.allowedRootFolderName,
        driveId: updated.driveId,
      },
      ipAddress: deps.ip,
      userAgent: deps.ua,
    });

    return jsonResponse({
      storage: {
        provider: updated.provider,
        accountEmail: updated.accountEmail,
        clientId: updated.clientId,
        hasClientSecret: Boolean(updated.clientSecretEncrypted),
        hasRefreshToken: Boolean(updated.refreshTokenEncrypted),
        rootFolderId: updated.rootFolderId,
        allowedRootFolderName: updated.allowedRootFolderName,
        driveId: updated.driveId,
      },
    });
  }

  if (path === "/api/admin/storage/test" && request.method === "POST") {
    const check = await requireSuper();
    if (!check.ok) return check.response;

    const result = await deps.provider.verifyConnection();
    return jsonResponse(result, result.ok ? 200 : 502);
  }

  if (path === "/api/admin/storage/sync" && request.method === "POST") {
    const check = await requireSuper();
    if (!check.ok) return check.response;

    const res = await deps.syncEngine.fullResync();
    await deps.d1.recordAuditLog({
      userEmail: deps.auth.email,
      action: "storage_full_sync",
      details: res,
      ipAddress: deps.ip,
      userAgent: deps.ua,
    });
    return jsonResponse(res);
  }

  if (path === "/api/admin/storage/oauth/start" && request.method === "POST") {
    const check = await requireSuper();
    if (!check.ok) return check.response;

    const secrets = await deps.kvStore.getDecryptedDriveSecrets();
    if (!secrets.clientId || !secrets.clientSecret) {
      return errorResponse(
        400,
        "Save Google Drive OAuth Client ID and Client Secret before connecting an account."
      );
    }

    const { codeVerifier, codeChallenge } = await generatePkcePair();
    const state = randomToken(24);
    const redirectUri = `${deps.systemCfg.apiPublicUrl.replace(/\/$/, "")}/api/admin/storage/oauth/callback`;
    await deps.kvStore.putPkceState(state, {
      flow: "drive_connect",
      codeVerifier,
      rememberMe: true,
      redirectUri,
      initiatedBy: deps.auth.email,
      createdAt: Date.now(),
    });

    const authUrl = new URL(GOOGLE_AUTH_URL);
    authUrl.searchParams.set("client_id", secrets.clientId);
    authUrl.searchParams.set("redirect_uri", redirectUri);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("scope", "https://www.googleapis.com/auth/drive openid email");
    authUrl.searchParams.set("access_type", "offline");
    authUrl.searchParams.set("prompt", "consent");
    authUrl.searchParams.set("state", state);
    authUrl.searchParams.set("code_challenge", codeChallenge);
    authUrl.searchParams.set("code_challenge_method", "S256");

    return jsonResponse({ authUrl: authUrl.toString() });
  }

  if (path === "/api/admin/system" && request.method === "GET") {
    const check = await authenticateAdminSession(
      request,
      deps.env,
      deps.kvStore,
      deps.auth,
      true
    );
    if (!check.ok) return check.response;
    const system = await deps.kvStore.getSystemConfig();
    return jsonResponse({ system });
  }

  if (path === "/api/admin/system" && request.method === "PUT") {
    const check = await requireSuper();
    if (!check.ok) return check.response;

    const body = (await request.json().catch(() => ({}))) as Partial<SystemConfig>;
    const updated = await deps.kvStore.updateSystemConfig(body);
    await deps.d1.recordAuditLog({
      userEmail: deps.auth.email,
      action: "system_settings_change",
      details: updated as unknown as Record<string, unknown>,
      ipAddress: deps.ip,
      userAgent: deps.ua,
    });
    return jsonResponse({ system: updated });
  }

  return null;
}

export async function handleAdminStorageOAuthCallback(
  request: Request,
  deps: {
    env: Env;
    kvStore: KvStore;
    d1: D1Repo;
    ip: string;
    ua: string;
    fetchFn?: typeof fetch;
  }
): Promise<Response> {
  const url = new URL(request.url);
  const frontendUrl = (deps.env.FRONTEND_URL || "https://eccdu.github.io/airshare").replace(/\/$/, "");
  const oauthErr = url.searchParams.get("error");
  if (oauthErr) {
    return Response.redirect(
      `${frontendUrl}/#/admin?drive_error=${encodeURIComponent(oauthErr)}`,
      302
    );
  }
  const state = url.searchParams.get("state") || "";
  const code = url.searchParams.get("code") || "";
  const pkce = await deps.kvStore.consumePkceState(state);

  if (!pkce || pkce.flow !== "drive_connect" || !code) {
    return Response.redirect(
      `${frontendUrl}/#/admin?drive_error=${encodeURIComponent("invalid_drive_oauth_state")}`,
      302
    );
  }

  const fetchFn: typeof fetch =
    deps.fetchFn ?? ((input, init) => globalThis.fetch(input, init));
  const secrets = await deps.kvStore.getDecryptedDriveSecrets();
  const tokenRes = await fetchFn(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: secrets.clientId,
      client_secret: secrets.clientSecret,
      redirect_uri: pkce.redirectUri,
      grant_type: "authorization_code",
      code_verifier: pkce.codeVerifier,
    }).toString(),
  });

  if (!tokenRes.ok) {
    return Response.redirect(
      `${frontendUrl}/#/admin?drive_error=${encodeURIComponent("drive_token_exchange_failed")}`,
      302
    );
  }

  const tokenData = (await tokenRes.json()) as {
    access_token?: string;
    refresh_token?: string;
  };
  if (!tokenData.refresh_token) {
    return Response.redirect(
      `${frontendUrl}/#/admin?drive_error=${encodeURIComponent("missing_refresh_token")}`,
      302
    );
  }

  let accountEmail: string | undefined;
  if (tokenData.access_token) {
    const infoRes = await fetchFn(GOOGLE_USERINFO_URL, {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    if (infoRes.ok) {
      const info = (await infoRes.json()) as { email?: string };
      accountEmail = info.email;
    }
  }

  await deps.kvStore.updateStorageConfig({
    accountEmail,
    refreshToken: tokenData.refresh_token,
  });

  await deps.d1.recordAuditLog({
    userEmail: pkce.initiatedBy || "super_admin",
    action: "storage_oauth_connected",
    targetName: accountEmail || "drive_account",
    ipAddress: deps.ip,
    userAgent: deps.ua,
  });

  return Response.redirect(`${frontendUrl}/#/admin?drive_connected=1`, 302);
}
