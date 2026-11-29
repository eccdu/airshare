import { normalizeEmail } from "../auth/accessControl";
import { signJwt, verifyPassword } from "../auth/crypto";
import { isAdminRole } from "../auth/rbac";
import {
  authenticateAdminSession,
  type AuthenticatedContext,
  errorResponse,
  jsonResponse,
  verifyOriginAndCsrf,
} from "../middleware/security";
import type { D1Repo } from "../repositories/d1Repo";
import type { KvStore } from "../repositories/kvStore";
import type { SessionRecord, UserRole } from "../types/domain";
import type { Env } from "../types/env";

export interface AdminAuthRouteDeps {
  env: Env;
  kvStore: KvStore;
  d1: D1Repo;
  session: SessionRecord;
  auth?: AuthenticatedContext;
  liveRole?: UserRole;
  ip: string;
  ua: string;
}

export async function handleAdminAuthRoutes(
  request: Request,
  deps: AdminAuthRouteDeps
): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname;
  const systemCfg = await deps.kvStore.getSystemConfig();

  if (path === "/api/admin/auth/login" && request.method === "POST") {
    const csrfCheck = verifyOriginAndCsrf(request, systemCfg, deps.session);
    if (!csrfCheck.ok) {
      return errorResponse(403, csrfCheck.reason || "CSRF validation failed");
    }

    const body = (await request.json().catch(() => ({}))) as {
      email?: string;
      password?: string;
    };
    const enteredEmail = normalizeEmail(body.email || "");
    const password = body.password || "";
    const signedInEmail = normalizeEmail(deps.session.email);

    if (!enteredEmail || !password) {
      return errorResponse(400, "Email and password are required");
    }

    // Strict Security Requirement: Entered email MUST match currently signed-in Google account
    if (enteredEmail !== signedInEmail) {
      await deps.d1.recordAuditLog({
        userEmail: signedInEmail,
        action: "admin_login_denied",
        details: { reason: "email_mismatch", attemptedEmail: enteredEmail },
        ipAddress: deps.ip,
        userAgent: deps.ua,
      });
      return errorResponse(
        403,
        "Admin email must match the currently signed-in Google account."
      );
    }

    const admins = await deps.kvStore.getAdmins();
    const adminRecord = admins[signedInEmail];
    if (!adminRecord || !isAdminRole(adminRecord.role)) {
      await deps.d1.recordAuditLog({
        userEmail: signedInEmail,
        action: "admin_login_denied",
        details: { reason: "not_an_admin" },
        ipAddress: deps.ip,
        userAgent: deps.ua,
      });
      return errorResponse(403, "This account does not have Admin privileges.");
    }

    if (!adminRecord.passwordHash || !adminRecord.salt) {
      return errorResponse(
        503,
        "Admin password is not initialized. Configure BOOTSTRAP_SUPER_ADMIN_PASSWORD secret in Worker."
      );
    }

    const validPassword = await verifyPassword(
      password,
      adminRecord.passwordHash,
      adminRecord.salt
    );
    if (!validPassword) {
      await deps.d1.recordAuditLog({
        userEmail: signedInEmail,
        action: "admin_login_denied",
        details: { reason: "invalid_password" },
        ipAddress: deps.ip,
        userAgent: deps.ua,
      });
      return errorResponse(401, "Invalid Admin credentials.");
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const adminToken = await signJwt(
      {
        sub: signedInEmail,
        name: deps.session.name,
        avatarUrl: deps.session.avatarUrl,
        role: adminRecord.role,
        sid: deps.session.sid,
        scope: "admin",
        iat: nowSec,
        exp: nowSec + 1800,
      },
      deps.env.JWT_SECRET
    );

    await deps.d1.recordAuditLog({
      userEmail: signedInEmail,
      action: "admin_login",
      details: { role: adminRecord.role },
      ipAddress: deps.ip,
      userAgent: deps.ua,
    });

    return jsonResponse({
      adminToken,
      role: adminRecord.role,
      expiresIn: 1800,
    });
  }

  if (path === "/api/admin/auth/change-password" && request.method === "POST") {
    const csrfCheck = verifyOriginAndCsrf(request, systemCfg, deps.session);
    if (!csrfCheck.ok) {
      return errorResponse(403, csrfCheck.reason || "CSRF validation failed");
    }

    const liveAuth: AuthenticatedContext = deps.auth ?? {
      sid: deps.session.sid,
      email: normalizeEmail(deps.session.email),
      name: deps.session.name,
      avatarUrl: deps.session.avatarUrl,
      role: deps.liveRole ?? (await deps.kvStore.resolveUserRole(deps.session.email)),
      session: deps.session,
      claims: {
        sub: deps.session.email,
        name: deps.session.name,
        avatarUrl: deps.session.avatarUrl,
        role: deps.liveRole ?? deps.session.role,
        sid: deps.session.sid,
        scope: "session",
        iat: 0,
        exp: 0,
      },
    };
    const adminCheck = await authenticateAdminSession(
      request,
      deps.env,
      deps.kvStore,
      liveAuth
    );
    if (!adminCheck.ok) return adminCheck.response;

    const body = (await request.json().catch(() => ({}))) as {
      currentPassword?: string;
      newPassword?: string;
    };
    if (!body.currentPassword || !body.newPassword || body.newPassword.length < 10) {
      return errorResponse(
        400,
        "Current password and a new password of at least 10 characters are required"
      );
    }

    const admins = await deps.kvStore.getAdmins();
    const record = admins[normalizeEmail(deps.session.email)];
    if (!record || !(await verifyPassword(body.currentPassword, record.passwordHash, record.salt))) {
      return errorResponse(401, "Current password is incorrect");
    }

    await deps.kvStore.setAdminPassword(record.email, body.newPassword);
    await deps.d1.recordAuditLog({
      userEmail: record.email,
      action: "password_change",
      targetName: record.email,
      ipAddress: deps.ip,
      userAgent: deps.ua,
    });

    return jsonResponse({ ok: true });
  }

  return null;
}
