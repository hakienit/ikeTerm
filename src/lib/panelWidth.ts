import { useState } from "react";

/**
 * Width in px of a panel with a drag handle on one edge. Dragging changes it, double-click resets it, and it survives restarts.
 * `side` is the window edge the panel sits on: a left panel grows with the pointer's x, a right one with the distance to the right edge.
 */
export function usePanelWidth(key: string, side: "left" | "right", def: number, min: number, max: number) {
  const [width, setWidth] = useState(() => {
    const saved = Number(localStorage.getItem(key));
    return saved >= min && saved <= max ? saved : def;
  });
  const apply = (next: number) => {
    const clamped = Math.min(max, Math.max(min, Math.round(next)));
    localStorage.setItem(key, String(clamped));
    setWidth(clamped);
  };
  const handle = {
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => e.currentTarget.setPointerCapture(e.pointerId),
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) apply(side === "left" ? e.clientX : window.innerWidth - e.clientX);
    },
    onDoubleClick: () => apply(def),
  };
  return { width, handle };
}
