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
import { useState } from "react";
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
  onOpenAdminPanel,
}: TopBarProps) {
  const { user, logout } = useAuth();
  const { preference, setPreference } = useTheme();
  const [sortMenuOpen, setSortMenuOpen] = useState(false);

  const cycleTheme = () => {
    const order: ThemePreference[] = ["system", "light", "dark"];
    const next = order[(order.indexOf(preference) + 1) % order.length]!;
    setPreference(next);
  };

  const ThemeIcon = preference === "light" ? Sun : preference === "dark" ? Moon : Monitor;

  return (
    <header
      style={{
        height: "var(--as-topbar-height)",
        background: "var(--as-bg-surface)",
        borderBottom: "1px solid var(--as-border)",
        display: "flex",
        alignItems: "center",
        gap: 10,
        padding: "0 16px",
        flexShrink: 0,
      }}
    >
      {/* Mobile Sidebar Trigger */}
      <button
        type="button"
        onClick={onOpenMobileNav}
        className="icon-btn mobile-only-btn"
        aria-label="Open navigation menu"
      >
        <Menu size={18} strokeWidth={1.5} />
      </button>

      {/* Search Box */}
      <div
        style={{
          flex: 1,
          maxWidth: 640,
          position: "relative",
          display: "flex",
          alignItems: "center",
        }}
      >
        <Search
          size={18}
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
            height: 40,
            padding: "0 72px 0 40px",
            borderRadius: 20,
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
            style={{ position: "absolute", right: 38, width: 28, height: 28 }}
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
          style={{ position: "absolute", right: 6, width: 30, height: 30 }}
        >
          <SlidersHorizontal size={16} strokeWidth={1.5} />
        </button>
      </div>

      {/* Right Controls */}
      <div style={{ display: "flex", alignItems: "center", gap: 6, marginLeft: "auto" }}>
        {/* View Mode Switcher */}
        <div
          role="group"
          aria-label="View mode"
          className="desktop-flex"
          style={{
            display: "flex",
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
        <div style={{ position: "relative" }}>
          <button
            type="button"
            onClick={() => setSortMenuOpen((o) => !o)}
            className="btn btn-secondary"
            style={{ height: 34, padding: "0 10px", fontSize: 12 }}
            title="Sort items"
          >
            <ArrowDownUp size={15} strokeWidth={1.5} />
            <span className="hide-sm">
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

        {/* Theme Switcher */}
        <button
          type="button"
          onClick={cycleTheme}
          title={`Theme: ${preference}`}
          aria-label={`Theme: ${preference}`}
          className="icon-btn"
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

        {/* Top-Right Google Drive & Admin Panel Buttons */}
        <a
          href="https://drive.google.com/drive/u/2/folders/1cTgIVBWMxXsTSf2O_YndeaiL2LKu_E8v"
          target="_blank"
          rel="noopener noreferrer"
          className="btn btn-secondary"
          title="Open AirShare folder in Google Drive"
          style={{ height: 34, padding: "0 12px", fontSize: 12, textDecoration: "none" }}
        >
          <HardDrive size={15} strokeWidth={1.6} />
          <span>Google Drive</span>
        </a>

        <button
          type="button"
          onClick={onOpenAdminPanel}
          className="btn btn-primary"
          style={{ height: 34, padding: "0 12px", fontSize: 12 }}
        >
          <Shield size={15} strokeWidth={1.6} />
          <span>Admin Panel</span>
        </button>

        {/* User Avatar & Sign Out */}
        {user && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              paddingLeft: 8,
              borderLeft: "1px solid var(--as-border)",
            }}
          >
            {user.avatarUrl ? (
              <img
                src={user.avatarUrl}
                alt={user.name}
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: "50%",
                  objectFit: "cover",
                  border: "1px solid var(--as-border)",
                }}
              />
            ) : (
              <div
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: "50%",
                  background: "var(--as-primary-soft)",
                  color: "var(--as-primary-soft-ink)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: 12,
                  fontWeight: 500,
                }}
              >
                {user.name.slice(0, 1).toUpperCase()}
              </div>
            )}
            <button
              type="button"
              onClick={() => void logout()}
              title={`Sign out (${user.email})`}
              aria-label="Sign out"
              className="icon-btn"
            >
              <LogOut size={16} strokeWidth={1.5} />
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
