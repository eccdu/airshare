import { useVirtualizer } from "@tanstack/react-virtual";
import { MoreVertical, Star } from "lucide-react";
import React, { useEffect, useRef, useState } from "react";
import type { DriveItem } from "../../types/api";
import { FileTypeIcon } from "../../utils/fileVisuals";
import { formatBytes, formatDateShort } from "../../utils/format";

interface ItemListProps {
  items: DriveItem[];
  compact?: boolean;
  selectedIds: Set<string>;
  focusedId: string | null;
  scrollElementRef: React.RefObject<HTMLDivElement | null>;
  onItemClick: (id: string, e: React.MouseEvent) => void;
  onItemDoubleClick: (item: DriveItem) => void;
  onItemContextMenu: (item: DriveItem, e: React.MouseEvent) => void;
  onToggleStar: (item: DriveItem) => void;
  onDropMove: (itemIds: string[], targetFolderId: string) => void;
}

export function ItemList({
  items,
  compact = false,
  selectedIds,
  focusedId,
  scrollElementRef,
  onItemClick,
  onItemDoubleClick,
  onItemContextMenu,
  onToggleStar,
  onDropMove,
}: ItemListProps) {
  const rowHeight = compact ? 34 : 44;
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const longPressRef = useRef<number | null>(null);

  const clearLongPressTimer = () => {
    if (longPressRef.current) {
      window.clearTimeout(longPressRef.current);
      longPressRef.current = null;
    }
  };

  useEffect(() => () => clearLongPressTimer(), []);

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollElementRef.current,
    estimateSize: () => rowHeight,
    initialRect: { width: 1024, height: 600 },
    overscan: 8,
  });

  return (
    <div style={{ width: "100%", padding: "0 16px" }}>
      {/* Table Header */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(200px, 2.5fr) minmax(130px, 1.2fr) 110px 90px 72px",
          gap: 12,
          height: 36,
          alignItems: "center",
          padding: "0 12px",
          borderBottom: "1px solid var(--as-border)",
          fontSize: 12,
          fontWeight: 500,
          color: "var(--as-text-secondary)",
          position: "sticky",
          top: 0,
          background: "var(--as-bg-surface)",
          zIndex: 5,
        }}
      >
        <span>Name</span>
        <span className="hide-sm">Uploader</span>
        <span className="hide-sm">Modified</span>
        <span style={{ textAlign: "right" }}>Size</span>
        <span />
      </div>

      {/* Virtualized Rows */}
      <div
        style={{
          height: virtualizer.getTotalSize(),
          width: "100%",
          position: "relative",
        }}
      >
        {virtualizer.getVirtualItems().map((vRow) => {
          const item = items[vRow.index]!;
          const isSelected = selectedIds.has(item.driveId);
          const isFocused = focusedId === item.driveId;
          const isDropHover = dropTargetId === item.driveId;

          return (
            <div
              key={item.driveId}
              data-item-id={item.driveId}
              role="row"
              tabIndex={0}
              draggable={!item.isTrashed}
              onClick={(e) => {
                e.stopPropagation();
                onItemClick(item.driveId, e);
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                onItemDoubleClick(item);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onItemContextMenu(item, e);
              }}
              onTouchStart={(e) => {
                const touch = e.touches[0];
                if (!touch) return;
                clearLongPressTimer();
                longPressRef.current = window.setTimeout(() => {
                  onItemContextMenu(item, {
                    clientX: touch.clientX,
                    clientY: touch.clientY,
                  } as unknown as React.MouseEvent);
                }, 520);
              }}
              onTouchMove={clearLongPressTimer}
              onTouchEnd={clearLongPressTimer}
              onTouchCancel={clearLongPressTimer}
              onDragStart={(e) => {
                const dragIds = selectedIds.has(item.driveId)
                  ? [...selectedIds]
                  : [item.driveId];
                e.dataTransfer.setData(
                  "application/x-airshare-items",
                  JSON.stringify(dragIds)
                );
                e.dataTransfer.effectAllowed = "move";
              }}
              onDragOver={(e) => {
                if (!item.isFolder || item.isTrashed) return;
                if (e.dataTransfer.types.includes("application/x-airshare-items")) {
                  e.preventDefault();
                  e.stopPropagation();
                  setDropTargetId(item.driveId);
                }
              }}
              onDragLeave={() => {
                if (dropTargetId === item.driveId) setDropTargetId(null);
              }}
              onDrop={(e) => {
                setDropTargetId(null);
                if (!item.isFolder || item.isTrashed) return;
                const raw = e.dataTransfer.getData("application/x-airshare-items");
                if (!raw) return;
                e.preventDefault();
                e.stopPropagation();
                try {
                  const ids = (JSON.parse(raw) as string[]).filter(
                    (id) => id !== item.driveId
                  );
                  if (ids.length > 0) onDropMove(ids, item.driveId);
                } catch {
                  // ignore
                }
              }}
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: "100%",
                height: rowHeight,
                transform: `translateY(${vRow.start}px)`,
                display: "grid",
                gridTemplateColumns:
                  "minmax(200px, 2.5fr) minmax(130px, 1.2fr) 110px 90px 72px",
                gap: 12,
                alignItems: "center",
                padding: "0 12px",
                borderBottom: "1px solid var(--as-border)",
                background: isDropHover
                  ? "var(--as-primary-soft)"
                  : isSelected
                    ? "var(--as-bg-selected)"
                    : "transparent",
                boxShadow: isFocused
                  ? "inset 0 0 0 1px var(--as-primary)"
                  : undefined,
                cursor: "pointer",
                userSelect: "none",
                fontSize: compact ? 12 : 13,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                <FileTypeIcon item={item} size={compact ? 16 : 18} />
                <span
                  title={item.name}
                  style={{
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                    fontWeight: 500,
                  }}
                >
                  {item.name}
                </span>
              </div>

              <span
                className="hide-sm"
                style={{
                  color: "var(--as-text-secondary)",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  fontSize: 12,
                }}
              >
                {item.uploadedBy || "AirShare Archive"}
              </span>

              <span
                className="hide-sm tabular-nums"
                style={{ color: "var(--as-text-secondary)", fontSize: 12 }}
              >
                {formatDateShort(item.modifiedTime)}
              </span>

              <span
                className="tabular-nums"
                style={{
                  textAlign: "right",
                  color: "var(--as-text-secondary)",
                  fontSize: 12,
                }}
              >
                {item.isFolder ? "—" : formatBytes(item.sizeBytes)}
              </span>

              <div
                style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 2 }}
              >
                {!item.isTrashed && (
                  <button
                    type="button"
                    aria-label={item.starred ? "Remove star" : "Add star"}
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleStar(item);
                    }}
                    className="icon-btn"
                    style={{ width: 28, height: 28 }}
                  >
                    <Star
                      size={14}
                      strokeWidth={1.6}
                      style={{
                        color: item.starred ? "var(--as-primary)" : "var(--as-text-muted)",
                        fill: item.starred ? "var(--as-primary)" : "none",
                      }}
                    />
                  </button>
                )}
                <button
                  type="button"
                  aria-label="More actions"
                  onClick={(e) => {
                    e.stopPropagation();
                    onItemContextMenu(item, e);
                  }}
                  className="icon-btn"
                  style={{ width: 28, height: 28 }}
                >
                  <MoreVertical size={14} strokeWidth={1.5} />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
