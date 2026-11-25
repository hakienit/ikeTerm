// Routes the link lines of the Agents view from measured boxes. Lines run only where no card is: the gaps between columns
// and the strip under the tallest one. Each card side spreads its lines over its own ports and each line gets its own lane,
// so lines never overlap and, in the shapes a workflow makes, never cross. Pure code: flowRoute.check.ts runs it under node.

export type Rect = { l: number; r: number; t: number; b: number };
export type Point = [number, number];
/** fwd: to a later column. retry: again in the same column. back: to the column just before. loop: to one farther back. */
export type RouteKind = "fwd" | "retry" | "back" | "loop";
export type RouteIn = { from: string; to: string };
export type Route = RouteIn & { type: RouteKind; pts: Point[]; d: string };
/** Lines stop this far from the box they enter, so the arrow head is not drawn over its border. */
export const ARROW_GAP = 4;

/** An orthogonal path through the points with rounded corners. */
export function orth(pts: Point[], r = 8): string {
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i - 1],
      [x, y] = pts[i],
      [x1, y1] = pts[i + 1];
    const k = Math.min(r, Math.hypot(x - x0, y - y0) / 2, Math.hypot(x1 - x, y1 - y) / 2);
    d += ` L${x - Math.sign(x - x0) * k} ${y - Math.sign(y - y0) * k} Q${x} ${y} ${x + Math.sign(x1 - x) * k} ${y + Math.sign(y1 - y) * k}`;
  }
  const [xe, ye] = pts[pts.length - 1];
  return `${d} L${xe} ${ye}`;
}

type Lane = { y0: number; y1: number };
/**
 * Lanes left → right for lines crossing a gap left → right (horizontal, vertical in the lane, horizontal). Of the lines going
 * down, the upper one turns last; of the lines going up, the lower one does. That order keeps any two of them from crossing.
 */
export function laneOrder<T extends Lane>(list: T[]): T[] {
  const score = (e: Lane) => (e.y1 > e.y0 ? -e.y0 : e.y1 < e.y0 ? e.y0 : 0);
  return [...list].sort((a, b) => score(a) - score(b));
}

type Edge = RouteIn & { type: RouteKind; p: Rect & { col: Rect }; q: Rect & { col: Rect }; out: number; in: number; lx: number; fy: number };
const mid = (r: Rect) => (r.t + r.b) / 2;

/**
 * Lines between cards on the kanban. `cards` maps a card id to its box and its column's box; `cols` are the column boxes.
 * A line whose card is missing is left out. Returns the routes and the lowest y they use.
 */
export function routeKanban(cols: Rect[], cards: Record<string, { box: Rect; col: Rect }>, links: (RouteIn & { retry?: boolean })[]) {
  const columns = [...cols].sort((a, b) => a.l - b.l);
  const floor = Math.max(...columns.map((c) => c.b)) + 16;
  const edges: Edge[] = [];
  for (const l of links) {
    const a = cards[l.from],
      b = cards[l.to];
    if (!a || !b) continue;
    const backward = b.box.l < a.box.l;
    const near = backward && !columns.some((c) => c.l > b.col.r + 1 && c.r < a.col.l - 1);
    const type: RouteKind = l.retry ? "retry" : backward ? (near ? "back" : "loop") : "fwd";
    edges.push({ ...l, type, p: { ...a.box, col: a.col }, q: { ...b.box, col: b.col }, out: 0, in: 0, lx: 0, fy: 0 });
  }
  // ports: each (card, side) spreads its lines evenly, ordered by where the other end sits
  const sides = new Map<string, { box: Rect; side: string; list: { e: Edge; role: "out" | "in"; other: number }[] }>();
  const port = (id: string, box: Rect, side: string, e: Edge, role: "out" | "in", other: number) => {
    const k = `${id}\u0000${side}`;
    if (!sides.has(k)) sides.set(k, { box, side, list: [] });
    sides.get(k)!.list.push({ e, role, other });
  };
  const SIDES: Record<RouteKind, [string, string]> = { fwd: ["R", "L"], retry: ["L", "L"], back: ["L", "R"], loop: ["B", "R"] };
  for (const e of edges) {
    const [o, i] = SIDES[e.type];
    port(e.from, e.p, o, e, "out", mid(e.q));
    port(e.to, e.q, i, e, "in", mid(e.p));
  }
  for (const { box, side, list } of sides.values()) {
    list
      .sort((a, b) => a.other - b.other)
      .forEach(({ e, role }, i) => {
        const f = (i + 1) / (list.length + 1);
        e[role] = side === "B" ? box.l + (box.r - box.l) * f : box.t + (box.b - box.t) * f;
      });
  }
  // lanes: the gap a line's vertical runs in, keyed by the left edge of the column on its right
  const gapAfter = (col: Rect) => columns.find((c) => c.l > col.r + 1) ?? { l: col.r + 48, r: col.r + 48, t: 0, b: 0 };
  const gapOf = (e: Edge) => (e.type === "fwd" ? e.q.col : e.type === "loop" ? gapAfter(e.q.col) : e.p.col);
  const gaps = new Map<number, { left: number; right: number; list: Edge[] }>();
  for (const e of edges) {
    const g = gapOf(e),
      key = Math.round(g.l);
    if (!gaps.has(key)) gaps.set(key, { right: g.l, left: columns.filter((c) => c.r < g.l).at(-1)?.r ?? g.l - 48, list: [] });
    gaps.get(key)!.list.push(e);
  }
  for (const g of gaps.values()) {
    const of = (t: RouteKind) => g.list.filter((e) => e.type === t);
    // left → right: loops climbing to their target (lower target nearest it), forward lines, short loops back (upper one
    // first), retries (widest outermost)
    const order = [
      ...of("loop").sort((a, b) => b.in - a.in),
      ...laneOrder(of("fwd").map((e) => Object.assign(e, { y0: e.out, y1: e.in }))),
      ...of("back").sort((a, b) => a.out - b.out),
      ...of("retry").sort((a, b) => Math.abs(b.in - b.out) - Math.abs(a.in - a.out)),
    ];
    order.forEach((e, i) => (e.lx = g.left + ((g.right - g.left) * (i + 1)) / (order.length + 1)));
  }
  // long loops: the one into the upper card runs on the higher floor, so two never cross
  edges
    .filter((e) => e.type === "loop")
    .sort((a, b) => a.in - b.in)
    .forEach((e, i) => (e.fy = floor + i * 10));
  const routes: Route[] = edges.map((e) => {
    const { p, q } = e;
    const pts: Point[] =
      e.type === "fwd"
        ? [
            [p.r, e.out],
            [e.lx, e.out],
            [e.lx, e.in],
            [q.l - ARROW_GAP, e.in],
          ]
        : e.type === "retry"
          ? [
              [p.l, e.out],
              [e.lx, e.out],
              [e.lx, e.in],
              [q.l - ARROW_GAP, e.in],
            ]
          : e.type === "back"
            ? [
                [p.l, e.out],
                [e.lx, e.out],
                [e.lx, e.in],
                [q.r + ARROW_GAP, e.in],
              ]
            : [
                [e.out, p.b],
                [e.out, e.fy],
                [e.lx, e.fy],
                [e.lx, e.in],
                [q.r + ARROW_GAP, e.in],
              ];
    return { from: e.from, to: e.to, type: e.type, pts, d: orth(pts) };
  });
  return { routes, bottom: Math.max(floor, ...edges.map((e) => e.fy)) };
}

/**
 * The Links strip: nodes on the left send into the session box `me`, nodes on the right receive from it. Each line meets
 * `me` at its own height, in the nodes' order, and turns in its own lane.
 */
export function routeEgo(me: Rect, ins: Rect[], outs: Rect[]): { ins: string[]; outs: string[] } {
  const side = (nodes: Rect[], dir: "in" | "out") => {
    const es = nodes.map((n, i) => {
      const port = me.t + ((me.b - me.t) * (i + 1)) / (nodes.length + 1);
      return dir === "in" ? { x0: n.r, y0: mid(n), x1: me.l - ARROW_GAP, y1: port, lx: 0 } : { x0: me.r, y0: port, x1: n.l - ARROW_GAP, y1: mid(n), lx: 0 };
    });
    laneOrder(es).forEach((e, k, all) => {
      const g0 = Math.min(e.x0, e.x1) + 24,
        g1 = Math.max(e.x0, e.x1) - 24;
      e.lx = g0 + ((g1 - g0) * (k + 1)) / (all.length + 1);
    });
    return es.map((e) =>
      orth(
        Math.abs(e.y0 - e.y1) < 0.5
          ? [
              [e.x0, e.y0],
              [e.x1, e.y1],
            ]
          : [
              [e.x0, e.y0],
              [e.lx, e.y0],
              [e.lx, e.y1],
              [e.x1, e.y1],
            ],
      ),
    );
  };
  return { ins: side(ins, "in"), outs: side(outs, "out") };
}
