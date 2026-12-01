import { useLayoutEffect, useRef, useState } from "react";
import { routeEgo, routeKanban, type Rect, type Route } from "@/lib/flowRoute";
import { eventsSince, linkTone, type FlowEdge } from "@/lib/agentFlow";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { FlowLink } from "@/types";

/** Line colours, start → end of the gradient: theme tokens, so a line reads on every theme. */
export const LINE_COLORS: Record<string, [string, string]> = {
  next: ["var(--state-shell)", "var(--flow-ext)"],
  retry: ["var(--state-error)", "var(--flow-warm)"],
  loop: ["var(--state-waiting)", "var(--flow-gold)"],
  live: ["var(--state-busy)", "var(--flow-ext)"],
  ext: ["var(--flow-ext)", "var(--flow-ext-light)"],
  a2a: ["var(--state-busy)", "var(--flow-ext)"],
  msg: ["var(--flow-msg)", "var(--state-shell)"],
  held: ["var(--state-waiting)", "var(--flow-gold)"],
  error: ["var(--state-error)", "var(--flow-warm)"],
};

/** Gradient, arrow head and glow defs for one line. The gradient is in user space: a bounding-box one draws nothing on a flat line. */
function LineDefs({ id, d, x1, x2, tone }: { id: string; d: string; x1: number; x2: number; tone: string }) {
  const [a, b] = LINE_COLORS[tone];
  return (
    <defs key={d}>
      <linearGradient id={`${id}-g`} gradientUnits="userSpaceOnUse" x1={x1} y1={0} x2={x1 === x2 ? x1 + 1 : x2} y2={0}>
        <stop offset="0" stopColor={a} />
        <stop offset="1" stopColor={b} />
      </linearGradient>
      <marker id={`${id}-m`} viewBox="0 0 12 12" refX="10.5" refY="6" markerWidth="11" markerHeight="11" markerUnits="userSpaceOnUse" orient="auto">
        <path d="M2,2.2 L10.5,6 L2,9.8 L3.6,6 Z" fill={b} stroke={b} strokeWidth="1" strokeLinejoin="round" />
      </marker>
    </defs>
  );
}

/** A bright particle riding the line: a coloured glow with a white core. Hidden under reduced motion. */
function Spark({ d, color, dur, phase, big }: { d: string; color: string; dur: number; phase: number; big?: boolean }) {
  return (
    <g className="motion-reduce:hidden">
      <circle r={big ? 7 : 6} fill={color} opacity={0.55} filter="url(#flow-spark-blur)" />
      <circle r={big ? 3.2 : 2.6} fill={color} />
      <circle r={big ? 1.6 : 1.3} fill="#fff" />
      <animateMotion dur={`${dur}s`} begin={`${-phase * dur}s`} repeatCount="indefinite" path={d} />
    </g>
  );
}

const SharedDefs = () => (
  <defs>
    <filter id="flow-spark-blur" x="-100%" y="-100%" width="300%" height="300%">
      <feGaussianBlur stdDeviation="2.4" />
    </filter>
    <filter id="flow-line-glow" x="-50%" y="-50%" width="200%" height="200%">
      <feGaussianBlur stdDeviation="2.2" />
    </filter>
  </defs>
);

/** One routed line: glow, gradient stroke with an arrow head, two particles. `focus` brightens it, `dim` fades it. */
function Line(props: {
  id: string;
  d: string;
  x1: number;
  x2: number;
  tone: string;
  dashed?: "dot" | "dash";
  fast?: boolean;
  focus?: boolean;
  dim?: boolean;
  off?: boolean;
  width?: number;
}) {
  const { id, d, tone, fast, focus, dim, off } = props;
  return (
    <g className="transition-opacity duration-200" opacity={dim ? 0.14 : 1}>
      <LineDefs id={id} d={d} x1={props.x1} x2={props.x2} tone={tone} />
      <path d={d} fill="none" stroke={`url(#${id}-g)`} strokeWidth={6} filter="url(#flow-line-glow)" opacity={focus || fast ? 0.4 : 0} />
      <path
        d={d}
        fill="none"
        stroke={`url(#${id}-g)`}
        strokeWidth={focus ? 2.8 : (props.width ?? 2)}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={props.dashed === "dot" ? "2 6" : props.dashed === "dash" || off ? "6 6" : undefined}
        markerEnd={`url(#${id}-m)`}
        opacity={off ? 0.35 : focus ? 1 : 0.85}
      />
      {!off && (
        <>
          <Spark d={d} color={LINE_COLORS[tone][1]} dur={fast ? 1.6 : 3.2} phase={0} big={fast} />
          <Spark d={d} color={LINE_COLORS[tone][1]} dur={fast ? 1.6 : 3.2} phase={0.5} big={fast} />
        </>
      )}
    </g>
  );
}

/**
 * The kanban's link lines, drawn over the columns but routed only through the gaps, so they never cover a card. Measures
 * the cards (`data-flow-card`) and columns (`data-flow-col`) of its parent board when they change and when it resizes.
 */
export function WorkflowLines({
  edges,
  focus,
  layout,
}: {
  edges: FlowEdge[];
  focus: string | null;
  /** Changes whenever the cards or columns change, so the lines are routed again. */
  layout: string;
}) {
  const [routes, setRoutes] = useState<{ list: Route[]; w: number; h: number }>({ list: [], w: 0, h: 0 });
  const [size, setSize] = useState(0);
  const edgeKey = edges.map((e) => `${e.from}>${e.to}:${e.kind}`).join();
  // The board is this svg's parent: a parent's ref is not set yet when a child's layout effect first runs.
  const svg = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => {
    const el = svg.current?.parentElement;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize((n) => n + 1));
    ro.observe(el);
    el.querySelectorAll("[data-flow-col]").forEach((c) => ro.observe(c));
    return () => ro.disconnect();
  }, [layout]);
  useLayoutEffect(() => {
    const el = svg.current?.parentElement;
    if (!el) return;
    const C = el.getBoundingClientRect();
    const rel = (r: DOMRect): Rect => ({
      l: r.left - C.left + el.scrollLeft,
      r: r.right - C.left + el.scrollLeft,
      t: r.top - C.top + el.scrollTop,
      b: r.bottom - C.top + el.scrollTop,
    });
    const cols = [...el.querySelectorAll("[data-flow-col]")].map((c) => rel(c.getBoundingClientRect()));
    const cards: Record<string, { box: Rect; col: Rect }> = {};
    el.querySelectorAll<HTMLElement>("[data-flow-card]").forEach((c) => {
      const col = c.closest("[data-flow-col]");
      if (col) cards[c.dataset.flowCard!] = { box: rel(c.getBoundingClientRect()), col: rel(col.getBoundingClientRect()) };
    });
    const { routes: list, bottom } = routeKanban(
      cols,
      cards,
      edges.map((e) => ({ from: e.from, to: e.to, retry: e.kind === "retry" })),
    );
    const next = { list, w: el.scrollWidth, h: Math.max(el.scrollHeight, bottom + 24) };
    // oxlint-disable-next-line react/set-state-in-effect -- the routes come from where the browser laid the cards out
    setRoutes((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `edges` is rebuilt each render; `edgeKey` says when it changed
  }, [edgeKey, layout, size]);
  return (
    <svg ref={svg} aria-hidden className="pointer-events-none absolute top-0 left-0 z-20 overflow-visible" width={routes.w} height={routes.h}>
      <SharedDefs />
      {routes.list.map((r) => {
        // `routes` is from the last layout: after the board changes (another workflow chosen) it still names cards that are gone, until the layout effect runs.
        const e = edges.find((x) => x.from === r.from && x.to === r.to);
        if (!e) return null;
        const tone = e.live ? "live" : e.kind;
        const mine = !!focus && (r.from === focus || r.to === focus);
        return (
          <Line
            key={`${r.from}>${r.to}`}
            id={`wl-${r.from}-${r.to}`}
            d={r.d}
            x1={r.pts[0][0]}
            x2={r.pts[r.pts.length - 1][0]}
            tone={tone}
            dashed={e.kind === "loop" && !e.live ? "dash" : undefined}
            fast={e.live}
            focus={mine}
            dim={!!focus && !mine}
          />
        );
      })}
    </svg>
  );
}

const W = 900,
  NW = 190,
  NH = 40;

/**
 * The Links strip of one session: senders on the left, the session in the middle, receivers on the right. Lines use the
 * kanban's look; a link with an event in the last 5 minutes runs fast and glows. Clicking a node or a line picks the link.
 */
export function LinkGraph(props: {
  me: { title: string; sub: string; dot: string };
  ins: FlowLink[];
  outs: FlowLink[];
  picked: string | null;
  now: number;
  onPick: (id: string) => void;
}) {
  const { ins, outs, picked, now } = props;
  const [hover, setHover] = useState<string | null>(null);
  const focus = hover ?? picked;
  const H = Math.max(170, Math.max(ins.length, outs.length) * 50 + 40);
  const column = (n: number, x: number) =>
    Array.from({ length: n }, (_, i): Rect => ({ l: x, r: x + NW, t: H / 2 - (n * 50 - 10) / 2 + i * 50, b: H / 2 - (n * 50 - 10) / 2 + i * 50 + NH }));
  const left = column(ins.length, 20),
    right = column(outs.length, W - NW - 20);
  const me: Rect = { l: W / 2 - 110, r: W / 2 + 110, t: H / 2 - 26, b: H / 2 + 26 };
  const paths = routeEgo(me, left, right);
  const hot = (l: FlowLink) => l.events.some((e) => now - e.at < 5 * 60_000);
  const line = (l: FlowLink, d: string, x1: number, x2: number) => (
    <g key={l.id} onMouseEnter={() => setHover(l.id)} onMouseLeave={() => setHover(null)} onClick={() => props.onPick(l.id)} className="cursor-pointer">
      <Line
        id={`el-${l.id.replace(/[^\w-]/g, "_")}`}
        d={d}
        x1={x1}
        x2={x2}
        tone={linkTone(l)}
        dashed={l.kind === "msg" ? "dot" : undefined}
        fast={hot(l)}
        off={!l.on}
        focus={focus === l.id}
        dim={!!focus && focus !== l.id}
        width={1.8 + Math.min(eventsSince(l, now - 86_400_000), 4) * 0.35}
      />
      <path d={d} fill="none" stroke="transparent" strokeWidth={14}>
        <title>{l.name}</title>
      </path>
    </g>
  );
  const node = (r: Rect, title: string, sub: string, dot: string, id: string | null, extra?: string) => (
    <g
      key={`${id ?? "me"}-${r.t}`}
      data-link-node={id ?? undefined}
      className={cn(id && "cursor-pointer", "transition-opacity duration-200")}
      opacity={id && focus && focus !== id ? 0.4 : 1}
      onMouseEnter={id ? () => setHover(id) : undefined}
      onMouseLeave={id ? () => setHover(null) : undefined}
      onClick={id ? () => props.onPick(id) : undefined}
    >
      <rect x={r.l} y={r.t} width={r.r - r.l} height={r.b - r.t} rx={9} className={cn("fill-card stroke-border", extra)} strokeWidth={extra ? 1.5 : 1} />
      <circle cx={r.l + 13} cy={r.t + 15} r={4} fill={dot} />
      <text x={r.l + 24} y={r.t + 19} className="fill-foreground text-xs">
        {title.length > 24 ? `${title.slice(0, 23)}…` : title}
      </text>
      <text x={r.l + 13} y={r.t + 33} className="fill-muted-foreground text-(length:--text-2xs)">
        {sub.length > 30 ? `${sub.slice(0, 29)}…` : sub}
      </text>
    </g>
  );
  const dotOf = (end: FlowLink["from"]) => (end.tabId ? "var(--color-state-busy)" : LINE_COLORS.ext[0]);
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      style={{ height: H }}
      className="block w-full"
      role="img"
      aria-label={tr("Liên kết vào và ra của {title}", { title: props.me.title })}
    >
      <SharedDefs />
      <text x={20} y={14} className="fill-muted-foreground text-(length:--text-2xs) font-semibold tracking-wider">
        {tr("VÀO")}
      </text>
      <text x={W - 20} y={14} textAnchor="end" className="fill-muted-foreground text-(length:--text-2xs) font-semibold tracking-wider">
        {tr("RA")}
      </text>
      {ins.map((l, i) => line(l, paths.ins[i], left[i].r, me.l))}
      {outs.map((l, i) => line(l, paths.outs[i], me.r, right[i].l))}
      {ins.map((l, i) =>
        node(
          left[i],
          l.from.label,
          l.kind === "a2a" ? `${tr("gửi khi")} ${l.when ?? ""}` : tr(l.from.sub),
          dotOf(l.from),
          l.id,
          picked === l.id ? "stroke-foreground" : undefined,
        ),
      )}
      {outs.map((l, i) =>
        node(
          right[i],
          l.to.label,
          l.kind === "a2a" ? `${tr("nhận khi")} ${l.when ?? ""}` : tr(l.to.sub),
          dotOf(l.to),
          l.id,
          picked === l.id ? "stroke-foreground" : undefined,
        ),
      )}
      {node(me, props.me.title, props.me.sub, props.me.dot, null, "stroke-primary")}
      {ins.length === 0 && (
        <text x={20} y={H / 2} className="fill-muted-foreground text-(length:--text-caption)">
          {tr("không có liên kết vào")}
        </text>
      )}
      {outs.length === 0 && (
        <text x={W - 20} y={H / 2} textAnchor="end" className="fill-muted-foreground text-(length:--text-caption)">
          {tr("không có liên kết ra")}
        </text>
      )}
    </svg>
  );
}
