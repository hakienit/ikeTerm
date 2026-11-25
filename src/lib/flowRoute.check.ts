// Run: node --experimental-strip-types src/lib/flowRoute.check.ts
import { laneOrder, routeEgo, routeKanban, type Point, type Rect } from "./flowRoute.ts";

const ok = (cond: boolean, what: string) => {
  if (!cond) throw new Error(what);
};

type Seg = [Point, Point];
const segs = (pts: Point[]): Seg[] => pts.slice(1).map((p, i) => [pts[i], p]);
const between = (v: number, a: number, b: number) => v > Math.min(a, b) + 0.5 && v < Math.max(a, b) - 0.5;
/** Two axis-aligned segments touch somewhere other than an end. */
function meets([a, b]: Seg, [c, d]: Seg): boolean {
  const av = a[0] === b[0],
    cv = c[0] === d[0];
  if (av && cv) return Math.abs(a[0] - c[0]) < 1 && (between(c[1], a[1], b[1]) || between(a[1], c[1], d[1]));
  if (!av && !cv) return Math.abs(a[1] - c[1]) < 1 && (between(c[0], a[0], b[0]) || between(a[0], c[0], d[0]));
  const [v, h] = av
    ? [
        [a, b],
        [c, d],
      ]
    : [
        [c, d],
        [a, b],
      ];
  return between(v[0][0], h[0][0], h[1][0]) && between(h[0][1], v[0][1], v[1][1]);
}
const inside = (p: Point, r: Rect) => p[0] > r.l + 1 && p[0] < r.r - 1 && p[1] > r.t + 1 && p[1] < r.b - 1;
function crossesBox([a, b]: Seg, r: Rect): boolean {
  for (let k = 1; k < 20; k++) if (inside([a[0] + ((b[0] - a[0]) * k) / 20, a[1] + ((b[1] - a[1]) * k) / 20], r)) return true;
  return false;
}

// The shape of a Workflow run with a retry and a Fix → Verify loop: Diagnose, Plan, Build ×2, Verify ×4, Fix, Retro.
const colW = 248,
  gap = 48,
  cardH = 100,
  cardGap = 8;
const col = (i: number, n: number): Rect => ({ l: 16 + i * (colW + gap), r: 16 + i * (colW + gap) + colW, t: 0, b: 40 + n * (cardH + cardGap) });
const counts = [1, 1, 2, 4, 1, 0];
const cols = counts.map((n, i) => col(i, n));
const cards: Record<string, { box: Rect; col: Rect }> = {};
const place = (id: string, c: number, row: number) =>
  (cards[id] = { box: { l: cols[c].l + 10, r: cols[c].r - 10, t: 36 + row * (cardH + cardGap), b: 36 + row * (cardH + cardGap) + cardH }, col: cols[c] });
place("d1", 0, 0);
place("p1", 1, 0);
place("b1", 2, 0);
place("b2", 2, 1);
place("v1", 3, 0);
place("v2", 3, 1);
place("v3", 3, 2);
place("v4", 3, 3);
place("f1", 4, 0);
const links = [
  { from: "d1", to: "p1" },
  { from: "p1", to: "b1" },
  { from: "b1", to: "b2", retry: true },
  { from: "b2", to: "v1" },
  { from: "b2", to: "v2" },
  { from: "v1", to: "f1" },
  { from: "v2", to: "f1" },
  { from: "f1", to: "v3" },
  { from: "f1", to: "v4" },
];
const { routes } = routeKanban(cols, cards, links);
ok(routes.length === links.length, "every link is routed");
ok(routes.find((r) => r.to === "b2")!.type === "retry", "same column after a failure is a retry");
ok(routes.find((r) => r.to === "v3")!.type === "back", "a loop to the column just before goes through the gap");
const boxes = Object.values(cards).map((c) => c.box);
for (const r of routes) for (const s of segs(r.pts)) ok(!boxes.some((b) => crossesBox(s, b)), `${r.from}→${r.to} runs through a card`);
for (let i = 0; i < routes.length; i++)
  for (let j = i + 1; j < routes.length; j++)
    for (const s of segs(routes[i].pts))
      for (const t of segs(routes[j].pts)) ok(!meets(s, t), `${routes[i].from}→${routes[i].to} meets ${routes[j].from}→${routes[j].to}`);

// A loop back over a column in between goes under the cards.
const far = routeKanban(cols, cards, [{ from: "f1", to: "b1" }]).routes[0];
ok(far.type === "loop" && far.pts[1][1] > Math.max(...cols.map((c) => c.b)), "a far loop runs under the columns");

// Lanes: of two lines going down, the upper one turns last (larger x); going up, the lower one does.
ok(
  laneOrder([
    { y0: 0, y1: 50 },
    { y0: 10, y1: 60 },
  ])[1].y0 === 0,
  "down: upper turns last",
);
ok(
  laneOrder([
    { y0: 60, y1: 10 },
    { y0: 50, y1: 0 },
  ])[1].y0 === 60,
  "up: lower turns last",
);

// Links strip: three in, two out, straight middle line, no two lines meeting.
const me: Rect = { l: 340, r: 560, t: 60, b: 112 };
const node = (x: number, y: number): Rect => ({ l: x, r: x + 190, t: y, b: y + 40 });
const ego = routeEgo(me, [node(20, 16), node(20, 66), node(20, 116)], [node(690, 41), node(690, 91)]);
ok(ego.ins.length === 3 && ego.outs.length === 2, "every ego link is routed");
console.log("flowRoute ok");
