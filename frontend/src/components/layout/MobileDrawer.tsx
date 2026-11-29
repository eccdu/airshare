import { X } from "lucide-react";
import { Sidebar } from "./Sidebar";

interface MobileDrawerProps {
  open: boolean;
  onClose: () => void;
  onNewFolder: () => void;
  onUploadFiles: (files: FileList) => void;
  onUploadFolder: (files: FileList) => void;
  storageUsedBytes?: number;
}

export function MobileDrawer({
  open,
  onClose,
  onNewFolder,
  onUploadFiles,
  onUploadFolder,
  storageUsedBytes,
}: MobileDrawerProps) {
  if (!open) return null;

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
        style={{ position: "relative", height: "100%", display: "flex" }}
        onClick={(e) => e.stopPropagation()}
      >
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
