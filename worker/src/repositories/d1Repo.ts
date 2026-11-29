import type {
  ActivityEventInput,
  AuditLogInput,
  BreadcrumbSegment,
  IndexedItem,
  PublicShareRecord,
  UserRole,
  VideoQualityLabel,
  VideoRenditionRecord,
  VideoTranscodeJobRecord,
  VideoTranscodeStatus,
} from "../types/domain";

export type SortField = "name" | "modified" | "created" | "size" | "type";
export type SortOrder = "asc" | "desc";

export interface IndexedItemView extends IndexedItem {
  starred: boolean;
  publicShareLink: string | null;
}

export interface ListResult {
  items: IndexedItemView[];
  total: number;
}

export interface DashboardStats {
  totalUsers: number;
  totalAdmins: number;
  storageUsedBytes: number;
  totalFiles: number;
  totalFolders: number;
  uploadsToday: number;
  downloadsToday: number;
  mostActiveUsers: Array<{
    email: string;
    name: string;
    totalUploads: number;
    totalDownloads: number;
    activityCount: number;
  }>;
}

const SORT_COLUMNS: Record<SortField, string> = {
  name: "f.name COLLATE NOCASE",
  modified: "f.modified_time",
  created: "f.created_time",
  size: "f.size_bytes",
  type: "f.extension COLLATE NOCASE",
};

const CATEGORY_EXTENSIONS: Record<string, string[]> = {
  image: ["png", "jpg", "jpeg", "webp", "gif", "svg", "bmp", "ico", "avif"],
  video: ["mp4", "mkv", "mov", "avi", "webm", "flv", "wmv", "m4v"],
  audio: ["mp3", "wav", "ogg", "flac", "m4a", "aac", "opus", "wma"],
  pdf: ["pdf"],
  word: ["doc", "docx", "odt", "rtf"],
  excel: ["xls", "xlsx", "csv", "ods"],
  powerpoint: ["ppt", "pptx", "odp"],
  text: ["txt", "md", "markdown", "json", "ts", "tsx", "js", "jsx", "py", "html", "css", "sql", "yaml", "yml", "xml", "log"],
  archive: ["zip", "rar", "7z", "tar", "gz"],
  cad: ["stl", "obj", "gltf", "glb", "dxf", "step", "stp", "iges"],
};

function todayIsoDay(): string {
  return new Date().toISOString().slice(0, 10);
}

function escapeLike(raw: string): string {
  return raw.replace(/[\\%_]/g, (m) => `\\${m}`);
}

interface RawFileRow {
  drive_id: string;
  name: string;
  extension: string;
  mime_type: string;
  is_folder: number;
  parent_id: string;
  drive_space_id: string | null;
  size_bytes: number;
  md5_checksum: string | null;
  created_time: number;
  modified_time: number;
  uploaded_by: string | null;
  is_trashed: number;
  trashed_by: string | null;
  trashed_at: number | null;
  web_view_link: string | null;
  web_content_link: string | null;
  thumbnail_link: string | null;
  has_thumbnail: number;
  synced_at: number;
  starred?: number;
  public_share_link?: string | null;
}

function mapRow(row: RawFileRow): IndexedItemView {
  return {
    driveId: row.drive_id,
    name: row.name,
    extension: row.extension,
    mimeType: row.mime_type,
    isFolder: row.is_folder === 1,
    parentId: row.parent_id,
    driveSpaceId: row.drive_space_id,
    sizeBytes: Number(row.size_bytes ?? 0),
    md5Checksum: row.md5_checksum,
    createdTime: Number(row.created_time),
    modifiedTime: Number(row.modified_time),
    uploadedBy: row.uploaded_by,
    isTrashed: row.is_trashed === 1,
    trashedBy: row.trashed_by,
    trashedAt: row.trashed_at !== null ? Number(row.trashed_at) : null,
    webViewLink: row.web_view_link,
    webContentLink: row.web_content_link,
    thumbnailLink: row.thumbnail_link,
    hasThumbnail: row.has_thumbnail === 1,
    syncedAt: Number(row.synced_at),
    starred: row.starred === 1,
    publicShareLink: row.public_share_link ?? null,
  };
}

export class D1Repo {
  constructor(private readonly db: D1Database) {}

  private buildOrderClause(sortField: SortField, sortOrder: SortOrder): string {
    const col = SORT_COLUMNS[sortField] ?? SORT_COLUMNS.name;
    const dir = sortOrder === "desc" ? "DESC" : "ASC";
    return `ORDER BY f.is_folder DESC, ${col} ${dir}, f.name COLLATE NOCASE ASC`;
  }

  async upsertUserLogin(
    email: string,
    name: string,
    avatarUrl: string,
    role: UserRole,
    now = Date.now()
  ): Promise<void> {
    const normalized = email.trim().toLowerCase();
    await this.db
      .prepare(
        `INSERT INTO users (email, name, avatar_url, role, first_login_at, last_login_at, total_uploads, total_downloads)
         VALUES (?, ?, ?, ?, ?, ?, 0, 0)
         ON CONFLICT(email) DO UPDATE SET
           name = excluded.name,
           avatar_url = excluded.avatar_url,
           role = excluded.role,
           last_login_at = excluded.last_login_at`
      )
      .bind(normalized, name, avatarUrl, role, now, now)
      .run();

    await this.incrementDailyStat("logins");
  }

  async upsertItems(items: IndexedItem[]): Promise<void> {
    if (items.length === 0) return;

    const stmtSql = `
      INSERT INTO files_index (
        drive_id, name, extension, mime_type, is_folder, parent_id, drive_space_id,
        size_bytes, md5_checksum, created_time, modified_time, uploaded_by,
        is_trashed, trashed_by, trashed_at, web_view_link, web_content_link,
        thumbnail_link, has_thumbnail, synced_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(drive_id) DO UPDATE SET
        name = excluded.name,
        extension = excluded.extension,
        mime_type = excluded.mime_type,
        is_folder = excluded.is_folder,
        parent_id = excluded.parent_id,
        drive_space_id = excluded.drive_space_id,
        size_bytes = excluded.size_bytes,
        md5_checksum = excluded.md5_checksum,
        created_time = excluded.created_time,
        modified_time = excluded.modified_time,
        uploaded_by = COALESCE(excluded.uploaded_by, files_index.uploaded_by),
        is_trashed = excluded.is_trashed,
        trashed_by = excluded.trashed_by,
        trashed_at = excluded.trashed_at,
        web_view_link = excluded.web_view_link,
        web_content_link = excluded.web_content_link,
        thumbnail_link = excluded.thumbnail_link,
        has_thumbnail = excluded.has_thumbnail,
        synced_at = excluded.synced_at
    `;

    for (let i = 0; i < items.length; i += 40) {
      const batch = items.slice(i, i + 40).map((it) =>
        this.db
          .prepare(stmtSql)
          .bind(
            it.driveId,
            it.name,
            it.extension,
            it.mimeType,
            it.isFolder ? 1 : 0,
            it.parentId,
            it.driveSpaceId,
            it.sizeBytes,
            it.md5Checksum,
            it.createdTime,
            it.modifiedTime,
            it.uploadedBy ? it.uploadedBy.toLowerCase() : null,
            it.isTrashed ? 1 : 0,
            it.trashedBy ? it.trashedBy.toLowerCase() : null,
            it.trashedAt,
            it.webViewLink,
            it.webContentLink,
            it.thumbnailLink,
            it.hasThumbnail ? 1 : 0,
            it.syncedAt
          )
      );
      await this.db.batch(batch);
    }
  }

  async getItemById(driveId: string, userEmail?: string): Promise<IndexedItemView | null> {
    const email = userEmail ? userEmail.toLowerCase() : "";
    const row = await this.db
      .prepare(
        `SELECT f.*,
                CASE WHEN s.drive_id IS NOT NULL THEN 1 ELSE 0 END AS starred,
                ps.drive_link AS public_share_link
         FROM files_index f
         LEFT JOIN user_stars s ON s.drive_id = f.drive_id AND LOWER(s.user_email) = ?
         LEFT JOIN public_shares ps ON ps.drive_id = f.drive_id
         WHERE f.drive_id = ?`
      )
      .bind(email, driveId)
      .first<RawFileRow>();
    return row ? mapRow(row) : null;
  }

  async findActiveByNameInFolder(parentId: string, name: string): Promise<IndexedItemView | null> {
    const row = await this.db
      .prepare(
        `SELECT f.*, 0 AS starred, ps.drive_link AS public_share_link
         FROM files_index f
         LEFT JOIN public_shares ps ON ps.drive_id = f.drive_id
         WHERE f.parent_id = ? AND f.is_trashed = 0 AND f.name = ?
         LIMIT 1`
      )
      .bind(parentId, name)
      .first<RawFileRow>();
    return row ? mapRow(row) : null;
  }

  async listFolderChildren(params: {
    parentId: string;
    userEmail: string;
    sortField: SortField;
    sortOrder: SortOrder;
    limit: number;
    offset: number;
  }): Promise<ListResult> {
    const email = params.userEmail.toLowerCase();
    const orderClause = this.buildOrderClause(params.sortField, params.sortOrder);

    const countRow = await this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM files_index WHERE parent_id = ? AND is_trashed = 0`)
      .bind(params.parentId)
      .first<{ cnt: number }>();

    const rows = await this.db
      .prepare(
        `SELECT f.*,
                CASE WHEN s.drive_id IS NOT NULL THEN 1 ELSE 0 END AS starred,
                ps.drive_link AS public_share_link
         FROM files_index f
         LEFT JOIN user_stars s ON s.drive_id = f.drive_id AND LOWER(s.user_email) = ?
         LEFT JOIN public_shares ps ON ps.drive_id = f.drive_id
         WHERE f.parent_id = ? AND f.is_trashed = 0
         ${orderClause}
         LIMIT ? OFFSET ?`
      )
      .bind(email, params.parentId, params.limit, params.offset)
      .all<RawFileRow>();

    return {
      items: rows.results.map(mapRow),
      total: Number(countRow?.cnt ?? 0),
    };
  }

  async getDynamicBreadcrumbs(
    folderId: string,
    rootFolderId: string,
    rootName: string
  ): Promise<BreadcrumbSegment[]> {
    if (folderId === rootFolderId) {
      return [{ id: rootFolderId, name: rootName }];
    }

    const trail: BreadcrumbSegment[] = [];
    const visited = new Set<string>();
    let currentId: string | null = folderId;
    let hops = 0;

    while (currentId && currentId !== rootFolderId && hops < 32) {
      if (visited.has(currentId)) break;
      visited.add(currentId);
      const row: { drive_id: string; name: string; parent_id: string } | null =
        await this.db
          .prepare(`SELECT drive_id, name, parent_id FROM files_index WHERE drive_id = ?`)
          .bind(currentId)
          .first<{ drive_id: string; name: string; parent_id: string }>();
      if (!row) break;
      trail.unshift({ id: row.drive_id, name: row.name });
      currentId = row.parent_id;
      hops++;
    }

    return [{ id: rootFolderId, name: rootName }, ...trail];
  }

  async listActiveDescendants(folderId: string): Promise<IndexedItem[]> {
    const collected: IndexedItem[] = [];
    const queue: string[] = [folderId];
    const visited = new Set<string>([folderId]);

    while (queue.length > 0) {
      const batchIds = queue.splice(0, 25);
      const placeholders = batchIds.map(() => "?").join(", ");
      const res = await this.db
        .prepare(
          `SELECT * FROM files_index WHERE parent_id IN (${placeholders}) AND is_trashed = 0`
        )
        .bind(...batchIds)
        .all<RawFileRow>();

      for (const row of res.results) {
        const mapped = mapRow(row);
        collected.push(mapped);
        if (mapped.isFolder && !visited.has(mapped.driveId)) {
          visited.add(mapped.driveId);
          queue.push(mapped.driveId);
        }
      }
    }

    return collected;
  }

  async listDescendantsAnyState(
    folderId: string,
    matchTrashedAt?: number | null
  ): Promise<IndexedItem[]> {
    const collected: IndexedItem[] = [];
    const queue: string[] = [folderId];
    const visited = new Set<string>([folderId]);

    while (queue.length > 0) {
      const batchIds = queue.splice(0, 25);
      const placeholders = batchIds.map(() => "?").join(", ");
      const res = await this.db
        .prepare(`SELECT * FROM files_index WHERE parent_id IN (${placeholders})`)
        .bind(...batchIds)
        .all<RawFileRow>();

      for (const row of res.results) {
        const mapped = mapRow(row);
        if (mapped.isFolder && !visited.has(mapped.driveId)) {
          visited.add(mapped.driveId);
          queue.push(mapped.driveId);
        }
        if (
          matchTrashedAt === undefined ||
          matchTrashedAt === null ||
          mapped.trashedAt === matchTrashedAt
        ) {
          collected.push(mapped);
        }
      }
    }

    return collected;
  }

  async hasMixedActiveDescendants(
    folderId: string,
    actorEmail: string
  ): Promise<{ hasMixed: boolean; blockingCount: number; sampleNames: string[] }> {
    const normalizedActor = actorEmail.toLowerCase();
    const descendants = await this.listActiveDescendants(folderId);
    const blocking = descendants.filter(
      (item) => !item.uploadedBy || item.uploadedBy.toLowerCase() !== normalizedActor
    );
    return {
      hasMixed: blocking.length > 0,
      blockingCount: blocking.length,
      sampleNames: blocking.slice(0, 5).map((b) => b.name),
    };
  }

  async collectSubtreeFolderIds(folderId: string): Promise<string[]> {
    const res = await this.db
      .prepare(
        `WITH RECURSIVE subtree(drive_id) AS (
           SELECT ?
           UNION
           SELECT f.drive_id
           FROM files_index f
           JOIN subtree s ON f.parent_id = s.drive_id
           WHERE f.is_folder = 1 AND f.is_trashed = 0
         )
         SELECT drive_id FROM subtree`
      )
      .bind(folderId)
      .all<{ drive_id: string }>();
    return res.results.map((r) => r.drive_id);
  }

  async markTrashed(driveIds: string[], trashedBy: string, trashedAt: number): Promise<void> {
    if (driveIds.length === 0) return;
    const actor = trashedBy.toLowerCase();
    for (let i = 0; i < driveIds.length; i += 40) {
      const slice = driveIds.slice(i, i + 40);
      const placeholders = slice.map(() => "?").join(", ");
      await this.db
        .prepare(
          `UPDATE files_index SET is_trashed = 1, trashed_by = ?, trashed_at = ? WHERE drive_id IN (${placeholders})`
        )
        .bind(actor, trashedAt, ...slice)
        .run();
    }
  }

  async restoreFromTrash(driveIds: string[]): Promise<void> {
    if (driveIds.length === 0) return;
    for (let i = 0; i < driveIds.length; i += 40) {
      const slice = driveIds.slice(i, i + 40);
      const placeholders = slice.map(() => "?").join(", ");
      await this.db
        .prepare(
          `UPDATE files_index SET is_trashed = 0, trashed_by = NULL, trashed_at = NULL WHERE drive_id IN (${placeholders})`
        )
        .bind(...slice)
        .run();
    }
  }

  async deletePermanently(driveIds: string[]): Promise<void> {
    if (driveIds.length === 0) return;
    for (let i = 0; i < driveIds.length; i += 40) {
      const slice = driveIds.slice(i, i + 40);
      const placeholders = slice.map(() => "?").join(", ");
      await this.db.batch([
        this.db.prepare(`DELETE FROM files_index WHERE drive_id IN (${placeholders})`).bind(...slice),
        this.db.prepare(`DELETE FROM user_stars WHERE drive_id IN (${placeholders})`).bind(...slice),
        this.db.prepare(`DELETE FROM public_shares WHERE drive_id IN (${placeholders})`).bind(...slice),
      ]);
    }
  }

  async replaceAllIndex(items: IndexedItem[]): Promise<void> {
    await this.db.prepare(`DELETE FROM files_index`).run();
    await this.upsertItems(items);
  }

  async listTrash(params: {
    userEmail: string;
    isAdmin: boolean;
    sortField: SortField;
    sortOrder: SortOrder;
    limit: number;
    offset: number;
  }): Promise<ListResult> {
    const email = params.userEmail.toLowerCase();
    const orderClause = this.buildOrderClause(params.sortField, params.sortOrder);

    const whereClause = params.isAdmin
      ? `f.is_trashed = 1`
      : `f.is_trashed = 1 AND LOWER(f.trashed_by) = ?`;
    const countBindings = params.isAdmin ? [] : [email];

    const countRow = await this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM files_index f WHERE ${whereClause}`)
      .bind(...countBindings)
      .first<{ cnt: number }>();

    const rows = await this.db
      .prepare(
        `SELECT f.*,
                CASE WHEN s.drive_id IS NOT NULL THEN 1 ELSE 0 END AS starred,
                ps.drive_link AS public_share_link
         FROM files_index f
         LEFT JOIN user_stars s ON s.drive_id = f.drive_id AND LOWER(s.user_email) = ?
         LEFT JOIN public_shares ps ON ps.drive_id = f.drive_id
         WHERE ${whereClause}
         ${orderClause}
         LIMIT ? OFFSET ?`
      )
      .bind(email, ...countBindings, params.limit, params.offset)
      .all<RawFileRow>();

    return {
      items: rows.results.map(mapRow),
      total: Number(countRow?.cnt ?? 0),
    };
  }

  async listDueAutoPurge(cutoffEpochMs: number): Promise<IndexedItem[]> {
    const res = await this.db
      .prepare(
        `SELECT * FROM files_index WHERE is_trashed = 1 AND trashed_at IS NOT NULL AND trashed_at < ?`
      )
      .bind(cutoffEpochMs)
      .all<RawFileRow>();
    return res.results.map(mapRow);
  }

  async searchItems(params: {
    query?: string;
    folderId?: string;
    rootFolderId: string;
    category?: string;
    extension?: string;
    owner?: string;
    dateFrom?: number;
    dateTo?: number;
    includeTrashed?: boolean;
    userEmail: string;
    sortField: SortField;
    sortOrder: SortOrder;
    limit: number;
    offset: number;
  }): Promise<ListResult> {
    const conditions: string[] = [];
    const bindings: unknown[] = [];

    if (!params.includeTrashed) {
      conditions.push(`f.is_trashed = 0`);
    }

    if (params.query && params.query.trim()) {
      conditions.push(`LOWER(f.name) LIKE ? ESCAPE '\\'`);
      bindings.push(`%${escapeLike(params.query.trim().toLowerCase())}%`);
    }

    const hasFolderScope = Boolean(params.folderId && params.folderId !== params.rootFolderId);
    const ctePrefix = hasFolderScope
      ? `WITH RECURSIVE subtree(drive_id) AS (
           SELECT ?
           UNION
           SELECT sf.drive_id
           FROM files_index sf
           JOIN subtree st ON sf.parent_id = st.drive_id
           WHERE sf.is_folder = 1 AND sf.is_trashed = 0
         ) `
      : "";
    const cteBindings = hasFolderScope ? [params.folderId!] : [];

    if (hasFolderScope) {
      conditions.push(`f.parent_id IN (SELECT drive_id FROM subtree)`);
    }

    if (params.extension && params.extension.trim()) {
      conditions.push(`LOWER(f.extension) = ?`);
      bindings.push(params.extension.trim().toLowerCase().replace(/^\./, ""));
    }

    if (params.category && params.category.trim()) {
      const cat = params.category.trim().toLowerCase();
      if (cat === "folder") {
        conditions.push(`f.is_folder = 1`);
      } else if (CATEGORY_EXTENSIONS[cat]) {
        const exts = CATEGORY_EXTENSIONS[cat]!;
        const placeholders = exts.map(() => "?").join(", ");
        conditions.push(`LOWER(f.extension) IN (${placeholders})`);
        bindings.push(...exts);
      }
    }

    if (params.owner && params.owner.trim()) {
      conditions.push(`LOWER(f.uploaded_by) = ?`);
      bindings.push(params.owner.trim().toLowerCase());
    }

    if (params.dateFrom !== undefined) {
      conditions.push(`f.modified_time >= ?`);
      bindings.push(params.dateFrom);
    }

    if (params.dateTo !== undefined) {
      conditions.push(`f.modified_time <= ?`);
      bindings.push(params.dateTo);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const orderClause = this.buildOrderClause(params.sortField, params.sortOrder);

    const countRow = await this.db
      .prepare(`${ctePrefix}SELECT COUNT(*) AS cnt FROM files_index f ${whereSql}`)
      .bind(...cteBindings, ...bindings)
      .first<{ cnt: number }>();

    const rows = await this.db
      .prepare(
        `${ctePrefix}SELECT f.*,
                CASE WHEN s.drive_id IS NOT NULL THEN 1 ELSE 0 END AS starred,
                ps.drive_link AS public_share_link
         FROM files_index f
         LEFT JOIN user_stars s ON s.drive_id = f.drive_id AND LOWER(s.user_email) = ?
         LEFT JOIN public_shares ps ON ps.drive_id = f.drive_id
         ${whereSql}
         ${orderClause}
         LIMIT ? OFFSET ?`
      )
      .bind(...cteBindings, params.userEmail.toLowerCase(), ...bindings, params.limit, params.offset)
      .all<RawFileRow>();

    return {
      items: rows.results.map(mapRow),
      total: Number(countRow?.cnt ?? 0),
    };
  }

  async toggleStar(userEmail: string, driveId: string, starred: boolean): Promise<void> {
    const email = userEmail.toLowerCase();
    if (starred) {
      await this.db
        .prepare(
          `INSERT INTO user_stars (user_email, drive_id, starred_at) VALUES (?, ?, ?)
           ON CONFLICT(user_email, drive_id) DO UPDATE SET starred_at = excluded.starred_at`
        )
        .bind(email, driveId, Date.now())
        .run();
    } else {
      await this.db
        .prepare(`DELETE FROM user_stars WHERE LOWER(user_email) = ? AND drive_id = ?`)
        .bind(email, driveId)
        .run();
    }
  }

  async listStarred(params: {
    userEmail: string;
    sortField: SortField;
    sortOrder: SortOrder;
    limit: number;
    offset: number;
  }): Promise<ListResult> {
    const email = params.userEmail.toLowerCase();
    const orderClause = this.buildOrderClause(params.sortField, params.sortOrder);

    const countRow = await this.db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM files_index f
         INNER JOIN user_stars s ON s.drive_id = f.drive_id AND LOWER(s.user_email) = ?
         WHERE f.is_trashed = 0`
      )
      .bind(email)
      .first<{ cnt: number }>();

    const rows = await this.db
      .prepare(
        `SELECT f.*, 1 AS starred, ps.drive_link AS public_share_link
         FROM files_index f
         INNER JOIN user_stars s ON s.drive_id = f.drive_id AND LOWER(s.user_email) = ?
         LEFT JOIN public_shares ps ON ps.drive_id = f.drive_id
         WHERE f.is_trashed = 0
         ${orderClause}
         LIMIT ? OFFSET ?`
      )
      .bind(email, params.limit, params.offset)
      .all<RawFileRow>();

    return {
      items: rows.results.map(mapRow),
      total: Number(countRow?.cnt ?? 0),
    };
  }

  async upsertShare(share: PublicShareRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO public_shares (id, drive_id, target_type, drive_link, permission_id, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(drive_id) DO UPDATE SET
           drive_link = excluded.drive_link,
           permission_id = excluded.permission_id,
           created_by = excluded.created_by,
           created_at = excluded.created_at`
      )
      .bind(
        share.id,
        share.driveId,
        share.targetType,
        share.driveLink,
        share.permissionId,
        share.createdBy.toLowerCase(),
        share.createdAt
      )
      .run();
  }

  async getShareByDriveId(driveId: string): Promise<PublicShareRecord | null> {
    const row = await this.db
      .prepare(`SELECT * FROM public_shares WHERE drive_id = ?`)
      .bind(driveId)
      .first<{
        id: string;
        drive_id: string;
        target_type: "file" | "folder";
        drive_link: string;
        permission_id: string;
        created_by: string;
        created_at: number;
      }>();
    if (!row) return null;
    return {
      id: row.id,
      driveId: row.drive_id,
      targetType: row.target_type,
      driveLink: row.drive_link,
      permissionId: row.permission_id,
      createdBy: row.created_by,
      createdAt: Number(row.created_at),
    };
  }

  async deleteShareByDriveId(driveId: string): Promise<void> {
    await this.db.prepare(`DELETE FROM public_shares WHERE drive_id = ?`).bind(driveId).run();
  }

  async recordAuditLog(entry: AuditLogInput): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO audit_logs (user_email, action, target_id, target_name, details_json, ip_address, user_agent, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        entry.userEmail.toLowerCase(),
        entry.action,
        entry.targetId ?? null,
        entry.targetName ?? null,
        JSON.stringify(entry.details ?? {}),
        entry.ipAddress,
        entry.userAgent,
        entry.createdAt ?? Date.now()
      )
      .run();
  }

  async listAuditLogs(params: {
    action?: string;
    userEmail?: string;
    limit: number;
    offset: number;
  }): Promise<{
    logs: Array<{
      id: number;
      userEmail: string;
      action: string;
      targetId: string | null;
      targetName: string | null;
      details: Record<string, unknown>;
      ipAddress: string;
      userAgent: string;
      createdAt: number;
    }>;
    total: number;
  }> {
    const conditions: string[] = [];
    const bindings: unknown[] = [];

    if (params.action?.trim()) {
      conditions.push(`action = ?`);
      bindings.push(params.action.trim());
    }
    if (params.userEmail?.trim()) {
      conditions.push(`LOWER(user_email) LIKE ? ESCAPE '\\'`);
      bindings.push(`%${escapeLike(params.userEmail.trim().toLowerCase())}%`);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const countRow = await this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM audit_logs ${where}`)
      .bind(...bindings)
      .first<{ cnt: number }>();

    const rows = await this.db
      .prepare(`SELECT * FROM audit_logs ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`)
      .bind(...bindings, params.limit, params.offset)
      .all<{
        id: number;
        user_email: string;
        action: string;
        target_id: string | null;
        target_name: string | null;
        details_json: string;
        ip_address: string;
        user_agent: string;
        created_at: number;
      }>();

    return {
      logs: rows.results.map((r) => ({
        id: Number(r.id),
        userEmail: r.user_email,
        action: r.action,
        targetId: r.target_id,
        targetName: r.target_name,
        details: (() => {
          try {
            return JSON.parse(r.details_json) as Record<string, unknown>;
          } catch {
            return {};
          }
        })(),
        ipAddress: r.ip_address,
        userAgent: r.user_agent,
        createdAt: Number(r.created_at),
      })),
      total: Number(countRow?.cnt ?? 0),
    };
  }

  async recordActivity(event: ActivityEventInput): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO activity_feed (drive_id, item_name, is_folder, event_type, actor_email, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .bind(
        event.driveId,
        event.itemName,
        event.isFolder ? 1 : 0,
        event.eventType,
        event.actorEmail.toLowerCase(),
        event.createdAt ?? Date.now()
      )
      .run();
  }

  async listActivity(params: {
    eventType?: string;
    limit: number;
    offset: number;
  }): Promise<
    Array<{
      id: number;
      driveId: string;
      itemName: string;
      isFolder: boolean;
      eventType: string;
      actorEmail: string;
      createdAt: number;
    }>
  > {
    const where = params.eventType ? `WHERE event_type = ?` : "";
    const bindings = params.eventType ? [params.eventType, params.limit, params.offset] : [params.limit, params.offset];

    const rows = await this.db
      .prepare(
        `SELECT * FROM activity_feed ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`
      )
      .bind(...bindings)
      .all<{
        id: number;
        drive_id: string;
        item_name: string;
        is_folder: number;
        event_type: string;
        actor_email: string;
        created_at: number;
      }>();

    return rows.results.map((r) => ({
      id: Number(r.id),
      driveId: r.drive_id,
      itemName: r.item_name,
      isFolder: r.is_folder === 1,
      eventType: r.event_type,
      actorEmail: r.actor_email,
      createdAt: Number(r.created_at),
    }));
  }

  async incrementDailyStat(
    metric: "uploads" | "downloads" | "logins",
    actorEmail?: string
  ): Promise<void> {
    const day = todayIsoDay();
    const statements: D1PreparedStatement[] = [
      this.db
        .prepare(
          `INSERT INTO daily_stats (day, metric, count) VALUES (?, ?, 1)
           ON CONFLICT(day, metric) DO UPDATE SET count = count + 1`
        )
        .bind(day, metric),
    ];

    if (actorEmail) {
      const normalized = actorEmail.toLowerCase();
      if (metric === "uploads") {
        statements.push(
          this.db
            .prepare(`UPDATE users SET total_uploads = total_uploads + 1 WHERE LOWER(email) = ?`)
            .bind(normalized)
        );
      } else if (metric === "downloads") {
        statements.push(
          this.db
            .prepare(`UPDATE users SET total_downloads = total_downloads + 1 WHERE LOWER(email) = ?`)
            .bind(normalized)
        );
      }
    }

    await this.db.batch(statements);
  }

  async getTotalStorageUsedBytes(): Promise<number> {
    const row = await this.db
      .prepare(
        `SELECT COALESCE(SUM(CASE WHEN is_folder = 0 THEN size_bytes ELSE 0 END), 0) AS total_bytes
         FROM files_index`
      )
      .first<{ total_bytes: number }>();
    return Number(row?.total_bytes ?? 0);
  }

  async getDashboardStats(totalAdmins: number): Promise<DashboardStats> {
    const day = todayIsoDay();

    const userCount = await this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM users`)
      .first<{ cnt: number }>();

    const storageAgg = await this.db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN is_folder = 0 THEN size_bytes ELSE 0 END), 0) AS total_bytes,
           COALESCE(SUM(CASE WHEN is_folder = 0 THEN 1 ELSE 0 END), 0) AS total_files,
           COALESCE(SUM(CASE WHEN is_folder = 1 THEN 1 ELSE 0 END), 0) AS total_folders
         FROM files_index`
      )
      .first<{ total_bytes: number; total_files: number; total_folders: number }>();

    const todayRows = await this.db
      .prepare(`SELECT metric, count FROM daily_stats WHERE day = ?`)
      .bind(day)
      .all<{ metric: string; count: number }>();

    let uploadsToday = 0;
    let downloadsToday = 0;
    for (const r of todayRows.results) {
      if (r.metric === "uploads") uploadsToday = Number(r.count);
      if (r.metric === "downloads") downloadsToday = Number(r.count);
    }

    const activeRows = await this.db
      .prepare(
        `SELECT email, name, total_uploads, total_downloads,
                (total_uploads + total_downloads) AS activity_count
         FROM users
         ORDER BY activity_count DESC, last_login_at DESC
         LIMIT 8`
      )
      .all<{
        email: string;
        name: string;
        total_uploads: number;
        total_downloads: number;
        activity_count: number;
      }>();

    return {
      totalUsers: Number(userCount?.cnt ?? 0),
      totalAdmins,
      storageUsedBytes: Number(storageAgg?.total_bytes ?? 0),
      totalFiles: Number(storageAgg?.total_files ?? 0),
      totalFolders: Number(storageAgg?.total_folders ?? 0),
      uploadsToday,
      downloadsToday,
      mostActiveUsers: activeRows.results.map((r) => ({
        email: r.email,
        name: r.name,
        totalUploads: Number(r.total_uploads),
        totalDownloads: Number(r.total_downloads),
        activityCount: Number(r.activity_count),
      })),
    };
  }

  async listVideoRenditions(sourceDriveId: string): Promise<VideoRenditionRecord[]> {
    const rows = await this.db
      .prepare(
        `SELECT * FROM video_renditions
         WHERE source_drive_id = ?
         ORDER BY height DESC, size_bytes DESC`
      )
      .bind(sourceDriveId)
      .all<{
        source_drive_id: string;
        quality: VideoQualityLabel;
        rendition_drive_id: string;
        width: number;
        height: number;
        size_bytes: number;
        bitrate_kbps: number;
        duration_sec: number;
        updated_at: number;
      }>();

    return rows.results.map((r) => ({
      sourceDriveId: r.source_drive_id,
      quality: r.quality,
      renditionDriveId: r.rendition_drive_id,
      width: Number(r.width ?? 0),
      height: Number(r.height ?? 0),
      sizeBytes: Number(r.size_bytes ?? 0),
      bitrateKbps: Number(r.bitrate_kbps ?? 0),
      durationSec: Number(r.duration_sec ?? 0),
      updatedAt: Number(r.updated_at ?? 0),
    }));
  }

  async getVideoRenditionByDriveId(
    renditionDriveId: string
  ): Promise<VideoRenditionRecord | null> {
    const r = await this.db
      .prepare(`SELECT * FROM video_renditions WHERE rendition_drive_id = ? LIMIT 1`)
      .bind(renditionDriveId)
      .first<{
        source_drive_id: string;
        quality: VideoQualityLabel;
        rendition_drive_id: string;
        width: number;
        height: number;
        size_bytes: number;
        bitrate_kbps: number;
        duration_sec: number;
        updated_at: number;
      }>();
    if (!r) return null;
    return {
      sourceDriveId: r.source_drive_id,
      quality: r.quality,
      renditionDriveId: r.rendition_drive_id,
      width: Number(r.width ?? 0),
      height: Number(r.height ?? 0),
      sizeBytes: Number(r.size_bytes ?? 0),
      bitrateKbps: Number(r.bitrate_kbps ?? 0),
      durationSec: Number(r.duration_sec ?? 0),
      updatedAt: Number(r.updated_at ?? 0),
    };
  }

  async upsertVideoRenditions(renditions: VideoRenditionRecord[]): Promise<void> {
    if (renditions.length === 0) return;
    const stmtSql = `
      INSERT INTO video_renditions (
        source_drive_id, quality, rendition_drive_id,
        width, height, size_bytes, bitrate_kbps, duration_sec, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(source_drive_id, quality) DO UPDATE SET
        rendition_drive_id = excluded.rendition_drive_id,
        width = excluded.width,
        height = excluded.height,
        size_bytes = excluded.size_bytes,
        bitrate_kbps = excluded.bitrate_kbps,
        duration_sec = excluded.duration_sec,
        updated_at = excluded.updated_at
    `;
    const batch = renditions.map((r) =>
      this.db
        .prepare(stmtSql)
        .bind(
          r.sourceDriveId,
          r.quality,
          r.renditionDriveId,
          r.width,
          r.height,
          r.sizeBytes,
          r.bitrateKbps,
          r.durationSec,
          r.updatedAt
        )
    );
    await this.db.batch(batch);
  }

  async deleteVideoRenditionsForSources(
    sourceDriveIds: string[]
  ): Promise<VideoRenditionRecord[]> {
    if (sourceDriveIds.length === 0) return [];
    const removed: VideoRenditionRecord[] = [];
    for (let i = 0; i < sourceDriveIds.length; i += 40) {
      const slice = sourceDriveIds.slice(i, i + 40);
      const placeholders = slice.map(() => "?").join(", ");
      const existing = await this.db
        .prepare(`SELECT * FROM video_renditions WHERE source_drive_id IN (${placeholders})`)
        .bind(...slice)
        .all<{
          source_drive_id: string;
          quality: VideoQualityLabel;
          rendition_drive_id: string;
          width: number;
          height: number;
          size_bytes: number;
          bitrate_kbps: number;
          duration_sec: number;
          updated_at: number;
        }>();
      for (const r of existing.results) {
        removed.push({
          sourceDriveId: r.source_drive_id,
          quality: r.quality,
          renditionDriveId: r.rendition_drive_id,
          width: Number(r.width ?? 0),
          height: Number(r.height ?? 0),
          sizeBytes: Number(r.size_bytes ?? 0),
          bitrateKbps: Number(r.bitrate_kbps ?? 0),
          durationSec: Number(r.duration_sec ?? 0),
          updatedAt: Number(r.updated_at ?? 0),
        });
      }
      await this.db.batch([
        this.db
          .prepare(`DELETE FROM video_renditions WHERE source_drive_id IN (${placeholders})`)
          .bind(...slice),
        this.db
          .prepare(`DELETE FROM video_transcode_jobs WHERE source_drive_id IN (${placeholders})`)
          .bind(...slice),
      ]);
    }
    return removed;
  }

  async getTranscodeJob(sourceDriveId: string): Promise<VideoTranscodeJobRecord | null> {
    const r = await this.db
      .prepare(`SELECT * FROM video_transcode_jobs WHERE source_drive_id = ? LIMIT 1`)
      .bind(sourceDriveId)
      .first<{
        source_drive_id: string;
        source_modified_time: number;
        status: VideoTranscodeStatus;
        source_width: number;
        source_height: number;
        duration_sec: number;
        error_message: string | null;
        requested_by: string;
        updated_at: number;
      }>();
    if (!r) return null;
    return {
      sourceDriveId: r.source_drive_id,
      sourceModifiedTime: Number(r.source_modified_time ?? 0),
      status: r.status,
      sourceWidth: Number(r.source_width ?? 0),
      sourceHeight: Number(r.source_height ?? 0),
      durationSec: Number(r.duration_sec ?? 0),
      errorMessage: r.error_message,
      requestedBy: r.requested_by || "",
      updatedAt: Number(r.updated_at ?? 0),
    };
  }

  async upsertTranscodeJob(job: VideoTranscodeJobRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO video_transcode_jobs (
           source_drive_id, source_modified_time, status,
           source_width, source_height, duration_sec,
           error_message, requested_by, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(source_drive_id) DO UPDATE SET
           source_modified_time = excluded.source_modified_time,
           status = excluded.status,
           source_width = CASE WHEN excluded.source_width > 0 THEN excluded.source_width ELSE video_transcode_jobs.source_width END,
           source_height = CASE WHEN excluded.source_height > 0 THEN excluded.source_height ELSE video_transcode_jobs.source_height END,
           duration_sec = CASE WHEN excluded.duration_sec > 0 THEN excluded.duration_sec ELSE video_transcode_jobs.duration_sec END,
           error_message = excluded.error_message,
           requested_by = CASE WHEN excluded.requested_by != '' THEN excluded.requested_by ELSE video_transcode_jobs.requested_by END,
           updated_at = excluded.updated_at`
      )
      .bind(
        job.sourceDriveId,
        job.sourceModifiedTime,
        job.status,
        job.sourceWidth,
        job.sourceHeight,
        job.durationSec,
        job.errorMessage,
        job.requestedBy,
        job.updatedAt
      )
      .run();
  }
}
