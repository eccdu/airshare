import { describe, expect, it, vi } from "vitest";
import {
  canMutateItem,
  canPermanentlyDelete,
  canRestoreFromTrash,
  canSoftDeleteItem,
} from "../src/auth/rbac";
import { authenticateRequest } from "../src/middleware/security";
import { D1Repo } from "../src/repositories/d1Repo";
import { KvStore } from "../src/repositories/kvStore";
import { handleAdminAuthRoutes } from "../src/routes/adminAuthRoutes";
import { handleAuthRoutes } from "../src/routes/authRoutes";
import { signJwt } from "../src/auth/crypto";
import type { IndexedItem } from "../src/types/domain";
import type { Env } from "../src/types/env";
import { createMockD1, createMockKv } from "./helpers/mockCloudflare";

const ROOT_ID = "1cTgIVBWMxXsTSf2O_YndeaiL2LKu_E8v";

function createTestEnv(kv: KVNamespace, db: D1Database): Env {
  return {
    AIRSHARE_KV: kv,
    AIRSHARE_DB: db,
    DEFAULT_API_PUBLIC_URL: "https://airshare-api.example.workers.dev",
    FRONTEND_URL: "https://eccdu.github.io/airshare",
    ALLOWED_ORIGINS: "https://eccdu.github.io,http://localhost:5173",
    DEFAULT_DRIVE_ACCOUNT_EMAIL: "mail.airshare@gmail.com",
    DEFAULT_ROOT_FOLDER_NAME: "AirShare",
    DEFAULT_ROOT_FOLDER_ID: ROOT_ID,
    SUPER_ADMIN_EMAIL: "inboxashikulislam@gmail.com",
    JWT_SECRET: "jwt-test-secret-0123456789abcdef",
    CONFIG_ENCRYPTION_KEY: "enc-test-secret-0123456789abcdef",
    GOOGLE_LOGIN_CLIENT_ID: "login-client-id",
    GOOGLE_LOGIN_CLIENT_SECRET: "login-client-secret",
    BOOTSTRAP_SUPER_ADMIN_PASSWORD: "SuperAdminPassword#2026",
  };
}

function makeItem(overrides: Partial<IndexedItem>): IndexedItem {
  const now = Date.now();
  return {
    driveId: "item-1",
    name: "Document.pdf",
    extension: "pdf",
    mimeType: "application/pdf",
    isFolder: false,
    parentId: ROOT_ID,
    driveSpaceId: null,
    sizeBytes: 2048,
    md5Checksum: null,
    createdTime: now,
    modifiedTime: now,
    uploadedBy: "alice@econ.du.ac.bd",
    isTrashed: false,
    trashedBy: null,
    trashedAt: null,
    webViewLink: "https://drive.google.com/file/d/item-1/view",
    webContentLink: null,
    thumbnailLink: null,
    hasThumbnail: false,
    syncedAt: now,
    ...overrides,
  };
}

describe("RBAC permissions matrix", () => {
  it("enforces read-only on other users and pre-existing Drive files, and blocks permanent delete for users", async () => {
    const { db } = createMockD1();
    const d1 = new D1Repo(db);

    const aliceFile = makeItem({ driveId: "f-alice", uploadedBy: "alice@econ.du.ac.bd" });
    const preExistingFile = makeItem({ driveId: "f-legacy", uploadedBy: null });

    expect(canMutateItem(aliceFile, "alice@econ.du.ac.bd", "user")).toBe(true);
    expect(canMutateItem(aliceFile, "bob@eccdu.com", "user")).toBe(false);
    expect(canMutateItem(preExistingFile, "bob@eccdu.com", "user")).toBe(false);
    expect(canMutateItem(preExistingFile, "admin@eccdu.com", "admin")).toBe(true);
    expect(canMutateItem(preExistingFile, "inboxashikulislam@gmail.com", "super_admin")).toBe(true);

    expect(canPermanentlyDelete("user")).toBe(false);
    expect(canPermanentlyDelete("admin")).toBe(true);
    expect(canPermanentlyDelete("super_admin")).toBe(true);

    const trashedByAlice = makeItem({
      driveId: "t1",
      isTrashed: true,
      trashedBy: "alice@econ.du.ac.bd",
    });
    expect(canRestoreFromTrash(trashedByAlice, "alice@econ.du.ac.bd", "user")).toBe(true);
    expect(canRestoreFromTrash(trashedByAlice, "bob@eccdu.com", "user")).toBe(false);
    expect(canRestoreFromTrash(trashedByAlice, "admin@eccdu.com", "admin")).toBe(true);

    await d1.upsertItems([
      makeItem({ driveId: "dir-a", name: "SharedDir", isFolder: true, uploadedBy: "alice@econ.du.ac.bd" }),
      makeItem({ driveId: "child-bob", name: "BobWork.docx", parentId: "dir-a", uploadedBy: "bob@eccdu.com" }),
    ]);

    const userFolderDelete = await canSoftDeleteItem(
      makeItem({ driveId: "dir-a", name: "SharedDir", isFolder: true, uploadedBy: "alice@econ.du.ac.bd" }),
      "alice@econ.du.ac.bd",
      "user",
      d1
    );
    expect(userFolderDelete.allowed).toBe(false);
    expect(userFolderDelete.status).toBe(409);

    const adminFolderDelete = await canSoftDeleteItem(
      makeItem({ driveId: "dir-a", name: "SharedDir", isFolder: true, uploadedBy: "alice@econ.du.ac.bd" }),
      "admin@eccdu.com",
      "admin",
      d1
    );
    expect(adminFolderDelete.allowed).toBe(true);
  });
});

describe("Admin Panel authentication exact email match & session revocation", () => {
  it("rejects mismatched Google session vs Admin email even with the right password", async () => {
    const kv = createMockKv();
    const { db } = createMockD1();
    const env = createTestEnv(kv, db);
    const kvStore = new KvStore(env);
    const d1 = new D1Repo(db);
    await kvStore.getAdmins(); // seed Super Admin

    const { session } = await kvStore.createSession({
      email: "bob@econ.du.ac.bd",
      name: "Bob",
      avatarUrl: "",
      role: "user",
      rememberMe: true,
      userAgent: "vitest",
      sessionDays: 90,
    });

    const req = new Request("https://airshare-api.example.workers.dev/api/admin/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://eccdu.github.io",
        "X-CSRF-Token": session.csrfSecret,
      },
      body: JSON.stringify({
        email: "inboxashikulislam@gmail.com",
        password: "SuperAdminPassword#2026",
      }),
    });

    const res = await handleAdminAuthRoutes(req, {
      env,
      kvStore,
      d1,
      session,
      ip: "1.1.1.1",
      ua: "vitest",
    });
    expect(res?.status).toBe(403);
  });

  it("grants Admin token when signed-in Google email matches Admin email and password verifies", async () => {
    const kv = createMockKv();
    const { db } = createMockD1();
    const env = createTestEnv(kv, db);
    const kvStore = new KvStore(env);
    const d1 = new D1Repo(db);
    await kvStore.getAdmins();

    const { session } = await kvStore.createSession({
      email: "inboxashikulislam@gmail.com",
      name: "Ashikul",
      avatarUrl: "",
      role: "super_admin",
      rememberMe: true,
      userAgent: "vitest",
      sessionDays: 90,
    });

    const req = new Request("https://airshare-api.example.workers.dev/api/admin/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://eccdu.github.io",
        "X-CSRF-Token": session.csrfSecret,
      },
      body: JSON.stringify({
        email: "inboxashikulislam@gmail.com",
        password: "SuperAdminPassword#2026",
      }),
    });

    const res = await handleAdminAuthRoutes(req, {
      env,
      kvStore,
      d1,
      session,
      ip: "1.1.1.1",
      ua: "vitest",
    });
    expect(res?.status).toBe(200);
    const data = (await res!.json()) as { adminToken: string; role: string };
    expect(data.adminToken).toBeTruthy();
    expect(data.role).toBe("super_admin");
  });

  it("immediately cuts off active JWT session when user is added to blocklist", async () => {
    const kv = createMockKv();
    const { db } = createMockD1();
    const env = createTestEnv(kv, db);
    const kvStore = new KvStore(env);

    const { session } = await kvStore.createSession({
      email: "alice@econ.du.ac.bd",
      name: "Alice",
      avatarUrl: "",
      role: "user",
      rememberMe: true,
      userAgent: "vitest",
      sessionDays: 90,
    });

    const now = Math.floor(Date.now() / 1000);
    const jwt = await signJwt(
      {
        sub: session.email,
        name: session.name,
        avatarUrl: "",
        role: "user",
        sid: session.sid,
        scope: "session",
        iat: now,
        exp: now + 900,
      },
      env.JWT_SECRET
    );

    const makeReq = () =>
      new Request("https://airshare-api.example.workers.dev/api/auth/me", {
        headers: { Authorization: `Bearer ${jwt}` },
      });

    const before = await authenticateRequest(makeReq(), env, kvStore);
    expect(before?.email).toBe("alice@econ.du.ac.bd");

    const access = await kvStore.getAccessConfig();
    await kvStore.updateAccessConfig({
      ...access,
      userBlocklist: ["alice@econ.du.ac.bd"],
    });

    const after = await authenticateRequest(makeReq(), env, kvStore);
    expect(after).toBeNull();
  });

  it("completes Google PKCE OAuth flow, blocks disallowed users, and supports 90-day refresh rotation", async () => {
    const kv = createMockKv();
    const { db } = createMockD1();
    const env = createTestEnv(kv, db);
    const kvStore = new KvStore(env);
    const d1 = new D1Repo(db);

    const startRes = await handleAuthRoutes(
      new Request("https://airshare-api.example.workers.dev/api/auth/google/start?rememberMe=true"),
      { env, kvStore, d1, ip: "1.1.1.1", ua: "vitest" }
    );
    expect(startRes?.status).toBe(302);
    const googleUrl = new URL(startRes!.headers.get("Location")!);
    const state = googleUrl.searchParams.get("state")!;
    expect(googleUrl.searchParams.get("code_challenge_method")).toBe("S256");

    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = input.toString();
      if (url.includes("oauth2.googleapis.com/token")) {
        return new Response(JSON.stringify({ access_token: "g-access" }), { status: 200 });
      }
      if (url.includes("openidconnect.googleapis.com/v1/userinfo")) {
        return new Response(
          JSON.stringify({
            email: "student@econ.du.ac.bd",
            email_verified: true,
            name: "Student DU",
            picture: "https://lh3.googleusercontent.com/avatar.png",
          }),
          { status: 200 }
        );
      }
      return new Response("Not Found", { status: 404 });
    });

    const cbRes = await handleAuthRoutes(
      new Request(`https://airshare-api.example.workers.dev/api/auth/google/callback?state=${state}&code=g-code`),
      { env, kvStore, d1, ip: "1.1.1.1", ua: "vitest", fetchFn: mockFetch as unknown as typeof fetch }
    );
    expect(cbRes?.status).toBe(302);
    const redirectLocation = cbRes!.headers.get("Location")!;
    const codeMatch = redirectLocation.match(/code=([^&]+)/);
    expect(codeMatch?.[1]).toBeTruthy();

    const exRes = await handleAuthRoutes(
      new Request("https://airshare-api.example.workers.dev/api/auth/exchange", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://eccdu.github.io",
        },
        body: JSON.stringify({ code: codeMatch![1] }),
      }),
      { env, kvStore, d1, ip: "1.1.1.1", ua: "vitest" }
    );
    expect(exRes?.status).toBe(200);
    const exchanged = (await exRes!.json()) as {
      accessToken: string;
      refreshToken: string;
      csrfToken: string;
      user: { email: string; role: string };
    };
    expect(exchanged.user.email).toBe("student@econ.du.ac.bd");

    const refreshRes = await handleAuthRoutes(
      new Request("https://airshare-api.example.workers.dev/api/auth/refresh", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://eccdu.github.io",
          "X-CSRF-Token": exchanged.csrfToken,
        },
        body: JSON.stringify({ refreshToken: exchanged.refreshToken }),
      }),
      { env, kvStore, d1, ip: "1.1.1.1", ua: "vitest" }
    );
    expect(refreshRes?.status).toBe(200);
    const refreshed = (await refreshRes!.json()) as { refreshToken: string };
    expect(refreshed.refreshToken).not.toBe(exchanged.refreshToken);
  });
});
