import React, { createContext, useContext, useState } from "react";
import type { DriveItem } from "../types/api";

export interface ClipboardPayload {
  mode: "copy" | "cut";
  items: DriveItem[];
}

interface ClipboardContextValue {
  clipboard: ClipboardPayload | null;
  setClipboard: (payload: ClipboardPayload | null) => void;
}

const ClipboardContext = createContext<ClipboardContextValue | null>(null);

export function ClipboardProvider({ children }: { children: React.ReactNode }) {
  const [clipboard, setClipboard] = useState<ClipboardPayload | null>(null);
  return (
    <ClipboardContext.Provider value={{ clipboard, setClipboard }}>
      {children}
    </ClipboardContext.Provider>
  );
}

export function useClipboard() {
  const ctx = useContext(ClipboardContext);
  if (!ctx) throw new Error("useClipboard must be used inside ClipboardProvider");
  return ctx;
}
