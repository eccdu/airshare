export interface MarqueeRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function SelectionBox({ rect }: { rect: MarqueeRect | null }) {
  if (!rect || (rect.width < 4 && rect.height < 4)) return null;

  return (
    <div
      aria-hidden="true"
      style={{
        position: "fixed",
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        background: "rgba(0, 90, 126, 0.14)",
        border: "1px solid var(--as-primary)",
        borderRadius: 2,
        pointerEvents: "none",
        zIndex: 55,
      }}
    />
  );
}
