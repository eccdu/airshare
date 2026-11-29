import { useRef, useState } from "react";

export function usePullToRefresh(onRefresh: () => Promise<void> | void) {
  const startYRef = useRef<number | null>(null);
  const [pullDistance, setPullDistance] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const onTouchStart = (e: React.TouchEvent, scrollTop: number) => {
    if (scrollTop <= 0 && e.touches.length === 1) {
      startYRef.current = e.touches[0]!.clientY;
    } else {
      startYRef.current = null;
    }
  };

  const onTouchMove = (e: React.TouchEvent, scrollTop: number) => {
    if (startYRef.current === null || scrollTop > 0) return;
    const delta = e.touches[0]!.clientY - startYRef.current;
    if (delta > 0) {
      setPullDistance(Math.min(84, delta * 0.5));
    }
  };

  const onTouchEnd = async () => {
    if (pullDistance >= 56 && !refreshing) {
      setRefreshing(true);
      try {
        await onRefresh();
      } finally {
        setRefreshing(false);
      }
    }
    startYRef.current = null;
    setPullDistance(0);
  };

  return { pullDistance, refreshing, onTouchStart, onTouchMove, onTouchEnd };
}
