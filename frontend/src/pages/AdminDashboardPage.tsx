import {
  ArrowLeft,
  CheckCircle2,
  Database,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldAlert,
  Trash2,
  UserPlus,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import type {
  AccessControlConfig,
  AdminRecordView,
  AuditLogEntry,
  DashboardStats,
  StorageConfigView,
  SystemConfigView,
} from "../types/api";
import { formatBytes, formatDateTime } from "../utils/format";
import { Footer } from "../components/layout/Footer";

type AdminTab = "overview" | "access" | "admins" | "storage" | "system" | "security" | "logs";

export function AdminDashboardPage() {
  const { api, adminRole, isAdminVerified, clearAdminSession } = useAuth();
  const { pushToast } = useToast();
  const navigate = useNavigate();

  const isSuperAdmin = adminRole === "super_admin";
  const [tab, setTab] = useState<AdminTab>("overview");
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [logActionFilter, setLogActionFilter] = useState("");
  const [logUserFilter, setLogUserFilter] = useState("");

  const [accessDraft, setAccessDraft] = useState({
    domainWhitelist: "",
    userWhitelist: "",
    domainBlocklist: "",
    userBlocklist: "",
  });

  const [admins, setAdmins] = useState<AdminRecordView[]>([]);
  const [newAdminEmail, setNewAdminEmail] = useState("");
  const [newAdminPass, setNewAdminPass] = useState("");

  const [storage, setStorage] = useState<StorageConfigView | null>(null);
  const [clientSecretInput, setClientSecretInput] = useState("");
  const [refreshTokenInput, setRefreshTokenInput] = useState("");
  const [systemCfg, setSystemCfg] = useState<SystemConfigView | null>(null);
  const [originsDraft, setOriginsDraft] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [saving, setSaving] = useState(false);

  const loadOverviewAndLogs = useCallback(async () => {
    try {
      const [s, l] = await Promise.all([
        api.getAdminStats(),
        api.getAdminAuditLogs({
          action: logActionFilter || undefined,
          user: logUserFilter || undefined,
          limit: 100,
        }),
      ]);
      setStats(s);
      setLogs(l.logs);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Failed to load admin metrics", "error");
    }
  }, [api, logActionFilter, logUserFilter, pushToast]);

  const loadSuperAdminConfigs = useCallback(async () => {
    if (!isSuperAdmin) return;
    try {
      const [acc, adm, stg, sys] = await Promise.all([
        api.getAdminAccess(),
        api.listAdmins(),
        api.getAdminStorageConfig(),
        api.getAdminSystemConfig(),
      ]);
      setAccessDraft({
        domainWhitelist: acc.domainWhitelist.join("\n"),
        userWhitelist: acc.userWhitelist.join("\n"),
        domainBlocklist: acc.domainBlocklist.join("\n"),
        userBlocklist: acc.userBlocklist.join("\n"),
      });
      setAdmins(adm);
      setStorage(stg);
      setSystemCfg(sys);
      setOriginsDraft(sys.allowedOrigins.join("\n"));
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Failed to load settings", "error");
    }
  }, [api, isSuperAdmin, pushToast]);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      if (e.data?.type === "airshare_drive_connected") {
        pushToast("Google Drive storage account authorized!", "success");
        void loadSuperAdminConfigs();
      } else if (e.data?.type === "airshare_drive_error") {
        pushToast(`Drive OAuth failed: ${e.data.error}`, "error");
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [loadSuperAdminConfigs, pushToast]);

  useEffect(() => {
    if (!isAdminVerified) {
      navigate("/drive/root", { replace: true });
      return;
    }
    void loadOverviewAndLogs();
    void loadSuperAdminConfigs();
  }, [isAdminVerified, loadOverviewAndLogs, loadSuperAdminConfigs, navigate]);

  if (!isAdminVerified) return null;

  const parseLines = (raw: string) =>
    raw
      .split(/[\n,]/)
      .map((s) => s.trim())
      .filter(Boolean);

  const tabs: Array<{ id: AdminTab; label: string; superOnly?: boolean }> = [
    { id: "overview", label: "Overview & Stats" },
    { id: "access", label: "Whitelist & Blocklist", superOnly: true },
    { id: "admins", label: "Admins & Passwords", superOnly: true },
    { id: "storage", label: "Storage Provider", superOnly: true },
    { id: "system", label: "System Settings", superOnly: true },
    { id: "security", label: "My Security" },
    { id: "logs", label: "Audit Logs" },
  ];

  return (
    <div style={{ height: "100%", display: "flex", flexDirection: "column", background: "var(--as-bg-app)" }}>
      <header className="as-page-header">
        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ height: 34, padding: "0 10px", flexShrink: 0 }}
            onClick={() => navigate("/drive/root")}
            aria-label="Back to Drive"
          >
            <ArrowLeft size={15} strokeWidth={1.5} />
            <span className="hide-sm">Back to Drive</span>
          </button>
          <div style={{ minWidth: 0 }}>
            <h1
              style={{
                margin: 0,
                fontSize: 16,
                fontWeight: 500,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              AirShare Admin
            </h1>
            <span style={{ fontSize: 11, color: "var(--as-text-muted)" }}>
              Role: {isSuperAdmin ? "Super Admin" : "Admin"}
            </span>
          </div>
        </div>

        <button
          type="button"
          className="btn btn-secondary"
          style={{ height: 34, padding: "0 12px", fontSize: 12, flexShrink: 0 }}
          onClick={() => {
            clearAdminSession();
            navigate("/drive/root");
          }}
        >
          <Lock size={14} strokeWidth={1.5} />
          <span className="hide-sm">Lock Admin Panel</span>
          <span className="mobile-only-flex">Lock</span>
        </button>
      </header>

      <div
        style={{
          display: "flex",
          gap: 6,
          padding: "10px 20px",
          borderBottom: "1px solid var(--as-border)",
          background: "var(--as-bg-surface)",
          overflowX: "auto",
          flexShrink: 0,
        }}
      >
        {tabs
          .filter((t) => !t.superOnly || isSuperAdmin)
          .map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={tab === t.id ? "btn btn-primary" : "btn btn-secondary"}
              style={{ height: 34, fontSize: 13 }}
            >
              {t.label}
            </button>
          ))}
      </div>

      <main style={{ flex: 1, overflowY: "auto", padding: 24 }}>
        <div style={{ maxWidth: 1120, margin: "0 auto", display: "flex", flexDirection: "column", gap: 20 }}>
          {tab === "overview" && stats && (
            <>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))",
                  gap: 12,
                }}
              >
                {[
                  { label: "Total Users", value: String(stats.totalUsers) },
                  { label: "Total Admins", value: String(stats.totalAdmins) },
                  { label: "Storage Used", value: formatBytes(stats.storageUsedBytes) },
                  { label: "Number of Files", value: String(stats.totalFiles) },
                  { label: "Uploads Today", value: String(stats.uploadsToday) },
                  { label: "Downloads Today", value: String(stats.downloadsToday) },
                ].map((card) => (
                  <div
                    key={card.label}
                    style={{
                      padding: 18,
                      borderRadius: "var(--as-radius-md)",
                      background: "var(--as-bg-surface)",
                      border: "1px solid var(--as-border)",
                    }}
                  >
                    <div style={{ fontSize: 12, color: "var(--as-text-muted)", marginBottom: 6 }}>
                      {card.label}
                    </div>
                    <div className="tabular-nums" style={{ fontSize: 26, fontWeight: 500 }}>
                      {card.value}
                    </div>
                  </div>
                ))}
              </div>

              <section
                style={{
                  background: "var(--as-bg-surface)",
                  border: "1px solid var(--as-border)",
                  borderRadius: "var(--as-radius-md)",
                  overflow: "hidden",
                }}
              >
                <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--as-border)", fontWeight: 500 }}>
                  Most Active Users
                </div>
                <div style={{ overflowX: "auto" }}>
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                    <thead>
                      <tr style={{ background: "var(--as-bg-rail)", textAlign: "left" }}>
                        <th style={{ padding: "10px 16px", fontWeight: 500 }}>User</th>
                        <th style={{ padding: "10px 16px", fontWeight: 500 }}>Uploads</th>
                        <th style={{ padding: "10px 16px", fontWeight: 500 }}>Downloads</th>
                        <th style={{ padding: "10px 16px", fontWeight: 500 }}>Total Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {stats.mostActiveUsers.map((u) => (
                        <tr key={u.email} style={{ borderTop: "1px solid var(--as-border)" }}>
                          <td style={{ padding: "10px 16px" }}>
                            <div style={{ fontWeight: 500 }}>{u.name || u.email}</div>
                            <div style={{ fontSize: 12, color: "var(--as-text-muted)" }}>{u.email}</div>
                          </td>
                          <td className="tabular-nums" style={{ padding: "10px 16px" }}>{u.totalUploads}</td>
                          <td className="tabular-nums" style={{ padding: "10px 16px" }}>{u.totalDownloads}</td>
                          <td className="tabular-nums" style={{ padding: "10px 16px", fontWeight: 500 }}>{u.activityCount}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}

          {tab === "access" && isSuperAdmin && (
            <section
              style={{
                background: "var(--as-bg-surface)",
                border: "1px solid var(--as-border)",
                borderRadius: "var(--as-radius-md)",
                padding: 20,
                display: "flex",
                flexDirection: "column",
                gap: 16,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: 12,
                  borderRadius: 8,
                  background: "var(--as-primary-soft)",
                  color: "var(--as-primary-soft-ink)",
                  fontSize: 13,
                }}
              >
                <ShieldAlert size={16} />
                <span>
                  Blocklist always overrides Whitelist. Updating blocklists immediately terminates matching active user sessions.
                </span>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 16 }}>
                <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 13 }}>
                  <span style={{ fontWeight: 500 }}>Domain Whitelist (one per line)</span>
                  <textarea
                    rows={5}
                    className="field-textarea"
                    value={accessDraft.domainWhitelist}
                    onChange={(e) =>
                      setAccessDraft({ ...accessDraft, domainWhitelist: e.target.value })
                    }
                  />
                </label>

                <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 13 }}>
                  <span style={{ fontWeight: 500 }}>User Whitelist (emails)</span>
                  <textarea
                    rows={5}
                    className="field-textarea"
                    value={accessDraft.userWhitelist}
                    onChange={(e) =>
                      setAccessDraft({ ...accessDraft, userWhitelist: e.target.value })
                    }
                  />
                </label>

                <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 13 }}>
                  <span style={{ fontWeight: 500 }}>Domain Blocklist (overrides whitelist)</span>
                  <textarea
                    rows={5}
                    className="field-textarea"
                    value={accessDraft.domainBlocklist}
                    onChange={(e) =>
                      setAccessDraft({ ...accessDraft, domainBlocklist: e.target.value })
                    }
                  />
                </label>

                <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 13 }}>
                  <span style={{ fontWeight: 500 }}>User Blocklist (overrides whitelist)</span>
                  <textarea
                    rows={5}
                    className="field-textarea"
                    value={accessDraft.userBlocklist}
                    onChange={(e) =>
                      setAccessDraft({ ...accessDraft, userBlocklist: e.target.value })
                    }
                  />
                </label>
              </div>

              <div>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={saving}
                  onClick={async () => {
                    setSaving(true);
                    try {
                      const payload: AccessControlConfig = {
                        domainWhitelist: parseLines(accessDraft.domainWhitelist),
                        userWhitelist: parseLines(accessDraft.userWhitelist),
                        domainBlocklist: parseLines(accessDraft.domainBlocklist),
                        userBlocklist: parseLines(accessDraft.userBlocklist),
                      };
                      const updated = await api.updateAdminAccess(payload);
                      setAccessDraft({
                        domainWhitelist: updated.domainWhitelist.join("\n"),
                        userWhitelist: updated.userWhitelist.join("\n"),
                        domainBlocklist: updated.domainBlocklist.join("\n"),
                        userBlocklist: updated.userBlocklist.join("\n"),
                      });
                      pushToast("Access rules saved and enforced", "success");
                    } catch (err) {
                      pushToast(err instanceof Error ? err.message : "Save failed", "error");
                    } finally {
                      setSaving(false);
                    }
                  }}
                >
                  Save Whitelist & Blocklist
                </button>
              </div>
            </section>
          )}

          {tab === "admins" && isSuperAdmin && (
            <section
              style={{
                background: "var(--as-bg-surface)",
                border: "1px solid var(--as-border)",
                borderRadius: "var(--as-radius-md)",
                padding: 20,
                display: "flex",
                flexDirection: "column",
                gap: 16,
              }}
            >
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 500 }}>Add or Update Admin</h2>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <input
                  type="email"
                  placeholder="admin@eccdu.com"
                  value={newAdminEmail}
                  onChange={(e) => setNewAdminEmail(e.target.value)}
                  className="field-input"
                  style={{ maxWidth: 260 }}
                />
                <input
                  type="password"
                  placeholder="Password (min 10 chars)"
                  value={newAdminPass}
                  onChange={(e) => setNewAdminPass(e.target.value)}
                  className="field-input"
                  style={{ maxWidth: 240 }}
                />
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={async () => {
                    try {
                      await api.upsertAdmin(newAdminEmail, newAdminPass);
                      setNewAdminEmail("");
                      setNewAdminPass("");
                      await loadSuperAdminConfigs();
                      pushToast("Admin saved", "success");
                    } catch (err) {
                      pushToast(err instanceof Error ? err.message : "Failed to save admin", "error");
                    }
                  }}
                >
                  <UserPlus size={15} />
                  <span>Add / Update Admin</span>
                </button>
              </div>

              <div style={{ borderTop: "1px solid var(--as-border)", paddingTop: 14, display: "flex", flexDirection: "column", gap: 8 }}>
                {admins.map((adm) => (
                  <div
                    key={adm.email}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 12,
                      padding: "10px 14px",
                      borderRadius: 8,
                      border: "1px solid var(--as-border)",
                      background: "var(--as-bg-rail)",
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 500, fontSize: 13 }}>{adm.email}</div>
                      <div style={{ fontSize: 12, color: "var(--as-text-muted)" }}>
                        {adm.role === "super_admin" ? "Super Admin (Protected)" : "Admin"}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 8 }}>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ height: 32, fontSize: 12 }}
                        onClick={async () => {
                          const pw = window.prompt(`Enter new password (min 10 chars) for ${adm.email}:`);
                          if (!pw) return;
                          try {
                            await api.resetAdminPassword(adm.email, pw);
                            pushToast(`Password updated for ${adm.email}`, "success");
                          } catch (err) {
                            pushToast(err instanceof Error ? err.message : "Password update failed", "error");
                          }
                        }}
                      >
                        <KeyRound size={14} />
                        <span>Reset Password</span>
                      </button>
                      {adm.immutable ? (
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, color: "var(--as-text-muted)" }}>
                          <Lock size={14} />
                          Protected
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-danger"
                          style={{ height: 32, fontSize: 12 }}
                          onClick={async () => {
                            try {
                              await api.deleteAdmin(adm.email);
                              await loadSuperAdminConfigs();
                              pushToast(`Removed admin ${adm.email}`, "info");
                            } catch (err) {
                              pushToast(err instanceof Error ? err.message : "Remove failed", "error");
                            }
                          }}
                        >
                          <Trash2 size={14} />
                          <span>Remove</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {tab === "storage" && isSuperAdmin && storage && (
            <section
              style={{
                background: "var(--as-bg-surface)",
                border: "1px solid var(--as-border)",
                borderRadius: "var(--as-radius-md)",
                padding: 20,
                display: "flex",
                flexDirection: "column",
                gap: 14,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Database size={18} style={{ color: "var(--as-primary)" }} />
                <h2 style={{ margin: 0, fontSize: 16, fontWeight: 500 }}>
                  Google Drive Backend Storage Configuration
                </h2>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 14 }}>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  <span>Google Storage Account Email</span>
                  <input
                    className="field-input"
                    value={storage.accountEmail}
                    onChange={(e) => setStorage({ ...storage, accountEmail: e.target.value })}
                  />
                </label>

                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  <span>Allowed Root Folder Name</span>
                  <input
                    className="field-input"
                    value={storage.allowedRootFolderName}
                    onChange={(e) =>
                      setStorage({ ...storage, allowedRootFolderName: e.target.value })
                    }
                  />
                </label>

                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  <span>Root Folder ID</span>
                  <input
                    className="field-input"
                    value={storage.rootFolderId}
                    onChange={(e) => setStorage({ ...storage, rootFolderId: e.target.value })}
                  />
                </label>

                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  <span>Shared Drive ID (optional)</span>
                  <input
                    className="field-input"
                    placeholder="Leave empty for personal My Drive"
                    value={storage.driveId || ""}
                    onChange={(e) =>
                      setStorage({ ...storage, driveId: e.target.value || null })
                    }
                  />
                </label>

                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  <span>Drive OAuth Client ID</span>
                  <input
                    className="field-input"
                    value={storage.clientId}
                    onChange={(e) => setStorage({ ...storage, clientId: e.target.value })}
                  />
                </label>

                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  <span>
                    Drive OAuth Client Secret {storage.hasClientSecret ? "(Configured)" : "(Missing)"}
                  </span>
                  <input
                    type="password"
                    className="field-input"
                    placeholder="Leave blank to keep existing"
                    value={clientSecretInput}
                    onChange={(e) => setClientSecretInput(e.target.value)}
                  />
                </label>

                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, gridColumn: "1 / -1" }}>
                  <span>
                    OAuth Refresh Token {storage.hasRefreshToken ? "(Configured)" : "(Missing)"}
                  </span>
                  <input
                    type="password"
                    className="field-input"
                    placeholder="Leave blank to keep existing"
                    value={refreshTokenInput}
                    onChange={(e) => setRefreshTokenInput(e.target.value)}
                  />
                </label>
              </div>

              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 6 }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={saving}
                  onClick={async () => {
                    setSaving(true);
                    try {
                      const updated = await api.updateAdminStorageConfig({
                        accountEmail: storage.accountEmail,
                        clientId: storage.clientId,
                        clientSecret: clientSecretInput || undefined,
                        refreshToken: refreshTokenInput || undefined,
                        rootFolderId: storage.rootFolderId,
                        allowedRootFolderName: storage.allowedRootFolderName,
                        driveId: storage.driveId,
                      });
                      setStorage(updated);
                      setClientSecretInput("");
                      setRefreshTokenInput("");
                      pushToast("Backend Drive configuration saved", "success");
                    } catch (err) {
                      pushToast(err instanceof Error ? err.message : "Save failed", "error");
                    } finally {
                      setSaving(false);
                    }
                  }}
                >
                  Save Storage Config
                </button>

                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={async () => {
                    try {
                      const { authUrl } = await api.startDriveOAuthConnect();
                      const popup = window.open(
                        authUrl,
                        "airshare_drive_oauth",
                        "width=540,height=680"
                      );
                      if (!popup) {
                        window.location.href = authUrl;
                      }
                    } catch (err) {
                      pushToast(err instanceof Error ? err.message : "OAuth connect failed", "error");
                    }
                  }}
                >
                  Authorize Drive via Google OAuth
                </button>

                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={async () => {
                    try {
                      const res = await api.testStorageConnection();
                      if (res.ok) pushToast("Drive connection verified!", "success");
                      else pushToast(res.error || "Connection test failed", "error");
                    } catch (err) {
                      pushToast(err instanceof Error ? err.message : "Connection test failed", "error");
                    }
                  }}
                >
                  <CheckCircle2 size={15} />
                  <span>Test Connection</span>
                </button>

                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={async () => {
                    try {
                      const res = await api.forceStorageSync();
                      pushToast(`Indexed ${res.indexed} item(s) from Drive`, "success");
                    } catch (err) {
                      pushToast(err instanceof Error ? err.message : "Sync failed", "error");
                    }
                  }}
                >
                  <RefreshCw size={15} />
                  <span>Force Full Sync</span>
                </button>
              </div>
            </section>
          )}

          {tab === "system" && isSuperAdmin && systemCfg && (
            <section
              style={{
                background: "var(--as-bg-surface)",
                border: "1px solid var(--as-border)",
                borderRadius: "var(--as-radius-md)",
                padding: 20,
                display: "flex",
                flexDirection: "column",
                gap: 14,
              }}
            >
              <h2 style={{ margin: 0, fontSize: 16, fontWeight: 500 }}>System Settings</h2>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 14 }}>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  <span>API Public Base URL</span>
                  <input
                    className="field-input"
                    value={systemCfg.apiPublicUrl}
                    onChange={(e) =>
                      setSystemCfg({ ...systemCfg, apiPublicUrl: e.target.value })
                    }
                  />
                </label>

                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  <span>Remember Me Session Duration (Days)</span>
                  <input
                    type="number"
                    className="field-input"
                    value={systemCfg.sessionDays}
                    onChange={(e) =>
                      setSystemCfg({ ...systemCfg, sessionDays: Number(e.target.value) })
                    }
                  />
                </label>

                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  <span>Trash Auto-Purge Retention (Days)</span>
                  <input
                    type="number"
                    className="field-input"
                    value={systemCfg.trashRetentionDays}
                    onChange={(e) =>
                      setSystemCfg({
                        ...systemCfg,
                        trashRetentionDays: Number(e.target.value),
                      })
                    }
                  />
                </label>

                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  <span>Rate Limit (Requests / Minute / IP)</span>
                  <input
                    type="number"
                    className="field-input"
                    value={systemCfg.rateLimitPerMin}
                    onChange={(e) =>
                      setSystemCfg({
                        ...systemCfg,
                        rateLimitPerMin: Number(e.target.value),
                      })
                    }
                  />
                </label>

                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  <span>Upload Chunk Size (MB)</span>
                  <input
                    type="number"
                    min={1}
                    max={64}
                    className="field-input"
                    value={Math.max(1, Math.round(systemCfg.uploadChunkBytes / (1024 * 1024)))}
                    onChange={(e) => {
                      const mb = Math.max(1, Math.min(64, Number(e.target.value) || 1));
                      setSystemCfg({
                        ...systemCfg,
                        uploadChunkBytes: mb * 1024 * 1024,
                      });
                    }}
                  />
                </label>

                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12, gridColumn: "1 / -1" }}>
                  <span>Allowed CORS Origins (comma or newline separated)</span>
                  <textarea
                    rows={3}
                    className="field-textarea"
                    value={originsDraft}
                    onChange={(e) => setOriginsDraft(e.target.value)}
                  />
                </label>
              </div>

              <div>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={async () => {
                    try {
                      const updated = await api.updateAdminSystemConfig({
                        ...systemCfg,
                        allowedOrigins: parseLines(originsDraft),
                      });
                      setSystemCfg(updated);
                      setOriginsDraft(updated.allowedOrigins.join("\n"));
                      pushToast("System settings saved", "success");
                    } catch (err) {
                      pushToast(err instanceof Error ? err.message : "Failed to save settings", "error");
                    }
                  }}
                >
                  Save System Settings
                </button>
              </div>
            </section>
          )}

          {tab === "security" && (
            <section
              style={{
                background: "var(--as-bg-surface)",
                border: "1px solid var(--as-border)",
                borderRadius: "var(--as-radius-md)",
                padding: 20,
                display: "flex",
                flexDirection: "column",
                gap: 14,
                maxWidth: 520,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <KeyRound size={18} strokeWidth={1.5} style={{ color: "var(--as-primary)" }} />
                <h2 style={{ margin: 0, fontSize: 16, fontWeight: 500 }}>Change My Admin Password</h2>
              </div>
              <p style={{ margin: 0, fontSize: 12, color: "var(--as-text-muted)" }}>
                Updates your personal PBKDF2 Admin Panel password. Minimum 10 characters.
              </p>

              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                <span>Current password</span>
                <input
                  type="password"
                  className="field-input"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                />
              </label>

              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                <span>New password</span>
                <input
                  type="password"
                  className="field-input"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
              </label>

              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                <span>Confirm new password</span>
                <input
                  type="password"
                  className="field-input"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
              </label>

              <div>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={saving}
                  onClick={async () => {
                    if (!currentPassword || newPassword.length < 10) {
                      pushToast("New password must be at least 10 characters", "error");
                      return;
                    }
                    if (newPassword !== confirmPassword) {
                      pushToast("New passwords do not match", "error");
                      return;
                    }
                    setSaving(true);
                    try {
                      await api.changeOwnAdminPassword(currentPassword, newPassword);
                      setCurrentPassword("");
                      setNewPassword("");
                      setConfirmPassword("");
                      pushToast("Admin password updated", "success");
                    } catch (err) {
                      pushToast(
                        err instanceof Error ? err.message : "Failed to update password",
                        "error"
                      );
                    } finally {
                      setSaving(false);
                    }
                  }}
                >
                  Update Password
                </button>
              </div>
            </section>
          )}

          {tab === "logs" && (
            <section
              style={{
                background: "var(--as-bg-surface)",
                border: "1px solid var(--as-border)",
                borderRadius: "var(--as-radius-md)",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  padding: 14,
                  borderBottom: "1px solid var(--as-border)",
                  display: "flex",
                  gap: 10,
                  flexWrap: "wrap",
                }}
              >
                <input
                  className="field-input"
                  style={{ maxWidth: 220, height: 34 }}
                  placeholder="Filter by action (e.g. login)"
                  value={logActionFilter}
                  onChange={(e) => setLogActionFilter(e.target.value)}
                />
                <input
                  className="field-input"
                  style={{ maxWidth: 240, height: 34 }}
                  placeholder="Filter by user email"
                  value={logUserFilter}
                  onChange={(e) => setLogUserFilter(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ height: 34 }}
                  onClick={() => void loadOverviewAndLogs()}
                >
                  Refresh Logs
                </button>
              </div>

              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                  <thead>
                    <tr style={{ background: "var(--as-bg-rail)", textAlign: "left" }}>
                      <th style={{ padding: "10px 14px" }}>Timestamp</th>
                      <th style={{ padding: "10px 14px" }}>User</th>
                      <th style={{ padding: "10px 14px" }}>Action</th>
                      <th style={{ padding: "10px 14px" }}>Target</th>
                      <th style={{ padding: "10px 14px" }}>IP Address</th>
                      <th style={{ padding: "10px 14px" }}>Browser</th>
                    </tr>
                  </thead>
                  <tbody>
                    {logs.map((log) => (
                      <tr key={log.id} style={{ borderTop: "1px solid var(--as-border)" }}>
                        <td className="tabular-nums" style={{ padding: "10px 14px", whiteSpace: "nowrap" }}>
                          {formatDateTime(log.createdAt)}
                        </td>
                        <td style={{ padding: "10px 14px" }}>{log.userEmail}</td>
                        <td style={{ padding: "10px 14px", fontWeight: 500 }}>{log.action}</td>
                        <td style={{ padding: "10px 14px" }}>{log.targetName || log.targetId || "—"}</td>
                        <td className="tabular-nums" style={{ padding: "10px 14px" }}>{log.ipAddress}</td>
                        <td style={{ padding: "10px 14px", maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {log.userAgent}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
}
