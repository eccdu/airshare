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
  selectedItems?: DriveItem[];
  isTrashView: boolean;
  hasClipboard: boolean;
  userEmail?: string;
  userRole?: UserRole;
  onClose: () => void;
  onOpen: (item: DriveItem) => void;
  onPreview: (item: DriveItem) => void;
  onDownload: (item?: DriveItem) => void;
  onRename: (item: DriveItem) => void;
  onMove: () => void;
  onCopy: () => void;
  onCut: () => void;
  onPaste: () => void;
  onDelete: () => void;
  onRestore: (item?: DriveItem) => void;
  onPermanentDelete: (item?: DriveItem) => void;
  onDetails: () => void;
  onShare: (item: DriveItem) => void;
  onCopyLink: (item: DriveItem) => void;
  onVersionHistory: (item: DriveItem) => void;
  onToggleStar: (item: DriveItem) => void;
}

export function ContextMenu({
  menu,
  selectedItems,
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
  const activeTargets: DriveItem[] =
    selectedItems && selectedItems.length > 0
      ? selectedItems
      : item
        ? [item]
        : [];
  const effectiveCount = Math.max(menu.selectedCount, activeTargets.length);
  const isMulti = effectiveCount > 1;
  const countSuffix = isMulti ? ` (${effectiveCount})` : "";

  const canMutateItem = item ? canUserMutateItem(item, userEmail, userRole) : false;
  const allTargetsMutable =
    activeTargets.length > 0 &&
    activeTargets.every((t) => canUserMutateItem(t, userEmail, userRole));
  const anyTargetMutable = activeTargets.some((t) =>
    canUserMutateItem(t, userEmail, userRole)
  );
  const downloadableCount = activeTargets.filter((t) => !t.isFolder).length;
  const isAdmin = userRole === "admin" || userRole === "super_admin";

  const clampedX = Math.min(menu.x, window.innerWidth - 236);
  const clampedY = Math.min(menu.y, window.innerHeight - 400);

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

  const primaryStarAnchor = item ?? activeTargets[0] ?? null;
  const allSelectedStarred =
    activeTargets.length > 0 && activeTargets.every((t) => t.starred);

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
          width: 232,
          background: "var(--as-bg-surface)",
          border: "1px solid var(--as-border)",
          borderRadius: "var(--as-radius-md)",
          boxShadow: "var(--as-shadow-lg)",
          padding: 6,
        }}
      >
        {isTrashView ? (
          effectiveCount === 0 ? (
            <div style={{ padding: "8px 10px", fontSize: 12, color: "var(--as-text-muted)" }}>
              No items selected
            </div>
          ) : (
            <>
              <Row
                label={`Restore${countSuffix}`}
                icon={RotateCcw}
                onClick={() => onRestore(item ?? undefined)}
              />
              {isAdmin && (
                <Row
                  label={`Delete forever${countSuffix}`}
                  icon={Trash2}
                  danger
                  onClick={() => onPermanentDelete(item ?? undefined)}
                />
              )}
              {!isMulti && item && (
                <>
                  <Divider />
                  <Row label="Details & Properties" icon={Info} onClick={onDetails} />
                </>
              )}
            </>
          )
        ) : !item && effectiveCount === 0 ? (
          <Row
            label="Paste here"
            shortcut="Ctrl+V"
            icon={Clipboard}
            disabled={!hasClipboard}
            onClick={onPaste}
          />
        ) : (
          <>
            {!isMulti && item && (
              item.isFolder ? (
                <Row label="Open" shortcut="Enter" icon={FolderOpen} onClick={() => onOpen(item)} />
              ) : (
                <Row label="Preview" shortcut="Enter" icon={Eye} onClick={() => onPreview(item)} />
              )
            )}
            {downloadableCount > 0 && (
              <Row
                label={
                  downloadableCount > 1 ? `Download (${downloadableCount})` : "Download"
                }
                icon={Download}
                onClick={() => onDownload(item ?? undefined)}
              />
            )}
            <Divider />
            {item && (
              <Row
                label="Rename"
                shortcut="F2"
                icon={Edit3}
                disabled={!canMutateItem || isMulti}
                onClick={() => onRename(item)}
              />
            )}
            <Row
              label={`Move${countSuffix}`}
              icon={FolderInput}
              disabled={!allTargetsMutable}
              onClick={onMove}
            />
            <Row label={`Copy${countSuffix}`} shortcut="Ctrl+C" icon={Copy} onClick={onCopy} />
            <Row
              label={`Cut${countSuffix}`}
              shortcut="Ctrl+X"
              icon={Scissors}
              disabled={!allTargetsMutable}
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
            {primaryStarAnchor && (
              <Row
                label={`${allSelectedStarred ? "Remove Star" : "Add Star"}${countSuffix}`}
                icon={Star}
                onClick={() => onToggleStar(primaryStarAnchor)}
              />
            )}
            {item && (
              <>
                <Row
                  label="Share"
                  icon={Share2}
                  disabled={!canMutateItem || isMulti}
                  onClick={() => onShare(item)}
                />
                <Row
                  label="Copy Link"
                  icon={Link2}
                  disabled={isMulti || (!item.publicShareLink && !canMutateItem)}
                  onClick={() => onCopyLink(item)}
                />
                {!item.isFolder && (
                  <Row
                    label="Version History"
                    icon={History}
                    disabled={isMulti}
                    onClick={() => onVersionHistory(item)}
                  />
                )}
              </>
            )}
            {!isMulti && (
              <Row label="Details & Properties" icon={Info} onClick={onDetails} />
            )}
            <Divider />
            <Row
              label={`Delete${countSuffix}`}
              shortcut="Del"
              icon={Trash2}
              danger
              disabled={!anyTargetMutable}
              onClick={onDelete}
            />
          </>
        )}
      </div>
    </div>
  );
}
