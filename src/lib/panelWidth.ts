import { useEffect, useState } from "react";
import { currentScale } from "@/lib/uiScale";
import { endDrag, startDrag } from "@/lib/terminals";

/**
 * Width in px of a panel with a drag handle on one edge. Dragging changes it, double-click resets it, and it survives restarts.
 * `side` is the window edge the panel sits on: a left panel grows with the pointer's x, a right one with the distance to the right edge.
 */
export function usePanelWidth(key: string, side: "left" | "right", base: number, baseMin: number, baseMax: number) {
  // The bounds follow the interface scale, so a panel is as wide for its text at 125% as at 100%; a width the user dragged stays as dragged.
  const [k, setK] = useState(() => currentScale() / 100);
  useEffect(() => {
    const on = () => setK(currentScale() / 100);
    window.addEventListener("iketerm-ui", on);
    return () => window.removeEventListener("iketerm-ui", on);
  }, []);
  const [def, min, max] = [Math.round(base * k), Math.round(baseMin * k), Math.round(baseMax * k)];
  const [saved, setSaved] = useState(() => Number(localStorage.getItem(key)));
  const [dragging, setDragging] = useState<number | null>(null);
  const width = dragging ?? (saved >= min && saved <= max ? saved : def);
  const setWidth = (v: number | ((w: number) => number)) => setDragging((d) => (typeof v === "function" ? v(d ?? width) : v));
  const clamp = (next: number) => Math.min(max, Math.max(min, Math.round(next)));
  const apply = (next: number) => {
    localStorage.setItem(key, String(clamp(next)));
    setSaved(clamp(next));
    setDragging(null);
  };
  const handle = {
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault(); // no text selection starts from the handle
      e.currentTarget.setPointerCapture(e.pointerId);
      startDrag("col-resize");
    },
    // The width is saved once, when the drag ends.
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) setWidth(clamp(side === "left" ? e.clientX : window.innerWidth - e.clientX));
    },
    onLostPointerCapture: () => {
      if (dragging !== null) {
        localStorage.setItem(key, String(dragging));
        setSaved(dragging);
        setDragging(null);
      }
      endDrag();
    },
    onDoubleClick: () => apply(def),
  };
  return { width, handle };
}
