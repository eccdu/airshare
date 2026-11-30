import type { DriveItem } from "../types/api";

export type PreviewCategory =
  | "folder"
  | "pdf"
  | "word"
  | "excel"
  | "powerpoint"
  | "image"
  | "svg"
  | "video"
  | "audio"
  | "markdown"
  | "text"
  | "zip"
  | "cad"
  | "other";

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, idx);
  return `${idx === 0 ? val : val.toFixed(val >= 100 ? 0 : 1)} ${units[idx]}`;
}

export function formatSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return "0 B/s";
  return `${formatBytes(bytesPerSec)}/s`;
}

export function formatEta(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) {
    return "";
  }
  const s = Math.ceil(seconds);
  if (s < 60) return `${s}s left`;
  const mins = Math.floor(s / 60);
  const remSec = s % 60;
  if (mins < 60) return `${mins}m ${String(remSec).padStart(2, "0")}s left`;
  const hrs = Math.floor(mins / 60);
  const remMin = mins % 60;
  return `${hrs}h ${String(remMin).padStart(2, "0")}m left`;
}

export function formatCountdown(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) {
    return "--:--";
  }
  const total = Math.max(0, Math.ceil(seconds));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatDateShort(ms: number): string {
  if (!ms) return "—";
  return new Date(ms).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function formatDateTime(ms: number): string {
  if (!ms) return "—";
  return new Date(ms).toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function detectPreviewCategory(item: Pick<DriveItem, "isFolder" | "extension" | "mimeType" | "name">): PreviewCategory {
  if (item.isFolder || item.mimeType === "application/vnd.google-apps.folder") {
    return "folder";
  }
  const ext = (item.extension || item.name.split(".").pop() || "").toLowerCase();
  const mime = (item.mimeType || "").toLowerCase();

  if (ext === "svg" || mime === "image/svg+xml") return "svg";
  if (
    ["png", "jpg", "jpeg", "webp", "gif", "bmp", "ico", "avif"].includes(ext) ||
    mime.startsWith("image/")
  ) {
    return "image";
  }
  if (
    ["mp4", "webm", "mov", "mkv", "avi", "m4v"].includes(ext) ||
    mime.startsWith("video/")
  ) {
    return "video";
  }
  if (
    ["mp3", "wav", "ogg", "flac", "m4a", "aac", "opus"].includes(ext) ||
    mime.startsWith("audio/")
  ) {
    return "audio";
  }
  if (ext === "pdf" || mime === "application/pdf") return "pdf";
  if (
    ["doc", "docx"].includes(ext) ||
    mime === "application/vnd.google-apps.document" ||
    mime.includes("wordprocessingml")
  ) {
    return "word";
  }
  if (
    ["xls", "xlsx", "csv"].includes(ext) ||
    mime === "application/vnd.google-apps.spreadsheet" ||
    mime.includes("spreadsheetml")
  ) {
    return "excel";
  }
  if (
    ["ppt", "pptx"].includes(ext) ||
    mime === "application/vnd.google-apps.presentation" ||
    mime.includes("presentationml")
  ) {
    return "powerpoint";
  }
  if (["md", "markdown"].includes(ext)) return "markdown";
  if (ext === "zip" || mime === "application/zip") return "zip";
  if (["stl", "obj", "gltf", "glb", "dxf"].includes(ext)) return "cad";
  if (
    [
      "txt",
      "log",
      "json",
      "ts",
      "tsx",
      "js",
      "jsx",
      "py",
      "html",
      "css",
      "sql",
      "xml",
      "yaml",
      "yml",
      "ini",
      "toml",
      "sh",
      "ps1",
      "c",
      "cpp",
      "h",
      "java",
      "go",
      "rs",
    ].includes(ext) ||
    mime.startsWith("text/")
  ) {
    return "text";
  }
  return "other";
}

export function canUserMutateItem(item: DriveItem, userEmail?: string, role?: string): boolean {
  if (role === "admin" || role === "super_admin") return true;
  if (!userEmail || !item.uploadedBy) return false;
  return item.uploadedBy.toLowerCase() === userEmail.toLowerCase();
}
