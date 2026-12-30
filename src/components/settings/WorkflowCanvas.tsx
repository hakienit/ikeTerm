import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { useMemo } from "react";
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
  type NodeTypes,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Empty, EmptyDescription } from "@/components/ui/empty";
import { StageEditor, type CheckField } from "@/components/settings/StageEditor";
import { moveStage, withChecks, type FrameworkWorkflow, type Role, type Stage } from "@/lib/framework";
import { tr } from "@/lib/i18n";
import { READABLE } from "@/lib/runGraph";
import { layoutStages, reorderByY, stageHeight } from "@/lib/workflowLayout";
import { cn } from "@/lib/utils";

const WIDTH = 300;
const CAP_H = 40;
const CAP_GAP = 36;

type StageData = { stage: Stage; index: number; roles: Role[]; selected: boolean };
type CapData = { label: string; tone: "start" | "pm" | "end" };

const roleName = (roles: Role[], id: string) => roles.find((r) => r.id === id)?.name ?? "?";

/** One stage as a node: its name, how it runs, its steps with their roles, the fix loop and the gate. */
function StageNode({ data }: NodeProps<Node<StageData>>) {
  const { stage: s, index, roles, selected } = data;
  return (
    <Card
      role="group"
      aria-label={`${tr("Giai đoạn")} ${index + 1}: ${s.name || "?"}`}
      className={cn("grid gap-1.5 px-3 py-2 text-xs shadow-sm", selected ? "border-ring ring-2 ring-ring/40" : "border-border")}
      style={{ width: WIDTH, minHeight: stageHeight(s) - 16 }}
    >
      <Handle type="target" position={Position.Top} isConnectable={false} className="opacity-0" />
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="grid size-5 place-items-center rounded-full border text-(length:--text-caption) text-muted-foreground">{index + 1}</span>
        <b className="min-w-0 flex-1 truncate text-(length:--text-compact)">{s.name || tr("(chưa đặt tên)")}</b>
        <Badge variant="outline" className="border px-1.5 text-(length:--text-2xs) text-muted-foreground">
          {s.arrangement === "parallel" ? tr("Song song") : tr("Tuần tự")}
        </Badge>
        <span
          className={cn(
            "rounded-full border px-1.5 text-(length:--text-2xs)",
            s.mode === "manual" ? "border-state-waiting/40 text-state-waiting" : "text-state-busy",
          )}
        >
          {s.mode === "manual" ? tr("chờ tôi") : tr("tự động")}
        </span>
      </div>
      <div className={cn("grid gap-1", s.arrangement === "parallel" && "grid-cols-2")}>
        {s.steps.map((p) => (
          <Card tone="inset" key={p.id} className="min-w-0 rounded-lg px-2 py-1">
            <div className="truncate font-semibold">{roleName(roles, p.role)}</div>
            <div className="truncate text-(length:--text-caption) text-muted-foreground">{p.task}</div>
          </Card>
        ))}
      </div>
      {s.fixLoop && (
        <div className="text-(length:--text-caption) text-muted-foreground">
          ↻ {tr("Vòng sửa")}: {roleName(roles, s.fixLoop.fixer)} · {tr("tối đa")} {s.fixLoop.max} {tr("vòng")}
        </div>
      )}
      <Handle type="source" position={Position.Bottom} isConnectable={false} className="opacity-0" />
    </Card>
  );
}

/** The fixed ends of the chain: the request, the PM / Orchestrator (the user's Claude tab) and the result. */
function CapNode({ data }: NodeProps<Node<CapData>>) {
  return (
    <Card
      className={cn(
        "px-3 py-2 text-center text-xs font-semibold",
        data.tone === "start" && "bg-state-shell/8",
        data.tone === "pm" && "border-ring/40 bg-ring/8",
        data.tone === "end" && "bg-state-busy/8",
      )}
      style={{ width: WIDTH }}
    >
      <Handle type="target" position={Position.Top} isConnectable={false} className="opacity-0" />
      {data.label}
      <Handle type="source" position={Position.Bottom} isConnectable={false} className="opacity-0" />
    </Card>
  );
}

const nodeTypes: NodeTypes = { stage: StageNode, cap: CapNode };

type Props = {
  workflow: FrameworkWorkflow;
  roles: Role[];
  checks: CheckField;
  /** Why this machine's host takes no conditions now. */
  conditionsOff?: string;
  retriesOff?: string;
  /** Replaces the workflow being edited: the form and the diagram share it, so each shows the other's change. */
  onChange: (next: FrameworkWorkflow) => void;
  selected: string | null;
  onSelect: (stageId: string | null) => void;
};

/**
 * The workflow as a diagram: a chain of stage nodes under the request and the PM / Orchestrator, ending in the result.
 * Drag a node up or down to reorder the stages; click one to edit it beside the diagram; add a stage with a role from the
 * bar. The nodes are laid out from the stages, so the diagram never holds a state of its own.
 */
export function WorkflowCanvas({ workflow: w, roles, checks, conditionsOff, retriesOff, onChange, selected, onSelect }: Props) {
  const stages = w.stages;
  const { nodes, edges } = useMemo(() => {
    const at = layoutStages(stages);
    const top = 2 * (CAP_H + CAP_GAP);
    const nodes: Node[] = [
      {
        id: "cap:start",
        type: "cap",
        position: { x: 0, y: 0 },
        data: { label: tr("Yêu cầu của người dùng · ticket"), tone: "start" },
        draggable: false,
        selectable: false,
      },
      {
        id: "cap:pm",
        type: "cap",
        position: { x: 0, y: CAP_H + CAP_GAP },
        data: { label: tr("PM / Orchestrator · tab Claude của bạn"), tone: "pm" },
        draggable: false,
        selectable: false,
      },
      ...stages.map<Node>((s, i) => ({
        id: s.id,
        type: "stage",
        position: { x: 0, y: top + at[i].y },
        data: { stage: s, index: i, roles, selected: selected === s.id },
        selected: selected === s.id,
      })),
    ];
    const last = at.length ? top + at[at.length - 1].y + stageHeight(stages[stages.length - 1]) + CAP_GAP : top;
    nodes.push({
      id: "cap:end",
      type: "cap",
      position: { x: 0, y: last },
      data: { label: tr("Website chạy được + source code + báo cáo test · đóng ticket"), tone: "end" },
      draggable: false,
      selectable: false,
    });
    const chain = ["cap:start", "cap:pm", ...stages.map((s) => s.id), "cap:end"];
    const edges: Edge[] = chain.slice(1).map((target, i) => {
      const prev = stages.find((s) => s.id === chain[i]);
      // the gate mark, and the push mark beside it: the edge out of a stage that ends in a push
      const marks = [prev?.gate.trim() ? `⛨ ${prev.gate}` : "", prev?.push ? `⛨ ${tr("Push cần duyệt")}` : ""].filter(Boolean).join(" · ");
      return {
        id: `${chain[i]}->${target}`,
        source: chain[i],
        target,
        label: marks ? marks : undefined,
        labelStyle: { fontSize: 11, fill: "var(--color-state-waiting)" },
        labelBgStyle: { fill: "var(--color-card)" },
        style: { stroke: marks ? "var(--color-state-waiting)" : "var(--color-muted-foreground)" },
        markerEnd: { type: MarkerType.ArrowClosed },
        selectable: false,
      };
    });
    return { nodes, edges };
  }, [stages, roles, selected]);

  const index = selected ? stages.findIndex((s) => s.id === selected) : -1;
  const setStage = (i: number, patch: Partial<Stage>) =>
    onChange({ ...w, stages: stages.map((s, j) => (j === i ? withChecks({ ...s, ...patch }, patch.checks ?? s.checks ?? []) : s)) });
  const move = (i: number, d: -1 | 1) => onChange({ ...w, stages: moveStage(stages, i, d) });
  const top = 2 * (CAP_H + CAP_GAP);

  return (
    <div className="@container grid gap-3">
      <div className="grid grid-cols-1 items-start gap-3 @4xl:grid-cols-[minmax(0,1fr)_26rem]">
        <Card tone="inset" data-testid="workflow-canvas" className="h-[42rem] overflow-hidden" aria-label={tr("Sơ đồ quy trình")}>
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            fitView
            // a long chain fitted whole shrinks its text out of reading: stop at a readable size and start at the top
            fitViewOptions={{ padding: 0.15, minZoom: READABLE }}
            onInit={(rf) =>
              requestAnimationFrame(() => {
                const v = rf.getViewport();
                if (v.zoom > READABLE + 0.001) return;
                const b = rf.getNodesBounds(rf.getNodes());
                void rf.setViewport({ x: v.x, y: 24 - b.y * v.zoom, zoom: v.zoom });
              })
            }
            minZoom={0.3}
            maxZoom={1.5}
            nodesConnectable={false}
            edgesFocusable={false}
            proOptions={{ hideAttribution: true }}
            onNodeClick={(_, n) => onSelect(n.type === "stage" ? n.id : null)}
            onPaneClick={() => onSelect(null)}
            onNodeDragStop={(_, n) => {
              if (n.type !== "stage") return;
              const next = reorderByY(stages, { [n.id]: n.position.y - top });
              if (next.some((s, i) => s.id !== stages[i].id)) onChange({ ...w, stages: next });
            }}
          >
            <Background variant={BackgroundVariant.Dots} gap={18} />
            <Controls showInteractive={false} />
          </ReactFlow>
        </Card>
        <div>
          {index >= 0 ? (
            <StageEditor
              key={stages[index].id}
              stage={stages[index]}
              index={index}
              total={stages.length}
              roles={roles}
              checks={checks}
              conditions={{ off: conditionsOff, stages }}
              retries={{ off: retriesOff }}
              onChange={(patch) => setStage(index, patch)}
              onMove={(d) => move(index, d)}
              onDelete={() => (onChange({ ...w, stages: stages.filter((_, j) => j !== index) }), onSelect(null))}
            />
          ) : (
            <Empty className="border p-4">
              <EmptyDescription className="text-xs">{tr("Bấm một giai đoạn trên sơ đồ để sửa. Kéo giai đoạn lên hoặc xuống để đổi thứ tự.")}</EmptyDescription>
            </Empty>
          )}
        </div>
      </div>
    </div>
  );
}
