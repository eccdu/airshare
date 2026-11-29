import { describe, expect, it } from "vitest";
import {
  decryptSecret,
  encryptSecret,
  generatePkcePair,
  hashPassword,
  signJwt,
  verifyJwt,
  verifyPassword,
} from "../src/auth/crypto";
import { evaluateEmailAccess, normalizeDomain, normalizeEmail } from "../src/auth/accessControl";
import { KvStore } from "../src/repositories/kvStore";
import type { AccessControlConfig } from "../src/types/domain";
import type { Env } from "../src/types/env";

function createMockKv(): KVNamespace {
  const map = new Map<string, string>();
  return {
    async get(key: string, type?: string) {
      const val = map.get(key) ?? null;
      if (val === null) return null;
      if (type === "json") return JSON.parse(val);
      return val;
    },
    async put(key: string, value: string) {
      map.set(key, value);
    },
    async delete(key: string) {
      map.delete(key);
    },
    async list(opts?: { prefix?: string; cursor?: string }) {
      const prefix = opts?.prefix ?? "";
      const keys = [...map.keys()]
        .filter((k) => k.startsWith(prefix))
        .map((name) => ({ name }));
      return { keys, list_complete: true, cacheStatus: null };
    },
  } as unknown as KVNamespace;
}

function createMockEnv(kv: KVNamespace): Env {
  return {
    AIRSHARE_KV: kv,
    AIRSHARE_DB: {} as D1Database,
    DEFAULT_API_PUBLIC_URL: "https://airshare-api.example.workers.dev",
    FRONTEND_URL: "https://eccdu.github.io/airshare",
    ALLOWED_ORIGINS: "https://eccdu.github.io,http://localhost:5173",
    DEFAULT_DRIVE_ACCOUNT_EMAIL: "mail.airshare@gmail.com",
    DEFAULT_ROOT_FOLDER_NAME: "AirShare",
    DEFAULT_ROOT_FOLDER_ID: "1cTgIVBWMxXsTSf2O_YndeaiL2LKu_E8v",
    SUPER_ADMIN_EMAIL: "inboxashikulislam@gmail.com",
    JWT_SECRET: "test-jwt-secret-must-be-long-enough-1234567890",
    CONFIG_ENCRYPTION_KEY: "test-config-encryption-key-1234567890abcdef",
    GOOGLE_LOGIN_CLIENT_ID: "login-client-id",
    GOOGLE_LOGIN_CLIENT_SECRET: "login-client-secret",
    DRIVE_CLIENT_ID: "drive-client-id",
    DRIVE_CLIENT_SECRET: "drive-client-secret",
    DRIVE_REFRESH_TOKEN: "drive-refresh-token",
    BOOTSTRAP_SUPER_ADMIN_PASSWORD: "SuperStrongPassword!2026",
  };
}

describe("crypto utilities", () => {
  it("signs and verifies HS256 JWTs and rejects expired or tampered tokens", async () => {
    const secret = "super-secret-jwt-signing-key-2026";
    const now = Math.floor(Date.now() / 1000);
    const token = await signJwt(
      {
        sub: "alice@econ.du.ac.bd",
        name: "Alice",
        avatarUrl: "",
        role: "user",
        sid: "sid-1",
        scope: "session",
        iat: now,
        exp: now + 900,
      },
      secret
    );

    const claims = await verifyJwt(token, secret);
    expect(claims?.sub).toBe("alice@econ.du.ac.bd");
    expect(claims?.role).toBe("user");

    const tampered = token.slice(0, -4) + "AAAA";
    expect(await verifyJwt(tampered, secret)).toBeNull();

    const expiredToken = await signJwt(
      {
        sub: "alice@econ.du.ac.bd",
        name: "Alice",
        avatarUrl: "",
        role: "user",
        sid: "sid-1",
        scope: "session",
        iat: now - 1000,
        exp: now - 10,
      },
      secret
    );
    expect(await verifyJwt(expiredToken, secret)).toBeNull();
  });

  it("hashes and verifies PBKDF2-SHA256 passwords", async () => {
    const { hash, salt } = await hashPassword("AirShareAdmin#2026");
    expect(await verifyPassword("AirShareAdmin#2026", hash, salt)).toBe(true);
    expect(await verifyPassword("WrongPassword", hash, salt)).toBe(false);
  });

  it("encrypts and decrypts storage secrets with AES-GCM", async () => {
    const key = "encryption-master-key-for-kv-secrets";
    const encrypted = await encryptSecret("1//0gRefreshTokenExample", key);
    expect(encrypted).not.toContain("1//0gRefreshTokenExample");
    const decrypted = await decryptSecret(encrypted, key);
    expect(decrypted).toBe("1//0gRefreshTokenExample");
  });

  it("generates S256 PKCE code verifier and challenge", async () => {
    const { codeVerifier, codeChallenge } = await generatePkcePair();
    expect(codeVerifier.length).toBeGreaterThanOrEqual(43);
    expect(codeChallenge).not.toBe(codeVerifier);
    expect(codeChallenge).not.toMatch(/[+/=]/);
  });
});

describe("access control rules (whitelist & overriding blocklist)", () => {
  const defaultAccess: AccessControlConfig = {
    domainWhitelist: ["@econ.du.ac.bd", "@eccdu.com"],
    userWhitelist: ["inboxashikulislam@gmail.com", "guest@example.org"],
    domainBlocklist: ["@blocked-domain.com"],
    userBlocklist: ["banned@econ.du.ac.bd"],
  };

  it("normalizes email and domain reliably", () => {
    expect(normalizeEmail(" Alice@ECON.DU.AC.BD ")).toBe("alice@econ.du.ac.bd");
    expect(normalizeDomain("econ.du.ac.bd")).toBe("@econ.du.ac.bd");
    expect(normalizeDomain("@ECCDU.COM")).toBe("@eccdu.com");
  });

  it("allows whitelisted domains and users", () => {
    expect(evaluateEmailAccess("student@econ.du.ac.bd", defaultAccess, "inboxashikulislam@gmail.com")).toEqual({
      allowed: true,
      reason: "domain_whitelist",
    });
    expect(evaluateEmailAccess("member@eccdu.com", defaultAccess, "inboxashikulislam@gmail.com")).toEqual({
      allowed: true,
      reason: "domain_whitelist",
    });
    expect(evaluateEmailAccess("guest@example.org", defaultAccess, "inboxashikulislam@gmail.com")).toEqual({
      allowed: true,
      reason: "user_whitelist",
    });
  });

  it("denies non-whitelisted emails", () => {
    expect(evaluateEmailAccess("outsider@gmail.com", defaultAccess, "inboxashikulislam@gmail.com")).toEqual({
      allowed: false,
      reason: "not_whitelisted",
    });
  });

  it("always lets user blocklist override domain and user whitelists", () => {
    const access: AccessControlConfig = {
      ...defaultAccess,
      userWhitelist: ["banned@econ.du.ac.bd"],
    };
    expect(evaluateEmailAccess("banned@econ.du.ac.bd", access, "inboxashikulislam@gmail.com")).toEqual({
      allowed: false,
      reason: "user_blocklist",
    });
  });

  it("always lets domain blocklist override domain and user whitelists", () => {
    const access: AccessControlConfig = {
      domainWhitelist: ["@eccdu.com", "@econ.du.ac.bd"],
      userWhitelist: ["alice@eccdu.com"],
      domainBlocklist: ["@eccdu.com"],
      userBlocklist: [],
    };
    expect(evaluateEmailAccess("alice@eccdu.com", access, "inboxashikulislam@gmail.com")).toEqual({
      allowed: false,
      reason: "domain_blocklist",
    });
  });

  it("protects Super Admin from accidental lockout", () => {
    const hostileAccess: AccessControlConfig = {
      domainWhitelist: [],
      userWhitelist: [],
      domainBlocklist: ["@gmail.com"],
      userBlocklist: ["inboxashikulislam@gmail.com"],
    };
    expect(evaluateEmailAccess("inboxashikulislam@gmail.com", hostileAccess, "inboxashikulislam@gmail.com")).toEqual({
      allowed: true,
      reason: "super_admin",
    });
  });
});

describe("KvStore bootstrap defaults", () => {
  it("seeds initial storage, access, system, and immutable Super Admin defaults", async () => {
    const kv = createMockKv();
    const env = createMockEnv(kv);
    const store = new KvStore(env);

    const storage = await store.getStorageConfig();
    expect(storage.accountEmail).toBe("mail.airshare@gmail.com");
    expect(storage.allowedRootFolderName).toBe("AirShare");
    expect(storage.rootFolderId).toBe("1cTgIVBWMxXsTSf2O_YndeaiL2LKu_E8v");
    expect(storage.driveId).toBeNull();
    expect(await store.getDecryptedDriveSecrets()).toEqual({
      clientId: "drive-client-id",
      clientSecret: "drive-client-secret",
      refreshToken: "drive-refresh-token",
    });

    const access = await store.getAccessConfig();
    expect(access.domainWhitelist).toEqual(["@econ.du.ac.bd", "@eccdu.com"]);
    expect(access.userWhitelist).toContain("inboxashikulislam@gmail.com");

    const admins = await store.getAdmins();
    const superAdmin = admins["inboxashikulislam@gmail.com"];
    expect(superAdmin?.role).toBe("super_admin");
    expect(superAdmin?.immutable).toBe(true);
    expect(await verifyPassword("SuperStrongPassword!2026", superAdmin!.passwordHash, superAdmin!.salt)).toBe(true);

    await expect(store.deleteAdmin("inboxashikulislam@gmail.com")).rejects.toThrow(/cannot be deleted/i);
  });
});
