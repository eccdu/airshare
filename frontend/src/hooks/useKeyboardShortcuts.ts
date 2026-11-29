import { useEffect } from "react";

export interface KeyboardShortcutOptions {
  enabled: boolean;
  onCopy: () => void;
  onCut: () => void;
  onPaste: () => void;
  onSelectAll: () => void;
  onDelete: () => void;
  onRename: () => void;
  onOpen: () => void;
  onGoUp: () => void;
  onNavigate: (direction: "up" | "down" | "left" | "right") => void;
  onEscape: () => void;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return target.isContentEditable;
}

export function useKeyboardShortcuts(opts: KeyboardShortcutOptions) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        opts.onEscape();
        return;
      }

      if (!opts.enabled || isEditableElement(e.target)) return;

      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (mod && key === "c") {
        e.preventDefault();
        opts.onCopy();
      } else if (mod && key === "x") {
        e.preventDefault();
        opts.onCut();
      } else if (mod && key === "v") {
        e.preventDefault();
        opts.onPaste();
      } else if (mod && key === "a") {
        e.preventDefault();
        opts.onSelectAll();
      } else if (e.key === "Delete") {
        e.preventDefault();
        opts.onDelete();
      } else if (e.key === "F2") {
        e.preventDefault();
        opts.onRename();
      } else if (e.key === "Enter") {
        e.preventDefault();
        opts.onOpen();
      } else if (e.key === "Backspace") {
        e.preventDefault();
        opts.onGoUp();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        opts.onNavigate("up");
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        opts.onNavigate("down");
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        opts.onNavigate("left");
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        opts.onNavigate("right");
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [opts]);
}
