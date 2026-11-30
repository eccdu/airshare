import {
  ExternalLink,
  Grid2X2,
  HardDrive,
  LayoutGrid,
  List,
  LogOut,
  Monitor,
  Moon,
  Rows3,
  Shield,
  Sun,
} from "lucide-react";
import { useEffect } from "react";
import { useAuth } from "../../context/AuthContext";
import { useTheme } from "../../context/ThemeContext";
import type { ThemePreference, ViewMode } from "../../types/api";
import { Sidebar } from "./Sidebar";

const GOOGLE_DRIVE_ROOT_URL =
  "https://drive.google.com/drive/u/2/folders/1cTgIVBWMxXsTSf2O_YndeaiL2LKu_E8v";

interface MobileDrawerProps {
  open: boolean;
  onClose: () => void;
  onNewFolder: () => void;
  onUploadFiles: (files: FileList) => void;
  onUploadFolder: (files: FileList) => void;
  storageUsedBytes?: number;
  viewMode?: ViewMode;
  onViewModeChange?: (mode: ViewMode) => void;
  onOpenAdminPanel?: () => void;
}

export function MobileDrawer({
  open,
  onClose,
  onNewFolder,
  onUploadFiles,
  onUploadFolder,
  storageUsedBytes,
  viewMode = "grid",
  onViewModeChange,
  onOpenAdminPanel,
}: MobileDrawerProps) {
  const { user, logout } = useAuth();
  const { preference, setPreference } = useTheme();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const viewModes: Array<{ id: ViewMode; label: string; Icon: typeof LayoutGrid }> = [
    { id: "grid", label: "Grid view", Icon: LayoutGrid },
    { id: "list", label: "List view", Icon: List },
    { id: "compact", label: "Compact view", Icon: Rows3 },
    { id: "large", label: "Large icons", Icon: Grid2X2 },
  ];

  const cycleTheme = () => {
    const order: ThemePreference[] = ["system", "light", "dark"];
    const next = order[(order.indexOf(preference) + 1) % order.length]!;
    setPreference(next);
  };

  const ThemeIcon = preference === "light" ? Sun : preference === "dark" ? Moon : Monitor;
  const themeLabel =
    preference === "light" ? "Light" : preference === "dark" ? "Dark" : "System";

  const roleLabel =
    user?.role === "super_admin"
      ? "Super Admin"
      : user?.role === "admin"
        ? "Admin"
        : "Member";

  const accountSummaryCard = user ? (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        padding: "10px 12px",
        marginBottom: 14,
        borderRadius: "var(--as-radius-md)",
        border: "1px solid var(--as-border)",
        background: "var(--as-bg-surface)",
      }}
    >
      {user.avatarUrl ? (
        <img
          src={user.avatarUrl}
          alt={user.name}
          style={{
            width: 36,
            height: 36,
            borderRadius: "50%",
            objectFit: "cover",
            border: "1px solid var(--as-border)",
            flexShrink: 0,
          }}
        />
      ) : (
        <div
          style={{
            width: 36,
            height: 36,
            borderRadius: "50%",
            background: "var(--as-primary-soft)",
            color: "var(--as-primary-soft-ink)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 14,
            fontWeight: 500,
            flexShrink: 0,
          }}
        >
          {user.name.slice(0, 1).toUpperCase()}
        </div>
      )}
      <div style={{ minWidth: 0, flex: 1 }}>
        <div
          style={{
            fontSize: 13,
            fontWeight: 500,
            color: "var(--as-text-primary)",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {user.name}
        </div>
        <div
          style={{
            fontSize: 12,
            color: "var(--as-text-muted)",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {user.email}
        </div>
        <div style={{ fontSize: 11, color: "var(--as-text-secondary)", marginTop: 2 }}>
          {roleLabel}
        </div>
      </div>
    </div>
  ) : null;

  const mobileExtraSections = (
    <>
      {/* Workspace Quick Actions */}
      <div
        style={{
          marginTop: 12,
          paddingTop: 12,
          borderTop: "1px solid var(--as-border)",
          display: "flex",
          flexDirection: "column",
          gap: 4,
        }}
      >
        <a
          href={GOOGLE_DRIVE_ROOT_URL}
          target="_blank"
          rel="noopener noreferrer"
          onClick={onClose}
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
            <HardDrive
              size={18}
              strokeWidth={1.5}
              style={{ color: "var(--as-text-secondary)", flexShrink: 0 }}
            />
            <span>Google Drive</span>
          </span>
          <ExternalLink size={14} strokeWidth={1.5} style={{ color: "var(--as-text-muted)" }} />
        </a>

        <button
          type="button"
          onClick={cycleTheme}
          className="btn-ghost"
          aria-label={`Theme: ${themeLabel}`}
          style={{
            width: "100%",
            height: 36,
            padding: "0 12px",
            border: "none",
            borderRadius: 10,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            fontSize: 14,
            color: "var(--as-text-primary)",
          }}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: 12 }}>
            <ThemeIcon
              size={18}
              strokeWidth={1.5}
              style={{ color: "var(--as-text-secondary)", flexShrink: 0 }}
            />
            <span>Theme</span>
          </span>
          <span style={{ fontSize: 12, color: "var(--as-text-muted)" }}>{themeLabel}</span>
        </button>

        {onViewModeChange && (
          <div
            aria-label="Mobile view layout"
            style={{
              padding: "8px 4px 4px",
              display: "flex",
              flexDirection: "column",
              gap: 8,
            }}
          >
            <span
              style={{
                fontSize: 12,
                fontWeight: 500,
                color: "var(--as-text-secondary)",
                paddingLeft: 8,
              }}
            >
              Layout
            </span>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6 }}>
              {viewModes.map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  title={label}
                  aria-label={label}
                  aria-pressed={viewMode === id}
                  onClick={() => {
                    onViewModeChange(id);
                    onClose();
                  }}
                  className={viewMode === id ? "btn btn-primary" : "btn btn-secondary"}
                  style={{ height: 34, padding: 0, justifyContent: "center" }}
                >
                  <Icon size={16} strokeWidth={1.5} />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Administration & Account Actions (Admin Panel + Logout inside 3-line side pane on mobile) */}
      {(onOpenAdminPanel || user) && (
        <div
          aria-label="Account and administration"
          style={{
            marginTop: 12,
            paddingTop: 12,
            borderTop: "1px solid var(--as-border)",
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          {onOpenAdminPanel && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenAdminPanel();
              }}
              className="btn btn-primary"
              style={{
                width: "100%",
                height: 36,
                justifyContent: "flex-start",
                padding: "0 12px",
                gap: 12,
                fontSize: 13,
              }}
            >
              <Shield size={18} strokeWidth={1.5} />
              <span>Admin Panel</span>
            </button>
          )}

          {user && (
            <button
              type="button"
              onClick={() => {
                onClose();
                void logout();
              }}
              className="btn btn-secondary"
              style={{
                width: "100%",
                height: 36,
                justifyContent: "flex-start",
                padding: "0 12px",
                gap: 12,
                fontSize: 13,
                color: "var(--as-danger)",
              }}
            >
              <LogOut size={18} strokeWidth={1.5} />
              <span>Log out</span>
            </button>
          )}
        </div>
      )}
    </>
  );

  return (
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
      onClick={onClose}
    >
      <div
        className="as-mobile-drawer-panel"
        style={{
          position: "relative",
          width: "min(304px, 86vw)",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          background: "var(--as-bg-rail)",
          borderRight: "1px solid var(--as-border)",
          boxShadow: "var(--as-shadow-lg)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <Sidebar
          variant="mobile"
          onClose={onClose}
          headerExtra={accountSummaryCard}
          extraSections={mobileExtraSections}
          onNewFolder={() => {
            onClose();
            onNewFolder();
          }}
          onUploadFiles={(files) => {
            onClose();
            onUploadFiles(files);
          }}
          onUploadFolder={(files) => {
            onClose();
            onUploadFolder(files);
          }}
          storageUsedBytes={storageUsedBytes}
          onNavigate={onClose}
        />
      </div>
    </div>
  );
}
