import { useCallback, useState } from "react";

export function useSelection() {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [anchorId, setAnchorId] = useState<string | null>(null);

  const handleItemClick = useCallback(
    (
      id: string,
      modifiers: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean },
      orderedIds: string[]
    ) => {
      const toggleKey = modifiers.ctrlKey || modifiers.metaKey;

      if (modifiers.shiftKey && anchorId && orderedIds.includes(anchorId)) {
        const startIdx = orderedIds.indexOf(anchorId);
        const endIdx = orderedIds.indexOf(id);
        if (startIdx >= 0 && endIdx >= 0) {
          const [lo, hi] = startIdx <= endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
          setSelectedIds(new Set(orderedIds.slice(lo, hi + 1)));
          setFocusedId(id);
          return;
        }
      }

      if (toggleKey) {
        setSelectedIds((prev) => {
          const next = new Set(prev);
          if (next.has(id)) next.delete(id);
          else next.add(id);
          return next;
        });
        setFocusedId(id);
        setAnchorId(id);
        return;
      }

      setSelectedIds(new Set([id]));
      setFocusedId(id);
      setAnchorId(id);
    },
    [anchorId]
  );

  const selectAll = useCallback((orderedIds: string[]) => {
    setSelectedIds(new Set(orderedIds));
    if (orderedIds.length > 0 && !focusedId) {
      setFocusedId(orderedIds[0]!);
      setAnchorId(orderedIds[0]!);
    }
  }, [focusedId]);

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
    setFocusedId(null);
    setAnchorId(null);
  }, []);

  const applyMarqueeIds = useCallback((ids: string[], additive = false) => {
    setSelectedIds((prev) => {
      const next = additive ? new Set(prev) : new Set<string>();
      for (const id of ids) next.add(id);
      return next;
    });
    if (ids.length > 0) {
      setFocusedId(ids[ids.length - 1]!);
      if (!additive) setAnchorId(ids[0]!);
    }
  }, []);

  const moveFocus = useCallback(
    (
      direction: "up" | "down" | "left" | "right",
      orderedIds: string[],
      columnsCount = 1
    ) => {
      if (orderedIds.length === 0) return;
      const currentIdx = focusedId ? orderedIds.indexOf(focusedId) : -1;
      let nextIdx = 0;

      if (currentIdx === -1) {
        nextIdx = 0;
      } else if (direction === "right") {
        nextIdx = Math.min(orderedIds.length - 1, currentIdx + 1);
      } else if (direction === "left") {
        nextIdx = Math.max(0, currentIdx - 1);
      } else if (direction === "down") {
        nextIdx = Math.min(orderedIds.length - 1, currentIdx + Math.max(1, columnsCount));
      } else if (direction === "up") {
        nextIdx = Math.max(0, currentIdx - Math.max(1, columnsCount));
      }

      const nextId = orderedIds[nextIdx];
      if (!nextId) return;
      setFocusedId(nextId);
      setAnchorId(nextId);
      setSelectedIds(new Set([nextId]));
    },
    [focusedId]
  );

  const ensureSelectedForContext = useCallback((id: string) => {
    setSelectedIds((prev) => (prev.has(id) ? prev : new Set([id])));
    setFocusedId(id);
    setAnchorId(id);
  }, []);

  return {
    selectedIds,
    focusedId,
    handleItemClick,
    selectAll,
    clearSelection,
    applyMarqueeIds,
    moveFocus,
    ensureSelectedForContext,
  };
}
