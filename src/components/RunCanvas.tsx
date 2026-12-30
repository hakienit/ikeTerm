import { useEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from "react";
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
  type ReactFlowInstance,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { ArrowUp, Hourglass, ListChecks, LoaderCircle, Merge, Repeat, ShieldCheck, Split, User, ZoomIn, ZoomOut, type LucideIcon } from "lucide-react";
import { RunNodePanel } from "@/components/RunNodePanel";
import { RetryCountdown } from "@/components/RetryCountdown";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader } from "@/components/ui/empty";
import { tr } from "@/lib/i18n";
import {
  firstView,
  inView,
  keptView,
  layoutGraph,
  nodeMeta,
  nodeName,
  startNode,
  stateWord,
  whyWord,
  type NodeKind,
  type RunLayout,
  type RunNode,
  type RunNodes,
} from "@/lib/runGraph";
import { useRunLines, useRunNodes } from "@/lib/useRunNodes";
import { cn } from "@/lib/utils";
import type { WorkflowRun } from "@/lib/workflows";

/** Below this width the canvas puts the steps that go side by side one under another, and a node's panel takes its place. */
const NARROW = 480;
/** From this width the panel stands beside the canvas; between the two, under it. */
const BESIDE = 860;
const PAN = 40;

const ICONS: Record<NodeKind, LucideIcon> = {
  agent: User,
  fork: Split,
  join: Merge,
  loop: Repeat,
  wait: Hourglass,
  check: ListChecks,
  approval: ShieldCheck,
  push: ArrowUp,
};

type RunData = { node: RunNode; name: string; meta: string; open: boolean };
type BoxData = { label: string; group: boolean };

/** Where an edge starts and ends on a node. The path itself comes from the layout; React Flow only asks that the ends exist. */
const ends = (
  <>
    <Handle type="target" position={Position.Top} isConnectable={false} className="opacity-0" />
    <Handle type="source" position={Position.Bottom} isConnectable={false} className="opacity-0" />
  </>
);

function RunBox({ data: { node, name, meta, open } }: NodeProps<Node<RunData>>) {
  const look = stateWord(tr, node.state);
  const Icon = Object.hasOwn(ICONS, node.kind) ? ICONS[node.kind] : User;
  const pill = node.kind === "fork" || node.kind === "join";
  const spinner = look.spin && <LoaderCircle aria-hidden className="size-3 shrink-0 animate-spin motion-reduce:animate-none" />;
  return (
    <Card
      data-testid={`run-node-${node.id}`}
      tone={look.tone === "waiting" ? "warning" : look.tone === "error" ? "error" : "default"}
      className={cn(
        "flex size-full min-w-0 overflow-hidden px-2.5 group-focus-visible:ring-3 group-focus-visible:ring-ring/50",
        pill ? "items-center justify-between gap-1.5 rounded-full" : "flex-col justify-center gap-1",
        look.spin && "border-state-busy/50",
        open && "border-ring ring-2 ring-ring/40",
        ["pending", "skipped", "cancelled"].includes(node.state) && "text-muted-foreground",
      )}
    >
      <span className="flex min-w-0 items-center gap-1.5 text-xs font-semibold">
        <Icon aria-hidden className="size-3 shrink-0" />
        <span className="truncate">{name}</span>
      </span>
      {pill ? (
        <span className="flex shrink-0 items-center gap-1 text-(length:--text-2xs) text-muted-foreground">
          {spinner}
          {look.text}
        </span>
      ) : (
        <span className="flex min-w-0 items-center justify-between gap-1.5 text-(length:--text-2xs) text-muted-foreground">
          <Badge size="sm" variant={look.tone}>
            {spinner}
            {look.text}
          </Badge>
          {/* "skipped" alone would read as a failure before it */}
          <span className="truncate">
            {node.why === "condition" ? whyWord(tr, node.why) : meta}
            {node.state === "retry" && node.retry && (
              <>
                {meta && " · "}
                <RetryCountdown retry={node.retry} />
              </>
            )}
          </span>
        </span>
      )}
      {ends}
    </Card>
  );
}

/** A stage behind its nodes, or the "Song song" box around steps that do not fit one line. */
function FrameBox({ data }: NodeProps<Node<BoxData>>) {
  return (
    <Card tone="dashed" className={cn("size-full text-(length:--text-2xs) text-muted-foreground", data.group && "border-input text-right")}>
      <span className={cn("inline-block px-2.5", data.group ? "align-top leading-3.5" : "py-1 font-semibold")}>{data.label}</span>
    </Card>
  );
}

function RunEdge({ data }: EdgeProps<Edge<{ d: string; back: boolean }>>) {
  return data ? <BaseEdge path={data.d} style={{ stroke: "var(--color-muted-foreground)", strokeDasharray: data.back ? "4 4" : undefined }} /> : null;
}

const nodeTypes = { run: RunBox, frame: FrameBox };
const edgeTypes = { run: RunEdge };

/** Nothing of React Flow's own words: what is not a button of ours has no English text for a screen reader. */
const QUIET = { "aria-roledescription": undefined, "aria-describedby": undefined };

function flow(data: RunNodes, layout: RunLayout) {
  const byId = new Map(data.nodes.map((n) => [n.id, n]));
  const frame = (id: string, label: string, group: boolean, b: { x: number; y: number; w: number; h: number }): Node => ({
    id,
    type: "frame",
    position: { x: b.x, y: b.y },
    width: b.w,
    height: b.h,
    data: { label, group },
    focusable: false,
    domAttributes: QUIET,
  });
  const nodes: Node[] = [
    ...layout.stages.map((s) => frame(`stage ${s.id}`, s.name, false, s)),
    ...layout.groups.map((g, i) => frame(`group ${i}`, tr("Song song"), true, g)),
    // in the layout's order: Tab goes stage by stage, rank by rank
    ...layout.nodes.map((b): Node => {
      const node = byId.get(b.id)!;
      const name = nodeName(tr, node, data.roles);
      const meta = nodeMeta(tr, node, data.roles);
      const said = [name, stateWord(tr, node.state).text, meta, node.why && whyWord(tr, node.why)].filter(Boolean).join(", ");
      return {
        id: b.id,
        type: "run",
        position: { x: b.x, y: b.y },
        width: b.w,
        height: b.h,
        data: { node, name, meta, open: false },
        ariaLabel: said,
        className: "group rounded-xl outline-none",
        ariaRole: "button",
        domAttributes: { ...QUIET, title: said, "aria-expanded": false },
      };
    }),
  ];
  const edges: Edge[] = layout.edges.map((e) => ({
    id: `${e.from} ${e.to}`,
    source: e.from,
    target: e.to,
    type: "run",
    data: { d: e.d, back: e.back },
    domAttributes: { "aria-hidden": true },
  }));
  return { nodes, edges };
}

type Props = {
  hostId: string;
  run: WorkflowRun;
  /** The host is not ready. */
  off: boolean;
  /** What a person can answer at a node: the list's own pieces, so there is one way to approve. */
  actions: (node: RunNode) => ReactNode;
};

/** "Sơ đồ" of a run (V5-5): the graph the host answers with, drawn, and read again when the run says it moved. A node opens its panel. */
export function RunCanvas({ hostId, run, off, actions }: Props) {
  const { data, error, old, down, refresh } = useRunNodes(hostId, run);
  const box = useRef<HTMLDivElement>(null);
  const rf = useRef<ReactFlowInstance | null>(null);
  // React Flow hands itself over (`onInit`) a moment after the drawing is there: the view is placed again then
  const [ready, setReady] = useState(false);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const drawn = !!data?.nodes.length;
  // "Làm mới" above no drawing goes when the drawing comes: the focus it had goes to the drawing
  const pressed = useRef(false);
  useEffect(() => {
    if (drawn && pressed.current && document.activeElement === document.body) box.current?.focus();
    if (drawn) pressed.current = false;
  }, [drawn]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const watch = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    watch.observe(el);
    return () => watch.disconnect();
  }, [drawn]);

  const narrow = size.w > 0 && size.w < NARROW;
  // the names of the stages only: every read of the run makes new objects, and the drawing stays
  const names = JSON.stringify(run.stages.map((s) => ({ id: s.id, name: s.name })));
  const layout = useMemo(() => data && layoutGraph(data, JSON.parse(names), narrow), [data, names, narrow]);
  // the node whose panel is open
  const [open, setOpen] = useState<string | null>(null);
  const opened = data?.nodes.find((n) => n.id === open);
  const drawing = useMemo(() => data && layout && flow(data, layout), [data, layout]);
  // only the open node's own object changes: React Flow draws that one again, not all of them
  const graph = useMemo(
    () =>
      drawing && {
        ...drawing,
        nodes: drawing.nodes.map((n) =>
          n.id === open ? { ...n, data: { ...n.data, open: true }, domAttributes: { ...n.domAttributes, "aria-expanded": true } } : n,
        ),
      },
    [drawing, open],
  );
  const history = useRunLines(hostId, run, !!opened && ["agent", "wait", "loop"].includes(opened.kind));

  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const watch = new ResizeObserver(() => setWidth(el.clientWidth));
    watch.observe(el);
    return () => watch.disconnect();
  }, [drawn]);

  // closed: the focus goes back to the node
  const returnTo = useRef<string | null>(null);
  useEffect(() => {
    if (open || !returnTo.current) return;
    box.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(returnTo.current)}"]`)?.focus();
    returnTo.current = null;
  }, [open]);
  const close = () => {
    returnTo.current = open;
    setOpen(null);
  };
  // the panel takes room from the canvas: what was in the middle stays there, and the open node stays in sight. The other form (side by side, or
  // stacked) only moves the nodes of the same drawing, so the focus stays on its node: there what was looked at keeps its height
  const wide = useRef(0);
  const drawnBefore = useRef(layout);
  useEffect(() => {
    const flow = rf.current;
    if (!flow || !layout) return;
    const before = wide.current;
    wide.current = size.w;
    const at = flow.getViewport();
    const held = box.current?.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.id : undefined;
    let next = at;
    // the first time here: a panel opened, a node focused or a narrower window may have come before React Flow was ready
    if (!before) next = firstView(layout, held ?? open ?? startNode(layout, data!.nodes), size.w, size.h);
    else if (before < NARROW !== narrow && drawnBefore.current) {
      next = keptView(drawnBefore.current, layout, at, size.w, size.h, held ?? open ?? undefined);
    } else {
      if (before && size.w !== before) next = { ...at, x: at.x + (size.w - before) / 2 };
      const b = layout.nodes.find((n) => n.id === open);
      if (b) next = inView(b, next, size.w, size.h);
    }
    if (next !== at) void flow.setViewport(next);
  }, [open, size.w, ready]); // eslint-disable-line react-hooks/exhaustive-deps
  // after the effect above, which reads the drawing as it was
  useEffect(() => void (drawnBefore.current = layout), [layout]);

  if (old)
    return (
      <Alert variant="warning" data-testid="run-graph-old">
        <AlertDescription className="text-xs">
          {tr("Host này chưa vẽ được sơ đồ của lần chạy. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.")}
        </AlertDescription>
      </Alert>
    );
  const failed = (down || error) && (
    <Alert variant={down ? "warning" : "destructive"} data-testid="run-graph-error">
      <AlertDescription className="text-xs">{down ? tr("Host chưa sẵn sàng.") : tr("Chưa đọc được sơ đồ: {message}", { message: error! })}</AlertDescription>
    </Alert>
  );
  const again = (
    <Button
      size="xs"
      variant="outline"
      onClick={() => {
        pressed.current = !drawn;
        refresh();
      }}
    >
      {tr("Làm mới")}
    </Button>
  );
  if (!data && !failed)
    return (
      <p role="status" className="py-8 text-center text-sm text-muted-foreground">
        {tr("Đang đọc sơ đồ…")}
      </p>
    );
  // one shape for the error and the empty run: the button stays where it is, and keeps the focus, from one to the other
  if (!data || !layout || !graph || !drawn)
    return (
      <div className="grid justify-items-start gap-2">
        {failed}
        {data && (
          <Empty className="justify-self-stretch">
            <EmptyHeader>
              <EmptyDescription>{tr("Lần chạy này không có nút nào.")}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
        {again}
      </div>
    );

  const view = () => firstView(layout, startNode(layout, data.nodes), size.w, size.h);
  /** The box `b` near the top of the canvas, at the size a node is read at. */
  const show = (b: { y: number }) => {
    const { zoom } = view();
    void rf.current?.setViewport({ x: (size.w - layout.w * zoom) / 2, y: size.h / 4 - b.y * zoom, zoom });
  };
  const home = () => void rf.current?.setViewport(firstView(layout, undefined, size.w, size.h));
  const running = layout.nodes.find((b) => data.nodes.some((n) => n.id === b.id && n.state === "running"));
  const tall = layout.h > size.h;

  /** A node the keyboard lands on is shown whole. React Flow's own rule pans only when none of it is in sight. */
  function onFocus(e: FocusEvent) {
    const node = e.target as HTMLElement;
    const b = layout!.nodes.find((n) => n.id === node.dataset.id);
    const flow = rf.current;
    if (!b || !flow || !node.matches(":focus-visible")) return;
    const at = flow.getViewport();
    const next = inView(b, at, size.w, size.h);
    if (next !== at) void flow.setViewport(next);
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const id = (e.target as HTMLElement).dataset.id;
    // opening asks nothing of React Flow, which hands itself over (`onInit`) a moment after its nodes can take a key
    if (id && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      setOpen(id);
      return;
    }
    const flow = rf.current;
    if (!flow) return;
    const move = { ArrowUp: [0, PAN], ArrowDown: [0, -PAN], ArrowLeft: [PAN, 0], ArrowRight: [-PAN, 0] }[e.key];
    const at = flow.getViewport();
    if (move) void flow.setViewport({ ...at, x: at.x + move[0], y: at.y + move[1] });
    else if (e.key === "+" || e.key === "=") void flow.zoomIn();
    else if (e.key === "-") void flow.zoomOut();
    else if (e.key === "0") home();
    else return;
    e.preventDefault();
  }

  const replace = !!opened && width < NARROW;
  // Escape closes the panel from anywhere in it or in the drawing; a note being typed is not thrown away by it
  function onEscape(e: KeyboardEvent) {
    // wherever the focus stands, on "Đã xong" too
    if (e.key !== "Escape" || !opened || [...e.currentTarget.querySelectorAll("textarea")].some((t) => t.value)) return;
    e.preventDefault();
    e.stopPropagation();
    close();
  }

  return (
    <div
      ref={root}
      role="presentation"
      onKeyDown={onEscape}
      className={cn("grid min-w-0 grid-cols-1 items-start gap-2", opened && width >= BESIDE && "grid-cols-[minmax(0,1fr)_22rem]")}
    >
      {/* over both forms: a drawing that could not be read anew must not look current */}
      {failed && <div className="col-span-full">{failed}</div>}
      {/* kept at its size while the panel stands in its place, so that it comes back where it was */}
      <div className={cn("grid min-w-0 grid-cols-1 gap-2", replace && "h-0 overflow-hidden")} inert={replace}>
        {tall && layout.stages.length > 1 && (
          <nav aria-label={tr("Nhảy tới giai đoạn")} className="flex max-h-14 flex-wrap gap-1 overflow-y-auto">
            {layout.stages.map((s) => (
              <Button key={s.id} size="xs" variant="ghost" onClick={() => show(s)}>
                {s.name || s.id}
              </Button>
            ))}
          </nav>
        )}
        <Card
          ref={box}
          tone="inset"
          data-testid="run-canvas"
          role="group"
          aria-label={tr("Sơ đồ lần chạy")}
          tabIndex={0}
          onKeyDown={onKeyDown}
          onFocus={onFocus}
          className="h-[32rem] overflow-hidden outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {size.w > 0 && (
            <ReactFlow
              nodes={graph.nodes}
              edges={graph.edges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              defaultViewport={view()}
              onInit={(flow) => {
                rf.current = flow;
                setReady(true);
              }}
              onNodeClick={(_, n) => n.type === "run" && setOpen(n.id)}
              minZoom={0.3}
              maxZoom={1.5}
              nodesDraggable={false}
              nodesConnectable={false}
              elementsSelectable={false}
              autoPanOnNodeFocus={false}
              edgesFocusable={false}
              deleteKeyCode={null}
              proOptions={{ hideAttribution: true }}
            >
              <Background variant={BackgroundVariant.Dots} gap={18} />
            </ReactFlow>
          )}
        </Card>
        <div className="flex flex-wrap items-center gap-1">
          <Button size="icon-xs" variant="outline" aria-label={tr("Phóng to")} title={tr("Phóng to")} onClick={() => void rf.current?.zoomIn()}>
            <ZoomIn />
          </Button>
          <Button size="icon-xs" variant="outline" aria-label={tr("Thu nhỏ")} title={tr("Thu nhỏ")} onClick={() => void rf.current?.zoomOut()}>
            <ZoomOut />
          </Button>
          <Button size="xs" variant="outline" onClick={home}>
            {tr("Về đầu")}
          </Button>
          {tall && running && (
            <Button size="xs" variant="outline" onClick={() => show(running)}>
              {tr("Tới nút đang chạy")}
            </Button>
          )}
          {again}
        </div>
      </div>
      {opened && (
        <RunNodePanel
          key={opened.id}
          hostId={hostId}
          run={run}
          condition={data.conditions?.find((c) => c.stage === opened.stage)}
          node={opened}
          roles={data.roles}
          ids={new Set(data.nodes.map((n) => n.id))}
          history={history}
          narrow={replace}
          off={off}
          actions={actions(opened)}
          onClose={close}
        />
      )}
    </div>
  );
}
