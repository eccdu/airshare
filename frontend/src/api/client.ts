import type {
  AccessControlConfig,
  ActivityEvent,
  AdminRecordView,
  AuditLogEntry,
  AuthUser,
  DashboardStats,
  DriveItem,
  FolderChildrenResponse,
  LiveSyncResponse,
  RevisionItem,
  SortField,
  SortOrder,
  StorageConfigView,
  SystemConfigView,
  UploadConflictError,
  UploadSessionResponse,
  VideoRenditionsResponse,
  VideoTranscodeJobView,
} from "../types/api";

export interface AuthTokenBundle {
  accessToken: string | null;
  refreshToken: string | null;
  csrfToken: string | null;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly data?: Record<string, unknown>
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function getConfiguredApiBaseUrl(): string {
  try {
    const override =
      typeof window !== "undefined" ? window.localStorage.getItem("airshare_api_base") : null;
    if (override?.trim()) return override.trim().replace(/\/$/, "");
  } catch {
    // ignore storage errors
  }
  const envBase = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim();
  if (envBase) return envBase.replace(/\/$/, "");
  if (typeof window !== "undefined") {
    const host = window.location.hostname;
    if (host === "localhost" || host === "127.0.0.1") {
      return "http://127.0.0.1:8787";
    }
  }
  return "";
}

export interface ApiClientOptions {
  baseUrl?: string;
  fetchFn?: typeof fetch;
  getAuth: () => AuthTokenBundle;
  setAuth: (next: Partial<AuthTokenBundle> & { user?: AuthUser }) => void;
  clearAuth: () => void;
  getAdminToken?: () => string | null;
}

export class ApiClient {
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;
  private refreshPromise: Promise<boolean> | null = null;

  constructor(private readonly opts: ApiClientOptions) {
    this.baseUrl = (opts.baseUrl ?? getConfiguredApiBaseUrl()).replace(/\/$/, "");
    this.fetchFn = opts.fetchFn ?? fetch.bind(globalThis);
  }

  isConfigured(): boolean {
    return Boolean(this.baseUrl);
  }

  getApiBaseUrl(): string {
    return this.baseUrl;
  }

  buildGoogleLoginUrl(rememberMe: boolean): string {
    if (!this.baseUrl) return "#";
    return `${this.baseUrl}/api/auth/google/start?rememberMe=${rememberMe ? "true" : "false"}`;
  }

  async exchangeAuthCode(code: string): Promise<{
    accessToken: string;
    refreshToken: string;
    csrfToken: string;
    expiresIn: number;
    user: AuthUser;
  }> {
    const res = await this.rawFetch("/api/auth/exchange", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
      skipAuth: true,
    });
    return this.parseJson(res);
  }

  async refreshSession(): Promise<boolean> {
    if (!this.baseUrl) return false;
    if (this.refreshPromise) return this.refreshPromise;

    this.refreshPromise = (async () => {
      const auth = this.opts.getAuth();
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (auth.csrfToken) headers["X-CSRF-Token"] = auth.csrfToken;

      try {
        const res = await this.fetchFn(`${this.baseUrl}/api/auth/refresh`, {
          method: "POST",
          credentials: "include",
          headers,
          body: JSON.stringify({ refreshToken: auth.refreshToken }),
        });
        if (!res.ok) {
          if (res.status === 401 || res.status === 403) {
            this.opts.clearAuth();
          }
          return false;
        }
        const data = (await res.json()) as {
          accessToken: string;
          refreshToken: string;
          csrfToken: string;
          user: AuthUser;
        };
        this.opts.setAuth({
          accessToken: data.accessToken,
          refreshToken: data.refreshToken,
          csrfToken: data.csrfToken,
          user: data.user,
        });
        return true;
      } catch {
        return false;
      } finally {
        this.refreshPromise = null;
      }
    })();

    return this.refreshPromise;
  }

  async logout(): Promise<void> {
    try {
      await this.request("/api/auth/logout", { method: "POST" });
    } finally {
      this.opts.clearAuth();
    }
  }

  async getMe(): Promise<AuthUser> {
    return this.request("/api/auth/me");
  }

  async createStreamTicket(driveId: string): Promise<string> {
    const data = await this.request<{ ticket: string }>("/api/auth/stream-ticket", {
      method: "POST",
      body: JSON.stringify({ driveId }),
    });
    return data.ticket;
  }

  buildStreamUrl(driveId: string, ticket: string, opts?: { download?: boolean; export?: "pdf" | "office" }): string {
    const url = new URL(`${this.baseUrl}/api/files/${encodeURIComponent(driveId)}/stream`);
    url.searchParams.set("st", ticket);
    if (opts?.download) url.searchParams.set("download", "1");
    if (opts?.export) url.searchParams.set("export", opts.export);
    return url.toString();
  }

  buildThumbnailUrl(driveId: string, ticket: string): string {
    return `${this.baseUrl}/api/files/${encodeURIComponent(driveId)}/thumbnail?st=${encodeURIComponent(ticket)}`;
  }

  async fetchThumbnailBlobUrl(driveId: string, signal?: AbortSignal): Promise<string> {
    const runFetch = async () => {
      const auth = this.opts.getAuth();
      const headers = new Headers();
      if (auth.accessToken) {
        headers.set("Authorization", `Bearer ${auth.accessToken}`);
      }
      return this.fetchFn(
        `${this.baseUrl}/api/files/${encodeURIComponent(driveId)}/thumbnail`,
        { method: "GET", credentials: "include", headers, signal }
      );
    };

    let res = await runFetch();
    if (res.status === 401) {
      const ok = await this.refreshSession();
      if (ok) res = await runFetch();
    }
    if (!res.ok) {
      throw new ApiError(res.status, `Thumbnail fetch failed (${res.status})`);
    }
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  }

  // Drive Operations
  async listFolderChildren(
    folderId: string,
    params: { sort?: SortField; order?: SortOrder; limit?: number; offset?: number } = {}
  ): Promise<FolderChildrenResponse> {
    const qs = new URLSearchParams();
    if (params.sort) qs.set("sort", params.sort);
    if (params.order) qs.set("order", params.order);
    if (params.limit) qs.set("limit", String(params.limit));
    if (params.offset) qs.set("offset", String(params.offset));
    const qStr = qs.toString() ? `?${qs.toString()}` : "";
    return this.request(`/api/folders/${encodeURIComponent(folderId)}/children${qStr}`);
  }

  async createFolder(name: string, parentId: string): Promise<DriveItem> {
    const res = await this.request<{ item: DriveItem }>("/api/folders", {
      method: "POST",
      body: JSON.stringify({ name, parentId }),
    });
    return res.item;
  }

  async renameItem(driveId: string, name: string): Promise<DriveItem> {
    const res = await this.request<{ item: DriveItem }>(
      `/api/items/${encodeURIComponent(driveId)}/rename`,
      { method: "PATCH", body: JSON.stringify({ name }) }
    );
    return res.item;
  }

  async moveItem(driveId: string, targetParentId: string): Promise<DriveItem> {
    const res = await this.request<{ item: DriveItem }>(
      `/api/items/${encodeURIComponent(driveId)}/move`,
      { method: "PATCH", body: JSON.stringify({ targetParentId }) }
    );
    return res.item;
  }

  async copyItem(driveId: string, targetParentId: string, name?: string): Promise<DriveItem> {
    const res = await this.request<{ item: DriveItem }>(
      `/api/items/${encodeURIComponent(driveId)}/copy`,
      { method: "POST", body: JSON.stringify({ targetParentId, name }) }
    );
    return res.item;
  }

  async softDeleteItem(driveId: string): Promise<{ deletedIds: string[] }> {
    return this.request(`/api/items/${encodeURIComponent(driveId)}`, {
      method: "DELETE",
    });
  }

  async listTrash(
    params: { sort?: SortField; order?: SortOrder; limit?: number; offset?: number } = {}
  ): Promise<{ items: DriveItem[]; total: number; totalStorageUsedBytes?: number }> {
    const qs = new URLSearchParams();
    if (params.sort) qs.set("sort", params.sort);
    if (params.order) qs.set("order", params.order);
    if (params.limit) qs.set("limit", String(params.limit));
    if (params.offset) qs.set("offset", String(params.offset));
    return this.request(`/api/trash${qs.toString() ? `?${qs.toString()}` : ""}`);
  }

  async restoreTrashItem(driveId: string): Promise<DriveItem> {
    const res = await this.request<{ item: DriveItem }>(
      `/api/trash/${encodeURIComponent(driveId)}/restore`,
      { method: "POST" }
    );
    return res.item;
  }

  async permanentDeleteItem(driveId: string): Promise<void> {
    await this.request(`/api/trash/${encodeURIComponent(driveId)}/permanent`, {
      method: "DELETE",
    });
  }

  async listStarred(
    params: { sort?: SortField; order?: SortOrder; limit?: number; offset?: number } = {}
  ): Promise<{ items: DriveItem[]; total: number; totalStorageUsedBytes?: number }> {
    const qs = new URLSearchParams();
    if (params.sort) qs.set("sort", params.sort);
    if (params.order) qs.set("order", params.order);
    return this.request(`/api/stars${qs.toString() ? `?${qs.toString()}` : ""}`);
  }

  async setStarred(driveId: string, starred: boolean): Promise<void> {
    await this.request(`/api/stars/${encodeURIComponent(driveId)}`, {
      method: starred ? "POST" : "DELETE",
    });
  }

  async searchItems(params: {
    q?: string;
    folderId?: string;
    category?: string;
    extension?: string;
    owner?: string;
    dateFrom?: number;
    dateTo?: number;
    sort?: SortField;
    order?: SortOrder;
    limit?: number;
    offset?: number;
  }): Promise<{ items: DriveItem[]; total: number; totalStorageUsedBytes?: number }> {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== "") qs.set(k, String(v));
    }
    return this.request(`/api/search?${qs.toString()}`);
  }

  async listActivity(type?: string): Promise<ActivityEvent[]> {
    const qs = type ? `?type=${encodeURIComponent(type)}` : "";
    const res = await this.request<{ events: ActivityEvent[] }>(`/api/activity${qs}`);
    return res.events;
  }

  async syncNow(): Promise<{ upserted: number; removed: number; version?: string }> {
    return this.request("/api/sync", { method: "POST" });
  }

  async checkLiveSync(since?: string, force = false): Promise<LiveSyncResponse> {
    const qs = new URLSearchParams();
    if (since) qs.set("since", since);
    if (force) qs.set("force", "1");
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return this.request(`/api/sync/live${suffix}`);
  }

  async getFileDetails(driveId: string): Promise<{
    item: DriveItem;
    breadcrumbs: Array<{ id: string; name: string }>;
    permissions: { canMutate: boolean; canPermanentDelete: boolean };
  }> {
    return this.request(`/api/files/${encodeURIComponent(driveId)}`);
  }

  async getVideoRenditions(driveId: string): Promise<VideoRenditionsResponse> {
    return this.request(`/api/files/${encodeURIComponent(driveId)}/renditions`);
  }

  async triggerVideoTranscode(driveId: string): Promise<{
    status: string;
    job?: VideoTranscodeJobView;
    alreadyRunning?: boolean;
  }> {
    return this.request(`/api/files/${encodeURIComponent(driveId)}/transcode`, {
      method: "POST",
    });
  }

  async listVersions(driveId: string): Promise<RevisionItem[]> {
    const res = await this.request<{ revisions: RevisionItem[] }>(
      `/api/files/${encodeURIComponent(driveId)}/versions`
    );
    return res.revisions;
  }

  async restoreVersion(driveId: string, revId: string): Promise<DriveItem> {
    const res = await this.request<{ item: DriveItem }>(
      `/api/files/${encodeURIComponent(driveId)}/versions/${encodeURIComponent(revId)}/restore`,
      { method: "POST" }
    );
    return res.item;
  }

  buildVersionDownloadUrl(driveId: string, revId: string, ticket: string): string {
    return `${this.baseUrl}/api/files/${encodeURIComponent(driveId)}/versions/${encodeURIComponent(revId)}/download?st=${encodeURIComponent(ticket)}`;
  }

  async createPublicShare(driveId: string): Promise<{ driveLink: string }> {
    const res = await this.request<{ share: { driveLink: string } }>("/api/shares", {
      method: "POST",
      body: JSON.stringify({ driveId }),
    });
    return res.share;
  }

  async revokePublicShare(driveId: string): Promise<void> {
    await this.request(`/api/shares/${encodeURIComponent(driveId)}`, {
      method: "DELETE",
    });
  }

  async createUploadSession(input: {
    parentId: string;
    name: string;
    mimeType: string;
    sizeBytes: number;
    conflictPolicy?: "overwrite" | "keep_both";
  }): Promise<UploadSessionResponse> {
    try {
      return await this.request<UploadSessionResponse>("/api/uploads/session", {
        method: "POST",
        body: JSON.stringify(input),
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.data?.conflict) {
        throw new ApiError(409, err.message, err.data as unknown as Record<string, unknown>);
      }
      throw err;
    }
  }

  async completeUpload(input: {
    driveId: string;
    parentId: string;
    mode: "create" | "overwrite";
  }): Promise<DriveItem> {
    const res = await this.request<{ item: DriveItem }>("/api/uploads/complete", {
      method: "POST",
      body: JSON.stringify(input),
    });
    return res.item;
  }

  // Admin APIs
  async adminLogin(email: string, password: string): Promise<{ adminToken: string; role: string }> {
    return this.request("/api/admin/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
  }

  async changeOwnAdminPassword(currentPassword: string, newPassword: string): Promise<void> {
    await this.request("/api/admin/auth/change-password", {
      method: "POST",
      body: JSON.stringify({ currentPassword, newPassword }),
    });
  }

  async getAdminStats(): Promise<DashboardStats> {
    const res = await this.request<{ stats: DashboardStats }>("/api/admin/stats", {
      admin: true,
    });
    return res.stats;
  }

  async getAdminAuditLogs(params: { action?: string; user?: string; limit?: number; offset?: number } = {}): Promise<{
    logs: AuditLogEntry[];
    total: number;
  }> {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== "") qs.set(k, String(v));
    }
    return this.request(`/api/admin/audit-logs?${qs.toString()}`, { admin: true });
  }

  async getAdminAccess(): Promise<AccessControlConfig> {
    const res = await this.request<{ access: AccessControlConfig }>("/api/admin/access", {
      admin: true,
    });
    return res.access;
  }

  async updateAdminAccess(access: AccessControlConfig): Promise<AccessControlConfig> {
    const res = await this.request<{ access: AccessControlConfig }>("/api/admin/access", {
      method: "PUT",
      admin: true,
      body: JSON.stringify(access),
    });
    return res.access;
  }

  async listAdmins(): Promise<AdminRecordView[]> {
    const res = await this.request<{ admins: AdminRecordView[] }>("/api/admin/admins", {
      admin: true,
    });
    return res.admins;
  }

  async upsertAdmin(email: string, password: string): Promise<AdminRecordView> {
    const res = await this.request<{ admin: AdminRecordView }>("/api/admin/admins", {
      method: "POST",
      admin: true,
      body: JSON.stringify({ email, password }),
    });
    return res.admin;
  }

  async resetAdminPassword(email: string, password: string): Promise<void> {
    await this.request(`/api/admin/admins/${encodeURIComponent(email)}/password`, {
      method: "PUT",
      admin: true,
      body: JSON.stringify({ password }),
    });
  }

  async deleteAdmin(email: string): Promise<void> {
    await this.request(`/api/admin/admins/${encodeURIComponent(email)}`, {
      method: "DELETE",
      admin: true,
    });
  }

  async getAdminStorageConfig(): Promise<StorageConfigView> {
    const res = await this.request<{ storage: StorageConfigView }>("/api/admin/storage", {
      admin: true,
    });
    return res.storage;
  }

  async updateAdminStorageConfig(patch: {
    accountEmail?: string;
    clientId?: string;
    clientSecret?: string;
    refreshToken?: string;
    rootFolderId?: string;
    allowedRootFolderName?: string;
    driveId?: string | null;
  }): Promise<StorageConfigView> {
    const res = await this.request<{ storage: StorageConfigView }>("/api/admin/storage", {
      method: "PUT",
      admin: true,
      body: JSON.stringify(patch),
    });
    return res.storage;
  }

  async testStorageConnection(): Promise<{ ok: boolean; error?: string }> {
    return this.request("/api/admin/storage/test", { method: "POST", admin: true });
  }

  async forceStorageSync(): Promise<{ indexed: number }> {
    return this.request("/api/admin/storage/sync", { method: "POST", admin: true });
  }

  async startDriveOAuthConnect(): Promise<{ authUrl: string }> {
    return this.request("/api/admin/storage/oauth/start", { method: "POST", admin: true });
  }

  async getAdminSystemConfig(): Promise<SystemConfigView> {
    const res = await this.request<{ system: SystemConfigView }>("/api/admin/system", {
      admin: true,
    });
    return res.system;
  }

  async updateAdminSystemConfig(patch: Partial<SystemConfigView>): Promise<SystemConfigView> {
    const res = await this.request<{ system: SystemConfigView }>("/api/admin/system", {
      method: "PUT",
      admin: true,
      body: JSON.stringify(patch),
    });
    return res.system;
  }

  // Core Request Runner with automatic JWT refresh & transient retry
  async request<T>(
    path: string,
    init: RequestInit & { admin?: boolean; skipAuth?: boolean } = {}
  ): Promise<T> {
    let attempt = 0;
    let refreshedOnce = false;

    while (true) {
      try {
        const res = await this.rawFetch(path, init);
        if (res.status === 401 && !init.skipAuth && !refreshedOnce) {
          refreshedOnce = true;
          const ok = await this.refreshSession();
          if (ok) continue;
        }
        return await this.parseJson<T>(res);
      } catch (err) {
        const isTransient =
          err instanceof ApiError
            ? err.status === 502 || err.status === 503 || err.status === 429
            : true;
        if (attempt < 2 && isTransient && (init.method === "GET" || !init.method)) {
          attempt++;
          await new Promise((r) => setTimeout(r, 300 * attempt));
          continue;
        }
        throw err;
      }
    }
  }

  private async rawFetch(
    path: string,
    init: RequestInit & { admin?: boolean; skipAuth?: boolean }
  ): Promise<Response> {
    if (!this.baseUrl) {
      throw new ApiError(503, "Backend Worker URL is not configured (set VITE_API_BASE_URL)");
    }
    const auth = this.opts.getAuth();
    const headers = new Headers(init.headers);
    if (!headers.has("Content-Type") && init.body) {
      headers.set("Content-Type", "application/json");
    }
    if (!init.skipAuth && auth.accessToken) {
      headers.set("Authorization", `Bearer ${auth.accessToken}`);
    }
    if (auth.csrfToken && init.method && init.method !== "GET") {
      headers.set("X-CSRF-Token", auth.csrfToken);
    }
    if (init.admin && this.opts.getAdminToken) {
      const adminTok = this.opts.getAdminToken();
      if (adminTok) headers.set("X-Admin-Token", adminTok);
    }

    return this.fetchFn(`${this.baseUrl}${path}`, {
      ...init,
      credentials: "include",
      headers,
    });
  }

  private async parseJson<T>(res: Response): Promise<T> {
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      throw new ApiError(
        res.status,
        (data.error as string) || `Request failed (${res.status})`,
        data
      );
    }
    return data as T;
  }
}

export type { UploadConflictError };
