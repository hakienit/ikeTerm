// Run: node --experimental-strip-types src/lib/commitGraph.check.ts
import { graphRows } from "./commitGraph.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
const c = (hash: string, ...parents: string[]) => ({ hash, parents });

// a straight line: one lane, each row joins the next
const line = graphRows([c("c", "b"), c("b", "a"), c("a")]);
eq(
  line.map((r) => r.lane),
  [0, 0, 0],
  "straight lanes",
);
eq(
  line.map((r) => r.lanes),
  [1, 1, 1],
  "one lane wide",
);
eq(line[0].down, [{ from: 0, to: 0 }], "c goes down to b");
eq(line[2].down, [], "the root ends its lane");

// a merge: M has parents A (first, same lane) and F (a new lane); F rejoins A's line at B
//   M
//   |\
//   A F
//   |/
//   B
const merge = graphRows([c("M", "A", "F"), c("A", "B"), c("F", "B"), c("B")]);
eq(
  merge.map((r) => r.lane),
  [0, 0, 1, 0],
  "merge lanes",
);
eq(
  merge[0].down,
  [
    { from: 0, to: 0 },
    { from: 0, to: 1 },
  ],
  "the merge forks to both parents",
);
eq(
  merge[1].down,
  [
    { from: 0, to: 0 },
    { from: 1, to: 1 },
  ],
  "A goes on; F's lane passes through A's row",
);
eq(
  merge[2].down,
  [
    { from: 0, to: 0 },
    { from: 1, to: 0 },
  ],
  "F joins B's lane",
);
eq(
  merge[2].up,
  [
    { from: 0, to: 0 },
    { from: 1, to: 1 },
  ],
  "what comes in from above",
);
eq(
  merge.map((r) => r.lanes),
  [2, 2, 2, 1],
  "width per row",
);
eq(new Set(merge.map((r) => r.color)).size > 1, true, "lanes take different colours");

// a branch tip that is not an ancestor of what came before (two heads with --all) gets its own lane
const heads = graphRows([c("X", "B"), c("Y", "B"), c("B")]);
eq(
  heads.map((r) => r.lane),
  [0, 1, 0],
  "second head on lane 1",
);
eq(
  heads[1].down,
  [
    { from: 0, to: 0 },
    { from: 1, to: 0 },
  ],
  "both heads meet at B",
);
// a page cut mid-history: a parent not loaded keeps its lane open downwards
const cut = graphRows([c("b", "a")]);
eq(cut[0].down, [{ from: 0, to: 0 }], "the line goes on past the last loaded row");
console.log("commitGraph ok");
