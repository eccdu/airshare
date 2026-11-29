export type UserRole = "super_admin" | "admin" | "user";
export type ViewMode = "grid" | "list" | "compact" | "large";
export type SortField = "name" | "modified" | "created" | "size" | "type";
export type SortOrder = "asc" | "desc";
export type ThemePreference = "light" | "dark" | "system";

export interface AuthUser {
  email: string;
  name: string;
  avatarUrl: string;
  role: UserRole;
  csrfToken?: string;
}

export interface DriveItem {
  driveId: string;
  name: string;
  extension: string;
  mimeType: string;
  isFolder: boolean;
  parentId: string;
  driveSpaceId: string | null;
  sizeBytes: number;
  md5Checksum: string | null;
  createdTime: number;
  modifiedTime: number;
  uploadedBy: string | null;
  isTrashed: boolean;
  trashedBy: string | null;
  trashedAt: number | null;
  webViewLink: string | null;
  webContentLink: string | null;
  thumbnailLink: string | null;
  hasThumbnail: boolean;
  syncedAt: number;
  starred: boolean;
  publicShareLink: string | null;
}

export interface BreadcrumbSegment {
  id: string;
  name: string;
}

export interface FolderChildrenResponse {
  folderId: string;
  rootFolderId: string;
  breadcrumbs: BreadcrumbSegment[];
  items: DriveItem[];
  total: number;
  limit: number;
  offset: number;
  totalStorageUsedBytes?: number;
  syncVersion?: string;
}

export interface LiveSyncResponse {
  version: string;
  changed: boolean;
  upserted: number;
  removed: number;
  affectedParentIds: string[];
}

export interface RevisionItem {
  id: string;
  modifiedTime: number;
  sizeBytes: number;
  mimeType: string;
  keepForever: boolean;
  lastModifyingUserName: string | null;
  lastModifyingUserEmail: string | null;
}

export type VideoQualityLabel = "360p" | "480p" | "720p";

export interface VideoRenditionItem {
  quality: VideoQualityLabel;
  driveId: string;
  width: number;
  height: number;
  sizeBytes: number;
  bitrateKbps: number;
  durationSec: number;
  updatedAt: number;
}

export interface VideoTranscodeJobView {
  sourceDriveId: string;
  sourceModifiedTime: number;
  status: "queued" | "processing" | "ready" | "failed" | "skipped";
  sourceWidth: number;
  sourceHeight: number;
  durationSec: number;
  errorMessage: string | null;
  requestedBy: string;
  updatedAt: number;
}

export interface VideoRenditionsResponse {
  sourceDriveId: string;
  job: VideoTranscodeJobView | null;
  renditions: VideoRenditionItem[];
  autoTranscodeConfigured: boolean;
}

export interface ActivityEvent {
  id: number;
  driveId: string;
  itemName: string;
  isFolder: boolean;
  eventType: "upload" | "modify" | "download" | "rename" | "move" | "delete" | "restore";
  actorEmail: string;
  createdAt: number;
}

export interface UploadConflictError {
  conflict: true;
  existingFile: DriveItem;
  canOverwrite: boolean;
  message: string;
}

export interface UploadSessionResponse {
  sessionUri: string;
  mode: "create" | "overwrite";
  resolvedName: string;
  parentId?: string;
  targetFileId?: string;
  chunkSizeBytes: number;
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

export interface AccessControlConfig {
  domainWhitelist: string[];
  userWhitelist: string[];
  domainBlocklist: string[];
  userBlocklist: string[];
}

export interface AdminRecordView {
  email: string;
  role: "super_admin" | "admin";
  immutable: boolean;
  hasPassword: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface StorageConfigView {
  provider: "google_drive";
  accountEmail: string;
  clientId: string;
  hasClientSecret: boolean;
  hasRefreshToken: boolean;
  rootFolderId: string;
  allowedRootFolderName: string;
  driveId: string | null;
}

export interface SystemConfigView {
  apiPublicUrl: string;
  allowedOrigins: string[];
  sessionDays: number;
  trashRetentionDays: number;
  uploadChunkBytes: number;
  rateLimitPerMin: number;
}

export interface AuditLogEntry {
  id: number;
  userEmail: string;
  action: string;
  targetId: string | null;
  targetName: string | null;
  details: Record<string, unknown>;
  ipAddress: string;
  userAgent: string;
  createdAt: number;
}
