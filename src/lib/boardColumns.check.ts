// Run: node --experimental-strip-types src/lib/boardColumns.check.ts
import { autoColumn, columnProblems, columnsFor, defaultColumns, dropAction, newColumn, resolveColumn, type BoardColumn } from "./boardColumns.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
const cols: BoardColumn[] = [
  { ...newColumn("todo", "Chưa giao", "todo"), statuses: ["To Do", "open"] },
  {
    ...newColumn("doing", "Đang làm", "doing"),
    statuses: ["In Progress"],
    handler: { kind: "workflow", choice: { source: "iketerm", id: "feature" }, stage: null },
  },
  { ...newColumn("review", "Cần review", "review"), statuses: ["In Review"], handler: { kind: "prompt", text: "Review the diff." } },
  {
    ...newColumn("qa", "Test live"),
    statuses: ["Ready for QA"],
    handler: { kind: "workflow", choice: { source: "iketerm", id: "feature" }, stage: 3 },
    auto: true,
  },
  { ...newColumn("done", "Xong", "done"), setStatus: "Done" },
];

// the starter set and a repo's own
eq(
  defaultColumns().map((c) => [c.id, c.role]),
  [
    ["todo", "todo"],
    ["doing", "doing"],
    ["review", "review"],
    ["done", "done"],
  ],
  "four columns by ikeTerm's states",
);
eq(
  [
    columnsFor(undefined, "/r/a").length,
    columnsFor({ "/r/a": cols }, "/r/a").length,
    columnsFor({ "/r/a": cols }, "/r/b").length,
    columnsFor({ "/r/a": [] }, "/r/a").length,
  ],
  [4, 5, 4, 4],
  "a repo's columns, else the starter set",
);

// where a card sits: dropped, then the tracker's status, then ikeTerm's state, then the first
eq(resolveColumn(cols, { derived: "doing", ticketState: "To Do", placed: "review" }).id, "review", "a drop wins");
eq(resolveColumn(cols, { derived: "doing", ticketState: "in progress" }).id, "doing", "the tracker's status, any case");
eq(resolveColumn(cols, { derived: "review", ticketState: "Whatever" }).id, "review", "ikeTerm's state when no status matches");
eq(resolveColumn(cols, { derived: "review", ticketState: "Ready for QA" }).id, "qa", "a column with no role takes cards by status");
eq(resolveColumn(cols, { derived: "done", ticketState: "", placed: "gone" }).id, "done", "a column that no longer exists is ignored");
eq(resolveColumn([newColumn("a", "A"), newColumn("b", "B")], { derived: "doing", ticketState: "" }).id, "a", "no match: the first column");

// what a drop does
eq(
  [
    dropAction(cols[1], { hasJob: false }),
    dropAction(cols[1], { hasJob: true }),
    dropAction(cols[3], { hasJob: true }),
    dropAction(cols[3], { hasJob: false }),
    dropAction(cols[2], { hasJob: true }),
    dropAction(cols[4], { hasJob: false }),
  ],
  ["give", "give", "stage", "give", "prompt", "none"],
  "workflow gives, a stage runs only on a card with a job, a prompt types, none does nothing",
);

// automatic: only a change into a column's statuses, only with auto on
eq(
  [
    autoColumn(cols, "In Progress", "Ready for QA")?.id,
    autoColumn(cols, undefined, "Ready for QA"),
    autoColumn(cols, "Ready for QA", "ready for qa"),
    autoColumn(cols, "To Do", "In Progress"),
    autoColumn(cols, "In Progress", "In Review"),
  ],
  ["qa", null, null, null, null],
  "a change into an auto column's status fires; a first sight, no change, or a column without auto does not",
);

// problems
eq(columnProblems(cols), [], "sound columns");
eq(columnProblems([]), ["Cần ít nhất một cột."], "no columns");
eq(columnProblems([newColumn("a", " "), newColumn("b", "x"), newColumn("c", "X")]).length, 2, "a column without a name, two with one name");
eq(
  columnProblems([{ ...newColumn("a", "A"), handler: { kind: "prompt", text: " " } }]),
  ["Cột có chỉ dẫn nhưng chưa viết: A"],
  "a prompt column needs its text",
);
eq(columnProblems([{ ...newColumn("a", "A"), auto: true }]).length, 2, "auto needs a handler and statuses");
eq(columnProblems([{ ...newColumn("a", "A"), max: 0 }]).length, 1, "the cap is 1 to 10");
console.log("boardColumns ok");
