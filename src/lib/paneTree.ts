/**
 * The pane grid's layout as a split tree: a leaf is one pane, a branch lays its children side by side (`row`) or stacked
 * (`col`), each taking a share of the branch. Every operation returns a new tree; a branch never holds one child or a
 * child of its own direction.
 */
export type PaneNode<T = string> = { pane: T } | { dir: "row" | "col"; kids: PaneNode<T>[]; sizes: number[] };
export type Side = "left" | "right" | "top" | "bottom";
/** Where a pane dropped on another lands: beside it on a side, or in its place (a swap). */
export type Zone = Side | "center";

/** Gap between panes, px: the grid's `gap-3.5`. */
export const GAP = 14;
/** Smallest pane, px: about 40 columns and 10 rows of a 13 px terminal. */
export const PANE_MIN_W = 320;
export const PANE_MIN_H = 200;

const equal = (n: number) => Array<number>(n).fill(1 / n);
const isLeaf = <T>(n: PaneNode<T>): n is { pane: T } => "pane" in n;

export const leaves = <T>(n: PaneNode<T> | null): T[] => (!n ? [] : isLeaf(n) ? [n.pane] : n.kids.flatMap((k) => leaves(k)));

/** A branch of `kids`, or the one kid alone; a kid of the same direction is merged in with its shares. */
function branch<T>(dir: "row" | "col", kids: PaneNode<T>[], sizes: number[]): PaneNode<T> | null {
  if (kids.length === 0) return null;
  if (kids.length === 1) return kids[0];
  const total = sizes.reduce((a, b) => a + b, 0);
  const flat: PaneNode<T>[] = [];
  const share: number[] = [];
  kids.forEach((k, i) => {
    const s = sizes[i] / total;
    if (!isLeaf(k) && k.dir === dir) {
      flat.push(...k.kids);
      share.push(...k.sizes.map((x) => x * s));
    } else {
      flat.push(k);
      share.push(s);
    }
  });
  return { dir, kids: flat, sizes: share };
}

/** The tree with each pane id mapped through `f`; panes it maps to null leave, and their branches close up. */
export function mapTree<A, B>(n: PaneNode<A> | null, f: (id: A) => B | null): PaneNode<B> | null {
  if (!n) return null;
  if (isLeaf(n)) {
    const id = f(n.pane);
    return id === null ? null : { pane: id };
  }
  // A pane that leaves gives its share to the one before it (the first gives it to the next), as tmux does.
  const kids: PaneNode<B>[] = [];
  const sizes: number[] = [];
  let carry = 0;
  n.kids.forEach((k, i) => {
    const m = mapTree(k, f);
    if (!m) {
      if (sizes.length) sizes[sizes.length - 1] += n.sizes[i];
      else carry += n.sizes[i];
      return;
    }
    kids.push(m);
    sizes.push(n.sizes[i] + carry);
    carry = 0;
  });
  return branch(n.dir, kids, sizes);
}

export const remove = (n: PaneNode | null, id: string) => mapTree(n, (x) => (x === id ? null : x));
export const swap = (n: PaneNode, a: string, b: string) => mapTree(n, (x) => (x === a ? b : x === b ? a : x))!;

/** Puts `add` beside pane `near` on `side`: a sibling in a branch of that direction, else `near` splits in two. */
export function insert(n: PaneNode, near: string, add: string, side: Side): PaneNode {
  const dir = side === "left" || side === "right" ? "row" : "col";
  const after = side === "right" || side === "bottom" ? 1 : 0;
  if (isLeaf(n)) return n.pane === near ? { dir, kids: after ? [n, { pane: add }] : [{ pane: add }, n], sizes: [0.5, 0.5] } : n;
  const i = n.kids.findIndex((k) => isLeaf(k) && k.pane === near);
  if (i >= 0 && n.dir === dir) {
    const kids = [...n.kids];
    const sizes = [...n.sizes];
    sizes[i] /= 2;
    kids.splice(i + after, 0, { pane: add });
    sizes.splice(i + after, 0, sizes[i]);
    return { ...n, kids, sizes };
  }
  return { ...n, kids: n.kids.map((k) => insert(k, near, add, side)) };
}

/** Moves pane `id` onto pane `to`: beside it, or (centre) the two swap places. */
export function move(n: PaneNode, id: string, to: string, zone: Zone): PaneNode {
  if (id === to) return n;
  if (zone === "center") return swap(n, id, to);
  const rest = remove(n, id);
  return rest ? insert(rest, to, id, zone) : n;
}

/** The starting layout for panes that have none: 2 side by side, 3 as Deck (one tall on the left), more in near-square rows of at most 4. */
export function initial(ids: string[]): PaneNode | null {
  if (ids.length === 3)
    return { dir: "row", kids: [{ pane: ids[0] }, { dir: "col", kids: [{ pane: ids[1] }, { pane: ids[2] }], sizes: [0.5, 0.5] }], sizes: [0.5, 0.5] };
  const cols = ids.length <= 4 ? 2 : Math.min(4, Math.ceil(Math.sqrt(ids.length)));
  const rows: PaneNode[] = [];
  for (let i = 0; i < ids.length; i += cols) {
    const r = ids.slice(i, i + cols).map((pane) => ({ pane }));
    rows.push(branch("row", r, equal(r.length))!);
  }
  return branch("col", rows, equal(rows.length));
}

/** Where the next pane without a place goes: beside `near` on `side`, consumed once the pane is in the tree. */
export type Hint = { id: string; near: string; side: Side };

/**
 * The tree brought in line with the panes on screen. A pane that left gives its place to one that came, pair by pair;
 * the rest leave, or come in by `hint`, else beside `fallback` (the biggest pane, picked by the caller). Unchanged
 * panes keep the same tree object.
 */
export function sync(tree: PaneNode | null, ids: string[], hint: Hint | null, fallback: (tree: PaneNode) => { near: string; side: Side }): PaneNode | null {
  const hinted = hint && ids.includes(hint.id) ? hint : null;
  let have = leaves(tree);
  if (!tree || !have.some((id) => ids.includes(id))) {
    tree = initial(ids.filter((id) => id !== hinted?.id));
    have = leaves(tree);
  }
  const gone = have.filter((id) => !ids.includes(id));
  const added = ids.filter((id) => !have.includes(id));
  if (gone.length === 0 && added.length === 0) return tree;
  const pairs = new Map<string, string>();
  for (const id of added) if (id !== hinted?.id && pairs.size < gone.length) pairs.set(gone[pairs.size], id);
  let next = mapTree(tree, (id) => (ids.includes(id) ? id : (pairs.get(id) ?? null)));
  for (const id of added) {
    if ([...pairs.values()].includes(id)) continue;
    if (!next) {
      next = { pane: id };
      continue;
    }
    const at = hinted?.id === id && leaves(next).includes(hinted.near) ? hinted : fallback(next);
    next = insert(next, at.near, id, at.side);
  }
  return next;
}

/** A length as a share of the grid box plus px, so the browser lays it out and a window resize re-renders nothing. */
export type Len = [frac: number, px: number];
export type Rect = { x: Len; y: Len; w: Len; h: Len };
export type Divider = {
  /** Child indexes from the root to the branch. */
  path: number[];
  /** Boundary between kids i-1 and i. */
  i: number;
  dir: "row" | "col";
  rect: Rect;
  /** Where the branch starts and the length its kids share, along `dir`. */
  origin: Len;
  free: Len;
};

const add = (a: Len, b: Len): Len => [a[0] + b[0], a[1] + b[1]];
const scale = (a: Len, s: number): Len => [a[0] * s, a[1] * s];
export const css = ([f, px]: Len) => `calc(${+(f * 100).toFixed(4)}% + ${+px.toFixed(2)}px)`;
export const toPx = ([f, px]: Len, box: number) => f * box + px;

/** Each pane's rect and each divider, for a box of any size. */
export function layout(tree: PaneNode | null) {
  const panes = new Map<string, Rect>();
  const dividers: Divider[] = [];
  const walk = (n: PaneNode, r: Rect, path: number[]) => {
    if (isLeaf(n)) return void panes.set(n.pane, r);
    const row = n.dir === "row";
    const free = add(row ? r.w : r.h, [0, -(n.kids.length - 1) * GAP]);
    const origin = row ? r.x : r.y;
    let at = origin;
    n.kids.forEach((k, j) => {
      const len = scale(free, n.sizes[j]);
      walk(k, row ? { ...r, x: at, w: len } : { ...r, y: at, h: len }, [...path, j]);
      at = add(at, len);
      if (j < n.kids.length - 1) {
        dividers.push({ path, i: j + 1, dir: n.dir, rect: row ? { ...r, x: at, w: [0, GAP] } : { ...r, y: at, h: [0, GAP] }, origin, free });
        at = add(at, [0, GAP]);
      }
    });
  };
  if (tree) walk(tree, { x: [0, 0], y: [0, 0], w: [1, 0], h: [1, 0] }, []);
  return { panes, dividers };
}

/** The smallest box the tree fits in with no pane under the minimum size, at the best shares, px. */
export function minSize(n: PaneNode | null): { w: number; h: number } {
  if (!n) return { w: 0, h: 0 };
  if (isLeaf(n)) return { w: PANE_MIN_W, h: PANE_MIN_H };
  const kids = n.kids.map(minSize);
  const gaps = (kids.length - 1) * GAP;
  const sum = (k: "w" | "h") => kids.reduce((a, b) => a + b[k], 0) + gaps;
  const max = (k: "w" | "h") => Math.max(...kids.map((x) => x[k]));
  return n.dir === "row" ? { w: sum("w"), h: max("h") } : { w: max("w"), h: sum("h") };
}

export function nodeAt(n: PaneNode, path: number[]): PaneNode {
  return path.reduce((cur, i) => (isLeaf(cur) ? cur : cur.kids[i]), n);
}

/** The tree with the branch at `path` given new shares. */
export function setSizes(n: PaneNode, path: number[], sizes: number[]): PaneNode {
  if (isLeaf(n)) return n;
  if (path.length === 0) return { ...n, sizes };
  return { ...n, kids: n.kids.map((k, i) => (i === path[0] ? setSizes(k, path.slice(1), sizes) : k)) };
}

/**
 * The tree as shown in a w×h box: a pane under the minimum size takes room from its siblings that have more, so a
 * small window shows every pane at a usable size without scrolling. When even that is not enough, all shrink alike.
 * Only the shown layout changes; the saved shares come back when the box grows.
 */
export function fit(n: PaneNode, w: number, h: number): PaneNode {
  if (isLeaf(n)) return n;
  const row = n.dir === "row";
  const free = (row ? w : h) - (n.kids.length - 1) * GAP;
  if (free <= 0) return n;
  const mins = n.kids.map((k) => (row ? minSize(k).w : minSize(k).h));
  const total = mins.reduce((a, b) => a + b, 0);
  const need = total > free ? mins.map((m) => (m * free) / total) : mins;
  const px = n.sizes.map((s) => s * free);
  const deficit = px.reduce((a, p, i) => a + Math.max(0, need[i] - p), 0);
  const spare = px.reduce((a, p, i) => a + Math.max(0, p - need[i]), 0);
  const out = px.map((p, i) => (p < need[i] ? need[i] : spare > 0 ? p - (deficit * (p - need[i])) / spare : p));
  return {
    ...n,
    sizes: out.map((p) => p / free),
    kids: n.kids.map((k, i) => fit(k, row ? out[i] : w, row ? h : out[i])),
  };
}
