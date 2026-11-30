import {
  Copy,
  Download,
  FolderInput,
  FolderPlus,
  RotateCcw,
  Share2,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ApiError } from "../../api/client";
import { useAuth } from "../../context/AuthContext";
import { useClipboard } from "../../context/ClipboardContext";
import { useToast } from "../../context/ToastContext";
import { useTransfer } from "../../context/TransferContext";
import { extractDroppedEntries } from "../../hooks/useExternalDrop";
import { useKeyboardShortcuts } from "../../hooks/useKeyboardShortcuts";
import { usePullToRefresh } from "../../hooks/usePullToRefresh";
import { useSelection } from "../../hooks/useSelection";
import type {
  BreadcrumbSegment,
  DriveItem,
  SortField,
  SortOrder,
  ViewMode,
} from "../../types/api";
import { canUserMutateItem } from "../../utils/format";
import { AppShell } from "../layout/AppShell";
import { TransferTray } from "../transfer/TransferTray";
import { Breadcrumbs } from "./Breadcrumbs";
import { ConflictModal } from "./ConflictModal";
import { ContextMenu, type ContextMenuState } from "./ContextMenu";
import { DetailsDrawer } from "./DetailsDrawer";
import { ItemGrid } from "./ItemGrid";
import { ItemList } from "./ItemList";
import { MoveModal } from "./MoveModal";
import { NewFolderModal } from "./NewFolderModal";
import { RenameModal } from "./RenameModal";
import { SearchFilterBar, type SearchFilters } from "./SearchFilterBar";
import { type MarqueeRect, SelectionBox } from "./SelectionBox";
import { ShareModal } from "./ShareModal";
import { VersionHistoryModal } from "./VersionHistoryModal";

interface DriveWorkspaceProps {
  mode: "drive" | "starred" | "trash";
  onOpenPreview: (item: DriveItem) => void;
  onOpenAdminPanel: () => void;
}

const DEFAULT_FILTERS: SearchFilters = {
  category: "",
  extension: "",
  owner: "",
  dateFrom: "",
  dateTo: "",
  scopeCurrentFolder: false,
};

/**
 * Filters out any item whose ancestor folder is already included in the same batch.
 * Prevents redundant API calls (and spurious 404s) when soft-deleting, restoring,
 * or permanently deleting a parent folder alongside its descendants (e.g. Ctrl+A in Trash or Search).
 */
function dedupeBatchDescendants(targets: DriveItem[]): DriveItem[] {
  const byId = new Map(targets.map((t) => [t.driveId, t]));
  return targets.filter((item) => {
    let parentId = item.parentId;
    const seen = new Set<string>([item.driveId]);
    let hops = 0;
    while (parentId && hops < 32 && !seen.has(parentId)) {
      if (byId.has(parentId)) return false;
      seen.add(parentId);
      parentId = byId.get(parentId)?.parentId || "";
      hops++;
    }
    return true;
  });
}

async function runWithConcurrency<T>(
  list: T[],
  limit: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  if (list.length === 0) return;
  const workerCount = Math.max(1, Math.min(limit, list.length));
  let cursor = 0;
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (cursor < list.length) {
        const idx = cursor++;
        await worker(list[idx]!);
      }
    })
  );
}

export function DriveWorkspace({
  mode,
  onOpenPreview,
  onOpenAdminPanel,
}: DriveWorkspaceProps) {
  const { folderId: routeFolderId } = useParams<{ folderId: string }>();
  const currentFolderId = routeFolderId || "root";
  const navigate = useNavigate();

  const { api, user } = useAuth();
  const { pushToast } = useToast();
  const { clipboard, setClipboard } = useClipboard();
  const { enqueueUploads, enqueueDownloads, startDownload } = useTransfer();

  const [items, setItems] = useState<DriveItem[]>([]);
  const [total, setTotal] = useState(0);
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbSegment[]>([
    { id: "root", name: "AirShare" },
  ]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    try {
      const saved = window.localStorage?.getItem("airshare_view_mode") as ViewMode | null;
      return saved || "grid";
    } catch {
      return "grid";
    }
  });
  const [sortField, setSortField] = useState<SortField>("name");
  const [sortOrder, setSortOrder] = useState<SortOrder>("asc");
  const [gridColumns, setGridColumns] = useState(4);

  const [searchQuery, setSearchQuery] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filters, setFilters] = useState<SearchFilters>(DEFAULT_FILTERS);
  const [detailsOpen, setDetailsOpen] = useState(false);

  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [isNewFolderOpen, setIsNewFolderOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<DriveItem | null>(null);
  const [moveTargets, setMoveTargets] = useState<DriveItem[]>([]);
  const [shareTarget, setShareTarget] = useState<DriveItem | null>(null);
  const [versionsTarget, setVersionsTarget] = useState<DriveItem | null>(null);
  const [externalDragOver, setExternalDragOver] = useState(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const marqueeStartRef = useRef<{ x: number; y: number; additive: boolean } | null>(null);
  const [marqueeRect, setMarqueeRect] = useState<MarqueeRect | null>(null);

  const {
    selectedIds,
    focusedId,
    handleItemClick,
    selectAll,
    clearSelection,
    applyMarqueeIds,
    moveFocus,
    ensureSelectedForContext,
  } = useSelection();

  const isSearchActive = useMemo(
    () =>
      Boolean(
        searchQuery.trim() ||
          filters.category ||
          filters.extension.trim() ||
          filters.owner.trim() ||
          filters.dateFrom ||
          filters.dateTo
      ),
    [filters, searchQuery]
  );

  const orderedIds = useMemo(() => items.map((i) => i.driveId), [items]);
  const selectedItems = useMemo(
    () => items.filter((i) => selectedIds.has(i.driveId)),
    [items, selectedIds]
  );
  const activeDetailItem = useMemo(() => {
    if (selectedItems.length === 1) return selectedItems[0]!;
    if (focusedId) return items.find((i) => i.driveId === focusedId) || null;
    return null;
  }, [focusedId, items, selectedItems]);

  const [storageUsedBytes, setStorageUsedBytes] = useState<number>(0);
  const lastSyncVersionRef = useRef<string>("");
  const liveSyncInFlightRef = useRef(false);

  const fetchItems = useCallback(
    async (offset = 0, append = false, silent = false) => {
      if (append) setLoadingMore(true);
      else if (!silent) setLoading(true);

      try {
        if (isSearchActive) {
          const res = await api.searchItems({
            q: searchQuery.trim() || undefined,
            folderId:
              filters.scopeCurrentFolder && mode === "drive"
                ? currentFolderId
                : undefined,
            category: filters.category || undefined,
            extension: filters.extension.trim() || undefined,
            owner: filters.owner.trim() || undefined,
            dateFrom: filters.dateFrom ? Date.parse(filters.dateFrom) : undefined,
            dateTo: filters.dateTo
              ? Date.parse(filters.dateTo) + 86_399_999
              : undefined,
            sort: sortField,
            order: sortOrder,
            limit: 100,
            offset,
          });
          setItems((prev) => (append ? [...prev, ...res.items] : res.items));
          setTotal(res.total);
          if (res.totalStorageUsedBytes !== undefined) {
            setStorageUsedBytes(res.totalStorageUsedBytes);
          }
        } else if (mode === "starred") {
          const res = await api.listStarred({
            sort: sortField,
            order: sortOrder,
            limit: 100,
            offset,
          });
          setItems((prev) => (append ? [...prev, ...res.items] : res.items));
          setTotal(res.total);
          if (res.totalStorageUsedBytes !== undefined) {
            setStorageUsedBytes(res.totalStorageUsedBytes);
          }
        } else if (mode === "trash") {
          const res = await api.listTrash({
            sort: sortField,
            order: sortOrder,
            limit: 100,
            offset,
          });
          setItems((prev) => (append ? [...prev, ...res.items] : res.items));
          setTotal(res.total);
          if (res.totalStorageUsedBytes !== undefined) {
            setStorageUsedBytes(res.totalStorageUsedBytes);
          }
        } else {
          const res = await api.listFolderChildren(currentFolderId, {
            sort: sortField,
            order: sortOrder,
            limit: 100,
            offset,
          });
          setBreadcrumbs(res.breadcrumbs);
          setItems((prev) => (append ? [...prev, ...res.items] : res.items));
          setTotal(res.total);
          if (res.syncVersion) {
            lastSyncVersionRef.current = res.syncVersion;
          }
          if (res.totalStorageUsedBytes !== undefined) {
            setStorageUsedBytes(res.totalStorageUsedBytes);
          }
        }
      } catch (err) {
        if (!silent) {
          pushToast(
            err instanceof Error ? err.message : "Failed to load folder contents",
            "error"
          );
        }
      } finally {
        if (!silent) setLoading(false);
        setLoadingMore(false);
      }
    },
    [
      api,
      currentFolderId,
      filters,
      isSearchActive,
      mode,
      pushToast,
      searchQuery,
      sortField,
      sortOrder,
    ]
  );

  useEffect(() => {
    clearSelection();
  }, [clearSelection, currentFolderId, mode]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchItems(0, false);
    }, isSearchActive ? 220 : 0);
    return () => window.clearTimeout(timer);
  }, [fetchItems, isSearchActive]);

  // Real-time Google Drive sync:
  // - Checks Google Drive delta changes every 3s while tab is visible (0 KV/D1 writes when idle)
  // - Fires immediately when returning to the AirShare tab (window focus / visibilitychange)
  // - Silently reconciles items in-place with zero loading flash and notifies sibling tabs
  useEffect(() => {
    if (typeof api.checkLiveSync !== "function") return;
    let cancelled = false;
    let channel: BroadcastChannel | null = null;

    if (typeof BroadcastChannel !== "undefined") {
      try {
        channel = new BroadcastChannel("airshare_live_sync");
        channel.onmessage = (event) => {
          const nextVer = typeof event.data?.version === "string" ? event.data.version : "";
          if (nextVer && nextVer !== lastSyncVersionRef.current) {
            lastSyncVersionRef.current = nextVer;
            void fetchItems(0, false, true);
          }
        };
      } catch {
        channel = null;
      }
    }

    const pollDriveChanges = async (force = false) => {
      if (cancelled || liveSyncInFlightRef.current) return;
      if (!force && typeof document !== "undefined" && document.visibilityState === "hidden") {
        return;
      }
      liveSyncInFlightRef.current = true;
      try {
        const res = await api.checkLiveSync(lastSyncVersionRef.current || undefined, force);
        if (cancelled) return;
        if (res.version) {
          lastSyncVersionRef.current = res.version;
        }
        if (res.changed) {
          await fetchItems(0, false, true);
          channel?.postMessage({ version: res.version });
        }
      } catch {
        // Silent retry on next live tick
      } finally {
        liveSyncInFlightRef.current = false;
      }
    };

    const intervalId = window.setInterval(() => {
      void pollDriveChanges(false);
    }, 3000);

    const onFocus = () => {
      void pollDriveChanges(true);
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void pollDriveChanges(true);
      }
    };

    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onFocus);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      channel?.close();
    };
  }, [api, fetchItems]);

  const handleRefreshSync = useCallback(async () => {
    setSyncing(true);
    try {
      const res = await api.syncNow();
      if (res.version) lastSyncVersionRef.current = res.version;
      await fetchItems(0, false);
      pushToast("Synchronized with Google Drive", "info");
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Sync failed", "error");
    } finally {
      setSyncing(false);
    }
  }, [api, fetchItems, pushToast]);

  const pullToRefresh = usePullToRefresh(handleRefreshSync);

  const handleOpenItem = useCallback(
    (item: DriveItem) => {
      if (item.isTrashed) return;
      if (item.isFolder) {
        navigate(`/drive/${encodeURIComponent(item.driveId)}`);
      } else {
        onOpenPreview(item);
      }
    },
    [navigate, onOpenPreview]
  );

  const handleDownload = useCallback(
    async (item: DriveItem) => {
      if (item.isFolder) return;
      await startDownload({
        driveId: item.driveId,
        name: item.name,
        sizeBytes: item.sizeBytes,
      });
    },
    [startDownload]
  );

  const handleDownloadSelection = useCallback(
    async (fallbackItem?: DriveItem) => {
      const files = selectedItems.filter((i) => !i.isFolder);
      if (files.length > 0) {
        await enqueueDownloads(
          files.map((f) => ({
            driveId: f.driveId,
            name: f.name,
            sizeBytes: f.sizeBytes,
          }))
        );
        return;
      }
      if (fallbackItem && !fallbackItem.isFolder) {
        await handleDownload(fallbackItem);
      }
    },
    [enqueueDownloads, handleDownload, selectedItems]
  );

  const resolveBatchTargets = useCallback(
    (fallbackItem?: DriveItem): DriveItem[] => {
      if (
        selectedItems.length > 0 &&
        (!fallbackItem || selectedIds.has(fallbackItem.driveId))
      ) {
        return selectedItems;
      }
      return fallbackItem ? [fallbackItem] : [];
    },
    [selectedIds, selectedItems]
  );

  const handleSoftDeleteSelection = useCallback(async () => {
    if (selectedItems.length === 0 || mode === "trash") return;
    const targets = dedupeBatchDescendants(selectedItems);
    if (targets.length > 3) {
      pushToast(`Moving ${targets.length} items to Trash…`, "info");
    }
    let deletedCount = 0;
    await runWithConcurrency(targets, 4, async (item) => {
      if (!canUserMutateItem(item, user?.email, user?.role)) {
        pushToast(
          `Cannot delete "${item.name}": read-only for regular users`,
          "error"
        );
        return;
      }
      try {
        await api.softDeleteItem(item.driveId);
        deletedCount++;
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          deletedCount++;
          return;
        }
        pushToast(err instanceof Error ? err.message : `Failed to delete ${item.name}`, "error");
      }
    });
    if (deletedCount > 0) {
      pushToast(`Moved ${deletedCount} item(s) to Trash`, "info");
      clearSelection();
      void fetchItems(0, false);
    }
  }, [api, clearSelection, fetchItems, mode, pushToast, selectedItems, user?.email, user?.role]);

  const handleRestoreSelection = useCallback(
    async (fallbackItem?: DriveItem) => {
      const rawTargets = resolveBatchTargets(fallbackItem);
      if (rawTargets.length === 0) return;
      const targets = dedupeBatchDescendants(rawTargets);
      if (targets.length > 3) {
        pushToast(`Restoring ${rawTargets.length} items…`, "info");
      }
      let restoredCount = 0;
      await runWithConcurrency(targets, 4, async (item) => {
        try {
          await api.restoreTrashItem(item.driveId);
          restoredCount++;
        } catch (err) {
          if (err instanceof ApiError && err.status === 404) {
            restoredCount++;
            return;
          }
          pushToast(
            err instanceof Error ? err.message : `Failed to restore "${item.name}"`,
            "error"
          );
        }
      });
      if (restoredCount > 0) {
        pushToast(
          restoredCount === 1 && targets.length === 1
            ? `Restored "${targets[0]!.name}"`
            : `Restored ${rawTargets.length} item(s)`,
          "success"
        );
        clearSelection();
        void fetchItems(0, false);
      }
    },
    [api, clearSelection, fetchItems, pushToast, resolveBatchTargets]
  );

  const handlePermanentDeleteSelection = useCallback(
    async (fallbackItem?: DriveItem) => {
      if (user?.role !== "admin" && user?.role !== "super_admin") {
        pushToast("Only Admins and Super Admin can permanently delete items", "error");
        return;
      }
      const rawTargets = resolveBatchTargets(fallbackItem);
      if (rawTargets.length === 0) return;
      const targets = dedupeBatchDescendants(rawTargets);
      if (targets.length > 3) {
        pushToast(`Permanently deleting ${rawTargets.length} items…`, "info");
      }
      let deletedCount = 0;
      await runWithConcurrency(targets, 4, async (item) => {
        try {
          await api.permanentDeleteItem(item.driveId);
          deletedCount++;
        } catch (err) {
          if (err instanceof ApiError && err.status === 404) {
            deletedCount++;
            return;
          }
          pushToast(
            err instanceof Error
              ? err.message
              : `Failed to permanently delete "${item.name}"`,
            "error"
          );
        }
      });
      if (deletedCount > 0) {
        pushToast(
          deletedCount === 1 && targets.length === 1
            ? `Permanently deleted "${targets[0]!.name}"`
            : `Permanently deleted ${rawTargets.length} item(s)`,
          "info"
        );
        clearSelection();
        void fetchItems(0, false);
      }
    },
    [api, clearSelection, fetchItems, pushToast, resolveBatchTargets, user?.role]
  );

  const handleOpenMoveSelection = useCallback(() => {
    if (selectedItems.length === 0) return;
    const blocked = selectedItems.find(
      (i) => !canUserMutateItem(i, user?.email, user?.role)
    );
    if (blocked) {
      pushToast(`Cannot move "${blocked.name}": read-only`, "error");
      return;
    }
    setMoveTargets(selectedItems);
  }, [pushToast, selectedItems, user?.email, user?.role]);

  const handleCopy = useCallback(() => {
    if (selectedItems.length === 0 || mode === "trash") return;
    setClipboard({ mode: "copy", items: selectedItems });
    pushToast(`Copied ${selectedItems.length} item(s)`, "info");
  }, [mode, pushToast, selectedItems, setClipboard]);

  const handleCut = useCallback(() => {
    if (selectedItems.length === 0 || mode === "trash") return;
    const unauthorized = selectedItems.find(
      (i) => !canUserMutateItem(i, user?.email, user?.role)
    );
    if (unauthorized) {
      pushToast(`Cannot cut "${unauthorized.name}": read-only access`, "error");
      return;
    }
    setClipboard({ mode: "cut", items: selectedItems });
    pushToast(`Cut ${selectedItems.length} item(s)`, "info");
  }, [mode, pushToast, selectedItems, setClipboard, user?.email, user?.role]);

  const handlePaste = useCallback(async () => {
    if (!clipboard || clipboard.items.length === 0 || mode !== "drive") return;
    const destId = currentFolderId;
    let succeededCount = 0;
    for (const item of clipboard.items) {
      try {
        if (clipboard.mode === "copy") {
          await api.copyItem(item.driveId, destId);
        } else {
          await api.moveItem(item.driveId, destId);
        }
        succeededCount++;
      } catch (err) {
        pushToast(
          err instanceof Error ? err.message : `Failed to paste "${item.name}"`,
          "error"
        );
      }
    }
    if (succeededCount > 0) {
      pushToast(
        clipboard.mode === "copy"
          ? `Pasted ${succeededCount} copied item(s)`
          : `Moved ${succeededCount} item(s)`,
        "success"
      );
      if (clipboard.mode === "cut" && succeededCount === clipboard.items.length) {
        setClipboard(null);
      }
      void fetchItems(0, false);
    }
  }, [api, clipboard, currentFolderId, fetchItems, mode, pushToast, setClipboard]);

  const handleDropMove = useCallback(
    async (itemIds: string[], targetFolderId: string) => {
      let movedCount = 0;
      for (const id of itemIds) {
        try {
          await api.moveItem(id, targetFolderId);
          movedCount++;
        } catch (err) {
          pushToast(err instanceof Error ? err.message : "Move failed", "error");
        }
      }
      if (movedCount > 0) {
        pushToast(`Moved ${movedCount} item(s)`, "success");
        clearSelection();
        void fetchItems(0, false);
      }
    },
    [api, clearSelection, fetchItems, pushToast]
  );

  const handleToggleStar = useCallback(
    async (item: DriveItem) => {
      try {
        const nextStarred = !item.starred;
        await api.setStarred(item.driveId, nextStarred);
        setItems((prev) =>
          mode === "starred" && !nextStarred
            ? prev.filter((x) => x.driveId !== item.driveId)
            : prev.map((x) =>
                x.driveId === item.driveId ? { ...x, starred: nextStarred } : x
              )
        );
      } catch (err) {
        pushToast(err instanceof Error ? err.message : "Failed to update star", "error");
      }
    },
    [api, mode, pushToast]
  );

  const handleToggleStarSelection = useCallback(
    async (clickedItem: DriveItem) => {
      const targets = resolveBatchTargets(clickedItem);
      if (targets.length <= 1) {
        await handleToggleStar(clickedItem);
        return;
      }
      const nextStarred = !targets.every((t) => t.starred);
      const updatedIds = new Set<string>();
      await runWithConcurrency(targets, 4, async (target) => {
        if (target.starred === nextStarred) {
          updatedIds.add(target.driveId);
          return;
        }
        try {
          await api.setStarred(target.driveId, nextStarred);
          updatedIds.add(target.driveId);
        } catch (err) {
          pushToast(
            err instanceof Error ? err.message : `Failed to update star on "${target.name}"`,
            "error"
          );
        }
      });
      if (updatedIds.size > 0) {
        setItems((prev) =>
          mode === "starred" && !nextStarred
            ? prev.filter((x) => !updatedIds.has(x.driveId))
            : prev.map((x) =>
                updatedIds.has(x.driveId) ? { ...x, starred: nextStarred } : x
              )
        );
        if (mode === "starred" && !nextStarred) {
          clearSelection();
        }
        pushToast(
          nextStarred
            ? `Added ${updatedIds.size} item(s) to Starred`
            : `Removed ${updatedIds.size} item(s) from Starred`,
          "info"
        );
      }
    },
    [api, clearSelection, handleToggleStar, mode, pushToast, resolveBatchTargets]
  );

  const handleCopyLink = useCallback(
    async (item: DriveItem) => {
      try {
        let link = item.publicShareLink;
        if (!link) {
          const share = await api.createPublicShare(item.driveId);
          link = share.driveLink;
          void fetchItems(0, false);
        }
        await navigator.clipboard?.writeText(link);
        pushToast("Public Google Drive link copied", "success");
      } catch (err) {
        pushToast(err instanceof Error ? err.message : "Failed to copy link", "error");
      }
    },
    [api, fetchItems, pushToast]
  );

  const modalOpen = Boolean(
    isNewFolderOpen || renameTarget || moveTargets.length > 0 || shareTarget || versionsTarget
  );

  useKeyboardShortcuts({
    enabled: !modalOpen,
    onCopy: handleCopy,
    onCut: handleCut,
    onPaste: () => void handlePaste(),
    onSelectAll: () => selectAll(orderedIds),
    onDelete: () => void handleSoftDeleteSelection(),
    onRename: () => {
      if (selectedItems.length === 1 && mode !== "trash") {
        const target = selectedItems[0]!;
        if (canUserMutateItem(target, user?.email, user?.role)) {
          setRenameTarget(target);
        } else {
          pushToast("Regular users can only rename their own uploads", "error");
        }
      }
    },
    onOpen: () => {
      const target =
        selectedItems[0] ||
        (focusedId ? items.find((i) => i.driveId === focusedId) : undefined);
      if (target) handleOpenItem(target);
    },
    onGoUp: () => {
      if (mode === "drive" && breadcrumbs.length > 1) {
        const parentSeg = breadcrumbs[breadcrumbs.length - 2]!;
        navigate(`/drive/${encodeURIComponent(parentSeg.id)}`);
      }
    },
    onNavigate: (dir) =>
      moveFocus(dir, orderedIds, viewMode === "grid" || viewMode === "large" ? gridColumns : 1),
    onEscape: () => {
      setContextMenu(null);
      clearSelection();
    },
  });

  const handleUploadFileList = useCallback(
    (fileList: FileList) => {
      const entries = Array.from(fileList).map((file) => ({
        file,
        relativePath:
          (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
      }));
      enqueueUploads(entries, mode === "drive" ? currentFolderId : "root", () => {
        void fetchItems(0, false);
      });
    },
    [currentFolderId, enqueueUploads, fetchItems, mode]
  );

  // Rubber-band marquee box selection
  const startMarquee = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("[data-item-id]")) return;
    if (!e.ctrlKey && !e.metaKey && !e.shiftKey) clearSelection();

    const startX = e.clientX;
    const startY = e.clientY;
    marqueeStartRef.current = {
      x: startX,
      y: startY,
      additive: e.ctrlKey || e.metaKey,
    };

    const onMove = (ev: MouseEvent) => {
      if (!marqueeStartRef.current) return;
      const left = Math.min(startX, ev.clientX);
      const top = Math.min(startY, ev.clientY);
      const width = Math.abs(ev.clientX - startX);
      const height = Math.abs(ev.clientY - startY);
      setMarqueeRect({ left, top, width, height });

      if (width > 6 || height > 6) {
        const hitIds: string[] = [];
        const nodes = scrollRef.current?.querySelectorAll("[data-item-id]") || [];
        nodes.forEach((node) => {
          const r = node.getBoundingClientRect();
          const overlaps =
            r.left < left + width &&
            r.right > left &&
            r.top < top + height &&
            r.bottom > top;
          if (overlaps) {
            const id = node.getAttribute("data-item-id");
            if (id) hitIds.push(id);
          }
        });
        applyMarqueeIds(hitIds, marqueeStartRef.current.additive);
      }
    };

    const onUp = () => {
      marqueeStartRef.current = null;
      setMarqueeRect(null);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  return (
    <AppShell
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
      filtersOpen={filtersOpen}
      onToggleFilters={() => setFiltersOpen((o) => !o)}
      viewMode={viewMode}
      onViewModeChange={(next) => {
        setViewMode(next);
        try {
          window.localStorage?.setItem("airshare_view_mode", next);
        } catch {
          // ignore storage restrictions
        }
      }}
      sortField={sortField}
      sortOrder={sortOrder}
      onSortChange={(f, o) => {
        setSortField(f);
        setSortOrder(o);
      }}
      detailsOpen={detailsOpen}
      onToggleDetails={() => setDetailsOpen((o) => !o)}
      onRefreshSync={() => void handleRefreshSync()}
      syncing={syncing}
      onNewFolder={() => setIsNewFolderOpen(true)}
      onUploadFiles={handleUploadFileList}
      onUploadFolder={handleUploadFileList}
      onOpenAdminPanel={onOpenAdminPanel}
      storageUsedBytes={storageUsedBytes}
      filterBar={
        <SearchFilterBar
          open={filtersOpen}
          filters={filters}
          onChange={setFilters}
          onReset={() => setFilters(DEFAULT_FILTERS)}
        />
      }
      detailsDrawer={
        <DetailsDrawer
          item={activeDetailItem}
          onClose={() => setDetailsOpen(false)}
          onOpenVersions={(item) => setVersionsTarget(item)}
          onOpenShare={(item) => setShareTarget(item)}
        />
      }
    >
      {/* Sub-header: Breadcrumbs or Section Title + Selection Actions */}
      <div
        style={{
          padding: "10px 16px",
          borderBottom: "1px solid var(--as-border)",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          flexWrap: "wrap",
          flexShrink: 0,
        }}
      >
        {isSearchActive ? (
          <h2 style={{ margin: 0, fontSize: 17, fontWeight: 500 }}>
            Search results ({total})
          </h2>
        ) : mode === "starred" ? (
          <h2 style={{ margin: 0, fontSize: 17, fontWeight: 500 }}>Starred</h2>
        ) : mode === "trash" ? (
          <div>
            <h2 style={{ margin: 0, fontSize: 17, fontWeight: 500 }}>Trash</h2>
            <p style={{ margin: "2px 0 0", fontSize: 12, color: "var(--as-text-muted)" }}>
              Items in Trash are permanently deleted automatically after 30 days
            </p>
          </div>
        ) : (
          <Breadcrumbs
            segments={breadcrumbs}
            onNavigateFolder={(id) => navigate(`/drive/${encodeURIComponent(id)}`)}
            onDropMove={(ids, targetId) => void handleDropMove(ids, targetId)}
          />
        )}

        {selectedItems.length > 0 && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              padding: "4px 10px",
              borderRadius: "var(--as-radius-pill)",
              background: "var(--as-primary-soft)",
              color: "var(--as-primary-soft-ink)",
              fontSize: 12,
              fontWeight: 500,
            }}
          >
            <span className="tabular-nums">{selectedItems.length} selected</span>
            {mode === "trash" ? (
              <>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ width: 28, height: 28 }}
                  title="Restore"
                  onClick={() => void handleRestoreSelection()}
                >
                  <RotateCcw size={15} />
                </button>
                {(user?.role === "admin" || user?.role === "super_admin") && (
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ width: 28, height: 28, color: "var(--as-danger)" }}
                    title="Delete forever"
                    onClick={() => void handlePermanentDeleteSelection()}
                  >
                    <Trash2 size={15} />
                  </button>
                )}
              </>
            ) : (
              <>
                {selectedItems.some((i) => !i.isFolder) && (
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ width: 28, height: 28 }}
                    title={
                      selectedItems.filter((i) => !i.isFolder).length > 1
                        ? `Download ${selectedItems.filter((i) => !i.isFolder).length} files`
                        : "Download"
                    }
                    onClick={() => void handleDownloadSelection()}
                  >
                    <Download size={15} />
                  </button>
                )}
                <button
                  type="button"
                  className="icon-btn"
                  style={{ width: 28, height: 28 }}
                  title="Copy (Ctrl+C)"
                  onClick={handleCopy}
                >
                  <Copy size={15} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ width: 28, height: 28 }}
                  title="Move"
                  onClick={handleOpenMoveSelection}
                >
                  <FolderInput size={15} />
                </button>
                {selectedItems.length === 1 &&
                  (canUserMutateItem(selectedItems[0]!, user?.email, user?.role) ||
                    Boolean(selectedItems[0]!.publicShareLink)) && (
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ width: 28, height: 28 }}
                      title="Share"
                      onClick={() => setShareTarget(selectedItems[0]!)}
                    >
                      <Share2 size={15} />
                    </button>
                  )}
                <button
                  type="button"
                  className="icon-btn"
                  style={{ width: 28, height: 28, color: "var(--as-danger)" }}
                  title="Delete (Del)"
                  onClick={() => void handleSoftDeleteSelection()}
                >
                  <Trash2 size={15} />
                </button>
              </>
            )}
            <button
              type="button"
              className="icon-btn"
              style={{ width: 26, height: 26 }}
              title="Clear selection (Esc)"
              onClick={clearSelection}
            >
              <X size={14} />
            </button>
          </div>
        )}
      </div>

      {/* Main Virtualized Scroll Workspace + OS Drag-Drop */}
      <div
        ref={scrollRef}
        onMouseDown={startMarquee}
        onContextMenu={(e) => {
          if ((e.target as HTMLElement).closest("[data-item-id]")) return;
          e.preventDefault();
          setContextMenu({
            x: e.clientX,
            y: e.clientY,
            item: null,
            selectedCount: selectedIds.size,
          });
        }}
        onScroll={(e) => {
          const el = e.currentTarget;
          if (
            !loadingMore &&
            !loading &&
            items.length < total &&
            el.scrollTop + el.clientHeight >= el.scrollHeight - 240
          ) {
            void fetchItems(items.length, true);
          }
        }}
        onTouchStart={(e) =>
          pullToRefresh.onTouchStart(e, scrollRef.current?.scrollTop ?? 0)
        }
        onTouchMove={(e) =>
          pullToRefresh.onTouchMove(e, scrollRef.current?.scrollTop ?? 0)
        }
        onTouchEnd={() => void pullToRefresh.onTouchEnd()}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("Files") && mode !== "trash") {
            e.preventDefault();
            setExternalDragOver(true);
          }
        }}
        onDragLeave={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node)) return;
          setExternalDragOver(false);
        }}
        onDrop={async (e) => {
          setExternalDragOver(false);
          if (!e.dataTransfer.files?.length && !e.dataTransfer.items?.length) return;
          if (e.dataTransfer.types.includes("application/x-airshare-items")) return;
          e.preventDefault();
          if (mode === "trash") return;
          const entries = await extractDroppedEntries(e.dataTransfer);
          enqueueUploads(entries, mode === "drive" ? currentFolderId : "root", () => {
            void fetchItems(0, false);
          });
        }}
        style={{
          flex: 1,
          overflowY: "auto",
          position: "relative",
          paddingTop: 12,
          paddingBottom: 24,
        }}
      >
        {(pullToRefresh.pullDistance > 8 || pullToRefresh.refreshing) && (
          <div
            style={{
              textAlign: "center",
              fontSize: 12,
              color: "var(--as-primary)",
              paddingBottom: 8,
            }}
          >
            {pullToRefresh.refreshing ? "Refreshing…" : "Release to sync with Google Drive"}
          </div>
        )}

        {externalDragOver && (
          <div
            style={{
              position: "fixed",
              inset: 16,
              zIndex: 75,
              border: "2px dashed var(--as-primary)",
              borderRadius: "var(--as-radius-lg)",
              background: "rgba(0, 90, 126, 0.12)",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 10,
              pointerEvents: "none",
            }}
          >
            <Upload size={36} strokeWidth={1.6} style={{ color: "var(--as-primary)" }} />
            <div style={{ fontSize: 16, fontWeight: 500 }}>
              Drop files or folders to upload into AirShare
            </div>
          </div>
        )}

        {loading ? (
          <div style={{ padding: 32, color: "var(--as-text-muted)", fontSize: 14 }}>
            Loading items from Google Drive…
          </div>
        ) : items.length === 0 ? (
          <div
            style={{
              padding: "64px 24px",
              textAlign: "center",
              color: "var(--as-text-muted)",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 10,
            }}
          >
            <FolderPlus size={36} strokeWidth={1.4} />
            <div style={{ fontSize: 15, fontWeight: 500, color: "var(--as-text-primary)" }}>
              {isSearchActive
                ? "No matching files found"
                : mode === "trash"
                  ? "Trash is empty"
                  : mode === "starred"
                    ? "No starred items yet"
                    : "This folder is empty"}
            </div>
            <div style={{ fontSize: 13 }}>
              {mode === "drive" && !isSearchActive
                ? "Drag files or folders here, or use New to upload"
                : ""}
            </div>
          </div>
        ) : viewMode === "grid" || viewMode === "large" ? (
          <ItemGrid
            items={items}
            large={viewMode === "large"}
            selectedIds={selectedIds}
            focusedId={focusedId}
            scrollElementRef={scrollRef}
            onItemClick={(id, e) => handleItemClick(id, e, orderedIds)}
            onItemDoubleClick={handleOpenItem}
            onItemContextMenu={(item, e) => {
              ensureSelectedForContext(item.driveId);
              setContextMenu({
                x: e.clientX,
                y: e.clientY,
                item,
                selectedCount: selectedIds.has(item.driveId) ? selectedIds.size : 1,
              });
            }}
            onToggleStar={(item) => void handleToggleStar(item)}
            onDropMove={(ids, targetId) => void handleDropMove(ids, targetId)}
            onColumnsChange={setGridColumns}
          />
        ) : (
          <ItemList
            items={items}
            compact={viewMode === "compact"}
            selectedIds={selectedIds}
            focusedId={focusedId}
            scrollElementRef={scrollRef}
            onItemClick={(id, e) => handleItemClick(id, e, orderedIds)}
            onItemDoubleClick={handleOpenItem}
            onItemContextMenu={(item, e) => {
              ensureSelectedForContext(item.driveId);
              setContextMenu({
                x: e.clientX,
                y: e.clientY,
                item,
                selectedCount: selectedIds.has(item.driveId) ? selectedIds.size : 1,
              });
            }}
            onToggleStar={(item) => void handleToggleStar(item)}
            onDropMove={(ids, targetId) => void handleDropMove(ids, targetId)}
          />
        )}

        {loadingMore && (
          <div style={{ padding: 16, textAlign: "center", fontSize: 12, color: "var(--as-text-muted)" }}>
            Loading more…
          </div>
        )}
      </div>

      <SelectionBox rect={marqueeRect} />
      <TransferTray />
      <ConflictModal />

      <ContextMenu
        menu={contextMenu}
        selectedItems={selectedItems}
        isTrashView={mode === "trash"}
        hasClipboard={Boolean(clipboard && clipboard.items.length > 0)}
        userEmail={user?.email}
        userRole={user?.role}
        onClose={() => setContextMenu(null)}
        onOpen={handleOpenItem}
        onPreview={onOpenPreview}
        onDownload={(item) => void handleDownloadSelection(item)}
        onRename={(item) => setRenameTarget(item)}
        onMove={handleOpenMoveSelection}
        onCopy={handleCopy}
        onCut={handleCut}
        onPaste={() => void handlePaste()}
        onDelete={() => void handleSoftDeleteSelection()}
        onRestore={(item) => void handleRestoreSelection(item)}
        onPermanentDelete={(item) => void handlePermanentDeleteSelection(item)}
        onDetails={() => setDetailsOpen(true)}
        onShare={(item) => setShareTarget(item)}
        onCopyLink={(item) => void handleCopyLink(item)}
        onVersionHistory={(item) => setVersionsTarget(item)}
        onToggleStar={(item) => void handleToggleStarSelection(item)}
      />

      <NewFolderModal
        open={isNewFolderOpen}
        onClose={() => setIsNewFolderOpen(false)}
        onCreate={async (name) => {
          try {
            await api.createFolder(name, mode === "drive" ? currentFolderId : "root");
            pushToast(`Created folder "${name}"`, "success");
            void fetchItems(0, false);
          } catch (err) {
            pushToast(err instanceof Error ? err.message : "Failed to create folder", "error");
          }
        }}
      />

      <RenameModal
        item={renameTarget}
        onClose={() => setRenameTarget(null)}
        onRename={async (driveId, newName) => {
          try {
            await api.renameItem(driveId, newName);
            pushToast(`Renamed to "${newName}"`, "success");
            void fetchItems(0, false);
          } catch (err) {
            pushToast(err instanceof Error ? err.message : "Rename failed", "error");
          }
        }}
      />

      <MoveModal
        items={moveTargets}
        open={moveTargets.length > 0}
        onClose={() => setMoveTargets([])}
        onMove={async (targetFolderId) => {
          await handleDropMove(
            moveTargets.map((i) => i.driveId),
            targetFolderId
          );
        }}
      />

      <ShareModal
        item={shareTarget}
        onClose={() => setShareTarget(null)}
        onUpdated={() => void fetchItems(0, false)}
      />

      <VersionHistoryModal
        item={versionsTarget}
        onClose={() => setVersionsTarget(null)}
        onRestored={() => void fetchItems(0, false)}
      />
    </AppShell>
  );
}
