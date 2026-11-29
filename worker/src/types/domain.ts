export type UserRole = "super_admin" | "admin" | "user";

export interface StorageProviderConfig {
  provider: "google_drive";
  accountEmail: string;
  clientId: string;
  clientSecretEncrypted: string;
  refreshTokenEncrypted: string;
  rootFolderId: string;
  allowedRootFolderName: string;
  driveId: string | null;
}

export interface AccessControlConfig {
  domainWhitelist: string[];
  userWhitelist: string[];
  domainBlocklist: string[];
  userBlocklist: string[];
}

export interface SystemConfig {
  apiPublicUrl: string;
  allowedOrigins: string[];
  sessionDays: number;
  trashRetentionDays: number;
  uploadChunkBytes: number;
  rateLimitPerMin: number;
}

export interface AdminAccountRecord {
  email: string;
  role: "super_admin" | "admin";
  passwordHash: string;
  salt: string;
  immutable: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface SessionRecord {
  sid: string;
  email: string;
  name: string;
  avatarUrl: string;
  role: UserRole;
  rememberMe: boolean;
  csrfSecret: string;
  createdAt: number;
  expiresAt: number;
  userAgent: string;
}

export interface PkceStateRecord {
  flow: "login" | "drive_connect";
  codeVerifier: string;
  rememberMe: boolean;
  redirectUri: string;
  initiatedBy?: string;
  createdAt: number;
}

export interface AuthExchangeRecord {
  sid: string;
  email: string;
  name: string;
  avatarUrl: string;
  role: UserRole;
  rememberMe: boolean;
  csrfToken: string;
  refreshToken: string;
  createdAt: number;
}

export interface JwtClaims {
  sub: string;
  name: string;
  avatarUrl: string;
  role: UserRole;
  sid: string;
  scope: "session" | "admin" | "stream";
  targetId?: string;
  fName?: string;
  fMime?: string;
  fSize?: number;
  fMod?: number;
  iat: number;
  exp: number;
}

export type VideoQualityLabel = "360p" | "480p" | "720p";
export type VideoTranscodeStatus = "queued" | "processing" | "ready" | "failed" | "skipped";

export interface VideoRenditionRecord {
  sourceDriveId: string;
  quality: VideoQualityLabel;
  renditionDriveId: string;
  width: number;
  height: number;
  sizeBytes: number;
  bitrateKbps: number;
  durationSec: number;
  updatedAt: number;
}

export interface VideoTranscodeJobRecord {
  sourceDriveId: string;
  sourceModifiedTime: number;
  status: VideoTranscodeStatus;
  sourceWidth: number;
  sourceHeight: number;
  durationSec: number;
  errorMessage: string | null;
  requestedBy: string;
  updatedAt: number;
}

export interface IndexedItem {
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
}

export interface BreadcrumbSegment {
  id: string;
  name: string;
}

export interface PublicShareRecord {
  id: string;
  driveId: string;
  targetType: "file" | "folder";
  driveLink: string;
  permissionId: string;
  createdBy: string;
  createdAt: number;
}

export interface AuditLogInput {
  userEmail: string;
  action: string;
  targetId?: string | null;
  targetName?: string | null;
  details?: Record<string, unknown>;
  ipAddress: string;
  userAgent: string;
  createdAt?: number;
}

export type ActivityEventType =
  | "upload"
  | "modify"
  | "download"
  | "rename"
  | "move"
  | "delete"
  | "restore";

export interface ActivityEventInput {
  driveId: string;
  itemName: string;
  isFolder: boolean;
  eventType: ActivityEventType;
  actorEmail: string;
  createdAt?: number;
}
