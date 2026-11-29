export interface Env {
  AIRSHARE_KV: KVNamespace;
  AIRSHARE_DB: D1Database;

  // Non-secret defaults from wrangler.toml
  DEFAULT_API_PUBLIC_URL: string;
  FRONTEND_URL: string;
  ALLOWED_ORIGINS: string;
  DEFAULT_DRIVE_ACCOUNT_EMAIL: string;
  DEFAULT_ROOT_FOLDER_NAME: string;
  DEFAULT_ROOT_FOLDER_ID: string;
  SUPER_ADMIN_EMAIL: string;
  GITHUB_REPO?: string;

  // Secrets set via `wrangler secret put` or `.dev.vars`
  JWT_SECRET: string;
  CONFIG_ENCRYPTION_KEY: string;
  GOOGLE_LOGIN_CLIENT_ID: string;
  GOOGLE_LOGIN_CLIENT_SECRET: string;
  DRIVE_CLIENT_ID?: string;
  DRIVE_CLIENT_SECRET?: string;
  DRIVE_REFRESH_TOKEN?: string;
  DRIVE_ID?: string;
  BOOTSTRAP_SUPER_ADMIN_PASSWORD?: string;
  TRANSCODE_SECRET?: string;
  GITHUB_TRANSCODE_TOKEN?: string;
}
