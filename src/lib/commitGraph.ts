// Lanes of the History graph: for each commit (newest first, as `git log` lists them) the column of its dot and the
// lines through its row. Pure code: src/lib/commitGraph.check.ts runs it under node.

export type Edge = { from: number; to: number };
export type GraphRow = {
  /** Column of the commit's dot. */
  lane: number;
  /** Columns the row needs, for its width. */
  lanes: number;
  /** Lines in the row's top half: from a column at the top edge to one at the middle. */
  up: Edge[];
  /** Lines in the row's bottom half: from a column at the middle to one at the bottom edge. */
  down: Edge[];
  /** Index into the lane palette. */
  color: number;
};

const free = (lanes: (string | null)[]) => {
  const i = lanes.indexOf(null);
  return i < 0 ? lanes.length : i;
};
const byFrom = (a: Edge, b: Edge) => a.from - b.from || a.to - b.to;

/** `commits` newest first. A parent that is not in the list (a later page) keeps its line going down. */
export function graphRows(commits: { hash: string; parents: string[] }[]): GraphRow[] {
  // The commit each open column waits for, coming down into the next row.
  let lanes: (string | null)[] = [];
  return commits.map(({ hash, parents }) => {
    const found = lanes.indexOf(hash);
    const lane = found < 0 ? free(lanes) : found;
    const up = lanes.flatMap((h, j) => (h === null ? [] : [{ from: j, to: h === hash ? lane : j }]));
    lanes = lanes.map((h) => (h === hash ? null : h));
    const mine: Edge[] = [];
    // Columns this commit opens for its parents: their line starts at its dot, not at the row's top.
    const opened = new Set<number>();
    for (const [k, p] of parents.entries()) {
      const at = lanes.indexOf(p);
      if (at >= 0) mine.push({ from: lane, to: at });
      else {
        // The first parent goes on in the commit's own column.
        const slot = k === 0 && lanes[lane] == null ? lane : free(lanes);
        lanes[slot] = p;
        opened.add(slot);
        mine.push({ from: lane, to: slot });
      }
    }
    const through = lanes.flatMap((h, j) => (h === null || opened.has(j) ? [] : [{ from: j, to: j }]));
    const down = [...through, ...mine].sort(byFrom);
    while (lanes.length && lanes[lanes.length - 1] === null) lanes.pop();
    const width = Math.max(lane, ...up.flatMap((e) => [e.from, e.to]), ...down.flatMap((e) => [e.from, e.to])) + 1;
    return { lane, lanes: width, up: up.sort(byFrom), down, color: lane };
  });
}
