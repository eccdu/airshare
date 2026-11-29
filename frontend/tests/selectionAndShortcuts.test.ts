import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useKeyboardShortcuts } from "../src/hooks/useKeyboardShortcuts";
import { useSelection } from "../src/hooks/useSelection";

describe("useSelection hook", () => {
  const orderedIds = ["f1", "f2", "f3", "f4", "f5", "f6"];

  it("supports single click, Ctrl toggle, Shift contiguous range, Ctrl+A, Escape, and Arrow navigation", () => {
    const { result } = renderHook(() => useSelection());

    act(() => {
      result.current.handleItemClick("f2", { shiftKey: false, ctrlKey: false, metaKey: false }, orderedIds);
    });
    expect([...result.current.selectedIds]).toEqual(["f2"]);

    act(() => {
      result.current.handleItemClick("f5", { shiftKey: true, ctrlKey: false, metaKey: false }, orderedIds);
    });
    expect([...result.current.selectedIds]).toEqual(["f2", "f3", "f4", "f5"]);

    act(() => {
      result.current.handleItemClick("f3", { shiftKey: false, ctrlKey: true, metaKey: false }, orderedIds);
    });
    expect([...result.current.selectedIds]).toEqual(["f2", "f4", "f5"]);

    act(() => {
      result.current.moveFocus("down", orderedIds, 3);
    });
    // From f3 (index 2) down 3 columns -> index 5 (f6)
    expect(result.current.focusedId).toBe("f6");
    expect([...result.current.selectedIds]).toEqual(["f6"]);

    act(() => {
      result.current.selectAll(orderedIds);
    });
    expect(result.current.selectedIds.size).toBe(6);

    act(() => {
      result.current.clearSelection();
    });
    expect(result.current.selectedIds.size).toBe(0);
  });
});

describe("useKeyboardShortcuts hook", () => {
  it("dispatches Ctrl+C, Ctrl+X, Ctrl+V, Ctrl+A, F2, Delete, Enter, Backspace, and Escape", () => {
    const handlers = {
      onCopy: vi.fn(),
      onCut: vi.fn(),
      onPaste: vi.fn(),
      onSelectAll: vi.fn(),
      onDelete: vi.fn(),
      onRename: vi.fn(),
      onOpen: vi.fn(),
      onGoUp: vi.fn(),
      onNavigate: vi.fn(),
      onEscape: vi.fn(),
    };

    renderHook(() => useKeyboardShortcuts({ enabled: true, ...handlers }));

    const dispatch = (key: string, opts: KeyboardEventInit = {}) => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...opts }));
    };

    dispatch("c", { ctrlKey: true });
    dispatch("x", { ctrlKey: true });
    dispatch("v", { ctrlKey: true });
    dispatch("a", { ctrlKey: true });
    dispatch("F2");
    dispatch("Delete");
    dispatch("Enter");
    dispatch("Backspace");
    dispatch("ArrowRight");
    dispatch("Escape");

    expect(handlers.onCopy).toHaveBeenCalledTimes(1);
    expect(handlers.onCut).toHaveBeenCalledTimes(1);
    expect(handlers.onPaste).toHaveBeenCalledTimes(1);
    expect(handlers.onSelectAll).toHaveBeenCalledTimes(1);
    expect(handlers.onRename).toHaveBeenCalledTimes(1);
    expect(handlers.onDelete).toHaveBeenCalledTimes(1);
    expect(handlers.onOpen).toHaveBeenCalledTimes(1);
    expect(handlers.onGoUp).toHaveBeenCalledTimes(1);
    expect(handlers.onNavigate).toHaveBeenCalledWith("right");
    expect(handlers.onEscape).toHaveBeenCalledTimes(1);
  });
});
