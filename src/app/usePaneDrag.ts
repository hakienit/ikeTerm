import { useEffect, useState } from "react";
import type { View } from "@/components/TopBar";
import { tr } from "@/lib/i18n";
import { setDragCursor } from "@/lib/terminals";
import type { Tab } from "@/types";
import { MAX_PANES } from "@/app/usePaneGrid";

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
};

/**
 * Moving panes: a pane dragged by its header swaps places with the one it is dropped on, and a tab row dragged from the
 * sidebar takes a pane's place or becomes a new pane. Pointer events, not HTML5 drag and drop: Tauri's file-drop
 * handler eats the latter in the webview.
 */
export function usePaneDrag(d: Deps) {
  const [drag, setDrag] = useState<{ from: string; over: string | null } | null>(null);
  const [sideDrag, setSideDrag] = useState<{ tab: Tab; x: number; y: number; over: string | null; grid: boolean } | null>(null);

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
    const paneAt = (x: number, y: number) => {
      const hit = document.elementsFromPoint(x, y).find((el) => el.closest("[data-pane]"));
      return hit?.closest("[data-pane]")?.getAttribute("data-pane") ?? null;
    };
    const move = (ev: PointerEvent) => {
      // A few pixels of wiggle is a click, not a drag.
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
      moved = true;
      const hit = paneAt(ev.clientX, ev.clientY);
      over = hit === id ? null : hit;
      setDrag({ from: id, over });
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
      if (moved && over) {
        if (d.grid) swapPanes(id, over);
        swapTabs(id, over);
      }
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
    let last: { over: string | null; grid: boolean } = { over: null, grid: false };
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 8) return;
      moved = true;
      const els = document.elementsFromPoint(ev.clientX, ev.clientY);
      const pane =
        els
          .find((el) => el.closest("[data-pane]"))
          ?.closest("[data-pane]")
          ?.getAttribute("data-pane") ?? null;
      last = { over: pane, grid: els.some((el) => el.closest("[data-pane-grid]")) };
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
      if (last.over && last.over !== tab.id) swapPanes(tab.id, last.over);
      else if (!current.includes(tab.id)) {
        if (current.length >= MAX_PANES) return d.setError(tr("Tối đa {max} pane (lưới 4×4). Đóng bớt tab rồi chia tiếp.", { max: MAX_PANES }));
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
