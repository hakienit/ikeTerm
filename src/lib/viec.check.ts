// Run: node --experimental-strip-types src/lib/viec.check.ts
import { en } from "./en.ts";
import {
  ITEM_STATUSES,
  STATUS_WORD,
  actionFor,
  cancelButton,
  asHostError,
  blockArgs,
  blockProblem,
  boardColumns,
  canLinkTo,
  capsAfter,
  closeArgs,
  createArgs,
  editArgs,
  eventLines,
  filterCards,
  isTypedWrite,
  labelsFrom,
  moveArgs,
  rememberAfter,
  runCost,
  titleProblem,
  noTypedAssignee,
  typedOffAfter,
  wordOf,
  type Caps,
  type CapsOutcome,
  type ItemCard,
  type WorkItem,
} from "./viec.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};

const item = (over: Partial<WorkItem> = {}): WorkItem => ({
  id: "wi-1",
  key: "VIEC-1",
  type: "task",
  parent: null,
  title: "T",
  description: "",
  criteria: "",
  status: "todo",
  rev: 3,
  priority: 0,
  labels: [],
  assignee: null,
  source: null,
  blocked: false,
  blockedReason: null,
  repo: null,
  repoId: null,
  decidedBy: "desktop",
  deciderId: "d",
  decidedAt: "t",
  createdAt: "t",
  updatedAt: "t",
  ...over,
});
const card = (over: Partial<WorkItem> = {}, needsYou = false): ItemCard => ({
  item: item(over),
  newest: null,
  linked: 0,
  needsYou,
  why: [],
  cost: { usd: 0, runs: 0, costed: 0, pruned: 0 },
  pr: null,
});

// AC50: every status word has an English entry
for (const s of ITEM_STATUSES) eq(typeof en[STATUS_WORD[s]], "string", `English entry for ${STATUS_WORD[s]}`);
eq(Object.values(STATUS_WORD), ["Chờ xếp", "Chưa giao", "Đang làm", "Chờ duyệt", "Xong", "Đã hủy"], "the six words");

// AC16: of the 36 pairs, 14 are offered, exactly as the table of 3.5
const allowed = new Map<string, string>([
  ["backlog>todo", "move:todo"],
  ["todo>doing", "move:doing"],
  ["doing>review", "move:review"],
  ["review>doing", "move:doing"],
  ["review>todo", "move:todo"],
  ["doing>todo", "move:todo"],
  ["backlog>cancelled", "move:cancelled"],
  ["todo>cancelled", "move:cancelled"],
  ["doing>cancelled", "move:cancelled"],
  ["review>cancelled", "move:cancelled"],
  ["done>todo", "move:todo"],
  ["cancelled>todo", "move:todo"],
  ["doing>done", "close"],
  ["review>done", "close"],
]);
let offered = 0;
for (const from of ITEM_STATUSES)
  for (const to of ITEM_STATUSES) {
    const a = actionFor(from, to);
    const want = allowed.get(`${from}>${to}`) ?? null;
    eq(a === null ? null : a.kind === "close" ? "close" : `move:${a.to}`, want, `${from} to ${to}`);
    if (a) offered++;
  }
eq(offered, 14, "14 allowed pairs");
eq(
  ITEM_STATUSES.filter((s) => actionFor(s, "backlog")),
  [],
  "nothing moves into Chờ xếp",
);
// the button of the notice after "Hủy": an undo only from Chưa giao, none from Chờ xếp or where a rule of Chưa giao would start work
eq(
  (["todo", "doing", "review", "backlog"] as const).map((s) => [cancelButton(s, false), cancelButton(s, true)]),
  [
    ["undo", null],
    ["reopen", null],
    ["reopen", null],
    [null, null],
  ],
  "cancel button",
);

// board columns (Q7 b), filters
eq(boardColumns({ backlog: false, cancelled: false }), ["todo", "doing", "review", "done"], "default columns");
eq(boardColumns({ backlog: true, cancelled: true }), ["backlog", "todo", "doing", "review", "done", "cancelled"], "all on");
const cards = [
  card({ id: "a", status: "todo", repo: "/r1" }, true),
  card({ id: "b", status: "doing", repo: "/r2" }),
  card({ id: "c", status: "todo", repo: null }, true),
];
eq(
  filterCards(cards, {}).map((c) => c.item.id),
  ["a", "b", "c"],
  "no filter",
);
eq(
  filterCards(cards, { status: "todo" }).map((c) => c.item.id),
  ["a", "c"],
  "status",
);
eq(
  filterCards(cards, { repo: "/r2" }).map((c) => c.item.id),
  ["b"],
  "repo",
);
eq(
  filterCards(cards, { need: true }).map((c) => c.item.id),
  ["a", "c"],
  "cần bạn",
);
eq(
  filterCards(cards, { status: "todo", need: true, repo: "/r1" }).map((c) => c.item.id),
  ["a"],
  "all together",
);
eq(filterCards(cards, { need: false }).length, 3, "need false is no filter");

// AC17 helpers: the status and revision the page showed; `to` is never done
eq(moveArgs(item({ status: "doing", rev: 7 }), "review"), { id: "wi-1", to: "review", shownStatus: "doing", shownRev: 7 }, "move args");
eq(closeArgs(item({ status: "review", rev: 9 })), { id: "wi-1", shownStatus: "review", shownRev: 9 }, "close args");
eq(
  closeArgs(item({ status: "review", rev: 9 }), [{ name: "", state: "stale" }]),
  { id: "wi-1", shownStatus: "review", shownRev: 9, unmet: [{ name: "", state: "stale" }] },
  "close args, with what the owner was shown",
);
for (const from of ITEM_STATUSES) for (const to of ITEM_STATUSES) eq((actionFor(from, to) as { to?: string } | null)?.to === "done", false, "to is never done");

// AC21: block reason
eq(blockProblem("   "), "empty", "spaces only");
eq(blockProblem(""), "empty", "empty");
eq(blockProblem("x".repeat(200)), null, "200");
eq(blockProblem("x".repeat(201)), "long", "201");
eq(blockProblem(`  ${"x".repeat(200)}  `), null, "200 after trimming");
eq(blockProblem("đ".repeat(200)), null, "counted as code points");
eq(blockProblem("😀".repeat(200)), null, "an astral character is one");
eq(blockProblem("a\nb"), "control", "a control character");
eq(blockProblem("a\u0085b"), "control", "a C1 control character");
eq(blockArgs("wi-1", true, "  chờ key  "), { id: "wi-1", blocked: true, reason: "chờ key" }, "the trimmed reason is sent");
eq(blockArgs("wi-1", true, "  "), null, "no call for spaces");
eq(blockArgs("wi-1", false, ""), { id: "wi-1", blocked: false }, "unblock sends no reason");
eq(Object.keys(blockArgs("wi-1", false, "stale text")!), ["id", "blocked"], "unblock drops the reason");

// AC19: create sends title, type and only what was filled
eq(createArgs({ title: "  A  ", type: "bug" }), { title: "A", type: "bug" }, "title and type only; no status, no repo");
eq(
  Object.keys(createArgs({ title: "A", type: "task", description: " ", parent: "", assignee: "  ", repo: "", labels: [] })!),
  ["title", "type"],
  "blank fields are not sent",
);
eq(
  createArgs({
    title: "A",
    type: "task",
    status: "todo",
    description: "d",
    criteria: "c",
    parent: " p1 ",
    priority: 0,
    labels: ["x"],
    assignee: " me ",
    repo: " /r ",
  }),
  { title: "A", type: "task", status: "todo", description: "d", criteria: "c", parent: "p1", priority: 0, labels: ["x"], assignee: "me", repo: "/r" },
  "every filled field",
);
eq(createArgs({ title: "   ", type: "task" }), null, "an empty title sends nothing");
eq(createArgs({ title: "x".repeat(201), type: "task" }), null, "a title of 201 is refused");
eq(titleProblem("x".repeat(200)), null, "a title of 200");
for (const k of Object.keys(createArgs({ title: "A", type: "task", priority: null, source: null })!)) eq(["title", "type"].includes(k), true, "no null key");

// AC20: edit sends only what changed
const before = item({
  title: "Old",
  description: "d",
  labels: ["a"],
  parent: "p",
  assignee: "me",
  repo: "/r",
  priority: 2,
  source: { tracker: "github", key: "#1", url: null },
});
const same = {
  title: "Old",
  type: "task" as const,
  description: "d",
  criteria: "",
  parent: "p",
  priority: 2,
  labels: ["a"],
  assignee: "me",
  repo: "/r",
  source: { tracker: "github", key: "#1" },
};
eq(editArgs(before, same), null, "nothing changed sends nothing");
eq(editArgs(before, { ...same, title: " New " }), { id: "wi-1", title: "New" }, "only the title");
eq(editArgs(before, { ...same, type: "bug", priority: 3 }), { id: "wi-1", type: "bug", priority: 3 }, "type and priority");
eq(editArgs(before, { ...same, description: "" }), { id: "wi-1", description: "" }, "an emptied description is sent as text, not cleared");
eq(
  editArgs(before, { ...same, parent: "", assignee: " ", repo: "", source: null }),
  { id: "wi-1", clear: ["parent", "assignee", "source", "repo"] },
  "emptied fields go in clear",
);
eq(editArgs(before, { ...same, labels: [] }), { id: "wi-1", labels: [] }, "labels emptied are sent as a list");
eq(editArgs(item(), { title: "T", type: "task", parent: "", assignee: "", repo: "", source: null }), null, "emptying what is empty clears nothing");
eq(
  editArgs(before, { ...same, source: { tracker: "github", key: "#1", url: "https://x/1" } }),
  { id: "wi-1", source: { tracker: "github", key: "#1", url: "https://x/1" } },
  "a new source link",
);
eq(editArgs(before, { title: "Old", type: "task" }), null, "fields left undefined are not touched");
eq(editArgs(before, { ...same, title: "  " }), null, "an empty title is refused");
const ea = editArgs(before, { ...same, title: "N", status: "todo" })!;
eq("status" in ea, false, "never a status");
for (const v of Object.values(ea)) eq(v === undefined || v === null, false, "no undefined or null value");

// AC12 helper: a run's cost
eq(runCost({ observed: "exited", costUsd: null }), { kind: "none" }, "ended with no cost");
eq(runCost({ observed: "lost", costUsd: null }), { kind: "none" }, "lost with no cost");
eq(runCost({ observed: "exited", costUsd: 0 }), { kind: "final", usd: 0 }, "a recorded zero is a cost");
eq(runCost({ observed: "exited", costUsd: 1.5 }), { kind: "final", usd: 1.5 }, "final");
eq(runCost({ observed: "running", costUsd: 0.4 }), { kind: "sofar", usd: 0.4 }, "going is so far");
eq(runCost({ observed: "starting", costUsd: null }), { kind: "sofar", usd: 0 }, "going with nothing yet");

// asHostError
eq(asHostError({ code: "exists", message: "m" }), { code: "exists", message: "m" }, "an error object as is");
eq(asHostError("unmocked command"), { code: "internal", message: "unmocked command" }, "a bare string is internal");
eq(asHostError({ code: 5, message: "m" }).code, "internal", "a code that is not a string");
eq(asHostError({ code: "x" }).code, "internal", "no message");
eq(asHostError(null).code, "internal", "null");
eq(asHostError(new Error("boom")).code, "internal", "an Error");

// AC38: capsAfter, every prev and every outcome
const ALL: Caps[] = ["unknown", "none", "ready", "notReady"];
const G = 2;
const out = (cmd: string, kind: string, code?: string, gen = G) => ({ cmd, gen, kind, ...(code ? { code } : {}) }) as CapsOutcome;
const row = (o: CapsOutcome) => ALL.map((p) => capsAfter(p, o, G));
const same4 = ALL;
eq(row(out("host_item_board", "page")), ["ready", "ready", "ready", "ready"], "a page gives ready from any");
for (const cmd of ["host_item_board", "host_item_detail", "host_item_events"])
  eq(row(out(cmd, "null")), ["none", "none", "none", "none"], `null from ${cmd} gives none`);
for (const cmd of ["host_item_list", "host_item_unlink", "host_item_move", "host_item_get"])
  eq(row(out(cmd, "null")), same4, `null from ${cmd} changes nothing`);
for (const cmd of ["host_item_move", "host_item_close", "host_item_create"]) eq(row(out(cmd, "ok")), same4, `a success of ${cmd} changes nothing`);
for (const cmd of ["host_item_board", "host_item_list", "host_item_create", "host_item_unlink"])
  eq(row(out(cmd, "error", "host_too_old")), ["none", "none", "none", "none"], `host_too_old from ${cmd} gives none`);
for (const cmd of ["host_audit_list", "host_audit_verify"]) {
  eq(row(out(cmd, "error", "host_too_old")), same4, `host_too_old from ${cmd} changes nothing`);
  eq(row(out(cmd, "error", "no_host")), same4, `no_host from ${cmd} changes nothing`);
  eq(row(out(cmd, "null")), same4, `null from ${cmd} changes nothing`);
  eq(row(out(cmd, "page")), same4, `a page of ${cmd} changes nothing`);
}
for (const code of ["no_host", "host_stopping"]) eq(row(out("host_item_board", "error", code)), ["unknown", "none", "notReady", "notReady"], `${code}`);
for (const code of ["internal", "proto_mismatch", "forbidden", "not_local", "invalid_args", "exists", "not_found"])
  eq(row(out("host_item_board", "error", code)), same4, `${code} changes nothing`);
eq(capsAfter("ready", out("host_item_board", "error", "internal"), G), "ready", "internal from ready stays ready");
eq(capsAfter("unknown", out("host_item_board", "error", "internal"), G), "unknown", "internal from unknown stays unknown");
// nothing but a page gives ready; nothing but a null of the three reads or a host_item_* host_too_old gives none
const kinds: CapsOutcome[] = [
  out("host_item_board", "null"),
  out("host_item_move", "ok"),
  out("host_item_board", "error", "no_host"),
  out("host_item_board", "error", "internal"),
];
for (const o of kinds) for (const p of ALL) eq(capsAfter(p, o, G) === "ready" && p !== "ready", false, "only a page gives ready");
// an older generation changes nothing, whatever it is
const OLD = G - 1;
for (const o of [
  out("host_item_board", "page", undefined, OLD),
  out("host_item_board", "null", undefined, OLD),
  out("host_item_detail", "null", undefined, OLD),
  out("host_item_events", "null", undefined, OLD),
  out("host_item_unlink", "null", undefined, OLD),
  out("host_item_list", "error", "host_too_old", OLD),
  out("host_item_board", "error", "no_host", OLD),
  out("host_item_board", "error", "host_stopping", OLD),
  out("host_item_board", "error", "internal", OLD),
  out("host_item_board", "error", "proto_mismatch", OLD),
  out("host_item_board", "ok", undefined, OLD),
])
  eq(row(o), same4, `a late answer ${JSON.stringify(o)} changes nothing`);
eq(capsAfter("ready", out("host_item_board", "null", undefined, G + 1), G), "ready", "a newer generation than the current one is not current either");

// AC38: rememberAfter
for (const p of ALL) {
  eq(rememberAfter(p, "ready"), p === "ready" ? null : "set", `entering ready from ${p}`);
  eq(rememberAfter(p, "none"), p === "none" ? null : "clear", `entering none from ${p}`);
  eq(rememberAfter(p, "unknown"), null, `unknown from ${p}`);
  eq(rememberAfter(p, "notReady"), null, `notReady from ${p}`);
}

// AC49: event lines
const good = { seq: 1, type: "t", data: {} };
const lines = eventLines([
  good,
  "str",
  null,
  undefined,
  [],
  [good],
  42,
  { type: "t", data: {} },
  { seq: 2, data: {} },
  { seq: 3, type: "t" },
  { seq: "4", type: "t", data: {} },
  { seq: 5, type: 7, data: {} },
  { seq: 6, type: "t", data: null },
  { seq: 7, type: "t", data: "x" },
  { seq: 8, type: "t", data: [] },
  { seq: 9, type: "u", data: { a: 1 }, ts: "x" },
  { seq: 10, type: "u", data: {}, session: "abc" },
  { seq: 11, type: "u", data: {}, session: null },
  { seq: 12, type: "u", data: {}, session: 5 },
  { seq: 13, type: "u", data: {}, session: { a: 1 } },
]);
eq(
  lines.map((l) => l.seq),
  [1, 9, 10, 11],
  "only whole lines (a session, when there is one, is text or null: summary() slices it), order kept",
);
eq(
  eventLines([
    { seq: 2, type: "b", data: {} },
    { seq: 1, type: "a", data: {} },
  ]).map((l) => l.seq),
  [2, 1],
  "order is the host's",
);
eq(eventLines([]), [], "empty");

// canLinkTo: the host takes a link only to a Việc in todo, doing or review that has a repo
for (const status of ITEM_STATUSES) {
  const ok = status === "todo" || status === "doing" || status === "review";
  eq(canLinkTo({ status, repo: "/r/app" }), ok, `link to ${status} with a repo`);
  eq(canLinkTo({ status, repo: null }), false, `link to ${status} without a repo`);
}
eq(canLinkTo({ status: "todo", repo: "" }), false, "an empty repo is none");

// wordOf: an own key only
eq(wordOf({ a: "A" }, "a"), "A", "a known word");
eq(wordOf({ a: "A" }, "b"), "b", "an unknown word comes as it is");
eq(wordOf({ a: "A" }, "constructor"), "constructor", "a prototype key is not a word");
eq(wordOf({ a: "A" }, "__proto__"), "__proto__", "__proto__ is not a word");
eq(wordOf({ a: "A" }, "toString"), "toString", "toString is not a word");

// labelsFrom: a field the owner did not touch keeps the labels, a comma inside one included
eq(labelsFrom("a, b", ["a", "b"]), ["a", "b"], "untouched");
eq(labelsFrom("x, y", ["x, y"]), ["x, y"], "a label with a comma is not split");
eq(labelsFrom("x, y, z", ["x, y"]), ["x", "y", "z"], "a changed field is split");
eq(labelsFrom(" a ,, b ", []), ["a", "b"], "blanks go");
eq(labelsFrom("", []), [], "nothing");
eq(labelsFrom("", ["a"]), [], "emptied");
{
  // the edit of a Việc with a comma in a label sends no labels when the field is untouched
  const before = {
    id: "wi-1",
    title: "T",
    type: "task",
    description: "",
    criteria: "",
    parent: null,
    priority: 0,
    labels: ["x, y"],
    assignee: null,
    source: null,
    repo: null,
  } as unknown as WorkItem;
  eq(
    editArgs(before, { title: "T2", type: "task", labels: labelsFrom("x, y", before.labels) }),
    { id: "wi-1", title: "T2" },
    "an untouched labels field sends nothing",
  );
  eq(editArgs(before, { title: "T", type: "task", labels: labelsFrom("x, y, z", before.labels) })?.labels, ["x", "y", "z"], "a changed one is sent");
}

// V2-7 AC247: a refused typed write leaves the Việc caps as they were
{
  const typedOut = (cmd: string, code: string): CapsOutcome => ({ cmd, gen: G, typed: true, kind: "error", code });
  for (const cmd of ["host_item_create", "host_item_edit"])
    eq(
      ALL.map((p) => capsAfter(p, typedOut(cmd, "host_too_old"), G)),
      ALL,
      `a refused typed ${cmd} leaves the Việc caps as they were`,
    );
  for (const cmd of ["host_item_create", "host_item_edit"])
    eq(
      ALL.map((p) => capsAfter(p, out(cmd, "error", "host_too_old"), G)),
      ["none", "none", "none", "none"],
      `an untyped host_too_old from ${cmd} still gives none`,
    );
  eq(capsAfter("ready", typedOut("host_item_create", "no_host"), G), "notReady", "a typed write refused no_host moves the caps as any write");
  eq(isTypedWrite("host_item_create", { title: "A", assigneeTarget: { kind: "team", id: "t1" } }), true, "a typed create");
  eq(isTypedWrite("host_item_edit", { id: "wi-1", assigneeTarget: { kind: "use", id: "u1" } }), true, "a typed edit");
  eq(isTypedWrite("host_item_create", { title: "A", assigneeTarget: null }), false, "a key assigneeTarget: null is not typed");
  eq(isTypedWrite("host_item_create", { title: "A", assigneeTarget: undefined }), false, "a key assigneeTarget: undefined is not typed");
  eq(isTypedWrite("host_item_create", { title: "A", assignee: "me" }), false, "a text assignee is not typed");
  eq(isTypedWrite("host_item_move", { assigneeTarget: { kind: "team", id: "t1" } }), false, "only a create or an edit is a typed write");
  eq(isTypedWrite("host_item_create", undefined), false, "no args");

  // the picker comes back when the caps return to ready or the generation changes
  eq(typedOffAfter(false, { kind: "typedTooOld" }), true, "a refused typed write sets the mark");
  eq(typedOffAfter(true, { kind: "typedTooOld" }), true, "again keeps it");
  for (const prev of ["unknown", "none", "notReady"] as Caps[])
    eq(typedOffAfter(true, { kind: "caps", prev, next: "ready" }), false, `caps from ${prev} to ready clear the mark`);
  eq(typedOffAfter(true, { kind: "caps", prev: "ready", next: "ready" }), true, "ready + page answer keeps the mark");
  eq(typedOffAfter(true, { kind: "caps", prev: "ready", next: "notReady" }), true, "the link dropping keeps the mark");
  eq(typedOffAfter(true, { kind: "caps", prev: "ready", next: "none" }), true, "none keeps the mark");
  eq(typedOffAfter(true, { kind: "gen" }), false, "a new generation clears the mark");
  eq(typedOffAfter(false, { kind: "gen" }), false, "a new generation with no mark stays clear");
  eq(typedOffAfter(false, { kind: "caps", prev: "none", next: "ready" }), false, "no mark stays clear");
}

// V3-2b AC70: `itemAssignee` of host_status turns the picker off before any typed write
{
  eq(noTypedAssignee(false, false), true, "the host lists no item_assignee: the text field from the first time");
  eq(noTypedAssignee(true, false), false, "the host lists it");
  eq(noTypedAssignee(null, false), false, "no host: unknown");
  eq(noTypedAssignee(undefined, false), false, "an older app build: unknown");
  eq(noTypedAssignee(true, true), true, "a refused typed write still counts");
  eq(noTypedAssignee(undefined, true), true, "and with the flag unknown");
}

// V2-7 AC245: the typed assignee is sent as one writer
{
  const T = { kind: "team" as const, id: "t1" };
  const U = { kind: "use" as const, id: "u1" };
  const A = { kind: "agent" as const, id: "a1" };
  const base = { title: "T", type: "task" as const };
  for (const t of [A, T, U]) eq(createArgs({ ...base, assigneeTarget: t }), { title: "T", type: "task", assigneeTarget: t }, `create with ${t.kind}`);
  eq(createArgs({ ...base }), { title: "T", type: "task" }, "create with none sends no assignee key");
  eq(createArgs({ ...base, assigneeTarget: null }), { title: "T", type: "task" }, "create with a null target sends nothing");
  eq(createArgs({ ...base, assigneeTarget: T, assignee: "me" }), { title: "T", type: "task", assigneeTarget: T }, "a target never goes with the text");
  eq(createArgs({ ...base, assigneeTarget: null, assignee: " me " }), { title: "T", type: "task", assignee: "me" }, "Người sends the text");
  eq(Object.keys(createArgs({ ...base, assigneeTarget: T })!), ["title", "type", "assigneeTarget"], "one key, no assignee");

  const none = item();
  const person = item({ assignee: "Lan" });
  const typed = item({ assignee: "Nhóm A", assigneeTarget: { kind: "team", id: "t1" } });
  const typedNoName = item({ assigneeTarget: { kind: "agent", id: "a1", unreadable: true } });
  eq(editArgs(none, { ...base, assigneeTarget: T }), { id: "wi-1", assigneeTarget: T }, "none to a team");
  eq(editArgs(none, { ...base, assigneeTarget: U }), { id: "wi-1", assigneeTarget: U }, "none to a use");
  eq(editArgs(none, { ...base, assigneeTarget: A }), { id: "wi-1", assigneeTarget: A }, "none to an agent");
  eq(editArgs(typed, { ...base, assigneeTarget: U }), { id: "wi-1", assigneeTarget: U }, "a kind to another kind");
  eq(
    editArgs(typed, { ...base, assigneeTarget: { kind: "team", id: "t2" } }),
    { id: "wi-1", assigneeTarget: { kind: "team", id: "t2" } },
    "same kind, other id",
  );
  eq(editArgs(typed, { ...base, assigneeTarget: T }), null, "the same target sends nothing (D92)");
  eq(editArgs(typed, { ...base, assigneeTarget: T, assignee: "Nhóm A" }), null, "the same target with its text sends nothing");
  eq(editArgs(person, { ...base, assigneeTarget: T }), { id: "wi-1", assigneeTarget: T }, "a person to a kind: the key alone, no clear");
  eq(editArgs(typed, { ...base, assigneeTarget: null, assignee: "Minh" }), { id: "wi-1", assignee: "Minh" }, "a kind to a person's text");
  eq(editArgs(typed, { ...base, assigneeTarget: null, assignee: "Nhóm A" }), null, "a kind to the same text as its stored name sends nothing (D102)");
  eq(editArgs(typed, { ...base, assigneeTarget: null, assignee: "" }), { id: "wi-1", clear: ["assignee"] }, "a kind to none clears alone");
  eq(
    editArgs(typedNoName, { ...base, assigneeTarget: null, assignee: "" }),
    { id: "wi-1", clear: ["assignee"] },
    "a typed Việc with no readable name still clears",
  );
  eq(editArgs(person, { ...base, assignee: "" }), { id: "wi-1", clear: ["assignee"] }, "a person to none clears");
  eq(editArgs(none, { ...base, assignee: "" }), null, "none to none sends nothing");
  eq(editArgs(none, { ...base, assigneeTarget: null, assignee: "" }), null, "none to none with a null target sends nothing");
  eq(editArgs(typed, { ...base, title: "T2" }), { id: "wi-1", title: "T2" }, "a title-only edit of a typed Việc sends no assignee key (AC163)");
  eq(
    editArgs(typed, { ...base, title: "T2", assigneeTarget: undefined, assignee: undefined }),
    { id: "wi-1", title: "T2" },
    "an untouched picker sends no key",
  );
  // the picker is not shown (lists loading, refused, typedOff): the box holds the stored text and only a difference from it counts
  const boxOf = (it: ReturnType<typeof item>) => it.assignee ?? "";
  eq(
    editArgs(typedNoName, { ...base, title: "T2", assignee: boxOf(typedNoName) }),
    { id: "wi-1", title: "T2" },
    "picker off + a typed Việc with no text + a title-only edit sends no assignee key and no clear",
  );
  eq(editArgs(typedNoName, { ...base, assignee: boxOf(typedNoName) }), null, "the same with nothing else changed sends nothing");
  eq(editArgs(typed, { ...base, title: "T2", assignee: boxOf(typed) }), { id: "wi-1", title: "T2" }, "a typed Việc with its name in the box: the title only");
  eq(editArgs(typed, { ...base, assignee: "" }), { id: "wi-1", clear: ["assignee"] }, "the owner emptied the box of a typed Việc: one clear");
  eq(editArgs(typed, { ...base, assignee: "Minh" }), { id: "wi-1", assignee: "Minh" }, "the owner typed a person over a typed Việc's name");
  for (const f of [
    { ...base, assigneeTarget: U },
    { ...base, assigneeTarget: null, assignee: "" },
    { ...base, assigneeTarget: null, assignee: "Minh" },
  ]) {
    const a = editArgs(typed, f)!;
    eq("assigneeTarget" in a && ("assignee" in a || a.clear?.includes("assignee") === true), false, "a target never goes with the text or a clear");
  }
}

console.log("viec.check: ok");
