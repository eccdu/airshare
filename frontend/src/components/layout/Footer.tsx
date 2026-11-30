export function Footer() {
  return (
    <footer
      style={{
        padding: "10px 16px calc(10px + env(safe-area-inset-bottom))",
        borderTop: "1px solid var(--as-border)",
        color: "var(--as-text-muted)",
        fontSize: 12,
        textAlign: "center",
        flexShrink: 0,
        background: "var(--as-bg-surface)",
      }}
    >
      © 2026 Ashikul Islam Khan | Khan Inc. All rights reserved.
    </footer>
  );
}
