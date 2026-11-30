import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { InstallAppModal } from "../components/layout/InstallAppModal";
import { useToast } from "./ToastContext";

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
  prompt(): Promise<void>;
}

export type InstallOutcome = "accepted" | "dismissed" | "instructions" | "already-installed";

export interface PwaContextValue {
  canNativeInstall: boolean;
  isInstalled: boolean;
  isIos: boolean;
  isMacSafari: boolean;
  installApp: () => Promise<InstallOutcome>;
  openInstallHelp: () => void;
}

// Capture beforeinstallprompt early even before React finishes mounting
let earlyDeferredPrompt: BeforeInstallPromptEvent | null = null;
const promptSubscribers = new Set<(ev: BeforeInstallPromptEvent | null) => void>();

function notifyPromptSubscribers(ev: BeforeInstallPromptEvent | null) {
  earlyDeferredPrompt = ev;
  promptSubscribers.forEach((fn) => fn(ev));
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e: Event) => {
    e.preventDefault();
    notifyPromptSubscribers(e as BeforeInstallPromptEvent);
  });
  window.addEventListener("appinstalled", () => {
    notifyPromptSubscribers(null);
  });
}

function detectStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  if (nav.standalone === true) return true;
  if (typeof window.matchMedia === "function") {
    try {
      if (window.matchMedia("(display-mode: standalone)").matches) return true;
      if (window.matchMedia("(display-mode: window-controls-overlay)").matches) return true;
    } catch {
      // ignore
    }
  }
  return false;
}

function detectPlatform(): { isIos: boolean; isMacSafari: boolean } {
  if (typeof navigator === "undefined") return { isIos: false, isMacSafari: false };
  const ua = navigator.userAgent || "";
  const isIos =
    /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === "MacIntel" && (navigator.maxTouchPoints || 0) > 1);
  const isSafari = /Safari/i.test(ua) && !/Chrome|Chromium|Edg|CriOS|FxiOS|OPR/i.test(ua);
  const isMacSafari = !isIos && /Macintosh/i.test(ua) && isSafari;
  return { isIos, isMacSafari };
}

const DEFAULT_PWA_CONTEXT: PwaContextValue = {
  canNativeInstall: false,
  isInstalled: false,
  isIos: false,
  isMacSafari: false,
  installApp: async () => "instructions",
  openInstallHelp: () => {},
};

const PwaContext = createContext<PwaContextValue>(DEFAULT_PWA_CONTEXT);

export function PwaProvider({ children }: { children: React.ReactNode }) {
  const { pushToast } = useToast();
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(
    () => earlyDeferredPrompt
  );
  const [isInstalled, setIsInstalled] = useState<boolean>(() => detectStandalone());
  const [helpOpen, setHelpOpen] = useState(false);
  const [{ isIos, isMacSafari }] = useState(() => detectPlatform());

  useEffect(() => {
    const onPromptUpdate = (ev: BeforeInstallPromptEvent | null) => {
      setDeferredPrompt(ev);
    };
    promptSubscribers.add(onPromptUpdate);
    if (earlyDeferredPrompt) {
      setDeferredPrompt(earlyDeferredPrompt);
    }

    const onInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
      setHelpOpen(false);
    };
    window.addEventListener("appinstalled", onInstalled);

    let mql: MediaQueryList | null = null;
    const onDisplayModeChange = (e: MediaQueryListEvent) => {
      if (e.matches) setIsInstalled(true);
    };
    if (typeof window.matchMedia === "function") {
      try {
        mql = window.matchMedia("(display-mode: standalone)");
        if (mql.matches) setIsInstalled(true);
        if (typeof mql.addEventListener === "function") {
          mql.addEventListener("change", onDisplayModeChange);
        }
      } catch {
        mql = null;
      }
    }

    return () => {
      promptSubscribers.delete(onPromptUpdate);
      window.removeEventListener("appinstalled", onInstalled);
      if (mql && typeof mql.removeEventListener === "function") {
        mql.removeEventListener("change", onDisplayModeChange);
      }
    };
  }, []);

  const installApp = useCallback(async (): Promise<InstallOutcome> => {
    if (isInstalled) {
      pushToast("AirShare is already installed on this device", "info");
      return "already-installed";
    }

    const activePrompt = deferredPrompt || earlyDeferredPrompt;
    if (activePrompt) {
      try {
        await activePrompt.prompt();
        const choice = await activePrompt.userChoice;
        notifyPromptSubscribers(null);
        setDeferredPrompt(null);
        if (choice.outcome === "accepted") {
          setIsInstalled(true);
          pushToast("AirShare app installed", "success");
          return "accepted";
        }
        return "dismissed";
      } catch {
        notifyPromptSubscribers(null);
        setDeferredPrompt(null);
        setHelpOpen(true);
        return "instructions";
      }
    }

    setHelpOpen(true);
    return "instructions";
  }, [deferredPrompt, isInstalled, pushToast]);

  const openInstallHelp = useCallback(() => {
    setHelpOpen(true);
  }, []);

  return (
    <PwaContext.Provider
      value={{
        canNativeInstall: Boolean(deferredPrompt),
        isInstalled,
        isIos,
        isMacSafari,
        installApp,
        openInstallHelp,
      }}
    >
      {children}
      <InstallAppModal
        open={helpOpen}
        isIos={isIos}
        isMacSafari={isMacSafari}
        onClose={() => setHelpOpen(false)}
      />
    </PwaContext.Provider>
  );
}

export function usePwa(): PwaContextValue {
  return useContext(PwaContext);
}
