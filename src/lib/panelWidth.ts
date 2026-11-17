import { useState } from "react";
import { endDrag, startDrag } from "@/lib/terminals";

/**
 * Width in px of a panel with a drag handle on one edge. Dragging changes it, double-click resets it, and it survives restarts.
 * `side` is the window edge the panel sits on: a left panel grows with the pointer's x, a right one with the distance to the right edge.
 */
export function usePanelWidth(key: string, side: "left" | "right", def: number, min: number, max: number) {
  const [width, setWidth] = useState(() => {
    const saved = Number(localStorage.getItem(key));
    return saved >= min && saved <= max ? saved : def;
  });
  const clamp = (next: number) => Math.min(max, Math.max(min, Math.round(next)));
  const apply = (next: number) => {
    localStorage.setItem(key, String(clamp(next)));
    setWidth(clamp(next));
  };
  const handle = {
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault(); // no text selection starts from the handle
      e.currentTarget.setPointerCapture(e.pointerId);
      startDrag();
    },
    // The width is saved once, when the drag ends.
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) setWidth(clamp(side === "left" ? e.clientX : window.innerWidth - e.clientX));
    },
    onLostPointerCapture: () => {
      setWidth((w) => {
        localStorage.setItem(key, String(w));
        return w;
      });
      endDrag();
    },
    onDoubleClick: () => apply(def),
  };
  return { width, handle };
}
