import React, { useEffect, useRef, useState } from "react";
import { NavLink } from "react-router-dom";
import {
  Activity,
  FolderPlus,
  FolderUp,
  Home,
  Plus,
  Star,
  Trash2,
  Upload,
} from "lucide-react";
import { formatBytes } from "../../utils/format";

interface SidebarProps {
  onNewFolder: () => void;
  onUploadFiles: (files: FileList) => void;
  onUploadFolder: (files: FileList) => void;
  storageUsedBytes?: number;
  onNavigate?: () => void;
}

export function Sidebar({
  onNewFolder,
  onUploadFiles,
  onUploadFolder,
  storageUsedBytes = 0,
  onNavigate,
}: SidebarProps) {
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

  return (
    <aside
      aria-label="Primary navigation"
      style={{
        width: "var(--as-sidebar-width)",
        height: "100%",
        background: "var(--as-bg-rail)",
        borderRight: "1px solid var(--as-border)",
        display: "flex",
        flexDirection: "column",
        padding: "12px 12px 16px",
        flexShrink: 0,
        userSelect: "none",
      }}
    >
      {/* Brand Row */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          padding: "4px 8px 16px",
        }}
      >
        <img
          src={`${import.meta.env.BASE_URL}logo.png`}
          alt="AirShare"
          style={{
            width: 32,
            height: 32,
            borderRadius: 8,
            objectFit: "cover",
            border: "1px solid var(--as-border)",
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

      {/* Large Google Drive-style New Button */}
      <div ref={menuRef} style={{ position: "relative", marginBottom: 16 }}>
        <button
          type="button"
          onClick={() => setMenuOpen((o) => !o)}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 10,
            height: 48,
            padding: "0 20px",
            borderRadius: 14,
            border: "1px solid var(--as-border)",
            background: "var(--as-bg-surface)",
            color: "var(--as-text-primary)",
            boxShadow: "var(--as-shadow-sm)",
            fontSize: 14,
            fontWeight: 500,
            transition: "background-color 140ms var(--as-ease), box-shadow 140ms var(--as-ease)",
          }}
        >
          <Plus size={20} strokeWidth={1.8} style={{ color: "var(--as-primary)" }} />
          <span>New</span>
        </button>

        {menuOpen && (
          <div
            role="menu"
            style={{
              position: "absolute",
              top: 54,
              left: 0,
              width: 220,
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
              <span>New Folder</span>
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
              <span>File Upload</span>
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
              <span>Folder Upload</span>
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

      {/* Navigation Links */}
      <nav style={{ display: "flex", flexDirection: "column", gap: 4, flex: 1 }}>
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
                borderRadius: 18,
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

      {/* Storage Used Indicator */}
      <div
        style={{
          padding: "12px 10px",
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
