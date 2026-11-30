import {
  Clipboard,
  Copy,
  Download,
  Edit3,
  Eye,
  FolderInput,
  FolderOpen,
  History,
  Info,
  Link2,
  RotateCcw,
  Scissors,
  Share2,
  Star,
  Trash2,
} from "lucide-react";
import type { DriveItem, UserRole } from "../../types/api";
import { canUserMutateItem } from "../../utils/format";

export interface ContextMenuState {
  x: number;
  y: number;
  item: DriveItem | null;
  selectedCount: number;
}

interface ContextMenuProps {
  menu: ContextMenuState | null;
  isTrashView: boolean;
  hasClipboard: boolean;
  userEmail?: string;
  userRole?: UserRole;
  onClose: () => void;
  onOpen: (item: DriveItem) => void;
  onPreview: (item: DriveItem) => void;
  onDownload: (item: DriveItem) => void;
  onRename: (item: DriveItem) => void;
  onMove: () => void;
  onCopy: () => void;
  onCut: () => void;
  onPaste: () => void;
  onDelete: () => void;
  onRestore: (item: DriveItem) => void;
  onPermanentDelete: (item: DriveItem) => void;
  onDetails: (item: DriveItem) => void;
  onShare: (item: DriveItem) => void;
  onCopyLink: (item: DriveItem) => void;
  onVersionHistory: (item: DriveItem) => void;
  onToggleStar: (item: DriveItem) => void;
}

export function ContextMenu({
  menu,
  isTrashView,
  hasClipboard,
  userEmail,
  userRole,
  onClose,
  onOpen,
  onPreview,
  onDownload,
  onRename,
  onMove,
  onCopy,
  onCut,
  onPaste,
  onDelete,
  onRestore,
  onPermanentDelete,
  onDetails,
  onShare,
  onCopyLink,
  onVersionHistory,
  onToggleStar,
}: ContextMenuProps) {
  if (!menu) return null;

  const item = menu.item;
  const canMutate = item ? canUserMutateItem(item, userEmail, userRole) : false;
  const isAdmin = userRole === "admin" || userRole === "super_admin";

  const clampedX = Math.min(menu.x, window.innerWidth - 236);
  const clampedY = Math.min(menu.y, window.innerHeight - 380);

  const Row = ({
    label,
    shortcut,
    icon: Icon,
    onClick,
    disabled = false,
    danger = false,
  }: {
    label: string;
    shortcut?: string;
    icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
    onClick: () => void;
    disabled?: boolean;
    danger?: boolean;
  }) => (
    <button
      type="button"
      disabled={disabled}
      onClick={() => {
        onClose();
        onClick();
      }}
      className="btn-ghost"
      style={{
        width: "100%",
        height: 34,
        border: "none",
        borderRadius: 6,
        padding: "0 10px",
        display: "flex",
        alignItems: "center",
        gap: 10,
        fontSize: 13,
        color: danger ? "var(--as-danger)" : undefined,
      }}
    >
      <Icon size={16} strokeWidth={1.5} />
      <span style={{ flex: 1, textAlign: "left" }}>{label}</span>
      {shortcut && <span className="keycap">{shortcut}</span>}
    </button>
  );

  const Divider = () => (
    <div style={{ height: 1, background: "var(--as-border)", margin: "4px 0" }} />
  );

  return (
    <div
      style={{ position: "fixed", inset: 0, zIndex: 80 }}
      onClick={onClose}
      onContextMenu={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div
        role="menu"
        onClick={(e) => e.stopPropagation()}
        style={{
          position: "fixed",
          left: Math.max(8, clampedX),
          top: Math.max(8, clampedY),
          width: 228,
          background: "var(--as-bg-surface)",
          border: "1px solid var(--as-border)",
          borderRadius: "var(--as-radius-md)",
          boxShadow: "var(--as-shadow-lg)",
          padding: 6,
        }}
      >
        {!item ? (
          <>
            <Row
              label="Paste here"
              shortcut="Ctrl+V"
              icon={Clipboard}
              disabled={!hasClipboard}
              onClick={onPaste}
            />
          </>
        ) : isTrashView ? (
          <>
            <Row label="Restore" icon={RotateCcw} onClick={() => onRestore(item)} />
            {isAdmin && (
              <Row
                label="Delete forever"
                icon={Trash2}
                danger
                onClick={() => onPermanentDelete(item)}
              />
            )}
            <Divider />
            <Row label="Details & Properties" icon={Info} onClick={() => onDetails(item)} />
          </>
        ) : (
          <>
            {item.isFolder ? (
              <Row label="Open" shortcut="Enter" icon={FolderOpen} onClick={() => onOpen(item)} />
            ) : (
              <>
                <Row label="Preview" shortcut="Enter" icon={Eye} onClick={() => onPreview(item)} />
                <Row
                  label={menu.selectedCount > 1 ? `Download (${menu.selectedCount})` : "Download"}
                  icon={Download}
                  onClick={() => onDownload(item)}
                />
              </>
            )}
            <Divider />
            <Row
              label="Rename"
              shortcut="F2"
              icon={Edit3}
              disabled={!canMutate || menu.selectedCount > 1}
              onClick={() => onRename(item)}
            />
            <Row
              label="Move"
              icon={FolderInput}
              disabled={!canMutate}
              onClick={onMove}
            />
            <Row label="Copy" shortcut="Ctrl+C" icon={Copy} onClick={onCopy} />
            <Row
              label="Cut"
              shortcut="Ctrl+X"
              icon={Scissors}
              disabled={!canMutate}
              onClick={onCut}
            />
            <Row
              label="Paste"
              shortcut="Ctrl+V"
              icon={Clipboard}
              disabled={!hasClipboard}
              onClick={onPaste}
            />
            <Divider />
            <Row
              label={item.starred ? "Remove Star" : "Add Star"}
              icon={Star}
              onClick={() => onToggleStar(item)}
            />
            <Row
              label="Share"
              icon={Share2}
              disabled={!canMutate}
              onClick={() => onShare(item)}
            />
            <Row
              label="Copy Link"
              icon={Link2}
              disabled={!item.publicShareLink && !canMutate}
              onClick={() => onCopyLink(item)}
            />
            {!item.isFolder && (
              <Row
                label="Version History"
                icon={History}
                onClick={() => onVersionHistory(item)}
              />
            )}
            <Row label="Details & Properties" icon={Info} onClick={() => onDetails(item)} />
            <Divider />
            <Row
              label="Delete"
              shortcut="Del"
              icon={Trash2}
              danger
              disabled={!canMutate}
              onClick={onDelete}
            />
          </>
        )}
      </div>
    </div>
  );
}
