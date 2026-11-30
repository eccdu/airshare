import {
  ArrowDownUp,
  HardDrive,
  Info,
  LayoutGrid,
  LayoutList,
  LogOut,
  Menu,
  Monitor,
  Moon,
  RefreshCw,
  Rows3,
  Search,
  Shield,
  SlidersHorizontal,
  SquareStack,
  Sun,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "../../context/AuthContext";
import { useTheme } from "../../context/ThemeContext";
import type { SortField, SortOrder, ThemePreference, ViewMode } from "../../types/api";

interface TopBarProps {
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
  onOpenMobileNav: () => void;
  desktopSidebarOpen?: boolean;
  onToggleDesktopSidebar?: () => void;
  onOpenAdminPanel: () => void;
}

const SORT_LABELS: Record<SortField, string> = {
  name: "Name",
  modified: "Modified",
  created: "Created",
  size: "File Size",
  type: "File Type",
};

export function TopBar({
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
  syncing = false,
  onOpenMobileNav,
  desktopSidebarOpen = true,
  onToggleDesktopSidebar,
  onOpenAdminPanel,
}: TopBarProps) {
  const { user, logout } = useAuth();
  const { preference, setPreference } = useTheme();
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const sortMenuRef = useRef<HTMLDivElement>(null);
  const profileMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!sortMenuOpen && !profileMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (sortMenuOpen && sortMenuRef.current && !sortMenuRef.current.contains(target)) {
        setSortMenuOpen(false);
      }
      if (
        profileMenuOpen &&
        profileMenuRef.current &&
        !profileMenuRef.current.contains(target)
      ) {
        setProfileMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSortMenuOpen(false);
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [profileMenuOpen, sortMenuOpen]);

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

  return (
    <header className="as-topbar">
      {/* Left Cluster: 3-line side pane button + Mobile Brand Lockup */}
      <div className="as-topbar-left">
        {/* Mobile 3-line drawer trigger */}
        <button
          type="button"
          onClick={onOpenMobileNav}
          className="icon-btn mobile-only-btn"
          aria-label="Open navigation menu"
          title="Open menu"
        >
          <Menu size={18} strokeWidth={1.5} />
        </button>

        {/* Desktop 3-line side pane toggle */}
        {onToggleDesktopSidebar && (
          <button
            type="button"
            onClick={onToggleDesktopSidebar}
            className="icon-btn desktop-only-control"
            aria-label={desktopSidebarOpen ? "Collapse side pane" : "Open side pane"}
            aria-expanded={desktopSidebarOpen}
            title={desktopSidebarOpen ? "Collapse side pane" : "Open side pane"}
          >
            <Menu size={18} strokeWidth={1.5} />
          </button>
        )}

        {/* Mobile Brand Lockup (visible when desktop sidebar is hidden) */}
        <div
          className="mobile-only-flex"
          style={{ alignItems: "center", gap: 8, minWidth: 0 }}
        >
          <img
            src={`${import.meta.env.BASE_URL}logo.jpg`}
            alt="AirShare"
            style={{
              width: 24,
              height: 24,
              borderRadius: 6,
              objectFit: "cover",
              border: "1px solid var(--as-border)",
              flexShrink: 0,
            }}
          />
          <span
            style={{
              fontSize: 16,
              fontWeight: 500,
              letterSpacing: "-0.01em",
              color: "var(--as-text-primary)",
              whiteSpace: "nowrap",
            }}
          >
            AirShare
          </span>
        </div>
      </div>

      {/* Search Pill (Row 1 on Desktop, full-width Row 2 on Mobile) */}
      <div className="as-topbar-search">
        <Search
          size={16}
          strokeWidth={1.5}
          style={{
            position: "absolute",
            left: 12,
            color: "var(--as-text-muted)",
            pointerEvents: "none",
          }}
        />
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search in AirShare"
          aria-label="Search in AirShare"
          style={{
            width: "100%",
            height: 38,
            padding: "0 70px 0 38px",
            borderRadius: 19,
            border: "1px solid var(--as-border)",
            background: "var(--as-bg-rail)",
            fontSize: 14,
            color: "var(--as-text-primary)",
          }}
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => onSearchChange("")}
            aria-label="Clear search"
            className="icon-btn"
            style={{ position: "absolute", right: 36, width: 28, height: 28 }}
          >
            <X size={15} strokeWidth={1.5} />
          </button>
        )}
        <button
          type="button"
          onClick={onToggleFilters}
          aria-label="Search filters"
          title="Advanced search filters"
          className={`icon-btn ${filtersOpen ? "active" : ""}`}
          style={{ position: "absolute", right: 4, width: 30, height: 30 }}
        >
          <SlidersHorizontal size={16} strokeWidth={1.5} />
        </button>
      </div>

      {/* Right Utility Cluster */}
      <div className="as-topbar-actions">
        {/* Desktop View Mode Switcher */}
        <div
          role="group"
          aria-label="View mode"
          className="desktop-flex"
          style={{
            alignItems: "center",
            border: "1px solid var(--as-border)",
            borderRadius: "var(--as-radius-md)",
            padding: 2,
            gap: 2,
          }}
        >
          {(
            [
              { id: "grid", label: "Grid view", icon: LayoutGrid },
              { id: "list", label: "List view", icon: LayoutList },
              { id: "compact", label: "Compact view", icon: Rows3 },
              { id: "large", label: "Large thumbnail view", icon: SquareStack },
            ] as const
          ).map((mode) => {
            const Icon = mode.icon;
            return (
              <button
                key={mode.id}
                type="button"
                onClick={() => onViewModeChange(mode.id)}
                title={mode.label}
                aria-label={mode.label}
                className={`icon-btn ${viewMode === mode.id ? "active" : ""}`}
                style={{ width: 30, height: 30, borderRadius: 6 }}
              >
                <Icon size={16} strokeWidth={1.5} />
              </button>
            );
          })}
        </div>

        {/* Sort Menu */}
        <div ref={sortMenuRef} style={{ position: "relative" }}>
          <button
            type="button"
            onClick={() => {
              setProfileMenuOpen(false);
              setSortMenuOpen((o) => !o);
            }}
            className="btn btn-secondary as-topbar-sort-btn"
            style={{ height: 34, padding: "0 10px", fontSize: 12 }}
            title={`Sort by ${SORT_LABELS[sortField]} (${sortOrder === "asc" ? "Asc" : "Desc"})`}
            aria-label="Sort items"
            aria-expanded={sortMenuOpen}
          >
            <ArrowDownUp size={16} strokeWidth={1.5} />
            <span className="hide-lg">
              {SORT_LABELS[sortField]} ({sortOrder === "asc" ? "Asc" : "Desc"})
            </span>
          </button>

          {sortMenuOpen && (
            <div
              role="menu"
              style={{
                position: "absolute",
                right: 0,
                top: 40,
                width: 196,
                background: "var(--as-bg-surface)",
                border: "1px solid var(--as-border)",
                borderRadius: "var(--as-radius-md)",
                boxShadow: "var(--as-shadow-md)",
                padding: 6,
                zIndex: 45,
              }}
            >
              {(Object.keys(SORT_LABELS) as SortField[]).map((field) => (
                <button
                  key={field}
                  type="button"
                  onClick={() => {
                    const nextOrder =
                      field === sortField
                        ? sortOrder === "asc"
                          ? "desc"
                          : "asc"
                        : field === "modified" || field === "created" || field === "size"
                          ? "desc"
                          : "asc";
                    onSortChange(field, nextOrder);
                    setSortMenuOpen(false);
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
                    justifyContent: "space-between",
                    fontSize: 13,
                    fontWeight: sortField === field ? 500 : 400,
                    color:
                      sortField === field ? "var(--as-primary)" : "var(--as-text-primary)",
                  }}
                >
                  <span>{SORT_LABELS[field]}</span>
                  {sortField === field && (
                    <span style={{ fontSize: 11 }}>{sortOrder.toUpperCase()}</span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Sync Drive Button */}
        <button
          type="button"
          onClick={onRefreshSync}
          title="Synchronize with Google Drive"
          aria-label="Synchronize with Google Drive"
          className="icon-btn"
        >
          <RefreshCw
            size={17}
            strokeWidth={1.5}
            style={{
              transform: syncing ? "rotate(180deg)" : undefined,
              transition: "transform 300ms var(--as-ease)",
            }}
          />
        </button>

        {/* Desktop Theme Switcher (on mobile lives neatly inside 3-line drawer & profile popover) */}
        <button
          type="button"
          onClick={cycleTheme}
          title={`Theme: ${themeLabel}`}
          aria-label={`Theme: ${themeLabel}`}
          className="icon-btn desktop-only-control"
        >
          <ThemeIcon size={17} strokeWidth={1.5} />
        </button>

        {/* Details Drawer Toggle */}
        <button
          type="button"
          onClick={onToggleDetails}
          title="File details"
          aria-label="Toggle details panel"
          className={`icon-btn ${detailsOpen ? "active" : ""}`}
        >
          <Info size={17} strokeWidth={1.5} />
        </button>

        {/* Desktop-only Google Drive & Admin Panel Buttons (moved into 3-line side pane on mobile) */}
        <a
          href="https://drive.google.com/drive/u/2/folders/1cTgIVBWMxXsTSf2O_YndeaiL2LKu_E8v"
          target="_blank"
          rel="noopener noreferrer"
          className="btn btn-secondary desktop-only-control"
          title="Open AirShare folder in Google Drive"
          style={{ height: 34, padding: "0 12px", fontSize: 12, textDecoration: "none" }}
        >
          <HardDrive size={15} strokeWidth={1.6} />
          <span>Google Drive</span>
        </a>

        <button
          type="button"
          onClick={onOpenAdminPanel}
          className="btn btn-primary desktop-only-control"
          style={{ height: 34, padding: "0 12px", fontSize: 12 }}
        >
          <Shield size={15} strokeWidth={1.6} />
          <span>Admin Panel</span>
        </button>

        {/* Profile Icon & Desktop Sign Out */}
        {user && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            <div className="as-topbar-profile-divider" aria-hidden="true" />

            <div ref={profileMenuRef} style={{ position: "relative" }}>
              <button
                type="button"
                onClick={() => {
                  setSortMenuOpen(false);
                  setProfileMenuOpen((o) => !o);
                }}
                aria-label="Account profile"
                aria-expanded={profileMenuOpen}
                title={`${user.name} (${user.email})`}
                style={{
                  width: 34,
                  height: 34,
                  padding: 0,
                  borderRadius: "50%",
                  border: profileMenuOpen
                    ? "2px solid var(--as-primary)"
                    : "1px solid var(--as-border-strong)",
                  background: "var(--as-bg-surface)",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  overflow: "hidden",
                  transition: "border-color 140ms var(--as-ease)",
                }}
              >
                {user.avatarUrl ? (
                  <img
                    src={user.avatarUrl}
                    alt={user.name}
                    style={{
                      width: "100%",
                      height: "100%",
                      objectFit: "cover",
                    }}
                  />
                ) : (
                  <span
                    style={{
                      width: "100%",
                      height: "100%",
                      background: "var(--as-primary-soft)",
                      color: "var(--as-primary-soft-ink)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: 13,
                      fontWeight: 500,
                    }}
                  >
                    {user.name.slice(0, 1).toUpperCase()}
                  </span>
                )}
              </button>

              {profileMenuOpen && (
                <div
                  role="dialog"
                  aria-label="Account details"
                  style={{
                    position: "absolute",
                    right: 0,
                    top: 42,
                    width: 248,
                    background: "var(--as-bg-surface)",
                    border: "1px solid var(--as-border)",
                    borderRadius: "var(--as-radius-md)",
                    boxShadow: "var(--as-shadow-md)",
                    padding: 12,
                    zIndex: 50,
                    display: "flex",
                    flexDirection: "column",
                    gap: 10,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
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
                    </div>
                  </div>

                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      paddingTop: 8,
                      borderTop: "1px solid var(--as-border)",
                      fontSize: 12,
                      color: "var(--as-text-secondary)",
                    }}
                  >
                    <span>Role</span>
                    <span style={{ fontWeight: 500, color: "var(--as-text-primary)" }}>
                      {roleLabel}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={cycleTheme}
                    className="btn-ghost"
                    style={{
                      width: "100%",
                      height: 32,
                      border: "1px solid var(--as-border)",
                      borderRadius: 8,
                      padding: "0 10px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      fontSize: 12,
                      color: "var(--as-text-primary)",
                    }}
                  >
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                      <ThemeIcon size={14} strokeWidth={1.5} />
                      <span>Theme</span>
                    </span>
                    <span style={{ color: "var(--as-text-muted)" }}>{themeLabel}</span>
                  </button>
                </div>
              )}
            </div>

            {/* Desktop Sign Out button (on mobile moved into 3-line side pane) */}
            <button
              type="button"
              onClick={() => void logout()}
              title={`Sign out (${user.email})`}
              aria-label="Sign out"
              className="icon-btn desktop-only-control"
            >
              <LogOut size={16} strokeWidth={1.5} />
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
