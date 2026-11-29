import type { KvStore } from "../repositories/kvStore";
import type { StorageProviderConfig } from "../types/domain";
import type {
  ResumableSessionRequest,
  StorageChange,
  StorageItem,
  StorageProvider,
  StorageRevision,
} from "./types";

const DRIVE_API_BASE = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD_BASE = "https://www.googleapis.com/upload/drive/v3";
const OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";

const ITEM_FIELDS =
  "id,name,mimeType,parents,driveId,size,md5Checksum,createdTime,modifiedTime,trashed,webViewLink,webContentLink,thumbnailLink,hasThumbnail,appProperties";

export interface RawDriveFile {
  id: string;
  name: string;
  mimeType: string;
  parents?: string[];
  driveId?: string;
  size?: string;
  md5Checksum?: string;
  createdTime?: string;
  modifiedTime?: string;
  trashed?: boolean;
  webViewLink?: string;
  webContentLink?: string;
  thumbnailLink?: string;
  hasThumbnail?: boolean;
  appProperties?: Record<string, string>;
}

const GOOGLE_EXPORT_MAP: Record<
  string,
  { pdf: { mimeType: string; extension: string }; office: { mimeType: string; extension: string } }
> = {
  "application/vnd.google-apps.document": {
    pdf: { mimeType: "application/pdf", extension: "pdf" },
    office: {
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      extension: "docx",
    },
  },
  "application/vnd.google-apps.spreadsheet": {
    pdf: { mimeType: "application/pdf", extension: "pdf" },
    office: {
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      extension: "xlsx",
    },
  },
  "application/vnd.google-apps.presentation": {
    pdf: { mimeType: "application/pdf", extension: "pdf" },
    office: {
      mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      extension: "pptx",
    },
  },
  "application/vnd.google-apps.drawing": {
    pdf: { mimeType: "application/pdf", extension: "pdf" },
    office: { mimeType: "image/png", extension: "png" },
  },
};

export function getGoogleExportMime(
  mimeType: string,
  preferred: "pdf" | "office" = "pdf"
): { mimeType: string; extension: string } | null {
  const entry = GOOGLE_EXPORT_MAP[mimeType];
  if (!entry) return null;
  return entry[preferred];
}

export function mapRawDriveFile(raw: RawDriveFile): StorageItem {
  return {
    id: raw.id,
    name: raw.name || "Untitled",
    mimeType: raw.mimeType || "application/octet-stream",
    parents: raw.parents ?? [],
    driveId: raw.driveId ?? null,
    sizeBytes: raw.size ? Number(raw.size) : 0,
    md5Checksum: raw.md5Checksum ?? null,
    createdTime: raw.createdTime ? Date.parse(raw.createdTime) : Date.now(),
    modifiedTime: raw.modifiedTime ? Date.parse(raw.modifiedTime) : Date.now(),
    trashed: Boolean(raw.trashed),
    webViewLink: raw.webViewLink ?? null,
    webContentLink: raw.webContentLink ?? null,
    thumbnailLink: raw.thumbnailLink ?? null,
    hasThumbnail: Boolean(raw.hasThumbnail || raw.thumbnailLink),
    appProperties: raw.appProperties ?? {},
  };
}

export class DriveApiError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
    this.name = "DriveApiError";
  }
}

export class GoogleDriveStorageProvider implements StorageProvider {
  private readonly fetchFn: typeof fetch;

  constructor(
    private readonly kvStore: KvStore,
    fetchFn?: typeof fetch
  ) {
    this.fetchFn = fetchFn ?? ((input, init) => globalThis.fetch(input, init));
  }

  private async getConfig(): Promise<StorageProviderConfig> {
    return this.kvStore.getStorageConfig();
  }

  private applySharedDriveListParams(
    params: URLSearchParams,
    cfg: StorageProviderConfig
  ): void {
    params.set("supportsAllDrives", "true");
    params.set("includeItemsFromAllDrives", "true");
    if (cfg.driveId) {
      params.set("corpora", "drive");
      params.set("driveId", cfg.driveId);
    } else {
      params.set("corpora", "user");
    }
  }

  async getAccessToken(forceRefresh = false): Promise<string> {
    if (!forceRefresh) {
      const cached = await this.kvStore.getCachedDriveAccessToken();
      if (cached) return cached;
    }

    const { clientId, clientSecret, refreshToken } =
      await this.kvStore.getDecryptedDriveSecrets();
    if (!clientId || !clientSecret || !refreshToken) {
      throw new DriveApiError(
        503,
        "Backend Google Drive storage credentials are not configured yet"
      );
    }

    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    });

    const res = await this.fetchFn(OAUTH_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new DriveApiError(
        502,
        `Failed to refresh Google Drive access token (${res.status}): ${text}`
      );
    }

    const data = (await res.json()) as { access_token: string; expires_in?: number };
    const ttl = Math.max(60, (data.expires_in ?? 3600) - 300);
    await this.kvStore.setCachedDriveAccessToken(data.access_token, ttl);
    return data.access_token;
  }

  private async driveFetch(
    url: string,
    init: RequestInit = {},
    allowRetry = true
  ): Promise<Response> {
    const token = await this.getAccessToken(false);
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${token}`);

    const res = await this.fetchFn(url, { ...init, headers });
    if (res.status === 401 && allowRetry) {
      const freshToken = await this.getAccessToken(true);
      const retryHeaders = new Headers(init.headers);
      retryHeaders.set("Authorization", `Bearer ${freshToken}`);
      return this.fetchFn(url, { ...init, headers: retryHeaders });
    }
    return res;
  }

  private async driveJson<T>(url: string, init: RequestInit = {}): Promise<T> {
    const res = await this.driveFetch(url, init);
    if (!res.ok) {
      const errText = await res.text();
      throw new DriveApiError(res.status, `Drive API error (${res.status}): ${errText}`);
    }
    return (await res.json()) as T;
  }

  async getItem(fileId: string): Promise<StorageItem | null> {
    const url = new URL(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`);
    url.searchParams.set("fields", ITEM_FIELDS);
    url.searchParams.set("supportsAllDrives", "true");

    const res = await this.driveFetch(url.toString());
    if (res.status === 404) return null;
    if (!res.ok) {
      const text = await res.text();
      throw new DriveApiError(res.status, `Drive getItem failed (${res.status}): ${text}`);
    }
    const raw = (await res.json()) as RawDriveFile;
    return mapRawDriveFile(raw);
  }

  async listChildren(
    folderId: string,
    pageToken?: string
  ): Promise<{ items: StorageItem[]; nextPageToken?: string }> {
    const cfg = await this.getConfig();
    const url = new URL(`${DRIVE_API_BASE}/files`);
    this.applySharedDriveListParams(url.searchParams, cfg);
    url.searchParams.set("q", `'${folderId.replace(/'/g, "\\'")}' in parents`);
    url.searchParams.set("pageSize", "1000");
    url.searchParams.set("fields", `nextPageToken,files(${ITEM_FIELDS})`);
    if (pageToken) url.searchParams.set("pageToken", pageToken);

    const data = await this.driveJson<{
      files?: RawDriveFile[];
      nextPageToken?: string;
    }>(url.toString());

    return {
      items: (data.files ?? []).map(mapRawDriveFile),
      nextPageToken: data.nextPageToken,
    };
  }

  async createFolder(
    name: string,
    parentId: string,
    appProperties: Record<string, string> = {}
  ): Promise<StorageItem> {
    const url = new URL(`${DRIVE_API_BASE}/files`);
    url.searchParams.set("supportsAllDrives", "true");
    url.searchParams.set("fields", ITEM_FIELDS);

    const data = await this.driveJson<RawDriveFile>(url.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        mimeType: "application/vnd.google-apps.folder",
        parents: [parentId],
        appProperties,
      }),
    });
    return mapRawDriveFile(data);
  }

  async renameItem(fileId: string, newName: string): Promise<StorageItem> {
    const url = new URL(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`);
    url.searchParams.set("supportsAllDrives", "true");
    url.searchParams.set("fields", ITEM_FIELDS);

    const data = await this.driveJson<RawDriveFile>(url.toString(), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: newName }),
    });
    return mapRawDriveFile(data);
  }

  async moveItem(
    fileId: string,
    addParentId: string,
    removeParentId: string
  ): Promise<StorageItem> {
    const url = new URL(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`);
    url.searchParams.set("supportsAllDrives", "true");
    url.searchParams.set("addParents", addParentId);
    url.searchParams.set("removeParents", removeParentId);
    url.searchParams.set("fields", ITEM_FIELDS);

    const data = await this.driveJson<RawDriveFile>(url.toString(), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    return mapRawDriveFile(data);
  }

  async copyItem(
    fileId: string,
    targetParentId: string,
    newName?: string,
    appProperties: Record<string, string> = {}
  ): Promise<StorageItem> {
    const url = new URL(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}/copy`);
    url.searchParams.set("supportsAllDrives", "true");
    url.searchParams.set("fields", ITEM_FIELDS);

    const payload: Record<string, unknown> = {
      parents: [targetParentId],
      appProperties,
    };
    if (newName) payload.name = newName;

    const data = await this.driveJson<RawDriveFile>(url.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return mapRawDriveFile(data);
  }

  async trashItem(
    fileId: string,
    appProperties: Record<string, string> = {}
  ): Promise<StorageItem> {
    const url = new URL(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`);
    url.searchParams.set("supportsAllDrives", "true");
    url.searchParams.set("fields", ITEM_FIELDS);

    const data = await this.driveJson<RawDriveFile>(url.toString(), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ trashed: true, appProperties }),
    });
    return mapRawDriveFile(data);
  }

  async restoreItem(fileId: string): Promise<StorageItem> {
    const url = new URL(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`);
    url.searchParams.set("supportsAllDrives", "true");
    url.searchParams.set("fields", ITEM_FIELDS);

    const data = await this.driveJson<RawDriveFile>(url.toString(), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        trashed: false,
        appProperties: { as_tb: "", as_ta: "" },
      }),
    });
    return mapRawDriveFile(data);
  }

  async deletePermanently(fileId: string): Promise<void> {
    const url = new URL(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`);
    url.searchParams.set("supportsAllDrives", "true");
    const res = await this.driveFetch(url.toString(), { method: "DELETE" });
    if (!res.ok && res.status !== 404) {
      const text = await res.text();
      throw new DriveApiError(res.status, `Drive permanent delete failed (${res.status}): ${text}`);
    }
  }

  async createResumableUploadSession(
    req: ResumableSessionRequest
  ): Promise<{ sessionUri: string }> {
    const endpoint =
      req.mode === "overwrite" && req.targetFileId
        ? `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(req.targetFileId)}`
        : `${DRIVE_UPLOAD_BASE}/files`;

    const url = new URL(endpoint);
    url.searchParams.set("uploadType", "resumable");
    url.searchParams.set("supportsAllDrives", "true");
    url.searchParams.set("fields", ITEM_FIELDS);

    const metadata =
      req.mode === "overwrite"
        ? {
            name: req.name,
            mimeType: req.mimeType,
            appProperties: req.appProperties ?? {},
          }
        : {
            name: req.name,
            mimeType: req.mimeType,
            parents: [req.parentId],
            appProperties: req.appProperties ?? {},
          };

    const res = await this.driveFetch(url.toString(), {
      method: req.mode === "overwrite" ? "PATCH" : "POST",
      headers: {
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": req.mimeType || "application/octet-stream",
        "X-Upload-Content-Length": String(req.sizeBytes),
        Origin: req.origin,
      },
      body: JSON.stringify(metadata),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new DriveApiError(
        res.status,
        `Drive resumable upload init failed (${res.status}): ${text}`
      );
    }

    const sessionUri = res.headers.get("Location");
    if (!sessionUri) {
      throw new DriveApiError(502, "Google Drive did not return resumable Location URI");
    }
    return { sessionUri };
  }

  async streamFile(fileId: string, rangeHeader?: string | null): Promise<Response> {
    const url = new URL(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`);
    url.searchParams.set("alt", "media");
    url.searchParams.set("supportsAllDrives", "true");
    url.searchParams.set("acknowledgeAbuse", "true");

    const headers: Record<string, string> = {};
    if (rangeHeader) {
      headers["Range"] = rangeHeader;
    }

    const res = await this.driveFetch(url.toString(), { headers });
    if (!res.ok && res.status !== 206) {
      const text = await res.text();
      throw new DriveApiError(res.status, `Drive stream failed (${res.status}): ${text}`);
    }
    return res;
  }

  async exportFile(fileId: string, exportMimeType: string): Promise<Response> {
    const url = new URL(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}/export`);
    url.searchParams.set("mimeType", exportMimeType);
    url.searchParams.set("supportsAllDrives", "true");

    const res = await this.driveFetch(url.toString());
    if (!res.ok) {
      const text = await res.text();
      throw new DriveApiError(res.status, `Drive export failed (${res.status}): ${text}`);
    }
    return res;
  }

  async fetchThumbnail(fileId: string, thumbnailUrl?: string | null): Promise<Response> {
    if (thumbnailUrl) {
      const direct = await this.driveFetch(thumbnailUrl);
      if (direct.ok) return direct;
    }
    const item = await this.getItem(fileId);
    if (!item?.thumbnailLink) {
      throw new DriveApiError(404, "Thumbnail not available for this item");
    }
    const res = await this.driveFetch(item.thumbnailLink);
    if (!res.ok) {
      throw new DriveApiError(res.status, "Failed to load Drive thumbnail");
    }
    return res;
  }

  async listRevisions(fileId: string): Promise<StorageRevision[]> {
    const url = new URL(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}/revisions`);
    url.searchParams.set(
      "fields",
      "revisions(id,modifiedTime,size,mimeType,keepForever,lastModifyingUser(displayName,emailAddress))"
    );
    const data = await this.driveJson<{
      revisions?: Array<{
        id: string;
        modifiedTime?: string;
        size?: string;
        mimeType?: string;
        keepForever?: boolean;
        lastModifyingUser?: { displayName?: string; emailAddress?: string };
      }>;
    }>(url.toString());

    return (data.revisions ?? [])
      .map((r) => ({
        id: r.id,
        modifiedTime: r.modifiedTime ? Date.parse(r.modifiedTime) : 0,
        sizeBytes: r.size ? Number(r.size) : 0,
        mimeType: r.mimeType ?? "application/octet-stream",
        keepForever: Boolean(r.keepForever),
        lastModifyingUserName: r.lastModifyingUser?.displayName ?? null,
        lastModifyingUserEmail: r.lastModifyingUser?.emailAddress ?? null,
      }))
      .sort((a, b) => b.modifiedTime - a.modifiedTime);
  }

  async getRevisionMedia(fileId: string, revisionId: string): Promise<Response> {
    const url = new URL(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}/revisions/${encodeURIComponent(revisionId)}`
    );
    url.searchParams.set("alt", "media");
    const res = await this.driveFetch(url.toString());
    if (!res.ok) {
      const text = await res.text();
      throw new DriveApiError(res.status, `Drive revision download failed (${res.status}): ${text}`);
    }
    return res;
  }

  async restoreRevision(
    fileId: string,
    revisionId: string,
    mimeType: string
  ): Promise<StorageItem> {
    const mediaRes = await this.getRevisionMedia(fileId, revisionId);
    const bytes = await mediaRes.arrayBuffer();

    const url = new URL(`${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(fileId)}`);
    url.searchParams.set("uploadType", "media");
    url.searchParams.set("supportsAllDrives", "true");
    url.searchParams.set("fields", ITEM_FIELDS);

    const data = await this.driveJson<RawDriveFile>(url.toString(), {
      method: "PATCH",
      headers: {
        "Content-Type": mimeType || "application/octet-stream",
      },
      body: bytes,
    });
    return mapRawDriveFile(data);
  }

  async createPublicPermission(fileId: string): Promise<{
    permissionId: string;
    webViewLink: string;
    webContentLink: string | null;
  }> {
    const permUrl = new URL(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}/permissions`
    );
    permUrl.searchParams.set("supportsAllDrives", "true");

    const perm = await this.driveJson<{ id: string }>(permUrl.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role: "reader", type: "anyone" }),
    });

    const item = await this.getItem(fileId);
    if (!item?.webViewLink) {
      throw new DriveApiError(502, "Drive did not return webViewLink after sharing");
    }
    return {
      permissionId: perm.id,
      webViewLink: item.webViewLink,
      webContentLink: item.webContentLink,
    };
  }

  async revokePermission(fileId: string, permissionId: string): Promise<void> {
    const url = new URL(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}/permissions/${encodeURIComponent(permissionId)}`
    );
    url.searchParams.set("supportsAllDrives", "true");
    const res = await this.driveFetch(url.toString(), { method: "DELETE" });
    if (!res.ok && res.status !== 404) {
      const text = await res.text();
      throw new DriveApiError(res.status, `Drive revokePermission failed (${res.status}): ${text}`);
    }
  }

  async getStartPageToken(): Promise<string> {
    const cfg = await this.getConfig();
    const url = new URL(`${DRIVE_API_BASE}/changes/startPageToken`);
    url.searchParams.set("supportsAllDrives", "true");
    if (cfg.driveId) url.searchParams.set("driveId", cfg.driveId);

    const data = await this.driveJson<{ startPageToken: string }>(url.toString());
    return data.startPageToken;
  }

  async listChanges(pageToken: string): Promise<{
    changes: StorageChange[];
    nextPageToken?: string;
    newStartPageToken?: string;
  }> {
    const cfg = await this.getConfig();
    const url = new URL(`${DRIVE_API_BASE}/changes`);
    url.searchParams.set("pageToken", pageToken);
    url.searchParams.set("supportsAllDrives", "true");
    url.searchParams.set("includeItemsFromAllDrives", "true");
    url.searchParams.set("includeRemoved", "true");
    url.searchParams.set("pageSize", "500");
    url.searchParams.set(
      "fields",
      `nextPageToken,newStartPageToken,changes(fileId,removed,file(${ITEM_FIELDS}))`
    );
    if (cfg.driveId) {
      url.searchParams.set("driveId", cfg.driveId);
    }

    const data = await this.driveJson<{
      changes?: Array<{ fileId: string; removed?: boolean; file?: RawDriveFile }>;
      nextPageToken?: string;
      newStartPageToken?: string;
    }>(url.toString());

    return {
      changes: (data.changes ?? []).map((c) => ({
        fileId: c.fileId,
        removed: Boolean(c.removed),
        file: c.file ? mapRawDriveFile(c.file) : null,
      })),
      nextPageToken: data.nextPageToken,
      newStartPageToken: data.newStartPageToken,
    };
  }

  async verifyConnection(): Promise<{
    ok: boolean;
    rootFolder: StorageItem | null;
    error?: string;
  }> {
    try {
      const cfg = await this.getConfig();
      const rootFolder = await this.getItem(cfg.rootFolderId);
      if (!rootFolder) {
        return { ok: false, rootFolder: null, error: "Configured root folder ID not found" };
      }
      if (
        cfg.allowedRootFolderName &&
        rootFolder.name !== cfg.allowedRootFolderName
      ) {
        return {
          ok: false,
          rootFolder,
          error: `Root folder name mismatch: expected "${cfg.allowedRootFolderName}", got "${rootFolder.name}"`,
        };
      }
      return { ok: true, rootFolder };
    } catch (err) {
      return {
        ok: false,
        rootFolder: null,
        error: err instanceof Error ? err.message : "Unknown Drive connection error",
      };
    }
  }
}
