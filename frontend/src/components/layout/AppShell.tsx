import React, { useState } from "react";
import { Footer } from "./Footer";
import { MobileDrawer } from "./MobileDrawer";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";
import type { SortField, SortOrder, ViewMode } from "../../types/api";

interface AppShellProps {
  searchQuery: string;
  onSearchChange: (q: string) => void;
  filtersOpen: boolean;
  onToggleFilters: () => void;
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  sortField: SortField;
  sortOrder: SortOrder;
  onSortChange: (field: SortField, order: SortOrder) => void;
  detailsOpen: boolean;
  onToggleDetails: () => void;
  onRefreshSync: () => void;
  syncing?: boolean;
  onNewFolder: () => void;
  onUploadFiles: (files: FileList) => void;
  onUploadFolder: (files: FileList) => void;
  onOpenAdminPanel: () => void;
  storageUsedBytes?: number;
  filterBar?: React.ReactNode;
  detailsDrawer?: React.ReactNode;
  children: React.ReactNode;
}

export function AppShell({
  searchQuery,
  onSearchChange,
  filtersOpen,
  onToggleFilters,
  viewMode,
  onViewModeChange,
  sortField,
  sortOrder,
  onSortChange,
  detailsOpen,
  onToggleDetails,
  onRefreshSync,
  syncing,
  onNewFolder,
  onUploadFiles,
  onUploadFolder,
  onOpenAdminPanel,
  storageUsedBytes,
  filterBar,
  detailsDrawer,
  children,
}: AppShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState(true);

  return (
    <div style={{ display: "flex", height: "100%", width: "100%", overflow: "hidden" }}>
      <div className={`desktop-sidebar-wrap${desktopSidebarOpen ? "" : " collapsed"}`}>
        <Sidebar
          onNewFolder={onNewFolder}
          onUploadFiles={onUploadFiles}
          onUploadFolder={onUploadFolder}
          storageUsedBytes={storageUsedBytes}
        />
      </div>

      <MobileDrawer
        open={mobileOpen}
        onClose={() => setMobileOpen(false)}
        onNewFolder={onNewFolder}
        onUploadFiles={onUploadFiles}
        onUploadFolder={onUploadFolder}
        storageUsedBytes={storageUsedBytes}
        viewMode={viewMode}
        onViewModeChange={onViewModeChange}
        onOpenAdminPanel={onOpenAdminPanel}
      />

      <div
        style={{
          flex: 1,
          minWidth: 0,
          display: "flex",
          flexDirection: "column",
          height: "100%",
          background: "var(--as-bg-surface)",
        }}
      >
        <TopBar
          searchQuery={searchQuery}
          onSearchChange={onSearchChange}
          filtersOpen={filtersOpen}
          onToggleFilters={onToggleFilters}
          viewMode={viewMode}
          onViewModeChange={onViewModeChange}
          sortField={sortField}
          sortOrder={sortOrder}
          onSortChange={onSortChange}
          detailsOpen={detailsOpen}
          onToggleDetails={onToggleDetails}
          onRefreshSync={onRefreshSync}
          syncing={syncing}
          onOpenMobileNav={() => setMobileOpen(true)}
          desktopSidebarOpen={desktopSidebarOpen}
          onToggleDesktopSidebar={() => setDesktopSidebarOpen((o) => !o)}
          onOpenAdminPanel={onOpenAdminPanel}
        />
        {filterBar}
        <div style={{ flex: 1, minHeight: 0, display: "flex", overflow: "hidden" }}>
          <main
            style={{
              flex: 1,
              minWidth: 0,
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
            }}
          >
            {children}
          </main>
          {detailsOpen && detailsDrawer}
        </div>
        <Footer />
      </div>
    </div>
  );
}
