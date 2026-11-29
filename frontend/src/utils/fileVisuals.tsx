import {
  Box,
  File,
  FileArchive,
  FileCode,
  FileSpreadsheet,
  FileText,
  Folder,
  Image,
  Music,
  Presentation,
  Video,
} from "lucide-react";
import type { DriveItem } from "../types/api";
import { detectPreviewCategory } from "./format";

export function FileTypeIcon({
  item,
  size = 18,
}: {
  item: Pick<DriveItem, "isFolder" | "extension" | "mimeType" | "name">;
  size?: number;
}) {
  const cat = detectPreviewCategory(item);
  const strokeWidth = 1.6;

  switch (cat) {
    case "folder":
      return <Folder size={size} strokeWidth={strokeWidth} style={{ color: "var(--as-primary)", fill: "var(--as-primary-soft)" }} />;
    case "pdf":
      return <FileText size={size} strokeWidth={strokeWidth} style={{ color: "#c93b2b" }} />;
    case "word":
      return <FileText size={size} strokeWidth={strokeWidth} style={{ color: "#1d65c1" }} />;
    case "excel":
      return <FileSpreadsheet size={size} strokeWidth={strokeWidth} style={{ color: "#1a7f4b" }} />;
    case "powerpoint":
      return <Presentation size={size} strokeWidth={strokeWidth} style={{ color: "#c46210" }} />;
    case "image":
    case "svg":
      return <Image size={size} strokeWidth={strokeWidth} style={{ color: "#005a7e" }} />;
    case "video":
      return <Video size={size} strokeWidth={strokeWidth} style={{ color: "#b8324f" }} />;
    case "audio":
      return <Music size={size} strokeWidth={strokeWidth} style={{ color: "#0f766e" }} />;
    case "zip":
      return <FileArchive size={size} strokeWidth={strokeWidth} style={{ color: "#785a28" }} />;
    case "cad":
      return <Box size={size} strokeWidth={strokeWidth} style={{ color: "#005a7e" }} />;
    case "markdown":
    case "text":
      return <FileCode size={size} strokeWidth={strokeWidth} style={{ color: "var(--as-text-secondary)" }} />;
    default:
      return <File size={size} strokeWidth={strokeWidth} style={{ color: "var(--as-text-muted)" }} />;
  }
}
