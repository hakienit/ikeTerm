/**
 * Two ended runs of one workflow beside each other (docs/v5-run-canvas-spec.md, section 15): which runs can be chosen, which node stands beside
 * which, and the sums. A figure nobody knows is left out, never 0.
 */
import type { Tr } from "./automaticStop.ts";
import type { NodeTry, RunNode, RunNodes } from "./runGraph.ts";
import type { WorkflowRun } from "./workflows.ts";

export type Findings = { blocker: number; high: number; medium: number; low: number };
export type RunCompare = { changed: boolean; findings: Findings; withFindings: Findings };

export const SEVERITIES = ["blocker", "high", "medium", "low"] as const;

/** The most runs `wfrun.list` gives at once; a list that long may have left older ones out. */
export const LIST_LIMIT = 200;

/** The runs `id` can be compared with: the others that have ended, newest first. */
export const others = (runs: readonly WorkflowRun[], id: string): WorkflowRun[] =>
  runs.filter((r) => r.id !== id && r.state !== "running").sort((a, b) => b.createdAt.localeCompare(a.createdAt));

/** "26/12 09:10", as this machine's clock has it. */
export function shortTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const two = (n: number) => String(n).padStart(2, "0");
  return `${two(d.getDate())}/${two(d.getMonth() + 1)} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

export type NodePair = { id: string; a?: RunNode; b?: RunNode };

/** `a` as it is, with what only `b` has, each after the one it follows there. */
function merge(a: readonly string[], b: readonly string[]): string[] {
  const out = [...a];
  let at = -1;
  for (const x of b) {
    const i = out.indexOf(x);
    if (i < 0) out.splice(++at, 0, x);
    else at = i;
  }
  return out;
}

/** One row per node id (15.2): stages and, inside a stage, nodes in the order of `a`; what only `b` has comes after what it follows there. */
export function pairNodes(a: RunNodes, b: RunNodes): NodePair[] {
  const [inA, inB] = [a, b].map((g) => new Map(g.nodes.map((n) => [n.id, n])));
  const stages = merge([...new Set(a.nodes.map((n) => n.stage))], [...new Set(b.nodes.map((n) => n.stage))]);
  const rank = (p: NodePair) => stages.indexOf((p.a ?? p.b)!.stage);
  // the sort is stable: it only brings the rows of one stage together
  return merge([...inA.keys()], [...inB.keys()])
    .map((id): NodePair => ({ id, ...(inA.has(id) && { a: inA.get(id) }), ...(inB.has(id) && { b: inB.get(id) }) }))
    .sort((p, q) => rank(p) - rank(q));
}

/** `atLeast`: a lần chạy gave no figure, or was left out of the answer, so the true sum can only be higher. */
export type Sum = { value?: number; atLeast: boolean };

const add = (parts: (number | undefined)[], count: number): Sum => {
  const known = parts.filter((v) => v !== undefined);
  return { value: known.length ? known.reduce((x, y) => x + y, 0) : undefined, atLeast: known.length > 0 && known.length < count };
};

/** One figure of a node, added up over all its lần chạy. Null: the node has none, so there is nothing to add up. */
export function nodeSum(node: RunNode, of: (t: NodeTry) => number | undefined): Sum | null {
  const tries = node.tries ?? [];
  const count = Math.max(node.attempts, tries.length);
  return count ? add(tries.map(of), count) : null;
}

/** A sum as the page says it. `missing`: what stands there when no lần chạy gave the figure. */
export function figure(tr: Tr, { value, atLeast }: Sum, show: (v: number) => string, missing = tr("Không rõ")): string {
  if (value === undefined) return missing;
  return atLeast ? tr("ít nhất {value}", { value: show(value) }) : show(value);
}

export const lostTries = (node: RunNode): number => (node.tries ?? []).filter((t) => t.outcome === "lost").length;

/** The cost of a whole run: the sum of its nodes. */
export function runTotals(n: RunNodes): { costUsd?: number; atLeast: boolean } {
  const parts = n.nodes.map((x) => nodeSum(x, (t) => t.costUsd)).filter((s) => s !== null);
  const sum = add(
    parts.map((p) => p.value),
    parts.length,
  );
  return { costUsd: sum.value, atLeast: sum.atLeast || (sum.value !== undefined && parts.some((p) => p.atLeast)) };
}

/** How long a run took from start to end, the waits for its owner included. */
export function runMs(run: WorkflowRun): number | undefined {
  const ms = run.endedAt ? Date.parse(run.endedAt) - Date.parse(run.createdAt) : Number.NaN;
  return ms >= 0 ? ms : undefined;
}
