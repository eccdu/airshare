import { ChevronRight } from "lucide-react";
import { useState } from "react";
import type { BreadcrumbSegment } from "../../types/api";

interface BreadcrumbsProps {
  segments: BreadcrumbSegment[];
  onNavigateFolder: (folderId: string) => void;
  onDropMove?: (itemIds: string[], targetFolderId: string) => void;
}

export function Breadcrumbs({
  segments,
  onNavigateFolder,
  onDropMove,
}: BreadcrumbsProps) {
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  return (
    <nav
      aria-label="Breadcrumb navigation"
      style={{
        display: "flex",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 4,
        minHeight: 36,
      }}
    >
      {segments.map((seg, idx) => {
        const isLast = idx === segments.length - 1;
        const isDropHover = dragOverId === seg.id;

        return (
          <div key={seg.id} style={{ display: "flex", alignItems: "center", gap: 4 }}>
            {idx > 0 && (
              <ChevronRight
                size={16}
                strokeWidth={1.5}
                style={{ color: "var(--as-text-muted)", flexShrink: 0 }}
              />
            )}
            <button
              type="button"
              onClick={() => onNavigateFolder(seg.id)}
              onDragOver={(e) => {
                if (!onDropMove || isLast) return;
                if (e.dataTransfer.types.includes("application/x-airshare-items")) {
                  e.preventDefault();
                  setDragOverId(seg.id);
                }
              }}
              onDragLeave={() => {
                if (dragOverId === seg.id) setDragOverId(null);
              }}
              onDrop={(e) => {
                setDragOverId(null);
                if (!onDropMove || isLast) return;
                const raw = e.dataTransfer.getData("application/x-airshare-items");
                if (!raw) return;
                e.preventDefault();
                try {
                  const ids = JSON.parse(raw) as string[];
                  if (ids.length > 0) onDropMove(ids, seg.id);
                } catch {
                  // ignore
                }
              }}
              style={{
                border: isDropHover
                  ? "1px solid var(--as-primary)"
                  : "1px solid transparent",
                background: isDropHover
                  ? "var(--as-primary-soft)"
                  : "transparent",
                borderRadius: 8,
                padding: "4px 10px",
                fontSize: isLast ? 17 : 15,
                fontWeight: isLast ? 500 : 400,
                color: isLast ? "var(--as-text-primary)" : "var(--as-text-secondary)",
                transition: "background-color 120ms var(--as-ease)",
              }}
            >
              {seg.name}
            </button>
          </div>
        );
      })}
    </nav>
  );
}
