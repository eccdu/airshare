import { evaluateEmailAccess, normalizeEmail } from "../auth/accessControl";
import { generatePkcePair, randomToken, signJwt } from "../auth/crypto";
import {
  authenticateRequest,
  errorResponse,
  jsonResponse,
  parseCookies,
  verifyOriginAndCsrf,
} from "../middleware/security";
import type { D1Repo } from "../repositories/d1Repo";
import type { KvStore } from "../repositories/kvStore";
import type { Env } from "../types/env";

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";
const REFRESH_COOKIE_NAME = "airshare_refresh";

function buildRefreshCookie(
  token: string,
  maxAgeSeconds: number
): string {
  return `${REFRESH_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=${maxAgeSeconds}`;
}

function clearRefreshCookie(): string {
  return `${REFRESH_COOKIE_NAME}=; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=0`;
}

export interface AuthRouteDeps {
  env: Env;
  kvStore: KvStore;
  d1: D1Repo;
  ip: string;
  ua: string;
  fetchFn?: typeof fetch;
}

export async function handleAuthRoutes(
  request: Request,
  deps: AuthRouteDeps
): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname;
  const fetchFn = deps.fetchFn ?? fetch;
  const systemCfg = await deps.kvStore.getSystemConfig();
  const frontendUrl = (deps.env.FRONTEND_URL || "https://eccdu.github.io/airshare").replace(/\/$/, "");

  if (path === "/api/auth/google/start" && request.method === "GET") {
    if (!deps.env.GOOGLE_LOGIN_CLIENT_ID) {
      return errorResponse(503, "Google Login OAuth client is not configured");
    }
    const rememberMe = url.searchParams.get("rememberMe") !== "false";
    const { codeVerifier, codeChallenge } = await generatePkcePair();
    const state = randomToken(24);
    const redirectUri = `${systemCfg.apiPublicUrl.replace(/\/$/, "")}/api/auth/google/callback`;

    await deps.kvStore.putPkceState(state, {
      flow: "login",
      codeVerifier,
      rememberMe,
      redirectUri,
      createdAt: Date.now(),
    });

    const authUrl = new URL(GOOGLE_AUTH_URL);
    authUrl.searchParams.set("client_id", deps.env.GOOGLE_LOGIN_CLIENT_ID);
    authUrl.searchParams.set("redirect_uri", redirectUri);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("scope", "openid email profile");
    authUrl.searchParams.set("state", state);
    authUrl.searchParams.set("code_challenge", codeChallenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("prompt", "select_account");

    return Response.redirect(authUrl.toString(), 302);
  }

  if (path === "/api/auth/google/callback" && request.method === "GET") {
    const errParam = url.searchParams.get("error");
    if (errParam) {
      return Response.redirect(
        `${frontendUrl}/#/auth/callback?error=${encodeURIComponent(errParam)}`,
        302
      );
    }

    const state = url.searchParams.get("state") || "";
    const code = url.searchParams.get("code") || "";
    const pkce = await deps.kvStore.consumePkceState(state);
    if (!pkce || pkce.flow !== "login" || !code) {
      return Response.redirect(
        `${frontendUrl}/#/auth/callback?error=${encodeURIComponent("invalid_oauth_state")}`,
        302
      );
    }

    const tokenRes = await fetchFn(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: deps.env.GOOGLE_LOGIN_CLIENT_ID,
        client_secret: deps.env.GOOGLE_LOGIN_CLIENT_SECRET,
        redirect_uri: pkce.redirectUri,
        grant_type: "authorization_code",
        code_verifier: pkce.codeVerifier,
      }).toString(),
    });

    if (!tokenRes.ok) {
      return Response.redirect(
        `${frontendUrl}/#/auth/callback?error=${encodeURIComponent("oauth_token_exchange_failed")}`,
        302
      );
    }

    const tokens = (await tokenRes.json()) as { access_token?: string };
    if (!tokens.access_token) {
      return Response.redirect(
        `${frontendUrl}/#/auth/callback?error=${encodeURIComponent("missing_access_token")}`,
        302
      );
    }

    const userRes = await fetchFn(GOOGLE_USERINFO_URL, {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    if (!userRes.ok) {
      return Response.redirect(
        `${frontendUrl}/#/auth/callback?error=${encodeURIComponent("userinfo_failed")}`,
        302
      );
    }

    const profile = (await userRes.json()) as {
      email?: string;
      email_verified?: boolean;
      name?: string;
      picture?: string;
    };

    if (!profile.email || profile.email_verified === false) {
      return Response.redirect(
        `${frontendUrl}/#/auth/callback?error=${encodeURIComponent("unverified_google_email")}`,
        302
      );
    }

    const email = normalizeEmail(profile.email);
    const accessCfg = await deps.kvStore.getAccessConfig();
    const decision = evaluateEmailAccess(
      email,
      accessCfg,
      deps.env.SUPER_ADMIN_EMAIL || "inboxashikulislam@gmail.com"
    );

    if (!decision.allowed) {
      await deps.d1.recordAuditLog({
        userEmail: email,
        action: "login_blocked",
        details: { reason: decision.reason },
        ipAddress: deps.ip,
        userAgent: deps.ua,
      });
      return Response.redirect(
        `${frontendUrl}/#/auth/callback?error=${encodeURIComponent(decision.reason)}`,
        302
      );
    }

    const role = await deps.kvStore.resolveUserRole(email);
    const name = profile.name || email.split("@")[0] || "User";
    const avatarUrl = profile.picture || "";

    const { session, refreshToken } = await deps.kvStore.createSession({
      email,
      name,
      avatarUrl,
      role,
      rememberMe: pkce.rememberMe,
      userAgent: deps.ua,
      sessionDays: systemCfg.sessionDays,
    });

    await deps.d1.upsertUserLogin(email, name, avatarUrl, role);
    await deps.d1.recordAuditLog({
      userEmail: email,
      action: "login",
      details: { rememberMe: pkce.rememberMe, role },
      ipAddress: deps.ip,
      userAgent: deps.ua,
    });

    const exchangeCode = randomToken(24);
    await deps.kvStore.putAuthExchange(exchangeCode, {
      sid: session.sid,
      email,
      name,
      avatarUrl,
      role,
      rememberMe: pkce.rememberMe,
      csrfToken: session.csrfSecret,
      refreshToken,
      createdAt: Date.now(),
    });

    const maxAge = pkce.rememberMe ? systemCfg.sessionDays * 86400 : 86400;
    return new Response(null, {
      status: 302,
      headers: {
        Location: `${frontendUrl}/#/auth/callback?code=${encodeURIComponent(exchangeCode)}`,
        "Set-Cookie": buildRefreshCookie(refreshToken, maxAge),
      },
    });
  }

  if (path === "/api/auth/exchange" && request.method === "POST") {
    const csrfCheck = verifyOriginAndCsrf(request, systemCfg, null);
    if (!csrfCheck.ok) {
      return errorResponse(403, csrfCheck.reason || "Origin check failed");
    }

    const body = (await request.json().catch(() => ({}))) as { code?: string };
    const exchange = body.code ? await deps.kvStore.consumeAuthExchange(body.code) : null;
    if (!exchange) {
      return errorResponse(400, "Invalid or expired auth exchange code");
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const accessToken = await signJwt(
      {
        sub: exchange.email,
        name: exchange.name,
        avatarUrl: exchange.avatarUrl,
        role: exchange.role,
        sid: exchange.sid,
        scope: "session",
        iat: nowSec,
        exp: nowSec + 900,
      },
      deps.env.JWT_SECRET
    );

    const maxAge = exchange.rememberMe ? systemCfg.sessionDays * 86400 : 86400;
    return jsonResponse(
      {
        accessToken,
        refreshToken: exchange.refreshToken,
        csrfToken: exchange.csrfToken,
        expiresIn: 900,
        user: {
          email: exchange.email,
          name: exchange.name,
          avatarUrl: exchange.avatarUrl,
          role: exchange.role,
        },
      },
      200,
      { "Set-Cookie": buildRefreshCookie(exchange.refreshToken, maxAge) }
    );
  }

  if (path === "/api/auth/refresh" && request.method === "POST") {
    const body = (await request.json().catch(() => ({}))) as { refreshToken?: string };
    const cookies = parseCookies(request);
    const rawRefresh = cookies[REFRESH_COOKIE_NAME] || body.refreshToken || "";
    const [sid] = rawRefresh.split(".");
    const existingSession = sid ? await deps.kvStore.getSession(sid) : null;

    const csrfCheck = verifyOriginAndCsrf(request, systemCfg, existingSession);
    if (!csrfCheck.ok) {
      return errorResponse(403, csrfCheck.reason || "CSRF verification failed");
    }

    if (!existingSession) {
      return errorResponse(401, "Session expired or invalid");
    }

    const accessCfg = await deps.kvStore.getAccessConfig();
    const decision = evaluateEmailAccess(
      existingSession.email,
      accessCfg,
      deps.env.SUPER_ADMIN_EMAIL || "inboxashikulislam@gmail.com"
    );
    if (!decision.allowed) {
      await deps.kvStore.deleteSession(existingSession.sid);
      return errorResponse(403, `Access revoked: ${decision.reason}`, undefined);
    }

    const role = await deps.kvStore.resolveUserRole(existingSession.email);
    const rotated = await deps.kvStore.rotateSessionRefresh(
      rawRefresh,
      systemCfg.sessionDays,
      role
    );
    if (!rotated) {
      return errorResponse(401, "Invalid refresh token");
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const accessToken = await signJwt(
      {
        sub: rotated.session.email,
        name: rotated.session.name,
        avatarUrl: rotated.session.avatarUrl,
        role: rotated.session.role,
        sid: rotated.session.sid,
        scope: "session",
        iat: nowSec,
        exp: nowSec + 900,
      },
      deps.env.JWT_SECRET
    );

    const maxAge = rotated.session.rememberMe ? systemCfg.sessionDays * 86400 : 86400;
    return jsonResponse(
      {
        accessToken,
        refreshToken: rotated.refreshToken,
        csrfToken: rotated.session.csrfSecret,
        expiresIn: 900,
        user: {
          email: rotated.session.email,
          name: rotated.session.name,
          avatarUrl: rotated.session.avatarUrl,
          role: rotated.session.role,
        },
      },
      200,
      { "Set-Cookie": buildRefreshCookie(rotated.refreshToken, maxAge) }
    );
  }

  if (path === "/api/auth/logout" && request.method === "POST") {
    const auth = await authenticateRequest(request, deps.env, deps.kvStore);
    if (auth) {
      const csrfCheck = verifyOriginAndCsrf(request, systemCfg, auth.session);
      if (!csrfCheck.ok) {
        return errorResponse(403, csrfCheck.reason || "CSRF validation failed");
      }
      await deps.kvStore.deleteSession(auth.sid);
      await deps.d1.recordAuditLog({
        userEmail: auth.email,
        action: "logout",
        ipAddress: deps.ip,
        userAgent: deps.ua,
      });
    }
    return jsonResponse({ ok: true }, 200, { "Set-Cookie": clearRefreshCookie() });
  }

  if (path === "/api/auth/me" && request.method === "GET") {
    const auth = await authenticateRequest(request, deps.env, deps.kvStore);
    if (!auth) {
      return errorResponse(401, "Unauthorized");
    }
    return jsonResponse({
      email: auth.email,
      name: auth.name,
      avatarUrl: auth.avatarUrl,
      role: auth.role,
      csrfToken: auth.session.csrfSecret,
    });
  }

  if (path === "/api/auth/stream-ticket" && request.method === "POST") {
    const auth = await authenticateRequest(request, deps.env, deps.kvStore);
    if (!auth) return errorResponse(401, "Unauthorized");

    const csrfCheck = verifyOriginAndCsrf(request, systemCfg, auth.session);
    if (!csrfCheck.ok) {
      return errorResponse(403, csrfCheck.reason || "CSRF validation failed");
    }

    const body = (await request.json().catch(() => ({}))) as { driveId?: string };
    if (!body.driveId) {
      return errorResponse(400, "Missing driveId");
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const ticket = await signJwt(
      {
        sub: auth.email,
        name: auth.name,
        avatarUrl: auth.avatarUrl,
        role: auth.role,
        sid: auth.sid,
        scope: "stream",
        targetId: body.driveId,
        iat: nowSec,
        exp: nowSec + 300,
      },
      deps.env.JWT_SECRET
    );
    return jsonResponse({ ticket, expiresIn: 300 });
  }

  return null;
}
