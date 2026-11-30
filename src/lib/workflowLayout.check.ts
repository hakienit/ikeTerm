// Run: node --experimental-strip-types src/lib/workflowLayout.check.ts
import { layoutStages, reorderByY, stageHeight } from "./workflowLayout.ts";
import type { Stage } from "./framework.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
const stage = (id: string, steps: number, over: Partial<Stage> = {}): Stage => ({
  id,
  name: id,
  arrangement: "sequence",
  mode: "auto",
  steps: Array.from({ length: steps }, (_, i) => ({ id: `${id}-${i}`, role: "dev", task: "x" })),
  fixLoop: null,
  gate: "",
  ...over,
});

eq(stageHeight(stage("a", 1)) < stageHeight(stage("a", 3)), true, "more steps, taller");
eq(stageHeight(stage("a", 3, { arrangement: "parallel" })) < stageHeight(stage("a", 3)), true, "parallel steps sit side by side, so the node is lower");
eq(stageHeight(stage("a", 1, { gate: "ok" })) > stageHeight(stage("a", 1)), true, "a gate adds a line");

const stages = [stage("a", 1), stage("b", 2), stage("c", 1)];
const at = layoutStages(stages);
eq(
  at.map((p) => p.id),
  ["a", "b", "c"],
  "one position per stage, in order",
);
eq(at[0].y < at[1].y && at[1].y < at[2].y, true, "stages go down the page");
eq(at[1].y - at[0].y >= stageHeight(stages[0]), true, "no stage overlaps the next");

// dragging a node to a new height reorders the chain; a node dropped where it was changes nothing
const pos = Object.fromEntries(at.map((p) => [p.id, p.y]));
eq(
  reorderByY(stages, pos).map((s) => s.id),
  ["a", "b", "c"],
  "nothing moved",
);
eq(
  reorderByY(stages, { ...pos, a: pos.c + 50 }).map((s) => s.id),
  ["b", "c", "a"],
  "a dragged below c goes last",
);
eq(
  reorderByY(stages, { ...pos, c: -100 }).map((s) => s.id),
  ["c", "a", "b"],
  "c dragged above a goes first",
);
eq(
  reorderByY(stages, { ...pos, b: pos.b + 3 }).map((s) => s.id),
  ["a", "b", "c"],
  "a small nudge keeps the order",
);
eq(
  reorderByY(stages, {}).map((s) => s.id),
  ["a", "b", "c"],
  "no positions: unchanged",
);
eq(
  reorderByY([stage("a", 1)], { a: 40 }).map((s) => s.id),
  ["a"],
  "one stage",
);
console.log("workflowLayout ok");
