import { Grid2X2, LayoutGrid, List, Rows3, X } from "lucide-react";
import type { ViewMode } from "../../types/api";
import { Sidebar } from "./Sidebar";

interface MobileDrawerProps {
  open: boolean;
  onClose: () => void;
  onNewFolder: () => void;
  onUploadFiles: (files: FileList) => void;
  onUploadFolder: (files: FileList) => void;
  storageUsedBytes?: number;
  viewMode?: ViewMode;
  onViewModeChange?: (mode: ViewMode) => void;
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
}: MobileDrawerProps) {
  if (!open) return null;

  const viewModes: Array<{ id: ViewMode; label: string; Icon: typeof LayoutGrid }> = [
    { id: "grid", label: "Grid view", Icon: LayoutGrid },
    { id: "list", label: "List view", Icon: List },
    { id: "compact", label: "Compact view", Icon: Rows3 },
    { id: "large", label: "Large icons", Icon: Grid2X2 },
  ];

  return (
    <div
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
        style={{
          position: "relative",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          background: "var(--as-bg-rail)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
          <Sidebar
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
        {onViewModeChange && (
          <div
            aria-label="Mobile view layout"
            style={{
              padding: "12px 16px",
              borderTop: "1px solid var(--as-border)",
              background: "var(--as-bg-surface)",
              display: "flex",
              flexDirection: "column",
              gap: 8,
            }}
          >
            <span style={{ fontSize: 12, fontWeight: 500, color: "var(--as-text-secondary)" }}>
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
        <button
          type="button"
          aria-label="Close navigation drawer"
          onClick={onClose}
          className="icon-btn"
          style={{
            position: "absolute",
            top: 10,
            right: -44,
            background: "var(--as-bg-surface)",
            border: "1px solid var(--as-border)",
          }}
        >
          <X size={18} strokeWidth={1.5} />
        </button>
      </div>
    </div>
  );
}
