import React, { useEffect, useRef, useState } from "react";
import { NavLink } from "react-router-dom";
import {
  Activity,
  CheckCircle2,
  Download,
  FolderPlus,
  FolderUp,
  Home,
  Plus,
  Star,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { usePwa } from "../../context/PwaContext";
import { formatBytes } from "../../utils/format";

interface SidebarProps {
  onNewFolder: () => void;
  onUploadFiles: (files: FileList) => void;
  onUploadFolder: (files: FileList) => void;
  storageUsedBytes?: number;
  onNavigate?: () => void;
  variant?: "desktop" | "mobile";
  onClose?: () => void;
  headerExtra?: React.ReactNode;
  extraSections?: React.ReactNode;
}

export function Sidebar({
  onNewFolder,
  onUploadFiles,
  onUploadFolder,
  storageUsedBytes = 0,
  onNavigate,
  variant = "desktop",
  onClose,
  headerExtra,
  extraSections,
}: SidebarProps) {
  const { canNativeInstall, isInstalled, installApp } = usePwa();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, []);

  const navItems = [
    { to: "/drive/root", label: "Home", icon: Home },
    { to: "/starred", label: "Starred", icon: Star },
    { to: "/trash", label: "Trash", icon: Trash2 },
    { to: "/activity", label: "Activity", icon: Activity },
  ];

  const isMobile = variant === "mobile";

  return (
    <aside
      aria-label="Primary navigation"
      style={{
        width: isMobile ? "100%" : "var(--as-sidebar-width)",
        height: "100%",
        background: "var(--as-bg-rail)",
        borderRight: isMobile ? "none" : "1px solid var(--as-border)",
        display: "flex",
        flexDirection: "column",
        padding: isMobile
          ? "calc(12px + env(safe-area-inset-top)) 12px calc(16px + env(safe-area-inset-bottom))"
          : "12px 12px 16px",
        flexShrink: 0,
        userSelect: "none",
        overflowY: "auto",
      }}
    >
      {/* Brand Row */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          padding: "4px 4px 14px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
          <img
            src={`${import.meta.env.BASE_URL}logo.jpg`}
            alt="AirShare"
            style={{
              width: 32,
              height: 32,
              borderRadius: 8,
              objectFit: "cover",
              border: "1px solid var(--as-border)",
              flexShrink: 0,
            }}
          />
          <span
            style={{
              fontSize: 18,
              fontWeight: 500,
              letterSpacing: "-0.01em",
              color: "var(--as-text-primary)",
            }}
          >
            AirShare
          </span>
        </div>

        {onClose && (
          <button
            type="button"
            aria-label="Close navigation drawer"
            onClick={onClose}
            className="icon-btn"
            style={{ width: 32, height: 32 }}
          >
            <X size={18} strokeWidth={1.5} />
          </button>
        )}
      </div>

      {/* Optional Mobile User Summary Card */}
      {headerExtra}

      {/* New Action Button */}
      <div ref={menuRef} style={{ position: "relative", marginBottom: 14 }}>
        <button
          type="button"
          onClick={() => setMenuOpen((o) => !o)}
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: isMobile ? "center" : "flex-start",
            width: isMobile ? "100%" : "auto",
            gap: 10,
            height: 44,
            padding: "0 18px",
            borderRadius: 12,
            border: "1px solid var(--as-border)",
            background: "var(--as-bg-surface)",
            color: "var(--as-text-primary)",
            boxShadow: "var(--as-shadow-sm)",
            fontSize: 14,
            fontWeight: 500,
            transition: "background-color 140ms var(--as-ease), border-color 140ms var(--as-ease)",
          }}
        >
          <Plus size={18} strokeWidth={1.8} style={{ color: "var(--as-primary)" }} />
          <span>New</span>
        </button>

        {menuOpen && (
          <div
            role="menu"
            style={{
              position: "absolute",
              top: 50,
              left: 0,
              right: isMobile ? 0 : "auto",
              width: isMobile ? "100%" : 220,
              background: "var(--as-bg-surface)",
              border: "1px solid var(--as-border)",
              borderRadius: "var(--as-radius-md)",
              boxShadow: "var(--as-shadow-md)",
              padding: 6,
              zIndex: 40,
            }}
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                onNewFolder();
              }}
              className="btn-ghost"
              style={{
                width: "100%",
                height: 36,
                border: "none",
                borderRadius: 6,
                display: "flex",
                alignItems: "center",
                gap: 10,
                padding: "0 10px",
                fontSize: 13,
                textAlign: "left",
              }}
            >
              <FolderPlus size={18} strokeWidth={1.5} />
              <span>New folder</span>
            </button>
            <div style={{ height: 1, background: "var(--as-border)", margin: "4px 0" }} />
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                fileInputRef.current?.click();
              }}
              className="btn-ghost"
              style={{
                width: "100%",
                height: 36,
                border: "none",
                borderRadius: 6,
                display: "flex",
                alignItems: "center",
                gap: 10,
                padding: "0 10px",
                fontSize: 13,
                textAlign: "left",
              }}
            >
              <Upload size={18} strokeWidth={1.5} />
              <span>File upload</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                folderInputRef.current?.click();
              }}
              className="btn-ghost"
              style={{
                width: "100%",
                height: 36,
                border: "none",
                borderRadius: 6,
                display: "flex",
                alignItems: "center",
                gap: 10,
                padding: "0 10px",
                fontSize: 13,
                textAlign: "left",
              }}
            >
              <FolderUp size={18} strokeWidth={1.5} />
              <span>Folder upload</span>
            </button>
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files?.length) onUploadFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <input
          ref={folderInputRef}
          type="file"
          multiple
          hidden
          {...({ webkitdirectory: "", directory: "" } as React.InputHTMLAttributes<HTMLInputElement>)}
          onChange={(e) => {
            if (e.target.files?.length) onUploadFolder(e.target.files);
            e.target.value = "";
          }}
        />
      </div>

      {/* Primary Navigation Links */}
      <nav style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              onClick={onNavigate}
              style={({ isActive }) => ({
                display: "flex",
                alignItems: "center",
                gap: 12,
                height: 36,
                padding: "0 12px",
                borderRadius: 10,
                textDecoration: "none",
                fontSize: 14,
                fontWeight: isActive ? 500 : 400,
                backgroundColor: isActive ? "var(--as-primary-soft)" : "transparent",
                color: isActive ? "var(--as-primary-soft-ink)" : "var(--as-text-primary)",
                transition: "background-color 140ms var(--as-ease)",
              })}
            >
              <Icon size={18} strokeWidth={1.5} />
              <span>{item.label}</span>
            </NavLink>
          );
        })}
      </nav>

      {/* Install App (PWA) Action — inside 3-line side pane for BOTH desktop and mobile */}
      <div
        style={{
          marginTop: 12,
          paddingTop: 12,
          borderTop: "1px solid var(--as-border)",
          display: "flex",
          flexDirection: "column",
          gap: 4,
        }}
      >
        <button
          type="button"
          disabled={isInstalled}
          onClick={() => {
            onNavigate?.();
            void installApp();
          }}
          className={isInstalled ? "btn-ghost" : canNativeInstall ? "" : "btn-ghost"}
          aria-label={isInstalled ? "App Installed" : "Install App"}
          title={
            isInstalled
              ? "AirShare is already installed on this device"
              : "Install AirShare as an app on this device"
          }
          style={{
            width: "100%",
            height: 36,
            padding: "0 12px",
            borderRadius: 10,
            border:
              !isInstalled && canNativeInstall
                ? "1px solid var(--as-border)"
                : "1px solid transparent",
            background:
              !isInstalled && canNativeInstall ? "var(--as-primary-soft)" : "transparent",
            color: isInstalled
              ? "var(--as-text-muted)"
              : canNativeInstall
                ? "var(--as-primary-soft-ink)"
                : "var(--as-text-primary)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            fontSize: 14,
            fontWeight: !isInstalled && canNativeInstall ? 500 : 400,
            cursor: isInstalled ? "default" : "pointer",
            transition: "background-color 140ms var(--as-ease), color 140ms var(--as-ease)",
          }}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: 12 }}>
            {isInstalled ? (
              <CheckCircle2
                size={18}
                strokeWidth={1.5}
                style={{ color: "var(--as-success)", flexShrink: 0 }}
              />
            ) : (
              <Download
                size={18}
                strokeWidth={1.5}
                style={{
                  color: canNativeInstall ? "var(--as-primary)" : "var(--as-text-secondary)",
                  flexShrink: 0,
                }}
              />
            )}
            <span>{isInstalled ? "App Installed" : "Install App"}</span>
          </span>
          {!isInstalled && canNativeInstall && (
            <span
              style={{
                fontSize: 11,
                fontWeight: 500,
                color: "var(--as-primary-soft-ink)",
              }}
            >
              Ready
            </span>
          )}
        </button>
      </div>

      {/* Optional Mobile Drawer Sections (Google Drive, Theme, Layout, Admin Panel, Logout) */}
      {extraSections}

      <div style={{ flex: 1, minHeight: 12 }} />

      {/* Storage Used Indicator */}
      <div
        style={{
          padding: "12px 10px 4px",
          borderTop: "1px solid var(--as-border)",
          fontSize: 12,
          color: "var(--as-text-secondary)",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
          <span>Storage used</span>
          <span className="tabular-nums" style={{ fontWeight: 500, color: "var(--as-text-primary)" }}>
            {formatBytes(storageUsedBytes)}
          </span>
        </div>
        <div
          style={{
            height: 4,
            borderRadius: 2,
            background: "var(--as-bg-raised)",
            overflow: "hidden",
          }}
        >
          <div
            style={{
              width: "100%",
              height: "100%",
              background: "var(--as-primary)",
              opacity: 0.7,
            }}
          />
        </div>
        <div style={{ marginTop: 6, fontSize: 11, color: "var(--as-text-muted)" }}>
          Managed by AirShare root drive
        </div>
      </div>
    </aside>
  );
}
