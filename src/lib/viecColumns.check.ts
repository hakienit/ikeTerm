// Run: node --experimental-strip-types src/lib/viecColumns.check.ts
import { newColumn, type BoardColumn } from "./boardColumns.ts";
import { en } from "./en.ts";
import { ITEM_STATUSES, STATUS_WORD, boardColumns, type ItemCard, type ItemStatus } from "./viec.ts";
import {
  MIDDLE,
  boardSet,
  NAME_MAX,
  columnName,
  convLineText,
  convertColumns,
  hiddenWith,
  moveDown,
  moveUp,
  newlyHidden,
  parseSet,
  rename,
  sampleSet,
  setFor,
  setProblems,
  setShown,
  shownStatuses,
  trimSet,
  withSet,
  type ViecColumn,
} from "./viecColumns.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};

// ---- the sample set is today's board (AC28)
const sample = sampleSet();
eq(
  sample.map((c) => c.status),
  [...ITEM_STATUSES],
  "sample order",
);
eq(
  sample.map((c) => c.name),
  ITEM_STATUSES.map((s) => STATUS_WORD[s]),
  "sample names",
);
for (const backlog of [false, true])
  for (const cancelled of [false, true])
    eq(shownStatuses(sample, { backlog, cancelled }), boardColumns({ backlog, cancelled }), `sample == boardColumns ${backlog} ${cancelled}`);
eq(setProblems(sample), [], "sample has no problem");
eq(parseSet(JSON.parse(JSON.stringify(sample))), sample, "sample round trip");

// ---- the toggles decide Chờ xếp and Đã hủy, the set's flag never does (D15)
const flagged = sample.map((c) => ({ ...c, shown: c.status === "todo" }));
eq(shownStatuses(flagged, { backlog: true, cancelled: true }), ["backlog", "todo", "cancelled"], "toggles win");
eq(shownStatuses(flagged, { backlog: false, cancelled: false }), ["todo"], "flag of the middle ones");

// ---- edits return a new set and change nothing else
const before = JSON.stringify(sample);
const edited = [rename(sample, "doing", "Đang xử lý"), setShown(sample, "done", false), moveUp(sample, "review"), moveDown(sample, "todo")];
eq(JSON.stringify(sample), before, "edits leave the old set alone");
eq(edited[0].find((c) => c.status === "doing")?.name, "Đang xử lý", "rename");
eq(shownStatuses(edited[1], { backlog: false, cancelled: false }), ["todo", "doing", "review"], "hide");
eq(
  edited[2].map((c) => c.status),
  ["backlog", "todo", "review", "doing", "done", "cancelled"],
  "move up",
);
eq(
  edited[3].map((c) => c.status),
  ["backlog", "doing", "todo", "review", "done", "cancelled"],
  "move down",
);
eq(moveUp(sample, "backlog"), sample, "first cannot go up");
eq(moveDown(sample, "cancelled"), sample, "last cannot go down");
for (const s of edited) eq(new Set(s.map((c) => c.status)).size, 6, "a status once after an edit");

// ---- problems: a status once, one middle column shown, a good name
eq(setProblems(sample.map((c) => ({ ...c, shown: false }))).length, 1, "no middle column shown");
eq(setProblems(sample.map((c) => (c.status === "backlog" ? { ...c, status: "todo" as const } : c))).length > 0, true, "a status twice");
eq(setProblems(rename(sample, "todo", "   ")).length, 1, "blank name");
eq(setProblems(rename(sample, "todo", "x".repeat(NAME_MAX + 1))).length, 1, "long name");
eq(setProblems(rename(sample, "todo", "x".repeat(NAME_MAX))).length, 0, "name at the limit");
eq(setProblems(rename(sample, "todo", "a\u0007b")).length, 1, "control character");
eq(setProblems(rename(sample, "todo", "  Việc mới  ")), [], "a trimmed name is fine");
eq(setProblems(rename(sample, "todo", ""), (k, p) => (p ? `${k}|${p.status}` : k))[0], "Cột {status}: nhập tên.|Chưa giao", "say gets the status word");

// ---- the stored set: hostile or damaged content gives null / the sample set, never a throw
const hostile: unknown[] = [
  null,
  undefined,
  7,
  "x",
  true,
  {},
  [],
  [1, 2, 3, 4, 5, 6],
  sample.slice(0, 5),
  [...sample, sample[0]],
  sample.map((c, i) => (i === 0 ? { ...c, status: "nope" } : c)),
  sample.map((c, i) => (i === 0 ? { ...c, status: "doing" } : c)),
  sample.map((c, i) => (i === 0 ? { ...c, name: 5 } : c)),
  sample.map((c, i) => (i === 0 ? { ...c, name: "" } : c)),
  sample.map((c, i) => (i === 0 ? { ...c, name: "y".repeat(500) } : c)),
  sample.map((c, i) => (i === 0 ? { ...c, name: "a\nb" } : c)),
  sample.map((c, i) => (i === 0 ? { ...c, shown: "yes" } : c)),
  sample.map((c, i) => (i === 0 ? null : c)),
  sample.map((c, i) => (i === 0 ? [c] : c)),
  sample.map((c) => ({ ...c, shown: false })),
  JSON.parse('[{"__proto__":{"status":"todo"},"name":"a","shown":true}]'),
];
for (const h of hostile) {
  eq(parseSet(h), null, `parseSet of ${JSON.stringify(h)?.slice(0, 40)}`);
  eq(setFor({ r: h }, "r"), sample, "a bad value gives the sample set");
}
// extra fields are dropped, not carried
eq(parseSet(sample.map((c) => ({ ...c, extra: { a: 1 }, __proto__: { x: 1 } }))), sample, "extra fields dropped");
// setFor: no repo, no key, not an object, prototype keys
eq(setFor(undefined, "r"), sample, "no file key");
eq(setFor({}, ""), sample, "no repo");
eq(setFor({ r: edited[0] }, ""), sample, "empty repo name never reads a set");
eq(setFor({ r: edited[0] }, "r"), edited[0], "a repo's own set");
eq(setFor({ r: edited[0] }, "other"), sample, "another repo");
for (const odd of ["text", 3, [], [edited[0]], null, true]) eq(setFor(odd, "0"), sample, `viecColumns is ${JSON.stringify(odd)}`);
for (const k of ["__proto__", "constructor", "toString", "hasOwnProperty"]) eq(setFor({}, k), sample, `${k} is not a repo`);
eq(setFor(JSON.parse(`{"__proto__":${JSON.stringify(edited[0])}}`), "__proto__"), edited[0], "an own __proto__ key is data");

// ---- the board's set depends on the cap: without it, today's columns even when the file holds a set
eq(boardSet(true, { r: edited[0] }, "r"), edited[0], "cap: the repo's own set");
eq(boardSet(false, { r: edited[0] }, "r"), sample, "no cap: the sample set although a set is stored");
eq(boardSet(true, { r: edited[0] }, ""), sample, "cap, all repos: the sample set");
eq(boardSet(true, "junk", "r"), sample, "cap, bad file value: the sample set");

// ---- the save builds on a sanitized copy of the file's value
const saved = withSet({ keep: edited[1], bad: "x", worse: [1], r: edited[2] }, "r", rename(sample, "todo", "  Mới "));
eq(Object.keys(saved).sort(), ["bad", "keep", "r", "worse"], "other repos' entries are kept as they are, the repo replaced");
eq(setFor(saved, "bad"), sample, "and a bad one still reads as the sample set");
eq(saved.r.find((c) => c.status === "todo")?.name, "Mới", "saved trimmed");
eq(Object.keys(withSet("text", "r", sample)), ["r"], "a string value is not spread");
eq(Object.keys(withSet([edited[0]], "r", sample)), ["r"], "an array value is not spread");
eq(Object.keys(withSet(undefined, "r", sample)), ["r"], "no value");
eq(Object.keys(withSet({ a: sample }, "", sample)), ["a"], "no repo: nothing added");
const proto = withSet({}, "__proto__", edited[0]);
eq(Object.getPrototypeOf(proto) === Object.prototype, true, "__proto__ key does not change the prototype");
eq(Object.keys(proto), ["__proto__"], "__proto__ stays a key");
eq(JSON.parse(JSON.stringify(proto)).__proto__ !== undefined, true, "and survives the file");

// ---- every result of an edit and of a conversion survives `parseSet` (a bad name must not drop a repo back to the sample set silently)
const nasty = ["", "  ", "x".repeat(300), "a\u0000b", "Tên\ndòng", "‮", "😀".repeat(60)];
for (const n of nasty) {
  const r = rename(sample, "doing", n);
  const t = trimSet(r);
  eq(setProblems(t).length === 0, parseSet(t) !== null, `trimSet and parseSet agree on ${JSON.stringify(n).slice(0, 20)}`);
}
const col = (name: string, role: BoardColumn["role"], over: Partial<BoardColumn> = {}): BoardColumn => ({ ...newColumn(name || "id", name, role), ...over });
const legacy: BoardColumn[] = [
  col("Làm gì đó", "doing"),
  col("Làm tiếp", "doing", { statuses: ["In QA"], handler: { kind: "prompt", text: "p" } }),
  col("Từ tracker", null, { statuses: ["Open", "Reopened"], handler: { kind: "workflow", choice: { source: "lead" }, stage: null }, auto: true }),
  col("Xong rồi", "done"),
  col("", "review"),
];
const conv = convertColumns(legacy);
eq(
  conv.set.map((c) => [c.status, c.name, c.shown]),
  [
    ["backlog", "Chờ xếp", true],
    ["doing", "Làm gì đó", true],
    ["done", "Xong rồi", true],
    ["review", "Chờ duyệt", true],
    ["todo", "Chưa giao", false],
    ["cancelled", "Đã hủy", true],
  ],
  "conversion: first of a role wins, a blank name takes the status word, missing todo is added hidden",
);
eq(parseSet(conv.set), conv.set, "a converted set survives parseSet");
eq(
  conv.lines.map((l) => [l.code, l.result, l.name, l.status ?? null]),
  [
    ["kept", "column", "Làm gì đó", "doing"],
    ["second_of_role", "dropped", "Làm tiếp", "doing"],
    ["no_role", "dropped", "Từ tracker", null],
    ["kept", "column", "Xong rồi", "done"],
    ["kept", "column", "", "review"],
    ["added_hidden", "column", "Chưa giao", "todo"],
  ],
  "conversion lines",
);
eq(conv.lines[2].tracker, ["Open", "Reopened"], "a column without a role names its tracker statuses");
eq(conv.lines[2].handler, "workflow", "and its handler");
eq(convertColumns(legacy), conv, "converting twice gives the same set");
eq(JSON.stringify(legacy).includes("In QA"), true, "the old columns are not changed");
// nasty old names still give a set that parses
for (const n of [...nasty, "😀".repeat(21), "😀".repeat(40), "é".repeat(41)]) {
  const c2 = convertColumns([col(n, "doing")]);
  eq(parseSet(c2.set) !== null, true, `a column named ${JSON.stringify(n).slice(0, 20)} converts to a set parseSet keeps`);
  eq(Array.from(c2.set.find((c) => c.status === "doing")!.name).length <= NAME_MAX, true, "name cut to NAME_MAX code points");
}
// the file is untrusted below its top level: malformed old columns neither throw nor inject
const junk = [
  null,
  5,
  "x",
  [],
  {},
  { name: 5, role: "doing", statuses: "Open", handler: null },
  { name: "ok", role: "__proto__", statuses: [1, "a"], handler: { kind: "evil" } },
  { name: "Done", role: "done", handler: 3 },
];
const cj = convertColumns(junk as unknown as BoardColumn[]);
eq(parseSet(cj.set) !== null, true, "junk columns give a good set");
eq(cj.lines.find((l) => l.name === "ok")?.tracker, ["a"], "only string tracker statuses kept");
eq(cj.lines.find((l) => l.name === "ok")?.handler, "none", "an unknown handler is none");
eq(convertColumns("nope" as unknown as BoardColumn[]).set, sample, "not an array");
// nothing converted: the sample set, every column listed
const none = convertColumns([col("A", null), col("B", null)]);
eq(none.set, sample, "no role anywhere: the sample set");
eq(
  none.lines.map((l) => l.code),
  ["no_role", "no_role"],
  "all listed",
);
eq(convertColumns([]).set, sample, "no old column");
// a full set has no added line
const full = convertColumns([col("1", "todo"), col("2", "doing"), col("3", "review"), col("4", "done")]);
eq(
  full.lines.some((l) => l.code === "added_hidden"),
  false,
  "nothing missing",
);
eq(shownStatuses(full.set, { backlog: false, cancelled: false }), ["todo", "doing", "review", "done"], "four converted columns shown");
// Chờ xếp and Đã hủy are never made from a role
eq(
  convertColumns([col("1", "todo")])
    .set.filter((c) => c.status === "backlog" || c.status === "cancelled")
    .map((c) => c.name),
  ["Chờ xếp", "Đã hủy"],
  "sample place",
);

// ---- the Việc that have no column: only the four middle statuses
const card = (status: ItemStatus): ItemCard => ({ item: { status } }) as unknown as ItemCard;
const cards = [card("todo"), card("doing"), card("doing"), card("review"), card("done"), card("backlog"), card("cancelled")];
eq(hiddenWith(cards, ["todo", "review", "done"]), { doing: 2 }, "a hidden middle status is counted");
eq(hiddenWith(cards, ["todo", "doing", "review", "done"]), {}, "nothing hidden");
eq(hiddenWith(cards, []), { todo: 1, doing: 2, review: 1, done: 1 }, "backlog and cancelled never counted");
eq(hiddenWith([], ["todo"]), {}, "no cards");

// ---- what a save would hide newly
eq(newlyHidden(sample, setShown(sample, "doing", false)), ["doing"], "newly hidden");
eq(newlyHidden(setShown(sample, "doing", false), setShown(sample, "doing", false)), [], "already hidden");
eq(newlyHidden(sample, setShown(sample, "backlog", false)), [], "Chờ xếp is not hidden by a flag");
eq(MIDDLE, ["todo", "doing", "review", "done"], "middle statuses");

// ---- names: the default word is translated, the owner's text is not
const say = (k: string) => `<${k}>`;
eq(columnName(sample, "doing", say), "<Đang làm>", "default name through say");
eq(columnName(rename(sample, "doing", "Việc đang chạy"), "doing", say), "Việc đang chạy", "own name kept");

// ---- every sentence has an English line
const words: ViecColumn[][] = [
  rename(sample, "todo", ""),
  rename(sample, "todo", "x".repeat(99)),
  rename(sample, "todo", "a\u0001"),
  sample.map((c) => ({ ...c, shown: false })),
  [sample[0]],
];
const sentences = new Set<string>();
const grab = (k: string) => (sentences.add(k), k);
for (const w of words) setProblems(w, grab);
for (const l of [...conv.lines, ...none.lines]) convLineText(l, grab);
for (const s of sentences) if (!(s in en)) throw new Error(`en.ts has no line for "${s}"`);

console.log("viecColumns ok");
