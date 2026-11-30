import { Download, MonitorSmartphone, Share, X } from "lucide-react";

interface InstallAppModalProps {
  open: boolean;
  isIos: boolean;
  isMacSafari: boolean;
  onClose: () => void;
}

export function InstallAppModal({
  open,
  isIos,
  isMacSafari,
  onClose,
}: InstallAppModalProps) {
  if (!open) return null;

  const steps: string[] = isIos
    ? [
        "Tap the Share icon at the bottom of Safari.",
        "Scroll down and tap Add to Home Screen.",
        "Tap Add in the top-right corner to install AirShare.",
      ]
    : isMacSafari
      ? [
          "Open the File menu in Safari's top menu bar.",
          "Select Add to Dock.",
          "Click Add to launch AirShare as a standalone app.",
        ]
      : [
          "Open your browser menu or look for the Install icon in the address bar.",
          "Choose Install AirShare or Add to Home screen.",
          "Confirm to launch AirShare in its own dedicated app window.",
        ];

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="install-app-modal-title"
      onClick={onClose}
    >
      <div className="modal-panel" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
        <div
          style={{
            padding: "16px 20px",
            borderBottom: "1px solid var(--as-border)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div
              style={{
                width: 32,
                height: 32,
                borderRadius: 8,
                background: "var(--as-primary-soft)",
                color: "var(--as-primary-soft-ink)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              {isIos ? (
                <Share size={16} strokeWidth={1.5} />
              ) : (
                <MonitorSmartphone size={16} strokeWidth={1.5} />
              )}
            </div>
            <div>
              <h2
                id="install-app-modal-title"
                style={{ margin: 0, fontSize: 16, fontWeight: 500, color: "var(--as-text-primary)" }}
              >
                Install AirShare
              </h2>
              <div style={{ fontSize: 12, color: "var(--as-text-muted)" }}>
                Add AirShare to your device for quick standalone access
              </div>
            </div>
          </div>

          <button type="button" onClick={onClose} className="icon-btn" aria-label="Close install instructions">
            <X size={16} strokeWidth={1.5} />
          </button>
        </div>

        <div style={{ padding: 20, display: "flex", flexDirection: "column", gap: 14 }}>
          <ol
            style={{
              margin: 0,
              padding: 0,
              listStyle: "none",
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
          >
            {steps.map((step, idx) => (
              <li
                key={idx}
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  gap: 12,
                  padding: "10px 12px",
                  borderRadius: "var(--as-radius-md)",
                  border: "1px solid var(--as-border)",
                  background: "var(--as-bg-rail)",
                  fontSize: 13,
                  color: "var(--as-text-primary)",
                }}
              >
                <span
                  className="tabular-nums"
                  style={{
                    width: 22,
                    height: 22,
                    borderRadius: "50%",
                    background: "var(--as-primary-soft)",
                    color: "var(--as-primary-soft-ink)",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: 12,
                    fontWeight: 500,
                    flexShrink: 0,
                  }}
                >
                  {idx + 1}
                </span>
                <span style={{ lineHeight: 1.45 }}>{step}</span>
              </li>
            ))}
          </ol>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              paddingTop: 4,
            }}
          >
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                fontSize: 12,
                color: "var(--as-text-muted)",
              }}
            >
              <Download size={14} strokeWidth={1.5} />
              <span>Works on desktop, Android, and iOS</span>
            </span>
            <button type="button" onClick={onClose} className="btn btn-primary" style={{ height: 34 }}>
              Got it
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
