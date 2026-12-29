// Run: node --experimental-strip-types src/lib/agentBoard.check.ts
// The pure lib of the Agent Board, and the Gate C scan of V2-8 (docs/v2-agent-definitions-spec.md 26.1 decision 12): no new file starts a run, no `workflowUse` key is built anywhere
// in `src/`, and the one start of the flow, the Giao button of `ViecGive`, keeps each of its calls exactly once. This check is F1's: it scans the files that exist now; F2 fills the
// list of new components and turns the importers of `ViecGive` from "within" to "exactly".
import { fillActivity, plain, type AgentDef } from "./agentDefs.ts";
import {
  DEFAULT_DAYS,
  agentIds,
  boardGroups,
  boardWords,
  giveBlockWords,
  capLines,
  cardMark,
  daysOf,
  giveArgs,
  giveRows,
  heldBy,
  holderOf,
  roleWord,
  sameTarget,
  statsOf,
  stateText,
  tabOffered,
  takesAssignee,
  targetRoles,
  typedPresent,
  usesTargetRole,
  workflowRoles,
  activityLine,
} from "./agentBoard.ts";
import { en } from "./en.ts";
import { code, untypedButtons, uses } from "./gateScan.ts";
import type { Department, Team } from "./teams.ts";
import { routeBArgs } from "./viecGive.ts";
import type { AssigneeNow, ItemCard, ItemStatus, WorkItem } from "./viec.ts";
import type { WorkflowUse } from "./workflowUses.ts";
import { DEFAULT_RUN_SETTINGS } from "./workflows.ts";
// @ts-expect-error The project has no @types/node. Node runs this file.
import { readFileSync, readdirSync } from "node:fs";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
const yes = (v: boolean, what: string) => eq(v, true, what);

// ---- fixtures: the host's answers ----

const def = (role: string, state: string): AgentDef => ({ role, state }) as unknown as AgentDef;
const defs = [
  def("dev", "available"),
  def("qa", "paused"),
  def("lead", "available"),
  def("old", "terminated"),
  def("wip", "draft"),
  def("odd", "weird"),
  def("solo", "available"),
];
const roles = [
  { id: "dev", name: "Dev của host" },
  { id: "qa", name: "QA" },
];
const team = (id: string, name: string, lead: string, members: string[], department: string | null, states: Record<string, string> = {}): Team =>
  ({ id, name, lead, members, department, states, repos: [], version: 1, description: "", createdAt: "", updatedAt: "" }) as Team;
const dept = (id: string, name: string, lead: string, states: Record<string, string> = {}): Department =>
  ({ id, name, lead, states, repos: [], version: 1, description: "", createdAt: "", updatedAt: "" }) as Department;
const teams = [
  team("tm-b", "Đội B", "lead", ["lead", "dev"], "dp-1"),
  team("tm-a", "Đội A", "dev", ["dev", "qa", "ghost"], "dp-1", { ghost: "unreadable" }),
  team("tm-c", "Đội C", "qa", ["qa"], null),
  team("tm-d", "Đội D", "qa", ["qa"], "dp-gone"),
];
const departments = [dept("dp-2", "Hạ tầng", "solo"), dept("dp-1", "Kỹ thuật", "lead")];
const view = boardGroups({ defs, unreadable: [{ role: "bad", version: 3 }], hostRoles: roles, teams, departments });

// ---- AC265: groups follow the host's records ----
{
  eq(
    view.groups.map((g) => (g.kind === "department" ? `department:${g.name}` : g.kind)),
    ["department:Hạ tầng", "department:Kỹ thuật", "outside", "none"],
    "departments in the host's order, then outside, then none",
  );
  const kt = view.groups[1];
  if (kt.kind !== "department") throw new Error("not a department");
  eq(
    kt.teams.map((t) => t.name),
    ["Đội B", "Đội A"],
    "the Đội of a department in the host's order, not sorted",
  );
  eq(
    kt.teams[1].members.map((m) => m.role),
    ["dev", "qa", "ghost"],
    "the members of an Đội in its order",
  );
  eq(
    kt.teams[0].members.map((m) => m.role),
    ["lead", "dev"],
    "the lead is a member, listed once",
  );
  const out = view.groups[2];
  if (out.kind !== "outside") throw new Error("not outside");
  eq(
    out.teams.map((t) => t.name),
    ["Đội C", "Đội D"],
    "an Đội with no department, and one whose department is not in the list, are outside",
  );
  const none = view.groups[3];
  if (none.kind !== "none") throw new Error("not none");
  eq(
    none.agents.map((a) => a.role),
    ["old", "wip", "odd", "solo"],
    "an agent no Đội lists is under none, in the host's order",
  );
  eq(view.unreadable, [{ role: "bad", version: 3 }], "an unreadable record is passed on, with its Role and version");
  const head = (view.groups[0] as { head: { role: string; name: string; lead: string | null } }).head;
  eq([head.role, head.name, head.lead], ["solo", "solo", "department"], "a head is marked, and named by its id when the host's Roles do not name it");
  // names are the host's: the Role's name, else the id; the Desktop's own copy of a Role is never read
  const a = kt.teams[1].members[0];
  eq([a.name, kt.teams[1].members[1].name, kt.teams[1].members[2].name], ["Dev của host", "QA", "ghost"], "the Role's name, else the id");
  eq(boardGroups({ defs, unreadable: [], hostRoles: null, teams, departments }).groups[1].kind, "department", "Roles not read: the ids are used");
  eq(
    (boardGroups({ defs, unreadable: [], hostRoles: null, teams: [], departments: [] }).groups[0] as { agents: { name: string }[] }).agents[0].name,
    "dev",
    "no Roles: the id",
  );
  // a host without Đội and departments: the one group "none", no error
  const flat = boardGroups({ defs, unreadable: [], hostRoles: roles, teams: [], departments: [] });
  eq(
    flat.groups.map((g) => g.kind),
    ["none"],
    "a host without Đội shows one group",
  );
  eq(flat.groups[0].count, 7, "and counts every agent");
  eq(
    boardGroups({ defs: [], unreadable: [], hostRoles: null, teams: [], departments: [] }).groups,
    [{ kind: "none", agents: [], count: 0 }],
    "nothing at all: the one empty group",
  );
  // a department with no Đội is still shown
  eq((view.groups[0] as { teams: unknown[] }).teams, [], "a department with no Đội");
}

// ---- AC266: an agent in two Đội is one agent in two places ----
{
  const kt = view.groups[1];
  if (kt.kind !== "department") throw new Error("not a department");
  const devIn = (t: number) => kt.teams[t].members.find((m) => m.role === "dev")!;
  eq([devIn(0).elsewhere, devIn(1).elsewhere], [1, 1], "dev is in two Đội: each place says one other");
  eq(devIn(0).state, devIn(1).state, "the same state in both places");
  eq(kt.count, 4, "the header counts dev once: lead, dev, qa, ghost");
  eq(view.total, 8, "the board counts each agent once: dev, lead, qa, ghost, solo, and old, wip, odd");
  const qa = view.groups
    .flatMap((g) => (g.kind === "department" || g.kind === "outside" ? g.teams : []))
    .flatMap((t) => t.members)
    .filter((m) => m.role === "qa");
  eq(
    qa.map((m) => m.elsewhere),
    [2, 2, 2],
    "qa is in three Đội: it says two others in each",
  );
  eq(boardWords(plain).elsewhere(2), "còn thuộc 2 Đội khác", "the line");
  eq(agentIds(view).sort(), ["dev", "ghost", "lead", "odd", "old", "qa", "solo", "wip"].sort(), "every id a row is shown for, once");
}

// ---- AC267: no state is computed ----
{
  const kt = view.groups[1];
  if (kt.kind !== "department") throw new Error("not a department");
  const m = (r: string) => kt.teams[1].members.find((x) => x.role === r)!;
  eq(
    [m("dev").state, m("qa").state, m("ghost").state],
    ["available", "paused", "unreadable"],
    "the host's definition list, else the record's own state, else unreadable",
  );
  const none = view.groups[3];
  if (none.kind !== "none") throw new Error("not none");
  eq(
    none.agents.map((a) => a.state),
    ["terminated", "draft", "weird", "available"],
    "an agent's own word, never computed: draft stays draft",
  );
  eq(
    boardGroups({ defs: [def("x", "configured")], unreadable: [], hostRoles: null, teams: [], departments: [] }).groups[0],
    { kind: "none", agents: [{ role: "x", name: "x", state: "configured", lead: null, elsewhere: 0 }], count: 1 },
    "a configured agent is shown as the host said it",
  );
  const word = (s: string) => stateText(s, plain);
  eq(word("available"), { word: "Sẵn sàng", reason: null }, "available: no reason");
  eq(word("paused"), { word: "Đang tạm dừng", reason: "Đang tạm dừng" }, "paused: the word is the reason Giao Việc… is off");
  eq(word("draft").reason, "Nháp", "draft");
  eq(word("configured").reason, "Đã cấu hình", "configured");
  eq(word("terminated").reason, "Đã chấm dứt", "terminated");
  eq(word("weird"), { word: "không đọc được", reason: "không đọc được" }, "a word this Desktop does not know reads unreadable and is off");
  eq(word("unreadable").reason, "không đọc được", "unreadable");
  eq(
    [tabOffered("ready"), tabOffered("forbidden"), tabOffered("error"), tabOffered("loading"), tabOffered("old"), tabOffered("off")],
    [true, true, true, false, false, false],
    "the tab (AC263)",
  );
}

// ---- AC271: a figure shown is a field the host sent ----
{
  const answer = (over: Record<string, unknown> = {}) => ({
    groups: [
      { key: "dev", name: "dev", runs: 7, succeeded: 5, failed: 2, cancelled: 0, limited: 0, lost: 0, costUsd: 1.23, costed: 7, extra: 99 },
      { key: "qa", runs: 3, succeeded: 3, failed: 0, costUsd: 0, costed: 0, ...over },
    ],
    since: "t",
    oldest: null,
  });
  eq(statsOf(answer(), "dev"), { runs: 7, succeeded: 5, failed: 2, costUsd: 1.23 }, "the canary values come through verbatim, and only the four fields");
  eq(statsOf(answer(), "qa"), { runs: 3, succeeded: 3, failed: 0, costUsd: null }, "costed 0: the cost is null, shown as a dash");
  eq(statsOf(answer({ runs: 11 }), "qa")?.runs, 11, "a changed answer changes the figure");
  eq(statsOf(answer(), "nobody"), null, "an agent with no group");
  eq(statsOf(null, "dev"), null, "a host without statistics");
  eq(statsOf({ groups: "x" }, "dev"), null, "an answer that is not a list of groups");
  eq(
    statsOf({ groups: [{ key: "dev", runs: "7", costed: 1, costUsd: "1.2" }] }, "dev"),
    { runs: 0, succeeded: 0, failed: 0, costUsd: 0 },
    "a field that is not a number reads 0, never a string",
  );
  eq(
    statsOf(
      {
        groups: [
          { key: "dev", runs: 1, costed: 2, costUsd: 3.5 },
          { key: "dev", runs: 9 },
        ],
      },
      "dev",
    )?.runs,
    1,
    "the first group of that key",
  );
  eq(statsOf({ groups: [{ key: "Dev", runs: 1 }] }, "dev"), null, "the key is compared as sent");
  // the lib holds no arithmetic on a host figure: the source has no `+`, `*` or `/` on them (checked on the text of statsOf)
  const src = readFileSync(new URL("./agentBoard.ts", import.meta.url), "utf8") as string;
  const fn = src.slice(src.indexOf("export function statsOf"), src.indexOf("// ---- the Việc a target holds"));
  yes(
    !/[+*/]|\bsum\b|\bavg\b|\bMath\./.test(
      fn
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "")
        .replace(/\/\/.*$/gm, ""),
    ),
    "statsOf adds, divides and averages nothing",
  );
  eq(
    [DEFAULT_DAYS, daysOf("7"), daysOf("90"), daysOf("30"), daysOf("5"), daysOf(null), daysOf("")],
    [30, 7, 90, 30, 30, 30, 30],
    "the window: 7, 30 or 90, else 30",
  );
}

// ---- AC274: a Việc sits under the one target the host names ----
const item = (id: string, status: ItemStatus, now?: AssigneeNow, over: Partial<WorkItem> = {}): ItemCard =>
  ({
    item: { id, key: id.toUpperCase(), title: `Việc ${id}`, status, repo: "/work/app", assignee: null, assigneeTarget: now, ...over } as unknown as WorkItem,
    newest: null,
    linked: 0,
    needsYou: false,
    why: [],
    cost: { usd: 0, runs: 0, costed: 0, pruned: 0 },
    pr: null,
  }) as ItemCard;
const use = (id: string, over: Partial<WorkflowUse> = {}): WorkflowUse =>
  ({
    id,
    version: 1,
    department: "dp-1",
    team: null,
    workflow: "wf-1",
    folders: [],
    repoId: null,
    fileName: null,
    createdAt: "",
    updatedAt: "",
    workflowGone: false,
    ...over,
  }) as WorkflowUse;
{
  const ctx = {
    agents: agentIds(view),
    teams,
    departments,
    uses: [use("wu-1", { team: "tm-a" }), use("wu-2"), use("wu-3", { team: "tm-gone", department: "dp-gone" })],
  };
  const cards = [
    item("v1", "todo", { kind: "agent", id: "dev", state: "available" }),
    item("v2", "doing", { kind: "agent", id: "dev", state: "available" }),
    item("v3", "backlog", { kind: "agent", id: "dev", state: "available" }),
    item("v4", "done", { kind: "agent", id: "dev", state: "available" }),
    item("v5", "cancelled", { kind: "agent", id: "dev", state: "available" }),
    item("v6", "review", { kind: "team", id: "tm-b" }),
    item("v7", "todo", { kind: "use", id: "wu-1" }),
    item("v8", "todo", { kind: "use", id: "wu-2" }),
    item("v9", "doing", { kind: "agent", id: "dev", missing: true }),
    item("v10", "doing", { unreadable: true }),
    item("v11", "doing", { kind: "agent", id: "stranger", state: "available" }),
    item("v12", "doing", { kind: "team", id: "tm-gone" }),
    item("v13", "backlog", { unreadable: true }),
    item("v14", "doing", undefined, { assignee: "Lan" }),
    item("v15", "todo", { kind: "use", id: "wu-3" }),
    item("v16", "doing", { kind: "use", id: "nope" }),
    item("v17", "doing", {}),
  ];
  const h = heldBy(cards, ctx);
  const ids = (x?: { open: ItemCard[] }) => (x?.open ?? []).map((c) => c.item.id);
  eq(ids(h.agent.get("dev")), ["v1", "v2"], "an agent holds its open Việc: Chưa giao, Đang làm");
  eq(h.agent.get("dev")?.waiting, 1, "a Việc in Chờ xếp is counted, not listed");
  eq(ids(h.team.get("tm-b")), ["v6"], "an Đội holds the Việc given to it");
  eq(ids(h.team.get("tm-a")), ["v7"], "a use sits under its Đội");
  eq(ids(h.department.get("dp-1")), ["v8"], "a use with no Đội sits under its department");
  eq(ids(h.unknown), ["v9", "v10", "v11", "v12", "v15", "v16"], "a target the host cannot find, or the board shows no row for, is unknown");
  eq(h.unknown.waiting, 1, "unreadable in Chờ xếp is counted there");
  const all = [...h.agent.values(), ...h.team.values(), ...h.department.values(), h.unknown].flatMap((x) => x.open.map((c) => c.item.id));
  eq(new Set(all).size, all.length, "a Việc is in one place");
  eq(
    all.sort().join(","),
    ["v1", "v10", "v11", "v12", "v15", "v16", "v2", "v6", "v7", "v8", "v9"].sort().join(","),
    "closed Việc, a person's text and an answer with no kind are not shown",
  );
  const many = Array.from({ length: 8 }, (_, i) => item(`m${i}`, "todo", { kind: "agent", id: "dev", state: "available" }));
  const cap = capLines(heldBy(many, ctx).agent.get("dev")!);
  eq([cap.shown.length, cap.more], [5, 3], "at most five lines, then the number left");
  eq(capLines({ open: many.slice(0, 2), waiting: 0 }), { shown: many.slice(0, 2), more: 0 }, "fewer than five: no more");
  eq(boardWords(plain).waiting(3), "3 đang chờ xếp", "the count of Chờ xếp");
  eq(boardWords(plain).more(4), "và 4 Việc nữa", "the rest");
  eq(boardWords(plain).partial(400), "Danh sách chưa đủ: mới đọc 400 Việc.", "a status that stopped early");
  eq(boardWords(plain).readAt, "theo lần đọc lúc mở", "the list says when it was read, and never that it is complete");
  yes(
    !/đủ|hết|toàn bộ|complete/i.test(boardWords(plain).readAt) && !/complete|all/i.test(en["theo lần đọc lúc mở" as keyof typeof en] ?? ""),
    "and never claims to be complete",
  );
  yes(
    typedPresent({ kind: "team", id: "t" }) && typedPresent({ unreadable: true }) && !typedPresent({}) && !typedPresent(undefined),
    "a typed target is present",
  );
}

// ---- AC275: a card mark for each answer ----
{
  const mark = (now: AssigneeNow | undefined, assignee: string | null = "Dev của host") => cardMark({ assignee, assigneeTarget: now }, plain);
  eq(mark({ kind: "agent", id: "dev", state: "paused" }), "Dev của host · chưa Sẵn sàng: Đang tạm dừng", "a paused agent gives a line");
  eq(mark({ kind: "agent", id: "dev", state: "terminated" }), "Dev của host · chưa Sẵn sàng: Đã chấm dứt", "an ended agent");
  eq(mark({ kind: "agent", id: "dev", missing: true }), "Dev của host · không còn trên host", "an agent that is gone");
  eq(mark({ kind: "use", id: "u", workflowMissing: true }, "Quy trình A"), "Quy trình A · quy trình đã mất", "a use without its workflow");
  eq(mark({ kind: "team", id: "t", unreadable: true }), "Dev của host · không đọc được", "a pair answered unreadable");
  eq(mark({ kind: "team", id: "t", missing: true }), "Dev của host · không còn trên host", "an Đội that is gone");
  eq(mark({ kind: "agent", id: "dev", state: "available" }), null, "an available agent: no line");
  eq(mark({ kind: "team", id: "t" }), null, "an Đội that exists");
  eq(mark({ kind: "use", id: "u" }), null, "a use that exists");
  eq(mark(undefined), null, "no typed target, or an older host's card");
  eq(mark({}), null, "an empty answer");
  eq(cardMark({ assignee: "Lan", assigneeTarget: undefined }, plain), null, "a person's text");
  eq(mark({ kind: "agent", id: "dev", missing: true }, null), "dev · không còn trên host", "the name at assignment, else the id");
  eq(mark({ unreadable: true }, null), "Người nhận · không đọc được", "unreadable alone has neither a name nor an id");
  eq(mark({ kind: "agent", id: "dev" }), "Dev của host · không đọc được", "an agent with no state reads unreadable");
  eq(mark({ kind: "agent", id: "dev", state: "weird" }), "Dev của host · chưa Sẵn sàng: không đọc được", "a state this Desktop does not know is not available");
}

// ---- AC276, AC277: a give sends the id and the target only ----
{
  const t = { kind: "agent", id: "dev" } as const;
  eq(giveArgs({ id: "wi-1" }, t), { id: "wi-1", assigneeTarget: { kind: "agent", id: "dev" } }, "the id and the target");
  const bom = { id: "wi-1", title: "\uFEFFTiêu đề", assignee: "Lan", rev: 3, status: "todo" } as unknown as WorkItem;
  eq(Object.keys(giveArgs(bom, t)), ["id", "assigneeTarget"], "a title that starts with U+FEFF is never sent: no title, no assignee, no clear");
  eq(Object.keys(giveArgs(bom, t).assigneeTarget), ["kind", "id"], "the target has its two keys");
  eq(Object.keys(giveArgs(bom, { ...t, extra: 1 } as never).assigneeTarget), ["kind", "id"], "a key added to the target is not passed on");
  const row = (id: string, status: ItemStatus, now?: AssigneeNow) => item(id, status, now).item;
  const list = [row("a1", "backlog"), row("a2", "todo", t), row("a3", "doing"), row("a4", "review"), row("a5", "done"), row("a6", "cancelled")];
  eq(
    giveRows(list, "", t).map((r) => [r.item.id, r.given]),
    [
      ["a1", false],
      ["a2", true],
      ["a3", false],
      ["a4", false],
    ],
    "Chờ xếp to Chờ duyệt can take an assignee, closed ones cannot; those given to this target are marked",
  );
  eq(
    giveRows(list, " A3 ", t).map((r) => r.item.id),
    ["a3"],
    "a search of the key, whatever the case",
  );
  eq(
    giveRows(list, "việc a4", t).map((r) => r.item.id),
    ["a4"],
    "a search of the title",
  );
  eq(giveRows(list, "zzz", t), [], "nothing matches");
  eq(
    [("backlog todo doing review done cancelled".split(" ") as ItemStatus[]).map(takesAssignee)].flat(),
    [true, true, true, true, false, false],
    "the statuses",
  );
  yes(
    sameTarget(row("a2", "todo", t), t) && !sameTarget(row("a2", "todo", { kind: "team", id: "dev" }), t) && !sameTarget(row("a1", "todo"), t),
    "the same target sends nothing",
  );
  eq(holderOf({ assignee: "Lan", assigneeTarget: undefined }, plain), "Lan", "a person");
  eq(holderOf({ assignee: "Dev của host", assigneeTarget: { kind: "agent", id: "dev" } }, plain), "Dev của host", "the name at assignment");
  eq(holderOf({ assignee: null, assigneeTarget: { kind: "team", id: "tm-1" } }, plain), "tm-1", "no name: the id");
  eq(holderOf({ assignee: null, assigneeTarget: { unreadable: true } }, plain), "Người nhận", "unreadable alone: the plain word");
  eq(holderOf({ assignee: null, assigneeTarget: undefined }, plain), null, "nobody holds it");
  eq(holderOf({ assignee: "  ", assigneeTarget: undefined }, plain), null, "spaces are nobody");
  eq(boardWords(plain).replaces("Lan"), "Việc này đang giao cho Lan; giao lại sẽ thay người đó.", "the replace sentence (AC277)");
  eq(boardWords(plain).done("Dev của host"), "Đã giao cho Dev của host. Chưa chạy gì.", "the sentence after a give");
  eq(boardWords(plain).parked, "Việc đang ở Chờ xếp: chưa chạy gì cho đến khi bạn chuyển nó ra.", "Chờ xếp offers no run");
  eq(boardWords(plain).giveFor("Dev của host"), "Giao Việc cho Dev của host", "the accessible name of the button");
}

// ---- AC280: a workflow Role with no definition is not unreadable ----
{
  eq(
    workflowRoles({
      stages: [
        { steps: [{ role: "dev" }, { role: "qa" }], fixLoop: { fixer: "fixer" } },
        { steps: [{ role: "dev" }, { role: "" }, { x: 1 }], fixLoop: { fixer: "qa" } },
        { steps: [] },
      ],
    }),
    ["dev", "qa", "fixer"],
    "the step Roles in order, then the fixers, each once",
  );
  eq(workflowRoles(null), [], "no workflow");
  eq(workflowRoles({ stages: "x" }), [], "stages that are not a list");
  eq(workflowRoles({ stages: [{ steps: "x", fixLoop: 3 }] }), [], "steps that are not a list");
  eq(roleWord("ghost", defs, plain), "chưa có định nghĩa", "a Role with no definition");
  eq(roleWord("qa", defs, plain), "chưa Sẵn sàng: Đang tạm dừng", "a Role that is not available");
  eq(roleWord("dev", defs, plain), "Sẵn sàng", "an available Role");
  eq(roleWord("odd", defs, plain), "chưa Sẵn sàng: không đọc được", "a state this Desktop does not know");
  eq(targetRoles({ kind: "agent", id: "dev" }, teams), ["dev"], "an agent's own Role");
  eq(targetRoles({ kind: "team", id: "tm-a" }, teams), ["dev", "qa", "ghost"], "an Đội's members");
  eq(targetRoles({ kind: "team", id: "tm-b" }, teams), ["lead", "dev"], "its lead included once");
  eq(targetRoles({ kind: "team", id: "nope" }, teams), [], "an Đội not in the list");
  eq(targetRoles({ kind: "use", id: "u" }, teams), [], "a use names no Role");
  eq(targetRoles(undefined, teams), [], "no target");
  yes(
    usesTargetRole(["x", "dev"], ["dev"]) && !usesTargetRole(["x"], ["dev"]) && !usesTargetRole([], ["dev"]),
    "a workflow that uses the target's Role is marked",
  );
}

// ---- the words: AC269 (no string names a power of a lead), AC273 (the activity line), en.ts ----
const sentences = new Set<string>();
const grab = (k: string, p?: Record<string, string | number>) => (sentences.add(k), plain(k, p));
{
  const w = boardWords(grab);
  w.window(30);
  w.figuresFailed("x");
  w.leadLine("a", "b");
  w.elsewhere(1);
  w.agentCount(2);
  w.unreadableRow("r", 1);
  w.waiting(1);
  w.more(1);
  w.partial(1);
  w.giveFor("a");
  w.replaces("a");
  w.already("a");
  w.done("a");
  for (const why of ["parked", "closed", "no_repo", "going", "not_ready"] as const) giveBlockWords(why, grab);
  for (const [why, want] of [
    ["parked", "Việc đang ở Chờ xếp: chưa chạy gì cho đến khi bạn chuyển nó ra."],
    ["closed", "Việc này đã đóng: không giao được."],
    ["no_repo", "Mã Việc không hợp lệ hoặc Việc chưa có repo: không giao được."],
    ["going", "Việc này đang có lần chạy đang diễn ra: chưa giao thêm được cho tới khi nó xong."],
    ["not_ready", "Host chưa sẵn sàng. Chưa giao được cho tới khi host trả lời."],
  ] as const)
    eq(giveBlockWords(why, plain), want, `the reason a give is not offered: ${why}`);
  eq(giveBlockWords("parked", plain), boardWords(plain).parked, "the parked reason is the board's own sentence");
  stateText("weird", grab);
  roleWord("ghost", defs, grab);
  roleWord("qa", defs, grab);
  roleWord("odd", defs, grab);
  cardMark({ assignee: null, assigneeTarget: { unreadable: true } }, grab);
  cardMark({ assignee: null, assigneeTarget: { kind: "agent", id: "a", state: "paused" } }, grab);
  cardMark({ assignee: null, assigneeTarget: { kind: "agent", id: "a", missing: true } }, grab);
  cardMark({ assignee: null, assigneeTarget: { kind: "use", id: "a", workflowMissing: true } }, grab);
  cardMark({ assignee: null, assigneeTarget: { kind: "team", id: "a", unreadable: true } }, grab);
  holderOf({ assignee: null, assigneeTarget: { unreadable: true } }, grab);
  eq(w.activity, "host này chưa báo hoạt động", "the activity line (AC273)");
  yes(
    !/rảnh|idle|đang chạy|running/i.test(w.activity) && !/rảnh|idle|running|working/i.test(en["host này chưa báo hoạt động" as keyof typeof en] ?? ""),
    "it never says idle or running, in either language",
  );
  eq(w.figuresNote, "Số liệu cộng dồn của lần chạy headless; chưa có kết quả gần nhất.", "the figures line (AC270): totals, and no last result");
  eq(w.figuresTotals, "Số liệu cộng dồn của lần chạy headless.", "the figures line of a host that says what runs (AC91)");
  eq(w.ownFlows, "Quy trình riêng của repo hiện đúng như repo định nghĩa; ikeTerm không ép trình tự.", "the sentence of AC285");
  eq(w.noRole, "Lượt giao này không có Role, nên không chạy dưới giới hạn của agent.", "the sentence of AC280");
  eq(w.searchHint, "Đừng dán khóa API, mật khẩu hay token vào đây.", "the hint of AC288");
  eq(w.noFigures, "chưa có số liệu", "no figures, no error");
  const lead = /trưởng nhóm|người đứng đầu|\blead\b|\bhead\b/i;
  const power = /duyệt|bắt đầu|khởi chạy|chạy|giao|đề xuất|quyết định|điều phối|approve|start|run|assign|propos|decid|dispatch/i;
  for (const s of sentences) {
    const e = s in en ? en[s as keyof typeof en] : "";
    for (const x of [s, e]) if (lead.test(x)) yes(!power.test(x), `a sentence that names a lead names no power: ${x}`);
    yes(!/đề xuất|quyết định|propos|decid/i.test(s) && !/propos|decid/i.test(e), `no string says anything proposes or decides: ${s}`);
  }
  yes(sentences.has("Trưởng nhóm") && sentences.has("Người đứng đầu") && sentences.has("Trưởng nhóm: {name} ({state})"), "the lead words are said through say");
}
eq(
  [...sentences].filter((s) => !(s in en)),
  [],
  "sentences with no line in en.ts",
);

// ---- the routeBArgs key set (S-M2): viecGive.check.ts stays unedited ----
{
  const allowed = ["workflow", "task", "ticket", "item", "cwd", "permissions", "limits", "model", "effort"];
  const keys = (s: object) => Object.keys((routeBArgs({ id: "wi-1", key: "VIEC-1" }, "wf", " t ", " /r ", s as never) as { start: object }).start);
  const full = { ...DEFAULT_RUN_SETTINGS, model: "sonnet", effort: "high" };
  for (const s of [DEFAULT_RUN_SETTINGS, full]) for (const k of keys(s)) yes(allowed.includes(k), `a key of wfrun_start's start that is not in the list: ${k}`);
  eq(keys(full).sort(), [...allowed].sort(), "the full start has exactly the nine keys, and no `workflowUse`");
  eq(Object.keys(routeBArgs({ id: "wi-1", key: "VIEC-1" }, "wf", "t", "/r", full)), ["start"], "only start");
}

// ---- the scan of V2-8 (Gate C): an allowlist, like V2-7's, written here (decision 12) ----
// the start commands of lib.rs (a start, a run, a decision that runs, a write to a terminal or a script): the self-test feeds each one through `ask` and through `invoke`
const START_COMMANDS = [
  "task_create",
  "execution_start",
  "execution_run",
  "wfrun_start",
  "wfrun_resume",
  "wfrun_stage_done",
  "plan_propose",
  "plan_decide",
  "gate_decide",
  "gate_push_retry",
  "api_request_approve",
  "host_monitor_run",
  "host_monitor_rule_approve",
  "host_column_rule_approve",
  "host_agent_def_move",
  "pty_spawn",
  "pty_write",
  "worktree_add",
  "worktree_run_check",
  "host_check_run",
  "job_write_script",
];
const BOARD_CMDS = ["host_agent_def_list", "role_list", "eval_stats", "workflow_get", "host_agent_activity"];
const CORE = "@tauri-apps/api/core";
const WRAPPER = "src/lib/useAgentBoard.ts";
const WRAPPER_IMPORTS = ["react", CORE, "@/lib/agentDefs", "@/lib/viec", "@/lib/viecPoll", "@/lib/useViec", "@/lib/tracking"];
const PURE = ["src/lib/agentBoard.ts", "src/lib/leaveBacklog.ts"];
// the narrower rule of decision 2: the pure libs import only the V2-7 libs, and never each other
const PURE_LIBS = ["@/lib/agentDefs", "@/lib/assignee", "@/lib/teams", "@/lib/workflowUses", "@/lib/viec", "@/lib/viecPoll", "@/lib/i18n"];
const STRICT_ALL = [
  "react",
  "lucide-react",
  "@/lib/agentDefs",
  "@/lib/assignee",
  "@/lib/teams",
  "@/lib/workflowUses",
  "@/lib/viec",
  "@/lib/viecPoll",
  "@/lib/viecGive",
  "@/lib/i18n",
  "@/lib/utils",
  "@/lib/agentBoard",
  "@/lib/leaveBacklog",
  "@/components/viec/words",
  "@/components/agents/AgentBoard",
  "@/components/agents/BoardGive",
  "@/components/agents/GiveRoles",
  "@/components/agents/LeaveBacklogDialog",
];
const NAMED: Record<string, string[]> = {
  "@/lib/useOrg": ["useOrg", "useItemRead", "OrgApi"],
  "@/lib/useAgentBoard": ["useAgentList", "useEvalStats", "useHeld", "useWorkflowRoles", "useAgentActivity"],
  "@/components/AgentStatus": ["elapsed", "useNow"],
  "@/lib/useViec": ["itemEdit", "itemGet", "readDetail", "useViecCaps", "useTypedOff"],
  "@/components/ConfirmHost": ["confirmDialog"],
  "@/components/HostTimelineView": ["usd"],
  "@/components/viec/ViecGive": ["ViecGive"],
};
type Tier = "wrapper" | "pure" | "strict" | "sibling" | "mount";
type Pins = { commands: Record<string, number>; imports: string[]; props?: string[] };
// what each edited file had before this step, plus what F2 adds (a subset pin: it passes before and after F2)
const VIEC_GIVE = "src/components/viec/ViecGive.tsx";
const AGENTS_BOARD = "src/components/AgentsBoard.tsx";
const VIEC_VIEW = "src/components/viec/ViecView.tsx";
// V4-6: the question of "Đóng dù chưa đạt" calls no command itself
const CLOSE_UNMET = "src/components/viec/CloseUnmet.tsx";
const MOUNTS: Record<string, Pins> = {
  [CLOSE_UNMET]: {
    commands: {},
    imports: [
      "react",
      "@/components/ChecksPart",
      "@/components/ui/alert",
      "@/components/ui/badge",
      "@/components/ui/button",
      "@/components/ui/dialog",
      "@/lib/checks",
      "@/lib/i18n",
      "@/lib/transcript",
      "@/lib/useAskWhenClear",
      "@/lib/useChecks",
      "@/lib/viec",
      "@/lib/workflows",
      "@/types",
      "lucide-react",
    ],
  },
  [VIEC_GIVE]: {
    commands: {
      host_status: 1,
      workflow_list: 1,
      worktree_list: 1,
      git_branches: 1,
      worktree_add: 1,
      wfrun_start: 1,
      task_create: 1,
      task_cancel: 1,
      execution_run: 1,
      host_place_list: 1,
      sandbox_get: 1,
    },
    imports: [
      "@/lib/places",
      "@/lib/toast",
      "@/components/RunSettingsFields",
      "@/components/SandboxGuard",
      "@/components/ui/alert",
      "@/components/ui/button",
      "@/components/ui/code-block",
      "@/components/ui/dialog",
      "@/components/ui/radio-group",
      "@/components/ui/textarea",
      "@/components/viec/ViecDialogs",
      "@/lib/i18n",
      "@/lib/tasks",
      "@/lib/useViec",
      "@/lib/viec",
      "@/lib/viecGive",
      "@/lib/workflows",
      "@/lib/worktrees",
      "@/types",
      CORE,
      "react",
      "@/components/agents/GiveRoles",
    ],
    props: ["card", "off", "onClose", "after", "returnTo"],
  },
  [AGENTS_BOARD]: {
    commands: { session_digest: 1, pty_write: 1 },
    imports: [
      "@/components/AgentStatus",
      "@/components/Chat",
      "@/components/JobPanel",
      "@/components/QualityPanel",
      "@/components/agents/FlowLines",
      "@/components/ui/badge",
      "@/components/ui/button",
      "@/components/ui/card",
      "@/components/ui/checkbox",
      "@/components/ui/code-block",
      "@/components/ui/collapsible",
      "@/components/ui/empty",
      "@/components/ui/segmented",
      "@/lib/agentFlow",
      "@/lib/attach",
      "@/lib/gates",
      "@/lib/i18n",
      "@/lib/jobs",
      "@/lib/panelWidth",
      "@/lib/promptChoices",
      "@/lib/terminals",
      "@/lib/toast",
      "@/lib/trace",
      "@/lib/tracking",
      "@/lib/utils",
      "@/lib/worktrees",
      "@/types",
      CORE,
      "lucide-react",
      "react",
      "@/components/agents/AgentBoard",
      "@/lib/useAgentBoard",
    ],
  },
  [VIEC_VIEW]: {
    commands: {},
    imports: [
      "@/components/HostTimelineView",
      "@/components/PickSelect",
      "@/components/ui/alert",
      "@/components/ui/badge",
      "@/components/ui/button",
      "@/components/ui/card",
      "@/components/ui/dropdown-menu",
      "@/components/ui/segmented",
      "@/components/ui/switch",
      "@/components/viec/ColumnRuleBox",
      "@/components/viec/CloseUnmet",
      "@/components/viec/ColumnRulesConvert",
      "@/components/viec/ViecDetail",
      "@/components/viec/ViecDialogs",
      "@/components/viec/ViecGive",
      "@/components/viec/words",
      "@/lib/columnRules",
      "@/lib/framework",
      "@/lib/i18n",
      "@/lib/toast",
      "@/lib/trace",
      "@/lib/transcript",
      "@/lib/useAskWhenClear",
      "@/lib/useColumnRules",
      "@/lib/useViec",
      "@/lib/utils",
      "@/lib/viec",
      "@/lib/viecColumns",
      "@/lib/viecGive",
      "@/lib/worktrees",
      "lucide-react",
      "react",
      "@/components/agents/LeaveBacklogDialog",
      "@/lib/agentBoard",
      "@/lib/leaveBacklog",
    ],
  },
};
// ViecGive is imported only by the Việc board, the detail and (F2) the Agent Board; F2 turns "within" into "exactly"
const VIEC_GIVE_IMPORTERS = ["src/components/viec/ViecView.tsx", "src/components/viec/ViecDetail.tsx", "src/components/agents/AgentBoard.tsx"];
const VIEC_GIVE_EXACT = true;
// the new components of F2 and the buttons each holds at least (decision 13: GiveRoles holds none)
const NEW_COMPONENTS: Record<string, number> = {
  "src/components/agents/AgentBoard.tsx": 3,
  "src/components/agents/BoardGive.tsx": 3,
  "src/components/agents/LeaveBacklogDialog.tsx": 3,
  "src/components/agents/GiveRoles.tsx": 0,
};

/**
 * A `workflowUse` key built in code: `workflowUse:`, the shorthand `{ workflowUse }` or `, workflowUse,`, and the quoted forms (single, double, backtick, so also a computed `["workflowUse"]`). The bare
 * word is not banned: `workflowUses.ts` reads `.workflowUse` of a host answer, and a property read is no key.
 */
const WORKFLOW_USE_KEY = /\bworkflowUse\s*:|[{,]\s*workflowUse\s*[,}]|["'`]workflowUse["'`]/;

/** An import source as one name: `@/lib/x` for a source inside `src/` however it is spelled (alias, relative, with or without `.ts`); a package keeps its name. */
function canon(from: string, file: string): string {
  const bare = from.replace(/\.tsx?$/, "");
  if (!bare.startsWith(".")) return bare;
  const dir = file.split("/").slice(0, -1);
  for (const seg of bare.split("/")) {
    if (seg === ".") continue;
    if (seg === "..") dir.pop();
    else dir.push(seg);
  }
  const p = dir.join("/");
  return p.startsWith("src/") ? `@/${p.slice(4)}` : p;
}
const names = (clause: string): string[] =>
  clause.trim().startsWith("{")
    ? clause
        .replace(/[{}]/g, "")
        .split(",")
        .map(
          (x) =>
            x
              .trim()
              .replace(/^type\s+/, "")
              .split(/\s+as\s+/)[0],
        )
        .filter(Boolean)
    : ["*"];
const IMPORT = /\bimport\s+(?:type\s+)?([^"';]*?)\s*from\s*(["'])([^"']+)\2/g;
const isLit = (arg: string | null): string | null => (arg === null ? null : (/^(["'])([^"']*)\1$/.exec(arg)?.[2] ?? null));
const starts = new RegExp(`["'](?:${START_COMMANDS.join("|")})["']`);

/** The reasons a file is not allowed; none means it is clean. `pins` hold the exact calls and the imports of a mount file. */
function scan(source: string, file: string, tier: Tier, pins?: Pins): string[] {
  const out: string[] = [];
  const src = code(source);
  const imports = [...src.matchAll(IMPORT)].map((m) => ({ clause: m[1], from: canon(m[3], file), raw: m[3] }));
  const body = src.replace(/\bimport\s+(?:type\s+)?[^"';]*?\s*from\s*(["'])[^"']+\1\s*;?/g, "");
  const v8 = tier === "wrapper" || tier === "pure" || tier === "strict";
  // a way round the import list, the Tauri globals, text
  if (/(^|[\s;])import\s*["']/m.test(src)) out.push(`${file}: a bare import`);
  if (/\bexport\s+(?:type\s+)?(?:\*|\{[^}]*\})(?:\s+as\s+\w+)?\s*from\b/.test(src)) out.push(`${file}: an export … from`);
  if (/\bimport\s*\(/.test(src)) out.push(`${file}: a dynamic import`);
  if (/__TAURI(_INTERNALS__|__)/.test(src)) out.push(`${file}: a Tauri global`);
  if (/\bconsole\b/.test(body)) out.push(`${file}: console`);
  if (/dangerouslySetInnerHTML/.test(body)) out.push(`${file}: dangerouslySetInnerHTML`);
  if (/\.innerHTML\b/.test(body)) out.push(`${file}: .innerHTML`);
  if (tier !== "sibling" && /\bfileName\b/.test(body)) out.push(`${file}: a fileName token (a use is shown only through useLabel)`);
  if (v8 && /\bhostId\b/.test(body)) out.push(`${file}: a hostId token`);
  if (WORKFLOW_USE_KEY.test(body)) out.push(`${file}: a workflowUse key`);
  if (tier !== "mount" && starts.test(body)) out.push(`${file}: a start command`);
  // imports
  for (const { clause, from, raw } of imports) {
    const ok = names(clause);
    if (from === CORE) {
      if (tier === "pure" || tier === "strict" || tier === "sibling") out.push(`${file}: ${CORE} is not for this file`);
      else if (clause.replace(/\s+/g, " ").trim() !== "{ invoke }") out.push(`${file}: ${CORE} may give only { invoke }, unaliased`);
    }
    if (tier === "wrapper") {
      if (!WRAPPER_IMPORTS.includes(from)) out.push(`${file}: import not allowed in the wrapper: ${raw}`);
      if (from === "@/lib/useViec" && JSON.stringify(ok) !== JSON.stringify(["itemBoard"]))
        out.push(`${file}: the wrapper may take only { itemBoard } of useViec`);
      if (from === "@/lib/tracking" && JSON.stringify(ok) !== JSON.stringify(["usePoll"]))
        out.push(`${file}: the wrapper may take only { usePoll } of tracking`);
    } else if (tier === "pure") {
      if (!PURE_LIBS.includes(from)) out.push(`${file}: import not allowed in a pure lib: ${raw}`);
    } else if (tier === "strict") {
      const named = NAMED[from];
      if (named) {
        for (const n of ok) if (!named.includes(n)) out.push(`${file}: ${from} export not allowed: ${n}`);
        if (from === "@/components/viec/ViecGive" && !file.endsWith("/AgentBoard.tsx")) out.push(`${file}: ViecGive is imported only by AgentBoard.tsx`);
      } else if (!(STRICT_ALL.includes(from) || from.startsWith("@/components/ui/"))) out.push(`${file}: import not allowed: ${raw}`);
    } else if (tier === "mount" && pins) {
      if (!pins.imports.includes(from)) out.push(`${file}: an import that is not in its list: ${raw}`);
    }
  }
  // calls
  const invokes = uses(body, "invoke");
  const asks = uses(body, "ask");
  if (tier === "pure" || tier === "strict" || tier === "sibling") {
    if (invokes.length > 0) out.push(`${file}: invoke is not for this file`);
    if (asks.length > 0) out.push(`${file}: ask is not for this file`);
  }
  if (tier === "wrapper") {
    const typed =
      /const\s+ask\s*=\s*\(\s*cmd\s*:\s*BoardCmd\s*(?:,\s*args\s*\?\s*:\s*Record<string,\s*unknown>\s*)?\)\s*(?::\s*Promise<unknown>\s*)?=>\s*invoke<unknown>\(\s*cmd\s*(?:,\s*args\s*)?\)/;
    if (invokes.length !== 1 || invokes[0] !== "cmd" || !typed.test(body)) out.push(`${file}: the one typed invoke is missing or there is another`);
    const union = /type\s+BoardCmd\s*=([^;]*);/.exec(body);
    if (!union) out.push(`${file}: the BoardCmd union is missing`);
    else for (const l of union[1].matchAll(/["']([^"']*)["']/g)) if (!BOARD_CMDS.includes(l[1])) out.push(`${file}: BoardCmd holds ${l[1]}`);
    for (const arg of asks) {
      const lit = isLit(arg);
      if (lit === null) out.push(`${file}: an ask whose command is not a literal: ${arg ?? "(not called)"}`);
      else if (!BOARD_CMDS.includes(lit)) out.push(`${file}: command not allowed: ${lit}`);
    }
  }
  if (tier === "mount" && pins) {
    if (asks.length > 0) out.push(`${file}: ask is not for this file`);
    const seen: Record<string, number> = {};
    for (const arg of invokes) {
      const lit = isLit(arg);
      if (lit === null) out.push(`${file}: an invoke whose command is not a literal: ${arg ?? "(not called)"}`);
      else seen[lit] = (seen[lit] ?? 0) + 1;
    }
    for (const k of new Set([...Object.keys(seen), ...Object.keys(pins.commands)]))
      if ((seen[k] ?? 0) !== (pins.commands[k] ?? 0)) out.push(`${file}: ${k} is called ${seen[k] ?? 0} times, it must be ${pins.commands[k] ?? 0}`);
    if (pins.props) {
      const m = /export\s+function\s+ViecGive\s*\(\s*\{([^}]*)\}\s*:/.exec(body);
      const got = m
        ? m[1]
            .split(",")
            .map((x) => x.trim())
            .filter(Boolean)
        : [];
      if (JSON.stringify(got) !== JSON.stringify(pins.props))
        out.push(`${file}: the props of ViecGive are ${got.join(",")}, they must be ${pins.props.join(",")}`);
    }
  }
  return out;
}

/** The tier of a file of `src/components/agents/`: `FlowLines.tsx` is not V2-8's; every other file is strict. */
const agentsTier = (file: string): Tier => (file.endsWith("/FlowLines.tsx") ? "sibling" : "strict");
/** Whether a source file of `src/lib/` imports one of the V2-8 libs, by alias or by any relative path. */
const importsBoardLib = (source: string, file: string): boolean =>
  [...code(source).matchAll(IMPORT)].some((m) => ["@/lib/agentBoard", "@/lib/leaveBacklog", "@/lib/useAgentBoard"].includes(canon(m[3], file)));
/** The files of a folder of `src/` (`.ts`, `.tsx`, never a `.check.ts`), as paths from the repository's root. */
function walk(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(new URL(`../../${dir}`, import.meta.url), { withFileTypes: true })) {
    if (e.isDirectory()) out.push(...walk(`${dir}${e.name}/`));
    else if (/\.tsx?$/.test(e.name) && !/\.check\.tsx?$/.test(e.name)) out.push(`${dir}${e.name}`);
  }
  return out;
}
const read = (file: string): string => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
/** The files of `files` that import `ViecGive`, however spelled. */
const viecGiveImporters = (files: string[], reader: (f: string) => string): string[] =>
  files.filter((f) => [...code(reader(f)).matchAll(IMPORT)].some((m) => /(^|\/)ViecGive$/.test(canon(m[3], f))));
const workflowUseKeys = (source: string): boolean => WORKFLOW_USE_KEY.test(code(source));

/**
 * The commands the allowed `useViec` exports send (decision 12): the scan pins the import names, so a changed body would change what BoardGive's "Giao" does without any component changing. Each
 * export must read as written here once whitespace is one space; the reasons of a source that does not, none for the real file.
 */
const VIEC_BODIES: Record<string, RegExp> = {
  itemEdit: /export const itemEdit = \(a: ItemEdit\) => write<ItemOk>\("host_item_edit", a\);/,
  itemGet: /export const itemGet = \(a: ItemGet\) => call<ItemOk>\("host_item_get", a\);/,
  itemDetail: /export const itemDetail = \(a: ItemGet\) => call<ItemDetailOk \| null>\("host_item_detail", a\);/,
  readDetail:
    /export const readDetail = \(id: string\): Promise<ItemDetailOk \| null> => detailFlights\.run\(id, writeCount, \(\) => itemDetail\(\{ id \}\)\);/,
};
const viecBodyProblems = (source: string): string[] => {
  const flat = code(source).replace(/\s+/g, " ");
  return Object.entries(VIEC_BODIES)
    .filter(([, re]) => !re.test(flat))
    .map(([name]) => `src/lib/useViec.ts: the body of ${name} is not the pinned one`);
};

// the real files first, so a self-test below can offend a copy of one
const real = { gv: read(VIEC_GIVE), ab: read(AGENTS_BOARD), vv: read(VIEC_VIEW) };

// the scan fails on a line that offends each rule (a scan nobody tested could pass on anything)
{
  const hit = (src: string, file: string, tier: Tier, pins?: Pins) => scan(src, file, tier, pins).length > 0;
  const W =
    'type BoardCmd = "role_list" | "workflow_get";\nconst ask = (cmd: BoardCmd, args?: Record<string, unknown>): Promise<unknown> => invoke<unknown>(cmd, args);\n';
  const WI = `import { invoke } from "${CORE}";\n${W}`;
  const g = MOUNTS[VIEC_GIVE];
  const a = MOUNTS[AGENTS_BOARD];
  // every start command, through `ask` in the wrapper and through `invoke` in a mount file and in a strict file
  for (const c of START_COMMANDS) {
    yes(hit(`${WI}ask("${c}");`, WRAPPER, "wrapper"), `self-test: ${c} through ask in the wrapper`);
    yes(hit(`${real.vv}\ninvoke("${c}", {});`, VIEC_VIEW, "mount", MOUNTS[VIEC_VIEW]), `self-test: ${c} through invoke in a mount file with none`);
    yes(
      hit(`import { invoke } from "${CORE}";\ninvoke("${c}");`, "src/components/agents/Other.tsx", "strict"),
      `self-test: ${c} through invoke in a strict file`,
    );
    yes(hit(`const c = "${c}";`, "src/lib/agentBoard.ts", "pure"), `self-test: ${c} named as a string in a pure lib`);
  }
  yes(hit(`${WI}ask("host_item_edit");`, WRAPPER, "wrapper"), "self-test: a command that is not in BoardCmd, through ask");
  yes(hit(`${WI}ask(name);`, WRAPPER, "wrapper"), "self-test: a variable ask");
  yes(hit(`${WI}await invoke("role_list");`, WRAPPER, "wrapper"), "self-test: a second invoke in the wrapper");
  yes(
    hit(`import { invoke } from "${CORE}";\ntype BoardCmd = "wfrun_start";\nconst ask = (cmd: BoardCmd) => invoke<unknown>(cmd);`, WRAPPER, "wrapper"),
    "self-test: a start in the BoardCmd union",
  );
  yes(
    hit(`import { invoke } from "${CORE}";\nconst ask = (cmd: string) => invoke<unknown>(cmd);`, WRAPPER, "wrapper"),
    "self-test: a wrapper that takes any string",
  );
  yes(hit(`import { invoke as call } from "${CORE}";\n${W}`, WRAPPER, "wrapper"), "self-test: an aliased invoke import");
  // exact counts: a second call, a call removed, a new literal, a new prop
  yes(hit(`${real.gv}\ninvoke("wfrun_start", {});`, VIEC_GIVE, "mount", g), "self-test: a second wfrun_start in ViecGive");
  yes(hit(`${real.gv}\ninvoke("task_create", {});`, VIEC_GIVE, "mount", g), "self-test: a second task_create in ViecGive");
  yes(hit(`${real.gv}\ninvoke("execution_run", {});`, VIEC_GIVE, "mount", g), "self-test: a second execution_run in ViecGive");
  yes(hit(`${real.gv}\ninvoke("host_item_edit", {});`, VIEC_GIVE, "mount", g), "self-test: a new invoke literal in ViecGive");
  yes(hit(`${real.gv}\ninvoke(name, {});`, VIEC_GIVE, "mount", g), "self-test: a variable invoke in ViecGive");
  yes(hit(real.gv.replace('invoke("wfrun_start"', '(0 as never)("wfrun_start"'), VIEC_GIVE, "mount", g), "self-test: a call removed from ViecGive");
  yes(hit(`${real.ab}\ninvoke("pty_write", {});`, AGENTS_BOARD, "mount", a), "self-test: a second pty_write in AgentsBoard");
  yes(hit(`${real.ab}\ninvoke("wfrun_start", {});`, AGENTS_BOARD, "mount", a), "self-test: a start in AgentsBoard");
  yes(hit(`${real.vv}\ninvoke("host_item_move", {});`, VIEC_VIEW, "mount", MOUNTS[VIEC_VIEW]), "self-test: an invoke in ViecView");
  const props = real.gv.replace(/(export\s+function\s+ViecGive\s*\(\s*\{[^}]*?)returnTo,?/, "$1returnTo, extra,");
  yes(props !== real.gv && hit(props, VIEC_GIVE, "mount", g), "self-test: a new prop of ViecGive");
  yes(hit(`${real.gv}\nimport { x } from "@/lib/useWorkflowRuns";`, VIEC_GIVE, "mount", g), "self-test: a new import in ViecGive");
  yes(hit(`${real.vv}\nimport { x } from "@/lib/useWorkflowRuns";`, VIEC_VIEW, "mount", MOUNTS[VIEC_VIEW]), "self-test: a new import in ViecView");
  // imports
  yes(
    hit('import { ViecGive } from "@/components/viec/ViecGive";', "src/components/agents/BoardGive.tsx", "strict"),
    "self-test: a ViecGive import in BoardGive.tsx",
  );
  yes(
    !hit('import { ViecGive } from "@/components/viec/ViecGive";', "src/components/agents/AgentBoard.tsx", "strict"),
    "self-test: and none in AgentBoard.tsx",
  );
  yes(
    hit('import { ViecGive } from "../viec/ViecGive";', "src/components/agents/BoardGive.tsx", "strict"),
    "self-test: a relative ViecGive import in BoardGive.tsx",
  );
  yes(hit('import { itemMove } from "@/lib/useViec";', "src/components/agents/BoardGive.tsx", "strict"), "self-test: itemMove in a strict file");
  yes(hit('import { itemBoard } from "@/lib/useViec";', "src/components/agents/BoardGive.tsx", "strict"), "self-test: itemBoard in a strict file");
  yes(hit('import { useViecConsumer } from "@/lib/useViec";', "src/components/agents/BoardGive.tsx", "strict"), "self-test: useViecConsumer in a strict file");
  yes(
    !hit('import { itemEdit, itemGet } from "@/lib/useViec";', "src/components/agents/BoardGive.tsx", "strict"),
    "self-test: the names a strict file may take pass",
  );
  yes(hit('import { toast } from "@/lib/toast";', "src/components/agents/BoardGive.tsx", "strict"), "self-test: a toast import in a strict file");
  yes(
    hit('import { x } from "@/lib/useWorkflowRuns";', "src/components/agents/BoardGive.tsx", "strict"),
    "self-test: another start-capable lib in a strict file",
  );
  yes(hit('import { x } from "@/lib/useHostTasks";', "src/components/agents/BoardGive.tsx", "strict"), "self-test: useHostTasks");
  yes(hit('import { x } from "@/components/BotChat";', "src/components/agents/BoardGive.tsx", "strict"), "self-test: BotChat");
  yes(hit(`import { invoke } from "${CORE}";`, "src/components/agents/BoardGive.tsx", "strict"), "self-test: the Tauri core in a strict file");
  yes(hit('import { x } from "./useWorkflowRuns.ts";', "src/lib/agentBoard.ts", "pure"), "self-test: a lib off the list in a pure lib");
  yes(hit('import { x } from "./leaveBacklog.ts";', "src/lib/agentBoard.ts", "pure"), "self-test: agentBoard imports leaveBacklog");
  yes(hit('import { x } from "./agentBoard.ts";', "src/lib/leaveBacklog.ts", "pure"), "self-test: leaveBacklog imports agentBoard");
  yes(hit('import { x } from "@/lib/columnRules";', "src/lib/leaveBacklog.ts", "pure"), "self-test: columnRules in a pure lib");
  yes(hit('import type { x } from "./columnRules.ts";', "src/lib/leaveBacklog.ts", "pure"), "self-test: a type import is read too");
  yes(hit('import { usd } from "../components/HostTimelineView.tsx";', "src/lib/agentBoard.ts", "pure"), "self-test: a component in a pure lib");
  yes(hit(`${WI}import { x } from "@/lib/useWorkflowRuns";`, WRAPPER, "wrapper"), "self-test: an extra import in the wrapper");
  yes(hit(`${WI}import { itemBoard, itemMove } from "@/lib/useViec";`, WRAPPER, "wrapper"), "self-test: the wrapper takes itemMove");
  yes(hit(`${WI}import { x } from "@/lib/useOrg";`, WRAPPER, "wrapper"), "self-test: the wrapper imports an org lib");
  yes(
    hit('import { x } from "../lib/agentBoard.ts"; import "@/lib/useWorkflowRuns";', "src/components/agents/Other.tsx", "strict"),
    "self-test: a bare import",
  );
  yes(hit('export { x } from "@/lib/useWorkflowRuns";', "src/components/agents/Other.tsx", "strict"), "self-test: a re-export");
  yes(hit('const m = await import("@/lib/useWorkflowRuns");', "src/components/agents/Other.tsx", "strict"), "self-test: a dynamic import");
  // the walks
  yes(importsBoardLib('import { x } from "./agentBoard.ts";', "src/lib/other.ts"), "self-test: a relative import of agentBoard from an unnamed lib");
  yes(importsBoardLib('import { x } from "../lib/useAgentBoard";', "src/lib/other.ts"), "self-test: another relative path");
  yes(importsBoardLib("import { x } from '@/lib/leaveBacklog';", "src/lib/other.ts"), "self-test: single quotes and the alias");
  yes(!importsBoardLib('import { x } from "./agentDefs.ts";', "src/lib/other.ts"), "self-test: another lib is not one");
  yes(importsBoardLib('import { x } from "../../lib/agentBoard";', "src/components/viec/Other.tsx"), "self-test: from a component folder");
  eq(
    [agentsTier("src/components/agents/FlowLines.tsx"), agentsTier("src/components/agents/Other.tsx"), agentsTier("src/components/agents/BoardGive.tsx")],
    ["sibling", "strict", "strict"],
    "an unnamed file of the agents folder is strict",
  );
  yes(
    hit(`import { invoke } from "${CORE}";\ninvoke("role_list");`, "src/components/agents/Other.tsx", agentsTier("src/components/agents/Other.tsx")),
    "self-test: an unnamed file in src/components/agents/ with an invoke",
  );
  yes(!hit("const a = 1;", "src/components/agents/FlowLines.tsx", "sibling"), "self-test: a sibling's own imports are not listed");
  yes(hit(`import { invoke } from "${CORE}";`, "src/components/agents/FlowLines.tsx", "sibling"), "self-test: but it takes no Tauri core");
  yes(hit("invoke('role_list');", "src/components/agents/FlowLines.tsx", "sibling"), "self-test: nor an invoke");
  eq(
    viecGiveImporters(
      ["a", "b", "c"],
      (f) =>
        ({
          a: 'import { ViecGive } from "@/components/viec/ViecGive";',
          b: 'import { x } from "../viec/ViecGive.tsx";',
          c: "import { y } from './ViecGiveX';",
        })[f] as string,
    ),
    ["a", "b"],
    "the importers of ViecGive, by alias or by a relative path",
  );
  // text
  yes(hit("const f = fileName;", "src/components/agents/Other.tsx", "strict"), "self-test: a fileName token in a V2-8 file");
  yes(hit("const f = fileName;", VIEC_VIEW, "mount", MOUNTS[VIEC_VIEW]), "self-test: a fileName token in a mount file");
  yes(hit("const h = { hostId: LOCAL };", "src/components/agents/Other.tsx", "strict"), "self-test: a hostId token in a V2-8 file");
  yes(hit("const h = { hostId: LOCAL };", "src/lib/agentBoard.ts", "pure"), "self-test: a hostId token in a pure lib");
  yes(hit(`${WI}const h = hostId;`, WRAPPER, "wrapper"), "self-test: a hostId token in the wrapper");
  yes(!hit("const h = { hostId: LOCAL };", VIEC_VIEW, "mount", { commands: {}, imports: [] }), "self-test: a mount file may hold a hostId (ViecGive does)");
  yes(hit('const a = { workflowUse: "x" };', "src/components/agents/Other.tsx", "strict"), "self-test: a workflowUse key");
  yes(hit('const a = { "workflowUse": 1 };', "src/lib/agentBoard.ts", "pure"), "self-test: a quoted workflowUse key");
  yes(hit("const a = { workflowUse: 1 };", VIEC_VIEW, "mount", { commands: {}, imports: [] }), "self-test: a workflowUse key in a mount file");
  yes(
    workflowUseKeys("const a = { workflowUse: 1 };") && workflowUseKeys("x['workflowUse']") && !workflowUseKeys("// workflowUse: 1\nconst a = workflowUses;"),
    "self-test: the search over src/ for a workflowUse key",
  );
  for (const [what, line] of [
    ["shorthand", "const a = { workflowUse };"],
    ["shorthand after a key", "const a = { id, workflowUse, x };"],
    ["shorthand last", "const a = { id, workflowUse };"],
    ["backtick key", "const a = { `workflowUse`: 1 };"],
    ["computed backtick key", "const a = { [`workflowUse`]: 1 };"],
    ["computed quoted key", 'const a = { ["workflowUse"]: 1 };'],
  ] as const) {
    yes(hit(line, "src/components/agents/Other.tsx", "strict"), `self-test: a workflowUse ${what} in a strict file`);
    yes(hit(line, VIEC_VIEW, "mount", { commands: {}, imports: [] }), `self-test: a workflowUse ${what} in a mount file`);
    yes(workflowUseKeys(line), `self-test: the search over src/ finds a workflowUse ${what}`);
  }
  yes(!workflowUseKeys("const x = u.workflowUse;\nconst y = row?.workflowUse ?? null;"), "self-test: reading .workflowUse of an answer is no key");
  yes(hit('console.log("p")', "src/lib/agentBoard.ts", "pure"), "self-test: console");
  yes(hit("const c = console;", "src/components/agents/Other.tsx", "strict"), "self-test: the bare console token");
  yes(hit("<div dangerouslySetInnerHTML={{ __html: x }} />", "src/components/agents/Other.tsx", "strict"), "self-test: dangerouslySetInnerHTML");
  yes(hit("el.innerHTML = x;", "src/components/agents/Other.tsx", "strict"), "self-test: .innerHTML");
  yes(hit("const w = window.__TAURI_INTERNALS__;", "src/components/agents/Other.tsx", "strict"), "self-test: a Tauri global");
  yes(hit("const w = window.__TAURI__.core;", VIEC_VIEW, "mount", { commands: {}, imports: [] }), "self-test: a Tauri global in a mount file");
  yes(!hit("// console.log(fileName, hostId) and workflowUse: 1\nconst a = 1;", "src/lib/agentBoard.ts", "pure"), "self-test: a comment is no use");
  // buttons
  yes(untypedButtons("<Button onClick={() => x}>a</Button>").bad.length === 1, "self-test: a Button without type");
  yes(untypedButtons('<Button type="button" onClick={() => x}>a</Button>').bad.length === 0, "self-test: a typed Button passes");
}

// the bodies of the useViec exports the components may take
const viecSrc = read("src/lib/useViec.ts");
eq(viecBodyProblems(viecSrc), [], "the allowed useViec exports send the commands they are pinned to");
eq(viecBodyProblems("").length, Object.keys(VIEC_BODIES).length, "self-test: a useViec with none of them is found, each by name");
yes(
  viecBodyProblems(viecSrc.replace('write<ItemOk>("host_item_edit", a)', 'write<ItemOk>("wfrun_start", a)')).length === 1,
  "self-test: itemEdit sending another command",
);
yes(
  viecBodyProblems(viecSrc.replace('call<ItemOk>("host_item_get", a)', 'write<ItemOk>("host_item_get", a)')).length === 1,
  "self-test: itemGet through write",
);
yes(
  viecBodyProblems(viecSrc.replace('call<ItemDetailOk | null>("host_item_detail", a)', 'call<ItemDetailOk | null>("host_item_edit", a)')).length === 1,
  "self-test: itemDetail sending another command",
);
yes(
  viecBodyProblems(viecSrc.replace("() => itemDetail({ id })", "() => itemEdit({ id } as never)")).length === 1,
  "self-test: readDetail calling another export",
);

// every module of the system's own components: none holds a call or the Tauri core (a strict file may import any of them)
for (const f of walk("src/components/ui/")) eq(scan(read(f), f, "sibling"), [], `Gate C scan of ${f} (a ui module)`);
yes(
  scan(`import { invoke } from "${CORE}";`, "src/components/ui/x.tsx", "sibling").length > 0 &&
    scan("invoke('role_list');", "src/components/ui/x.tsx", "sibling").length > 0,
  "self-test: a ui module with the Tauri core or an invoke",
);

// the files that exist at F1: three new ones, the three the step edits, every other file of the agents folder, and every unnamed lib that imports a V2-8 lib
for (const f of PURE) eq(scan(read(f), f, "pure"), [], `Gate C scan of ${f}`);
eq(scan(read(WRAPPER), WRAPPER, "wrapper"), [], `Gate C scan of ${WRAPPER}`);
for (const [f, pins] of Object.entries(MOUNTS)) eq(scan(read(f), f, "mount", pins), [], `Gate C scan of ${f}`);
// V4 14.2: closing never starts a check. The dialog starts one in one place, the click of its own button
const dialog = code(read(CLOSE_UNMET));
eq([dialog.match(/\.run\b/g)?.length, /onClick=\{\(\) => void c\.run\(required\)/.test(dialog)], [1, true], "CloseUnmet starts checks only from its button");
// ChecksPart.tsx also exports the part that starts checks: the dialog takes its table of looks and the warning, which starts nothing
eq(
  dialog.match(/^import [^;]*ChecksPart[^;]*;/gm),
  ['import { LOOK, NoFence } from "@/components/ChecksPart";'],
  "CloseUnmet takes only LOOK and NoFence from ChecksPart",
);
const agentsFiles = walk("src/components/agents/");
yes(
  agentsFiles.some((f) => f.endsWith("/FlowLines.tsx")),
  "the walk finds FlowLines.tsx",
);
for (const f of agentsFiles) eq(scan(read(f), f, agentsTier(f)), [], `Gate C scan of ${f}`);
const libs = walk("src/lib/");
const named = new Set([WRAPPER, ...PURE]);
for (const f of libs.filter((f) => !named.has(f) && importsBoardLib(read(f), f)))
  eq(scan(read(f), f, "strict"), [], `Gate C scan of ${f} (it imports a lib of the Agent Board)`);

// the importers of ViecGive in `src/`: within the three, and after F2 exactly the three
const everything = walk("src/");
const importers = viecGiveImporters(everything, read);
for (const f of importers) yes(VIEC_GIVE_IMPORTERS.includes(f), `ViecGive is imported by ${f}, which is not one of ${VIEC_GIVE_IMPORTERS.join(", ")}`);
if (VIEC_GIVE_EXACT) eq(importers.sort(), [...VIEC_GIVE_IMPORTERS].sort(), "ViecGive is imported by exactly those three");

// a `workflowUse` key built anywhere in `src/`: none (the Desktop sends no start from a use; a use is a label)
eq(
  everything.filter((f) => workflowUseKeys(read(f))),
  [],
  "files of src/ that hold a workflowUse key",
);

// the buttons of the new components (none yet), and any file of the agents folder that is not listed
for (const [f, min] of Object.entries(NEW_COMPONENTS)) {
  const r = untypedButtons(read(f));
  eq(r.bad, [], `${f}: a Button without type="button"`);
  yes(r.found >= min, `${f}: the scan found at least ${min} buttons, found ${r.found}`);
}
for (const f of agentsFiles.filter((f) => !f.endsWith("/FlowLines.tsx") && !(f in NEW_COMPONENTS)))
  eq(untypedButtons(read(f)).bad, [], `${f}: a Button without type="button"`);

// ---- what runs now (V3-3): the line of AC86 to AC91 ----
{
  const agent = (now: string, more: Record<string, unknown> = {}) => fillActivity({ agents: [{ role: "dev", now, going: [], ...more }] });
  const since = (iso: string) => ({ now: "", old: "3 giờ", mid: "12 phút" })[iso] ?? "";
  const line = (agents: ReturnType<typeof agent>, role = "dev") => activityLine({ state: "ready", agents }, role, since, plain);
  const going = (startedAt: string) => ({ execution: "e", task: "t", startedAt, state: "running" });
  for (const [now, want] of [
    ["idle", "Không chạy gì"],
    ["starting", "Đang khởi động"],
    ["running", "Đang chạy"],
    ["waiting", "Đang chờ"],
    ["unreadable", "Không đọc được"],
    ["sleeping", "Không đọc được"],
  ])
    eq(line(agent(now)), want, `the word of ${now} (AC86)`);
  eq(line(agent("running", { going: [going("mid")] })), "Đang chạy · 12 phút", "the time of the one going (AC87)");
  eq(line(agent("running", { going: [going("now")] })), "Đang chạy", "nothing under one minute");
  eq(line(agent("running", { going: [going("mid"), going("now")] })), "Đang chạy · 12 phút · 2 lần chạy", "the oldest, and how many");
  for (const [outcome, word] of [
    ["succeeded", "Xong"],
    ["failed", "Lỗi"],
    ["cancelled", "Đã hủy"],
    ["limit_reached", "Chạm giới hạn"],
    ["lost", "Mất liên lạc"],
  ])
    eq(line(agent("idle", { last: { endedAt: "old", outcome } })), `Không chạy gì · Lần gần nhất: ${word}, 3 giờ trước`, `the last ${outcome} (AC88)`);
  eq(line(agent("idle", { last: { endedAt: "now" } })), "Không chạy gì · Lần gần nhất: vừa rồi", "no outcome, under a minute");
  eq(line(agent("idle", { last: { endedAt: "old", outcome: "exploded" } })), "Không chạy gì · Lần gần nhất: 3 giờ trước", "an unknown outcome: the time alone");
  eq(line(agent("idle"), "other"), "Chưa biết hoạt động", "a Role with no entry (AC89)");
  eq(
    activityLine({ state: "failed", agents: agent("running") }, "dev", since, plain),
    "Chưa đọc được hoạt động",
    "a failed read, never the answer before (AC90)",
  );
  eq(activityLine({ state: "reading", agents: [] }, "dev", since, plain), "Đang đọc…", "before the first answer (AC90)");
  eq(activityLine({ state: "old", agents: [] }, "dev", since, plain), "host này chưa báo hoạt động", "a host without the cap (AC92)");
  for (const key of [
    "Không chạy gì",
    "Đang chờ",
    "Chưa biết hoạt động",
    "Chưa đọc được hoạt động",
    "Lần gần nhất: {what}",
    "vừa rồi",
    "Số liệu cộng dồn của lần chạy headless.",
  ])
    yes(key in en, `English for ${key} (AC95)`);
  // fillActivity: the boundary
  eq(fillActivity(null), [], "no answer");
  eq(fillActivity({ agents: [{ now: "idle" }] }), [], "an entry with no role is dropped");
  eq(fillActivity({ agents: [{ role: "dev", now: "idle" }] }), [{ role: "dev", now: "idle", going: [] }], "the host leaves out an empty list");
  eq(fillActivity({ agents: [{ role: "dev", now: "running", going: [{ state: "idle", task: "t" }] }] })[0].going[0].state, "unreadable", "going is never idle");
}

console.log("agentBoard.check: ok");
