import {
  Activity,
  ArrowLeft,
  CheckCircle2,
  Download,
  Edit3,
  ExternalLink,
  File,
  Folder,
  HardDrive,
  Home,
  LogOut,
  Menu,
  Shield,
  Star,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import { Footer } from "../components/layout/Footer";
import { useAuth } from "../context/AuthContext";
import { usePwa } from "../context/PwaContext";
import type { ActivityEvent } from "../types/api";
import { formatDateTime } from "../utils/format";

const GOOGLE_DRIVE_ROOT_URL =
  "https://drive.google.com/drive/u/2/folders/1cTgIVBWMxXsTSf2O_YndeaiL2LKu_E8v";

const FILTERS = [
  { id: "", label: "All activity" },
  { id: "upload", label: "Recently uploaded" },
  { id: "modify", label: "Recently modified" },
  { id: "download", label: "Recent downloads" },
];

export function ActivityPage({ onOpenAdminPanel }: { onOpenAdminPanel: () => void }) {
  const { api, user, logout } = useAuth();
  const { isInstalled, canNativeInstall, installApp } = usePwa();
  const navigate = useNavigate();
  const [filter, setFilter] = useState("");
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .listActivity(filter || undefined)
      .then((list) => {
        if (active) setEvents(list);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [api, filter]);

  const navItems = [
    { to: "/drive/root", label: "Home", icon: Home },
    { to: "/starred", label: "Starred", icon: Star },
    { to: "/trash", label: "Trash", icon: Trash2 },
    { to: "/activity", label: "Activity", icon: Activity },
  ];

  return (
    <div style={{ height: "100%", display: "flex", flexDirection: "column", background: "var(--as-bg-app)" }}>
      <header className="as-page-header">
        <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            className="icon-btn mobile-only-btn"
            aria-label="Open navigation menu"
          >
            <Menu size={18} strokeWidth={1.5} />
          </button>

          <button
            type="button"
            className="btn btn-secondary"
            style={{ height: 34, padding: "0 10px" }}
            onClick={() => navigate("/drive/root")}
            aria-label="Back to Home"
          >
            <ArrowLeft size={15} strokeWidth={1.5} />
            <span className="hide-sm">Back to Home</span>
          </button>

          <h1
            style={{
              margin: 0,
              fontSize: 17,
              fontWeight: 500,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            Activity Feed
          </h1>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
          <a
            href={GOOGLE_DRIVE_ROOT_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-secondary desktop-only-control"
            title="Open AirShare folder in Google Drive"
            style={{ height: 34, padding: "0 12px", fontSize: 12, textDecoration: "none" }}
          >
            <HardDrive size={15} strokeWidth={1.6} />
            <span>Google Drive</span>
          </a>
          <button
            type="button"
            className="btn btn-primary desktop-only-control"
            style={{ height: 34, padding: "0 12px", fontSize: 12 }}
            onClick={onOpenAdminPanel}
          >
            <Shield size={15} strokeWidth={1.6} />
            <span>Admin Panel</span>
          </button>

          {user && (
            <div
              className="mobile-only-flex"
              title={`${user.name} (${user.email})`}
              style={{
                width: 32,
                height: 32,
                borderRadius: "50%",
                overflow: "hidden",
                border: "1px solid var(--as-border-strong)",
                alignItems: "center",
                justifyContent: "center",
                background: "var(--as-primary-soft)",
                color: "var(--as-primary-soft-ink)",
                fontSize: 12,
                fontWeight: 500,
              }}
            >
              {user.avatarUrl ? (
                <img
                  src={user.avatarUrl}
                  alt={user.name}
                  style={{ width: "100%", height: "100%", objectFit: "cover" }}
                />
              ) : (
                user.name.slice(0, 1).toUpperCase()
              )}
            </div>
          )}
        </div>
      </header>

      {mobileMenuOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 70,
            display: "flex",
            background: "rgba(0, 0, 0, 0.45)",
          }}
          onClick={() => setMobileMenuOpen(false)}
        >
          <aside
            className="as-mobile-drawer-panel"
            style={{
              width: "min(304px, 86vw)",
              height: "100%",
              background: "var(--as-bg-rail)",
              borderRight: "1px solid var(--as-border)",
              boxShadow: "var(--as-shadow-lg)",
              padding:
                "calc(12px + env(safe-area-inset-top)) 12px calc(16px + env(safe-area-inset-bottom))",
              display: "flex",
              flexDirection: "column",
              gap: 12,
              overflowY: "auto",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "4px 4px 8px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <img
                  src={`${import.meta.env.BASE_URL}logo.jpg`}
                  alt="AirShare"
                  style={{ width: 32, height: 32, borderRadius: 8, objectFit: "cover", border: "1px solid var(--as-border)" }}
                />
                <span style={{ fontSize: 18, fontWeight: 500 }}>AirShare</span>
              </div>
              <button
                type="button"
                aria-label="Close navigation drawer"
                onClick={() => setMobileMenuOpen(false)}
                className="icon-btn"
                style={{ width: 32, height: 32 }}
              >
                <X size={18} strokeWidth={1.5} />
              </button>
            </div>

            <nav style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    onClick={() => setMobileMenuOpen(false)}
                    style={({ isActive }) => ({
                      display: "flex",
                      alignItems: "center",
                      gap: 12,
                      height: 36,
                      padding: "0 12px",
                      borderRadius: 10,
                      textDecoration: "none",
                      fontSize: 14,
                      fontWeight: isActive ? 500 : 400,
                      backgroundColor: isActive ? "var(--as-primary-soft)" : "transparent",
                      color: isActive ? "var(--as-primary-soft-ink)" : "var(--as-text-primary)",
                    })}
                  >
                    <Icon size={18} strokeWidth={1.5} />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
            </nav>

            <div style={{ borderTop: "1px solid var(--as-border)", paddingTop: 12, display: "flex", flexDirection: "column", gap: 4 }}>
              <button
                type="button"
                disabled={isInstalled}
                onClick={() => {
                  setMobileMenuOpen(false);
                  void installApp();
                }}
                className="btn-ghost"
                style={{
                  width: "100%",
                  height: 36,
                  padding: "0 12px",
                  borderRadius: 10,
                  border: "none",
                  background: !isInstalled && canNativeInstall ? "var(--as-primary-soft)" : "transparent",
                  color: isInstalled
                    ? "var(--as-text-muted)"
                    : canNativeInstall
                      ? "var(--as-primary-soft-ink)"
                      : "var(--as-text-primary)",
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                  fontSize: 14,
                }}
              >
                {isInstalled ? (
                  <CheckCircle2 size={18} strokeWidth={1.5} style={{ color: "var(--as-success)" }} />
                ) : (
                  <Download size={18} strokeWidth={1.5} />
                )}
                <span>{isInstalled ? "App Installed" : "Install App"}</span>
              </button>

              <a
                href={GOOGLE_DRIVE_ROOT_URL}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setMobileMenuOpen(false)}
                className="btn-ghost"
                style={{
                  width: "100%",
                  height: 36,
                  padding: "0 12px",
                  borderRadius: 10,
                  textDecoration: "none",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  fontSize: 14,
                  color: "var(--as-text-primary)",
                }}
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 12 }}>
                  <HardDrive size={18} strokeWidth={1.5} style={{ color: "var(--as-text-secondary)" }} />
                  <span>Google Drive</span>
                </span>
                <ExternalLink size={14} strokeWidth={1.5} style={{ color: "var(--as-text-muted)" }} />
              </a>
            </div>

            <div style={{ borderTop: "1px solid var(--as-border)", paddingTop: 12, display: "flex", flexDirection: "column", gap: 8, marginTop: "auto" }}>
              <button
                type="button"
                className="btn btn-primary"
                style={{ width: "100%", height: 36, justifyContent: "flex-start", padding: "0 12px", gap: 12, fontSize: 13 }}
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenAdminPanel();
                }}
              >
                <Shield size={18} strokeWidth={1.5} />
                <span>Admin Panel</span>
              </button>

              {user && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ width: "100%", height: 36, justifyContent: "flex-start", padding: "0 12px", gap: 12, fontSize: 13, color: "var(--as-danger)" }}
                  onClick={() => {
                    setMobileMenuOpen(false);
                    void logout();
                  }}
                >
                  <LogOut size={18} strokeWidth={1.5} />
                  <span>Log out</span>
                </button>
              )}
            </div>
          </aside>
        </div>
      )}

      <main style={{ flex: 1, overflowY: "auto", padding: "16px" }}>
        <div style={{ maxWidth: 960, margin: "0 auto" }}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
            {FILTERS.map((f) => (
              <button
                key={f.id || "all"}
                type="button"
                onClick={() => setFilter(f.id)}
                className={filter === f.id ? "btn btn-primary" : "btn btn-secondary"}
                style={{ height: 34, fontSize: 12 }}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div
            style={{
              background: "var(--as-bg-surface)",
              border: "1px solid var(--as-border)",
              borderRadius: "var(--as-radius-md)",
              overflow: "hidden",
            }}
          >
            {loading ? (
              <div style={{ padding: 24, color: "var(--as-text-muted)" }}>Loading activity…</div>
            ) : events.length === 0 ? (
              <div style={{ padding: 32, color: "var(--as-text-muted)", textAlign: "center" }}>
                No activity recorded yet.
              </div>
            ) : (
              events.map((ev) => {
                const ActionIcon =
                  ev.eventType === "upload"
                    ? Upload
                    : ev.eventType === "download"
                      ? Download
                      : Edit3;

                return (
                  <div
                    key={ev.id}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 12,
                      padding: "12px 16px",
                      borderBottom: "1px solid var(--as-border)",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
                      {ev.isFolder ? (
                        <Folder size={18} style={{ color: "var(--as-primary)", flexShrink: 0 }} />
                      ) : (
                        <File size={18} style={{ color: "var(--as-text-secondary)", flexShrink: 0 }} />
                      )}
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {ev.itemName}
                        </div>
                        <div style={{ fontSize: 12, color: "var(--as-text-secondary)", display: "flex", alignItems: "center", gap: 6 }}>
                          <ActionIcon size={12} />
                          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {ev.eventType} by {ev.actorEmail}
                          </span>
                        </div>
                      </div>
                    </div>

                    <span className="tabular-nums" style={{ fontSize: 12, color: "var(--as-text-muted)", flexShrink: 0 }}>
                      {formatDateTime(ev.createdAt)}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
