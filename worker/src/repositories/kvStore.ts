import {
  decryptSecret,
  encryptSecret,
  hashPassword,
  randomToken,
} from "../auth/crypto";
import { normalizeDomain, normalizeEmail } from "../auth/accessControl";
import type {
  AccessControlConfig,
  AdminAccountRecord,
  AuthExchangeRecord,
  PkceStateRecord,
  SessionRecord,
  StorageProviderConfig,
  SystemConfig,
  UserRole,
} from "../types/domain";
import type { Env } from "../types/env";

const KEYS = {
  storage: "config:storage",
  access: "config:access",
  system: "config:system",
  admins: "config:admins",
  driveAccessToken: "drive:access_token",
  driveSyncToken: "drive:sync_token",
  renditionsFolderId: "drive:renditions_folder_id",
  cacheVersion: "cache:version",
  pkcePrefix: "oauth:pkce:",
  exchangePrefix: "oauth:exchange:",
  sessionPrefix: "session:",
  ratePrefix: "ratelimit:",
} as const;

interface IsolateTtlCache {
  storage?: { value: StorageProviderConfig; expiresAt: number };
  system?: { value: SystemConfig; expiresAt: number };
  driveToken?: { value: string; expiresAt: number };
  renditionsFolderId?: { value: string; expiresAt: number };
}

// Keyed per KVNamespace instance so tests with fresh mock KVs stay 100% isolated
// while production Worker isolates avoid redundant KV round-trips on sequential Range seeks.
const ISOLATE_CACHE = new WeakMap<KVNamespace, IsolateTtlCache>();
const ISOLATE_TTL_MS = 30_000;

function getIsolateCache(kv: KVNamespace): IsolateTtlCache {
  let entry = ISOLATE_CACHE.get(kv);
  if (!entry) {
    entry = {};
    ISOLATE_CACHE.set(kv, entry);
  }
  return entry;
}

export interface StorageConfigPatch {
  accountEmail?: string;
  clientId?: string;
  clientSecret?: string;
  refreshToken?: string;
  rootFolderId?: string;
  allowedRootFolderName?: string;
  driveId?: string | null;
}

export class KvStore {
  constructor(private readonly env: Env) {}

  private get kv(): KVNamespace {
    return this.env.AIRSHARE_KV;
  }

  get namespace(): KVNamespace {
    return this.env.AIRSHARE_KV;
  }

  private get superAdminEmail(): string {
    return normalizeEmail(this.env.SUPER_ADMIN_EMAIL || "inboxashikulislam@gmail.com");
  }

  async getStorageConfig(): Promise<StorageProviderConfig> {
    const cache = getIsolateCache(this.kv);
    const now = Date.now();
    if (cache.storage && cache.storage.expiresAt > now) {
      return cache.storage.value;
    }

    const existing = await this.kv.get<StorageProviderConfig>(KEYS.storage, "json");
    if (existing) {
      cache.storage = { value: existing, expiresAt: now + ISOLATE_TTL_MS };
      return existing;
    }

    const clientSecretEncrypted = this.env.DRIVE_CLIENT_SECRET
      ? await encryptSecret(this.env.DRIVE_CLIENT_SECRET, this.env.CONFIG_ENCRYPTION_KEY)
      : "";
    const refreshTokenEncrypted = this.env.DRIVE_REFRESH_TOKEN
      ? await encryptSecret(this.env.DRIVE_REFRESH_TOKEN, this.env.CONFIG_ENCRYPTION_KEY)
      : "";

    const initial: StorageProviderConfig = {
      provider: "google_drive",
      accountEmail: this.env.DEFAULT_DRIVE_ACCOUNT_EMAIL || "mail.airshare@gmail.com",
      clientId: this.env.DRIVE_CLIENT_ID || "",
      clientSecretEncrypted,
      refreshTokenEncrypted,
      rootFolderId: this.env.DEFAULT_ROOT_FOLDER_ID || "1cTgIVBWMxXsTSf2O_YndeaiL2LKu_E8v",
      allowedRootFolderName: this.env.DEFAULT_ROOT_FOLDER_NAME || "AirShare",
      driveId: this.env.DRIVE_ID?.trim() ? this.env.DRIVE_ID.trim() : null,
    };

    await this.kv.put(KEYS.storage, JSON.stringify(initial));
    cache.storage = { value: initial, expiresAt: now + ISOLATE_TTL_MS };
    return initial;
  }

  async updateStorageConfig(patch: StorageConfigPatch): Promise<StorageProviderConfig> {
    const current = await this.getStorageConfig();
    const next: StorageProviderConfig = {
      provider: "google_drive",
      accountEmail: patch.accountEmail !== undefined ? patch.accountEmail.trim() : current.accountEmail,
      clientId: patch.clientId !== undefined ? patch.clientId.trim() : current.clientId,
      clientSecretEncrypted:
        patch.clientSecret !== undefined && patch.clientSecret.trim() !== ""
          ? await encryptSecret(patch.clientSecret.trim(), this.env.CONFIG_ENCRYPTION_KEY)
          : current.clientSecretEncrypted,
      refreshTokenEncrypted:
        patch.refreshToken !== undefined && patch.refreshToken.trim() !== ""
          ? await encryptSecret(patch.refreshToken.trim(), this.env.CONFIG_ENCRYPTION_KEY)
          : current.refreshTokenEncrypted,
      rootFolderId: patch.rootFolderId !== undefined ? patch.rootFolderId.trim() : current.rootFolderId,
      allowedRootFolderName:
        patch.allowedRootFolderName !== undefined
          ? patch.allowedRootFolderName.trim()
          : current.allowedRootFolderName,
      driveId:
        patch.driveId !== undefined
          ? patch.driveId && patch.driveId.trim()
            ? patch.driveId.trim()
            : null
          : current.driveId,
    };

    await this.kv.put(KEYS.storage, JSON.stringify(next));
    const cache = getIsolateCache(this.kv);
    cache.storage = { value: next, expiresAt: Date.now() + ISOLATE_TTL_MS };
    cache.driveToken = undefined;
    cache.renditionsFolderId = undefined;
    // Clear cached Drive OAuth token & sync cursor if credentials or storage root changed
    await Promise.all([
      this.kv.delete(KEYS.driveAccessToken),
      this.kv.delete(KEYS.driveSyncToken),
      this.kv.delete(KEYS.renditionsFolderId),
      this.bumpCacheVersion(),
    ]);
    return next;
  }

  async getDecryptedDriveSecrets(): Promise<{
    clientId: string;
    clientSecret: string;
    refreshToken: string;
  }> {
    const cfg = await this.getStorageConfig();
    const clientSecret = cfg.clientSecretEncrypted
      ? await decryptSecret(cfg.clientSecretEncrypted, this.env.CONFIG_ENCRYPTION_KEY)
      : this.env.DRIVE_CLIENT_SECRET || "";
    const refreshToken = cfg.refreshTokenEncrypted
      ? await decryptSecret(cfg.refreshTokenEncrypted, this.env.CONFIG_ENCRYPTION_KEY)
      : this.env.DRIVE_REFRESH_TOKEN || "";

    return {
      clientId: cfg.clientId || this.env.DRIVE_CLIENT_ID || "",
      clientSecret,
      refreshToken,
    };
  }

  async getAccessConfig(): Promise<AccessControlConfig> {
    const existing = await this.kv.get<AccessControlConfig>(KEYS.access, "json");
    if (existing) {
      return existing;
    }

    const initial: AccessControlConfig = {
      domainWhitelist: ["@econ.du.ac.bd", "@eccdu.com"],
      userWhitelist: [this.superAdminEmail],
      domainBlocklist: [],
      userBlocklist: [],
    };
    await this.kv.put(KEYS.access, JSON.stringify(initial));
    return initial;
  }

  async updateAccessConfig(input: AccessControlConfig): Promise<AccessControlConfig> {
    const dedupe = (list: string[]) => Array.from(new Set(list.filter(Boolean)));
    const next: AccessControlConfig = {
      domainWhitelist: dedupe(input.domainWhitelist.map(normalizeDomain)),
      userWhitelist: dedupe([
        this.superAdminEmail,
        ...input.userWhitelist.map(normalizeEmail),
      ]),
      domainBlocklist: dedupe(input.domainBlocklist.map(normalizeDomain)),
      userBlocklist: dedupe(
        input.userBlocklist
          .map(normalizeEmail)
          .filter((email) => email !== this.superAdminEmail)
      ),
    };
    await this.kv.put(KEYS.access, JSON.stringify(next));
    return next;
  }

  async getSystemConfig(fallbackOrigin?: string): Promise<SystemConfig> {
    const cache = getIsolateCache(this.kv);
    const now = Date.now();
    if (cache.system && cache.system.expiresAt > now) {
      return cache.system.value;
    }

    const existing = await this.kv.get<SystemConfig>(KEYS.system, "json");
    if (existing) {
      cache.system = { value: existing, expiresAt: now + ISOLATE_TTL_MS };
      return existing;
    }
    const allowedOrigins = (this.env.ALLOWED_ORIGINS || "https://eccdu.github.io")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const configuredUrl = (this.env.DEFAULT_API_PUBLIC_URL || "").trim();
    const resolvedUrl = configuredUrl || (fallbackOrigin || "").trim();
    const apiPublicUrl = (resolvedUrl || "http://127.0.0.1:8787").replace(/\/$/, "");

    const initial: SystemConfig = {
      apiPublicUrl,
      allowedOrigins,
      sessionDays: 90,
      trashRetentionDays: 30,
      uploadChunkBytes: 8 * 1024 * 1024,
      rateLimitPerMin: 180,
    };
    if (resolvedUrl) {
      await this.kv.put(KEYS.system, JSON.stringify(initial));
      cache.system = { value: initial, expiresAt: now + ISOLATE_TTL_MS };
    }
    return initial;
  }

  async updateSystemConfig(patch: Partial<SystemConfig>): Promise<SystemConfig> {
    const current = await this.getSystemConfig();
    const next: SystemConfig = {
      apiPublicUrl: patch.apiPublicUrl ? patch.apiPublicUrl.trim().replace(/\/$/, "") : current.apiPublicUrl,
      allowedOrigins: patch.allowedOrigins
        ? patch.allowedOrigins.map((s) => s.trim()).filter(Boolean)
        : current.allowedOrigins,
      sessionDays: patch.sessionDays ? Math.max(1, Math.min(365, patch.sessionDays)) : current.sessionDays,
      trashRetentionDays: patch.trashRetentionDays
        ? Math.max(1, Math.min(365, patch.trashRetentionDays))
        : current.trashRetentionDays,
      uploadChunkBytes: patch.uploadChunkBytes
        ? Math.max(256 * 1024, Math.floor(patch.uploadChunkBytes / (256 * 1024)) * 256 * 1024)
        : current.uploadChunkBytes,
      rateLimitPerMin: patch.rateLimitPerMin
        ? Math.max(30, Math.min(2000, patch.rateLimitPerMin))
        : current.rateLimitPerMin,
    };
    await this.kv.put(KEYS.system, JSON.stringify(next));
    getIsolateCache(this.kv).system = { value: next, expiresAt: Date.now() + ISOLATE_TTL_MS };
    return next;
  }

  async getAdmins(): Promise<Record<string, AdminAccountRecord>> {
    const existing = await this.kv.get<Record<string, AdminAccountRecord>>(KEYS.admins, "json");
    const admins = existing ? { ...existing } : {};

    if (!admins[this.superAdminEmail]) {
      const now = Date.now();
      const bootstrapPass = this.env.BOOTSTRAP_SUPER_ADMIN_PASSWORD || "";
      const { hash, salt } = bootstrapPass
        ? await hashPassword(bootstrapPass)
        : { hash: "", salt: "" };

      admins[this.superAdminEmail] = {
        email: this.superAdminEmail,
        role: "super_admin",
        passwordHash: hash,
        salt,
        immutable: true,
        createdAt: now,
        updatedAt: now,
      };
      await this.kv.put(KEYS.admins, JSON.stringify(admins));
    }

    return admins;
  }

  async resolveUserRole(rawEmail: string): Promise<UserRole> {
    const email = normalizeEmail(rawEmail);
    if (email === this.superAdminEmail) return "super_admin";
    const admins = await this.getAdmins();
    if (admins[email]) return admins[email]!.role;
    return "user";
  }

  async upsertAdmin(rawEmail: string, password: string): Promise<AdminAccountRecord> {
    const email = normalizeEmail(rawEmail);
    const admins = await this.getAdmins();
    const existing = admins[email];
    const now = Date.now();
    const { hash, salt } = await hashPassword(password);

    const record: AdminAccountRecord = {
      email,
      role: email === this.superAdminEmail ? "super_admin" : "admin",
      passwordHash: hash,
      salt,
      immutable: email === this.superAdminEmail,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    admins[email] = record;
    await this.kv.put(KEYS.admins, JSON.stringify(admins));
    return record;
  }

  async setAdminPassword(rawEmail: string, newPassword: string): Promise<void> {
    const email = normalizeEmail(rawEmail);
    const admins = await this.getAdmins();
    const existing = admins[email];
    if (!existing) {
      throw new Error("Admin account not found");
    }
    const { hash, salt } = await hashPassword(newPassword);
    admins[email] = {
      ...existing,
      passwordHash: hash,
      salt,
      updatedAt: Date.now(),
    };
    await this.kv.put(KEYS.admins, JSON.stringify(admins));
  }

  async deleteAdmin(rawEmail: string): Promise<void> {
    const email = normalizeEmail(rawEmail);
    if (email === this.superAdminEmail) {
      throw new Error("Super Admin account cannot be deleted");
    }
    const admins = await this.getAdmins();
    const existing = admins[email];
    if (!existing) {
      throw new Error("Admin account not found");
    }
    if (existing.immutable) {
      throw new Error("Super Admin account cannot be deleted");
    }
    delete admins[email];
    await this.kv.put(KEYS.admins, JSON.stringify(admins));
    await this.revokeSessionsByFilter((s) => s.email === email);
  }

  async putPkceState(state: string, record: PkceStateRecord): Promise<void> {
    await this.kv.put(`${KEYS.pkcePrefix}${state}`, JSON.stringify(record), {
      expirationTtl: 600,
    });
  }

  async consumePkceState(state: string): Promise<PkceStateRecord | null> {
    const key = `${KEYS.pkcePrefix}${state}`;
    const record = await this.kv.get<PkceStateRecord>(key, "json");
    if (!record) return null;
    await this.kv.delete(key);
    return record;
  }

  async putAuthExchange(code: string, record: AuthExchangeRecord): Promise<void> {
    await this.kv.put(`${KEYS.exchangePrefix}${code}`, JSON.stringify(record), {
      expirationTtl: 180,
    });
  }

  async consumeAuthExchange(code: string): Promise<AuthExchangeRecord | null> {
    const key = `${KEYS.exchangePrefix}${code}`;
    const record = await this.kv.get<AuthExchangeRecord>(key, "json");
    if (!record) return null;
    await this.kv.delete(key);
    return record;
  }

  async createSession(params: {
    email: string;
    name: string;
    avatarUrl: string;
    role: UserRole;
    rememberMe: boolean;
    userAgent: string;
    sessionDays: number;
  }): Promise<{ session: SessionRecord; refreshToken: string }> {
    const sid = randomToken(24);
    const refreshSecret = randomToken(32);
    const csrfSecret = randomToken(24);
    const now = Date.now();
    const ttlSeconds = params.rememberMe
      ? params.sessionDays * 86400
      : 86400;

    const session: SessionRecord = {
      sid,
      email: normalizeEmail(params.email),
      name: params.name,
      avatarUrl: params.avatarUrl,
      role: params.role,
      rememberMe: params.rememberMe,
      csrfSecret,
      createdAt: now,
      expiresAt: now + ttlSeconds * 1000,
      userAgent: params.userAgent,
    };

    const storedPayload = { ...session, refreshSecret };
    await this.kv.put(`${KEYS.sessionPrefix}${sid}`, JSON.stringify(storedPayload), {
      expirationTtl: ttlSeconds,
    });

    return {
      session,
      refreshToken: `${sid}.${refreshSecret}`,
    };
  }

  async getSession(sid: string): Promise<(SessionRecord & { refreshSecret: string }) | null> {
    if (!sid) return null;
    const record = await this.kv.get<SessionRecord & { refreshSecret: string }>(
      `${KEYS.sessionPrefix}${sid}`,
      "json"
    );
    if (!record || record.expiresAt <= Date.now()) return null;
    return record;
  }

  async rotateSessionRefresh(
    refreshToken: string,
    sessionDays: number,
    latestRole: UserRole
  ): Promise<{ session: SessionRecord; refreshToken: string } | null> {
    const [sid, secret] = refreshToken.split(".");
    if (!sid || !secret) return null;
    const existing = await this.getSession(sid);
    if (!existing || existing.refreshSecret !== secret) return null;

    const nextSecret = randomToken(32);
    const now = Date.now();
    const ttlSeconds = existing.rememberMe ? sessionDays * 86400 : 86400;
    const updated: SessionRecord & { refreshSecret: string } = {
      ...existing,
      role: latestRole,
      expiresAt: now + ttlSeconds * 1000,
      refreshSecret: nextSecret,
    };
    await this.kv.put(`${KEYS.sessionPrefix}${sid}`, JSON.stringify(updated), {
      expirationTtl: ttlSeconds,
    });
    return {
      session: updated,
      refreshToken: `${sid}.${nextSecret}`,
    };
  }

  async deleteSession(sid: string): Promise<void> {
    if (!sid) return;
    await this.kv.delete(`${KEYS.sessionPrefix}${sid}`);
  }

  async revokeSessionsByFilter(predicate: (session: SessionRecord) => boolean): Promise<number> {
    let cursor: string | undefined;
    let revoked = 0;

    do {
      const page = await this.kv.list({ prefix: KEYS.sessionPrefix, cursor });
      for (const entry of page.keys) {
        const record = await this.kv.get<SessionRecord>(entry.name, "json");
        if (record && predicate(record)) {
          await this.kv.delete(entry.name);
          revoked++;
        }
      }
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);

    return revoked;
  }

  async getCachedDriveAccessToken(): Promise<string | null> {
    const cache = getIsolateCache(this.kv);
    const now = Date.now();
    if (cache.driveToken && cache.driveToken.expiresAt > now) {
      return cache.driveToken.value;
    }
    const token = await this.kv.get(KEYS.driveAccessToken);
    if (token) {
      cache.driveToken = { value: token, expiresAt: now + ISOLATE_TTL_MS };
    }
    return token;
  }

  async setCachedDriveAccessToken(token: string, ttlSeconds = 3000): Promise<void> {
    await this.kv.put(KEYS.driveAccessToken, token, {
      expirationTtl: Math.max(60, ttlSeconds),
    });
    getIsolateCache(this.kv).driveToken = {
      value: token,
      expiresAt: Date.now() + Math.min(ISOLATE_TTL_MS, Math.max(10, ttlSeconds) * 1000),
    };
  }

  async getRenditionsFolderId(): Promise<string | null> {
    const cache = getIsolateCache(this.kv);
    const now = Date.now();
    if (cache.renditionsFolderId && cache.renditionsFolderId.expiresAt > now) {
      return cache.renditionsFolderId.value;
    }
    const folderId = await this.kv.get(KEYS.renditionsFolderId);
    if (folderId) {
      cache.renditionsFolderId = { value: folderId, expiresAt: now + ISOLATE_TTL_MS };
    }
    return folderId;
  }

  async setRenditionsFolderId(folderId: string): Promise<void> {
    await this.kv.put(KEYS.renditionsFolderId, folderId);
    getIsolateCache(this.kv).renditionsFolderId = {
      value: folderId,
      expiresAt: Date.now() + ISOLATE_TTL_MS,
    };
  }

  async getSyncToken(): Promise<string | null> {
    return this.kv.get(KEYS.driveSyncToken);
  }

  async setSyncToken(token: string): Promise<void> {
    await this.kv.put(KEYS.driveSyncToken, token);
  }

  async getCacheVersion(): Promise<string> {
    return (await this.kv.get(KEYS.cacheVersion)) || "1";
  }

  async bumpCacheVersion(): Promise<string> {
    const next = String(Date.now());
    await this.kv.put(KEYS.cacheVersion, next);
    return next;
  }

  async checkAndIncrementRateLimit(
    keySuffix: string,
    limitPerMinute: number
  ): Promise<{ allowed: boolean; remaining: number }> {
    const minuteBucket = Math.floor(Date.now() / 60_000);
    const key = `${KEYS.ratePrefix}${keySuffix}:${minuteBucket}`;
    const raw = await this.kv.get(key);
    const current = raw ? parseInt(raw, 10) : 0;
    if (current >= limitPerMinute) {
      return { allowed: false, remaining: 0 };
    }
    const next = current + 1;
    await this.kv.put(key, String(next), { expirationTtl: 120 });
    return { allowed: true, remaining: Math.max(0, limitPerMinute - next) };
  }
}
