import { useEffect, useState } from "react";
import type { View } from "@/components/TopBar";
import { tr } from "@/lib/i18n";
import { setDragCursor } from "@/lib/terminals";
import type { Tab } from "@/types";
import { MAX_PANES } from "@/app/usePaneGrid";
import type { Hint, Zone } from "@/lib/paneTree";

type Deps = {
  grid: boolean;
  panes: string[];
  visibleRef: React.RefObject<string[]>;
  setPanes: React.Dispatch<React.SetStateAction<string[]>>;
  setTabs: React.Dispatch<React.SetStateAction<Tab[]>>;
  setGrid: (on: boolean) => void;
  setView: (view: View) => void;
  setRepo: (repo: string | null) => void;
  setActiveId: (id: string | null) => void;
  setError: (message: string | null) => void;
  /** Split-tree moves: a pane beside another or in its place, and where the next new pane goes. */
  movePane: (id: string, to: string, zone: Zone) => void;
  swapPanes: (a: string, b: string) => void;
  hintRef: React.RefObject<Hint | null>;
};

/** The pane under the pointer and where on it a drop lands: an outer band of a side, or the middle. */
function dropAt(x: number, y: number): { over: string | null; zone: Zone } {
  const el = document
    .elementsFromPoint(x, y)
    .find((e) => e.closest("[data-pane]"))
    ?.closest("[data-pane]");
  if (!el) return { over: null, zone: "center" };
  const r = el.getBoundingClientRect();
  const fx = (x - r.left) / r.width;
  const fy = (y - r.top) / r.height;
  const edge = Math.min(fx, 1 - fx, fy, 1 - fy);
  const zone: Zone = edge > 0.25 ? "center" : edge === fx ? "left" : edge === 1 - fx ? "right" : edge === fy ? "top" : "bottom";
  return { over: el.getAttribute("data-pane"), zone };
}

/**
 * Moving panes: a pane dragged by its header and dropped on a side band of another goes beside it, in the middle the two
 * swap places. A tab row dragged from the sidebar does the same, and dropped elsewhere on the grid becomes a new pane. Pointer events, not HTML5 drag and drop: Tauri's file-drop
 * handler eats the latter in the webview.
 */
export function usePaneDrag(d: Deps) {
  const [drag, setDrag] = useState<{ from: string; over: string | null; zone: Zone } | null>(null);
  const [sideDrag, setSideDrag] = useState<{ tab: Tab; x: number; y: number; over: string | null; zone: Zone; grid: boolean } | null>(null);

  // The grab cursor follows the pointer over the whole window, not only the pane header it started on.
  const moving = !!(drag || sideDrag);
  useEffect(() => {
    setDragCursor(moving ? "grabbing" : null);
    return () => setDragCursor(null);
  }, [moving]);

  /** Swaps two panes of the grid, or puts `id` (from the sidebar) where `over` is. */
  function swapPanes(id: string, over: string) {
    d.setPanes((p) => {
      const next = [...(p.length ? p : d.visibleRef.current)];
      const [i, j] = [next.indexOf(id), next.indexOf(over)];
      if (j < 0) return next;
      if (i >= 0) [next[i], next[j]] = [next[j], next[i]];
      else next[j] = id;
      return next;
    });
  }

  function swapTabs(a: string, b: string) {
    d.setTabs((prev) => {
      const next = [...prev];
      const [i, j] = [next.findIndex((t) => t.id === a), next.findIndex((t) => t.id === b)];
      if (i >= 0 && j >= 0) [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  }

  function startPaneDrag(e: React.PointerEvent, id: string) {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    const [x0, y0] = [e.clientX, e.clientY];
    let moved = false;
    let over: string | null = null;
    let zone: Zone = "center";
    const move = (ev: PointerEvent) => {
      // A few pixels of wiggle is a click, not a drag.
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
      moved = true;
      const hit = dropAt(ev.clientX, ev.clientY);
      over = hit.over === id ? null : hit.over;
      zone = hit.zone;
      setDrag({ from: id, over, zone });
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", end);
      setDrag(null);
    };
    const up = () => {
      end();
      // The tab order follows too, so the sidebar and ⌘1–9 match what is on screen.
      if (!moved || !over) return;
      if (zone !== "center") return d.movePane(id, over, zone);
      if (d.grid) {
        swapPanes(id, over);
        d.swapPanes(id, over);
      }
      swapTabs(id, over);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", end);
  }

  /** Drags a tab row from the sidebar: dropped on a pane it takes that pane's place, dropped elsewhere on the grid it becomes a new pane. */
  function dragFromSidebar(tab: Tab, e: React.PointerEvent) {
    if (e.button !== 0) return;
    const [x0, y0] = [e.clientX, e.clientY];
    let moved = false;
    let last: { over: string | null; zone: Zone; grid: boolean } = { over: null, zone: "center", grid: false };
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 8) return;
      moved = true;
      // by its box, not by hit test: under Home or Agents the grid is inert, and a drop there still opens the tab in it
      const box = document.querySelector("[data-pane-grid]")?.getBoundingClientRect();
      const grid = !!box && ev.clientX >= box.left && ev.clientX < box.right && ev.clientY >= box.top && ev.clientY < box.bottom;
      last = { ...dropAt(ev.clientX, ev.clientY), grid };
      setSideDrag({ tab, x: ev.clientX, y: ev.clientY, ...last });
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", end);
      setSideDrag(null);
    };
    const up = () => {
      end();
      if (!moved || !last.grid) return;
      const current = d.panes.length ? d.panes : d.visibleRef.current;
      d.setGrid(true);
      d.setView("terminal");
      const inGrid = current.includes(tab.id);
      if (last.over && last.over !== tab.id && (last.zone === "center" || inGrid)) {
        if (last.zone !== "center") d.movePane(tab.id, last.over, last.zone);
        else {
          swapPanes(tab.id, last.over);
          if (inGrid) d.swapPanes(tab.id, last.over);
        }
      } else if (!inGrid) {
        if (current.length >= MAX_PANES) return d.setError(tr("Tối đa {max} pane. Đóng bớt tab rồi chia tiếp.", { max: MAX_PANES }));
        if (last.over && last.zone !== "center") d.hintRef.current = { id: tab.id, near: last.over, side: last.zone };
        d.setPanes([...current, tab.id]);
      }
      d.setRepo(tab.repo);
      d.setActiveId(tab.id);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", end);
  }

  return { drag, sideDrag, startPaneDrag, dragFromSidebar };
}
