import { useEffect, useRef, useState } from "react";
import { usePaneSplits, type Splits } from "@/components/PaneDividers";
import type { Tab } from "@/types";

/** Panes the grid holds (4×4). */
export const MAX_PANES = 16;
/** Smallest pane the grid lays out, in px: about 40 columns and 10 rows of a 13 px terminal. */
const PANE_MIN_W = 320;
const PANE_MIN_H = 200;

/**
 * The pane grid's layout: which tabs are on screen, how many columns and rows, and the CSS grid template. The grid
 * shows the chosen panes (or the repo's tabs) side by side, up to MAX_PANES; otherwise only the active tab.
 */
export function usePaneGrid(
  tabs: Tab[],
  shown: Tab[],
  active: Tab | undefined,
  grid: boolean,
  panes: string[],
  setPanes: (ids: string[]) => void,
  paneSplits: Record<string, Splits>,
  setPaneSplits: React.Dispatch<React.SetStateAction<Record<string, Splits>>>,
) {
  /** What is on screen and whether the grid is on, for handlers that run outside a render. */
  const visibleRef = useRef<string[]>([]);
  const gridRef = useRef(false);
  /** The pane that had focus last, which a tab picked from outside the grid replaces. */
  const lastPane = useRef<string | null>(null);
  // Size of the pane area, so the grid can drop columns before panes get too small.
  const mainRef = useRef<HTMLElement>(null);
  // Only how many columns and rows fit is kept, so dragging the window or a panel re-renders the app only when that changes.
  const [fit, setFit] = useState({ cols: 0, rows: 0 });
  useEffect(() => {
    const el = mainRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const cols = Math.max(1, Math.floor((e.contentRect.width - 14) / (PANE_MIN_W + 14)));
      const rows = Math.max(1, Math.floor((e.contentRect.height - 14) / (PANE_MIN_H + 14)));
      setFit((f) => (f.cols === cols && f.rows === rows ? f : { cols, rows }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const byId = new Map(tabs.map((t) => [t.id, t]));
  const chosen = panes.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
  const visible = grid ? (chosen.length ? chosen.slice(0, MAX_PANES) : shown.slice(0, MAX_PANES)) : active ? [active] : [];
  // A tab picked outside the grid takes the place of the pane that had focus, so the active tab is never hidden.
  if (grid && active && !visible.includes(active)) {
    const slot = visible.findIndex((t) => t.id === lastPane.current);
    visible[slot >= 0 ? slot : Math.min(visible.length, MAX_PANES - 1)] = active;
  }
  if (grid && active) lastPane.current = active.id;
  const n = visible.length;
  // 1 column for 1 pane, 2 up to 4 panes, then the nearest square, at most 4. Three panes use
  // the Deck layout: one tall pane on the left, two stacked on the right.
  const fullCols = n <= 1 ? 1 : n <= 4 ? 2 : Math.min(4, Math.ceil(Math.sqrt(n)));
  // A small window takes fewer columns, so no pane is narrower than PANE_MIN_W. Rows that do not fit scroll.
  const cols = Math.min(fullCols, fit.cols || fullCols);
  const fitted = cols < fullCols;
  const rows = n === 3 && !fitted ? 2 : Math.max(1, Math.ceil(n / cols));
  const scrolls = fit.rows > 0 && rows > fit.rows;
  const reflowed = fitted || scrolls;
  // Keep that swap: the grid's panes follow what is on screen.
  const visibleIds = visible.map((t) => t.id).join();
  useEffect(() => {
    if (grid && chosen.length && visibleIds !== chosen.map((t) => t.id).join()) setPanes(visibleIds.split(","));
  }, [grid, visibleIds]);
  visibleRef.current = visible.map((t) => t.id);
  gridRef.current = grid;
  const { splits, set: setSplits, template } = usePaneSplits(cols, rows, paneSplits, setPaneSplits);
  // Split handles belong to the full grid; a reflowed grid has equal tracks and no handles.
  const gridStyle = reflowed
    ? { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(${PANE_MIN_H}px, 1fr))` }
    : { gridTemplateColumns: template(splits.cols), gridTemplateRows: template(splits.rows) };
  return { mainRef, visible, fitted, scrolls, reflowed, splits, setSplits, gridStyle, visibleRef, gridRef };
}
