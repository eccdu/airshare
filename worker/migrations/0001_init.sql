-- AirShare Cloudflare D1 Schema (Migration 0001)
-- Every file/folder identity uses immutable Google Drive File ID (`drive_id`).
-- Display paths are computed dynamically from `parent_id` chains; never stored by path/name.

CREATE TABLE IF NOT EXISTS users (
  email TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  avatar_url TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'user',
  first_login_at INTEGER NOT NULL,
  last_login_at INTEGER NOT NULL,
  total_uploads INTEGER NOT NULL DEFAULT 0,
  total_downloads INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS files_index (
  drive_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  extension TEXT NOT NULL DEFAULT '',
  mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  is_folder INTEGER NOT NULL DEFAULT 0,
  parent_id TEXT NOT NULL,
  drive_space_id TEXT,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  md5_checksum TEXT,
  created_time INTEGER NOT NULL,
  modified_time INTEGER NOT NULL,
  uploaded_by TEXT,
  is_trashed INTEGER NOT NULL DEFAULT 0,
  trashed_by TEXT,
  trashed_at INTEGER,
  web_view_link TEXT,
  web_content_link TEXT,
  thumbnail_link TEXT,
  has_thumbnail INTEGER NOT NULL DEFAULT 0,
  synced_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_files_parent_active ON files_index(parent_id, is_trashed, is_folder DESC, name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_files_trash ON files_index(is_trashed, trashed_at, trashed_by);
CREATE INDEX IF NOT EXISTS idx_files_uploader ON files_index(uploaded_by, is_trashed);
CREATE INDEX IF NOT EXISTS idx_files_ext ON files_index(extension, is_trashed);
CREATE INDEX IF NOT EXISTS idx_files_modified ON files_index(modified_time DESC);
CREATE INDEX IF NOT EXISTS idx_files_name ON files_index(name COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS user_stars (
  user_email TEXT NOT NULL,
  drive_id TEXT NOT NULL,
  starred_at INTEGER NOT NULL,
  PRIMARY KEY (user_email, drive_id)
);

CREATE INDEX IF NOT EXISTS idx_user_stars_email ON user_stars(user_email, starred_at DESC);

CREATE TABLE IF NOT EXISTS public_shares (
  id TEXT PRIMARY KEY,
  drive_id TEXT NOT NULL UNIQUE,
  target_type TEXT NOT NULL,
  drive_link TEXT NOT NULL,
  permission_id TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_shares_drive_id ON public_shares(drive_id);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_email TEXT NOT NULL,
  action TEXT NOT NULL,
  target_id TEXT,
  target_name TEXT,
  details_json TEXT NOT NULL DEFAULT '{}',
  ip_address TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_logs(user_email, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_logs(action, created_at DESC);

CREATE TABLE IF NOT EXISTS activity_feed (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  drive_id TEXT NOT NULL,
  item_name TEXT NOT NULL,
  is_folder INTEGER NOT NULL DEFAULT 0,
  event_type TEXT NOT NULL,
  actor_email TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_activity_type_created ON activity_feed(event_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_created ON activity_feed(created_at DESC);

CREATE TABLE IF NOT EXISTS daily_stats (
  day TEXT NOT NULL,
  metric TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, metric)
);
