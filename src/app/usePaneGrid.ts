import { useEffect, useRef, useState } from "react";
import { PANE_MIN_H, PANE_MIN_W, GAP, fit, layout, leaves, move, swap, sync, type Hint, type PaneNode, type Side, type Zone } from "@/lib/paneTree";
import type { Tab } from "@/types";

/** Panes the grid holds. */
export const MAX_PANES = 16;

const paneBox = (id: string) => document.querySelector(`[data-pane="${CSS.escape(id)}"]`)?.getBoundingClientRect();

/** The side a split of pane `id` takes: the one asked for while two minimum panes fit that way, else the way with more room. */
export function fitSide(id: string, side: Side): Side {
  const r = paneBox(id);
  if (!r) return side;
  const row = r.width / (2 * PANE_MIN_W + GAP);
  const col = r.height / (2 * PANE_MIN_H + GAP);
  if ((side === "right" ? row : col) >= 1) return side;
  return row >= col ? "right" : "bottom";
}

/** A pane with no place asked for goes beside the biggest pane, along its longer side counted in minimum panes. */
function biggest(tree: PaneNode): { near: string; side: Side } {
  let best = { near: leaves(tree).at(-1)!, side: "right" as Side, area: -1 };
  for (const id of leaves(tree)) {
    const r = paneBox(id);
    if (r && r.width * r.height > best.area)
      best = { near: id, side: r.width / PANE_MIN_W >= r.height / PANE_MIN_H ? "right" : "bottom", area: r.width * r.height };
  }
  return best;
}

/**
 * The pane grid's layout: which tabs are on screen and where. The grid shows the chosen panes (or the repo's tabs) up to
 * MAX_PANES, placed by a split tree (`lib/paneTree`); otherwise only the active tab.
 */
export function usePaneGrid(
  tabs: Tab[],
  shown: Tab[],
  active: Tab | undefined,
  grid: boolean,
  panes: string[],
  setPanes: (ids: string[]) => void,
  paneTree: PaneNode | null,
  setPaneTree: (tree: PaneNode | null) => void,
) {
  /** What is on screen and whether the grid is on, for handlers that run outside a render. */
  const visibleRef = useRef<string[]>([]);
  const gridRef = useRef(false);
  /** The pane that had focus last, which a tab picked from outside the grid replaces. */
  const lastPane = useRef<string | null>(null);
  /** Where the next new pane goes (a split), until it is in the tree. */
  const hintRef = useRef<Hint | null>(null);
  const byId = new Map(tabs.map((t) => [t.id, t]));
  const chosen = panes.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
  const visible = grid ? (chosen.length ? chosen.slice(0, MAX_PANES) : shown.slice(0, MAX_PANES)) : active ? [active] : [];
  // A tab picked outside the grid takes the place of the pane that had focus, so the active tab is never hidden.
  if (grid && active && !visible.includes(active)) {
    const slot = visible.findIndex((t) => t.id === lastPane.current);
    visible[slot >= 0 ? slot : Math.min(visible.length, MAX_PANES - 1)] = active;
  }
  if (grid && active) lastPane.current = active.id;
  // Keep that swap: the grid's panes follow what is on screen.
  const visibleIds = visible.map((t) => t.id).join();
  useEffect(() => {
    if (grid && chosen.length && visibleIds !== chosen.map((t) => t.id).join()) setPanes(visibleIds.split(","));
  }, [grid, visibleIds]);
  visibleRef.current = visible.map((t) => t.id);
  gridRef.current = grid;
  // The tree follows the grid's panes. With the grid off it is left alone, so turning the grid back on finds it.
  const tree = grid ? sync(paneTree, visibleRef.current, hintRef.current, biggest) : null;
  const treeRef = useRef(tree);
  treeRef.current = tree;
  useEffect(() => {
    if (!grid || tree === paneTree) return;
    if (hintRef.current && leaves(tree).includes(hintRef.current.id)) hintRef.current = null;
    setPaneTree(tree);
  }, [grid, tree]);
  // Size of the panes' box, so a small window can fit the panes (see `fit`) instead of scrolling.
  const boxRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const { width: w, height: h } = e.contentRect;
      setBox((b) => (Math.abs(b.w - w) < 1 && Math.abs(b.h - h) < 1 ? b : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const fitted = visible.length > 1 && tree ? (box.w > 0 ? fit(tree, box.w, box.h) : tree) : null;
  const shape = fitted ? layout(fitted) : null;
  /** Moves a pane onto another: beside it, or in its place. */
  const movePane = (id: string, to: string, zone: Zone) => treeRef.current && setPaneTree(move(treeRef.current, id, to, zone));
  const swapPanes = (a: string, b: string) => treeRef.current && setPaneTree(swap(treeRef.current, a, b));
  return {
    visible,
    /** The tree as shown, fitted to the box; divider drags start from it. */
    tree: fitted,
    shape,
    boxRef,
    hintRef,
    movePane,
    swapPanes,
    visibleRef,
    gridRef,
  };
}
