import type { Stage } from "./framework.ts";

/** Room the canvas gives a stage node, and the gap between two. The node is laid out from the stage, never stored. */
const BASE = 74;
const STEP = 48;
const GATE = 22;
const LOOP = 22;
export const STAGE_GAP = 64;

/** The height a stage node takes: its head, its steps (side by side when parallel), its fix loop and its gate. */
export function stageHeight(s: Stage): number {
  const rows = s.arrangement === "parallel" ? Math.ceil(s.steps.length / 2) : s.steps.length;
  return BASE + Math.max(1, rows) * STEP + (s.fixLoop ? LOOP : 0) + (s.gate.trim() ? GATE : 0);
}

/** Top of each stage node on the canvas, one under the other. */
export function layoutStages(stages: Stage[]): { id: string; y: number }[] {
  let y = 0;
  return stages.map((s) => {
    const at = { id: s.id, y };
    y += stageHeight(s) + STAGE_GAP;
    return at;
  });
}

/** Moves smaller than this are a nudge, not a reorder. */
const NUDGE = 24;

/**
 * The stage order after the user dragged nodes: by the height each node was left at. Stages the canvas did not report
 * keep their place; a node moved less than a nudge from where the layout put it counts as not moved.
 */
export function reorderByY(stages: Stage[], dropped: Record<string, number>): Stage[] {
  const home = Object.fromEntries(layoutStages(stages).map((p) => [p.id, p.y]));
  const key = (s: Stage) => (s.id in dropped && Math.abs(dropped[s.id] - home[s.id]) >= NUDGE ? dropped[s.id] : home[s.id]);
  return [...stages].sort((a, b) => key(a) - key(b));
}
