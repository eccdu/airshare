export interface StorageItem {
  id: string;
  name: string;
  mimeType: string;
  parents: string[];
  driveId: string | null;
  sizeBytes: number;
  md5Checksum: string | null;
  createdTime: number;
  modifiedTime: number;
  trashed: boolean;
  webViewLink: string | null;
  webContentLink: string | null;
  thumbnailLink: string | null;
  hasThumbnail: boolean;
  appProperties: Record<string, string>;
}

export interface StorageRevision {
  id: string;
  modifiedTime: number;
  sizeBytes: number;
  mimeType: string;
  keepForever: boolean;
  lastModifyingUserName: string | null;
  lastModifyingUserEmail: string | null;
}

export interface StorageChange {
  fileId: string;
  removed: boolean;
  file: StorageItem | null;
}

export interface ResumableSessionRequest {
  mode: "create" | "overwrite";
  targetFileId?: string;
  name: string;
  mimeType: string;
  parentId: string;
  sizeBytes: number;
  origin: string;
  appProperties?: Record<string, string>;
}

/**
 * Storage provider abstraction isolating AirShare from backend storage specifics.
 * Enables seamless transition from personal Google Drive accounts to Google Shared Drives.
 */
export interface StorageProvider {
  getAccessToken(forceRefresh?: boolean): Promise<string>;
  getItem(fileId: string): Promise<StorageItem | null>;
  listChildren(
    folderId: string,
    pageToken?: string
  ): Promise<{ items: StorageItem[]; nextPageToken?: string }>;
  createFolder(
    name: string,
    parentId: string,
    appProperties?: Record<string, string>
  ): Promise<StorageItem>;
  renameItem(fileId: string, newName: string): Promise<StorageItem>;
  moveItem(
    fileId: string,
    addParentId: string,
    removeParentId: string
  ): Promise<StorageItem>;
  copyItem(
    fileId: string,
    targetParentId: string,
    newName?: string,
    appProperties?: Record<string, string>
  ): Promise<StorageItem>;
  trashItem(
    fileId: string,
    appProperties?: Record<string, string>
  ): Promise<StorageItem>;
  restoreItem(fileId: string): Promise<StorageItem>;
  deletePermanently(fileId: string): Promise<void>;
  createResumableUploadSession(
    req: ResumableSessionRequest
  ): Promise<{ sessionUri: string }>;
  streamFile(fileId: string, rangeHeader?: string | null): Promise<Response>;
  exportFile(fileId: string, exportMimeType: string): Promise<Response>;
  fetchThumbnail(fileId: string, thumbnailUrl?: string | null): Promise<Response>;
  listRevisions(fileId: string): Promise<StorageRevision[]>;
  getRevisionMedia(fileId: string, revisionId: string): Promise<Response>;
  restoreRevision(
    fileId: string,
    revisionId: string,
    mimeType: string
  ): Promise<StorageItem>;
  createPublicPermission(fileId: string): Promise<{
    permissionId: string;
    webViewLink: string;
    webContentLink: string | null;
  }>;
  revokePermission(fileId: string, permissionId: string): Promise<void>;
  getStartPageToken(): Promise<string>;
  listChanges(pageToken: string): Promise<{
    changes: StorageChange[];
    nextPageToken?: string;
    newStartPageToken?: string;
  }>;
  verifyConnection(): Promise<{
    ok: boolean;
    rootFolder: StorageItem | null;
    error?: string;
  }>;
}
