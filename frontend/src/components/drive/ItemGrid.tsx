import { useVirtualizer } from "@tanstack/react-virtual";
import { Star } from "lucide-react";
import React, { useEffect, useRef, useState } from "react";
import { useAuth } from "../../context/AuthContext";
import type { DriveItem } from "../../types/api";
import { FileTypeIcon } from "../../utils/fileVisuals";
import { formatBytes, formatDateShort } from "../../utils/format";

interface ItemGridProps {
  items: DriveItem[];
  large?: boolean;
  selectedIds: Set<string>;
  focusedId: string | null;
  scrollElementRef: React.RefObject<HTMLDivElement | null>;
  onItemClick: (id: string, e: React.MouseEvent) => void;
  onItemDoubleClick: (item: DriveItem) => void;
  onItemContextMenu: (item: DriveItem, e: React.MouseEvent) => void;
  onToggleStar: (item: DriveItem) => void;
  onDropMove: (itemIds: string[], targetFolderId: string) => void;
  onColumnsChange?: (cols: number) => void;
}

function LazyThumbnail({ item, large }: { item: DriveItem; large: boolean }) {
  const { api } = useAuth();
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    if (!item.hasThumbnail || item.isFolder) {
      setSrc(null);
      return;
    }
    const controller = new AbortController();
    let objectUrl: string | null = null;
    (async () => {
      try {
        objectUrl = await api.fetchThumbnailBlobUrl(item.driveId, controller.signal);
        if (!controller.signal.aborted) {
          setSrc(objectUrl);
        } else {
          URL.revokeObjectURL(objectUrl);
        }
      } catch {
        // fallback cleanly to icon
      }
    })();
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [api, item.driveId, item.hasThumbnail, item.isFolder]);

  if (!src) {
    return <FileTypeIcon item={item} size={large ? 44 : 32} />;
  }

  return (
    <img
      src={src}
      alt={item.name}
      loading="lazy"
      onError={() => setSrc(null)}
      style={{
        width: "100%",
        height: "100%",
        objectFit: "cover",
      }}
    />
  );
}

export function ItemGrid({
  items,
  large = false,
  selectedIds,
  focusedId,
  scrollElementRef,
  onItemClick,
  onItemDoubleClick,
  onItemContextMenu,
  onToggleStar,
  onDropMove,
  onColumnsChange,
}: ItemGridProps) {
  const [columns, setColumns] = useState(large ? 3 : 4);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const longPressTimerRef = useRef<number | null>(null);

  const clearLongPressTimer = () => {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  useEffect(() => () => clearLongPressTimer(), []);

  useEffect(() => {
    const el = scrollElementRef.current;
    if (!el) return;

    const computeCols = (width: number) => {
      const isNarrow = width < 520;
      const minCard = large ? (isNarrow ? 156 : 250) : isNarrow ? 152 : 196;
      const gap = 12;
      const count = Math.max(1, Math.floor((width - 24 + gap) / (minCard + gap)));
      setColumns(count);
      onColumnsChange?.(count);
    };

    computeCols(el.clientWidth || 1024);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) computeCols(entry.contentRect.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [large, onColumnsChange, scrollElementRef]);

  const rowCount = Math.ceil(items.length / columns);
  const estimatedRowHeight = large ? 248 : 184;

  const rowVirtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollElementRef.current,
    estimateSize: () => estimatedRowHeight,
    initialRect: { width: 1024, height: 600 },
    overscan: 4,
  });

  return (
    <div
      style={{
        height: rowVirtualizer.getTotalSize(),
        width: "100%",
        position: "relative",
      }}
    >
      {rowVirtualizer.getVirtualItems().map((virtualRow) => {
        const startIdx = virtualRow.index * columns;
        const rowItems = items.slice(startIdx, startIdx + columns);

        return (
          <div
            key={virtualRow.key}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              width: "100%",
              transform: `translateY(${virtualRow.start}px)`,
              display: "grid",
              gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
              gap: 12,
              padding: "0 16px 12px",
            }}
          >
            {rowItems.map((item) => {
              const isSelected = selectedIds.has(item.driveId);
              const isFocused = focusedId === item.driveId;
              const isDropHover = dropTargetId === item.driveId;

              return (
                <div
                  key={item.driveId}
                  data-item-id={item.driveId}
                  role="button"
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
                    longPressTimerRef.current = window.setTimeout(() => {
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
                    borderRadius: "var(--as-radius-md)",
                    border: isDropHover
                      ? "2px solid var(--as-primary)"
                      : isSelected
                        ? "1px solid var(--as-primary)"
                        : "1px solid var(--as-border)",
                    background: isSelected
                      ? "var(--as-bg-selected)"
                      : "var(--as-bg-surface)",
                    boxShadow: isFocused ? "0 0 0 2px var(--as-primary-ring)" : "var(--as-shadow-sm)",
                    overflow: "hidden",
                    cursor: "pointer",
                    userSelect: "none",
                    display: "flex",
                    flexDirection: "column",
                    height: large ? 236 : 172,
                    transition: "background-color 120ms var(--as-ease), border-color 120ms var(--as-ease)",
                  }}
                >
                  {/* Thumbnail / Icon Preview Stage */}
                  <div
                    style={{
                      flex: 1,
                      minHeight: 0,
                      background: "var(--as-bg-rail)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      position: "relative",
                      overflow: "hidden",
                    }}
                  >
                    <LazyThumbnail item={item} large={large} />

                    {!item.isTrashed && (
                      <button
                        type="button"
                        aria-label={item.starred ? "Remove star" : "Add star"}
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleStar(item);
                        }}
                        className="icon-btn"
                        style={{
                          position: "absolute",
                          top: 6,
                          right: 6,
                          width: 28,
                          height: 28,
                          background: "var(--as-bg-surface)",
                          border: "1px solid var(--as-border)",
                        }}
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
                  </div>

                  {/* Metadata Footer */}
                  <div style={{ padding: "8px 10px" }}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        marginBottom: 2,
                      }}
                    >
                      <FileTypeIcon item={item} size={16} />
                      <span
                        title={item.name}
                        style={{
                          flex: 1,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                          fontSize: 13,
                          fontWeight: 500,
                        }}
                      >
                        {item.name}
                      </span>
                    </div>
                    <div
                      className="tabular-nums"
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        fontSize: 11,
                        color: "var(--as-text-muted)",
                      }}
                    >
                      <span>{item.isFolder ? "Folder" : formatBytes(item.sizeBytes)}</span>
                      <span>{formatDateShort(item.modifiedTime)}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
