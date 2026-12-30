// Run: node --experimental-strip-types src/lib/assignee.check.ts
import { plain, type AgentDef } from "./agentDefs.ts";
import { assigneeFields, boxText, kindWord, naming, pickerErrors, pickerOptions, pickerState, sameNameBlock, targetWords, type PickValue } from "./assignee.ts";
import { en } from "./en.ts";
import type { Team } from "./teams.ts";
import { createArgs, editArgs, type AssigneeNow, type WorkItem } from "./viec.ts";
import type { UseLists, WorkflowUse } from "./workflowUses.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
const yes = (v: boolean, what: string) => eq(v, true, what);

const item = (over: Partial<WorkItem> = {}): WorkItem =>
  ({
    id: "wi-1",
    key: "VIEC-1",
    type: "task",
    title: "T",
    description: "",
    criteria: "",
    status: "todo",
    rev: 1,
    priority: 0,
    labels: [],
    assignee: null,
    source: null,
    parent: null,
    repo: null,
    ...over,
  }) as unknown as WorkItem;
const typed = item({ assignee: "Đội A", assigneeTarget: { kind: "team", id: "tm-1" } });
const person = item({ assignee: "Lan" });

// ---- where the picker opens (decision 9) ----
eq(pickerState(null, ""), { kind: "none", id: "", text: "", touched: false }, "a new Việc opens on Không giao, untouched");
eq(pickerState(null, "Minh"), { kind: "person", id: "", text: "Minh", touched: true }, "text typed before the picker arrived is kept on Người");
eq(pickerState(item(), ""), { kind: "none", id: "", text: "", touched: false }, "no assignee: Không giao");
eq(pickerState(person, "Lan"), { kind: "person", id: "", text: "Lan", touched: false }, "a stored person opens on Người, untouched");
eq(pickerState(person, "Lan B"), { kind: "person", id: "", text: "Lan B", touched: true }, "an edited text stays");
eq(pickerState(typed, "Đội A"), { kind: "team", id: "tm-1", text: "", touched: false }, "a stored target opens on it, the text box empty, untouched");
eq(pickerState(typed, "Khác"), { kind: "person", id: "", text: "Khác", touched: true }, "text typed over a typed Việc wins");
eq(pickerState(item({ assignee: null, assigneeTarget: { unreadable: true } }), "").kind, "none", "an unreadable pair with no kind opens on Không giao");
eq(pickerState(item({ assignee: null, assigneeTarget: { unreadable: true } }), "").touched, false, "and untouched");

// ---- what the form hands over, and what createArgs and editArgs then send ----
{
  const none: PickValue = { kind: "none", id: "", text: "", touched: false };
  eq(assigneeFields(null, "abc"), { assignee: "abc" }, "picker off: today's box");
  eq(assigneeFields(none, "abc"), {}, "an untouched picker hands over nothing");
  eq(assigneeFields({ ...none, touched: true }, ""), { assignee: "", assigneeTarget: null }, "Không giao is explicit");
  eq(assigneeFields({ kind: "person", id: "", text: "Minh", touched: true }, ""), { assignee: "Minh", assigneeTarget: null }, "Người sends the text");
  eq(
    assigneeFields({ kind: "use", id: "wu-1", text: "x", touched: true }, ""),
    { assigneeTarget: { kind: "use", id: "wu-1" } },
    "a typed kind sends the target and never the text",
  );
  const base = { title: "T", type: "task" as const };
  // an untouched picker sends no assignee key (AC163)
  eq(editArgs(typed, { ...base, ...assigneeFields(pickerState(typed, "Đội A"), "Đội A") }), null, "an untouched picker on a typed Việc sends nothing");
  eq(
    editArgs(typed, { ...base, title: "T2", ...assigneeFields(pickerState(typed, "Đội A"), "Đội A") }),
    { id: "wi-1", title: "T2" },
    "a title-only edit keeps the typed value",
  );
  // Không giao on a typed Việc clears alone
  eq(
    editArgs(typed, { ...base, ...assigneeFields({ kind: "none", id: "", text: "", touched: true }, "") }),
    { id: "wi-1", clear: ["assignee"] },
    "Không giao clears alone",
  );
  eq(
    editArgs(item(), { ...base, ...assigneeFields({ kind: "none", id: "", text: "", touched: true }, "") }),
    null,
    "Không giao on a Việc with none sends nothing",
  );
  eq(
    createArgs({ ...base, ...assigneeFields({ kind: "none", id: "", text: "", touched: true }, "") }),
    { title: "T", type: "task" },
    "a create with Không giao sends no assignee key",
  );
  // the fallback: the box holds the stored name, a save then sends no clear
  eq(editArgs(person, { ...base, ...assigneeFields(null, person.assignee ?? "") }), null, "the fallback box with the stored name sends nothing");
  eq(editArgs(typed, { ...base, ...assigneeFields(null, typed.assignee ?? "") }), null, "the fallback box of a typed Việc sends nothing");
  // a typed kind to the same text as its stored name
  eq(
    editArgs(typed, { ...base, ...assigneeFields({ kind: "person", id: "", text: "Đội A", touched: true }, "") }),
    null,
    "the host would keep the typed pair, so nothing is sent",
  );
}

// ---- D102: the same name ----
{
  yes(sameNameBlock("Đội A", typed), "a text equal to the stored name of a typed Việc is blocked");
  yes(sameNameBlock("  Đội A ", typed), "after trim");
  yes(!sameNameBlock("đội a", typed), "exactly: no case folding");
  yes(!sameNameBlock("Lan", person), "a person's name on a person is not blocked");
  yes(!sameNameBlock("Đội A", null), "a new Việc is not blocked");
  const same: PickValue = { kind: "person", id: "", text: "Đội A", touched: true };
  eq(Object.keys(pickerErrors(same, typed, plain)), ["same"], "Save waits, with the line of AC245");
  eq(pickerErrors(same, typed, plain).same, "Tên này trùng tên của mục đang giao; nhập tên khác để đổi sang người.", "the words of AC245");
  eq(
    pickerErrors({ kind: "person", id: "", text: "  ", touched: true }, person, plain),
    { text: "Nhập tên người, hoặc chọn Không giao." },
    "an empty Người box is an error, never Không giao",
  );
  eq(pickerErrors({ kind: "agent", id: "", text: "", touched: true }, null, plain), { target: "Chọn một mục trong danh sách." }, "a kind with nothing picked");
  eq(pickerErrors({ kind: "none", id: "", text: "", touched: true }, typed, plain), {}, "Không giao has no error");
  eq(pickerErrors({ kind: "team", id: "tm-1", text: "", touched: true }, typed, plain), {}, "a target has no error");
}

// ---- AC244: what the picker offers ----
const defn = (role: string, state: string): AgentDef => ({ role, state }) as unknown as AgentDef;
const team = (id: string, name: string, lead: string, states: Record<string, string>): Team =>
  ({ id, name, lead, states, members: [lead], repos: [], department: null, version: 1, description: "", createdAt: "", updatedAt: "" }) as Team;
const use = (id: string, over: Partial<WorkflowUse>): WorkflowUse => ({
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
});
{
  const defs = ["draft", "configured", "available", "paused", "terminated", "weird"].map((s) => defn(`a-${s}`, s));
  const roles = [...defs.map((d) => ({ id: d.role, name: `Role ${d.state}` })), { id: "bare", name: "Chưa có định nghĩa" }];
  const teams = [team("tm-1", "Đội A", "a-paused", { "a-paused": "paused" })];
  const uses = [
    use("wu-1", {}),
    use("wu-2", { workflowGone: true }),
    use("wu-3", { workflow: null, repoId: "a".repeat(32), fileName: "release.md" }),
    use("wu-4", { workflow: "wf-new" }),
  ];
  const lists: UseLists = {
    workflows: [
      { id: "wf-1", name: "Duyệt PR" },
      { id: "wf-new", name: "Mới", stages: 0 },
    ],
    departments: [{ id: "dp-1", name: "Sản phẩm" } as never],
    teams,
    repos: [],
  };
  const o = pickerOptions({ defs, hostRoles: roles, teams, uses, lists }, plain);
  eq(
    o.agent.filter((x) => x.enabled).map((x) => x.id),
    ["a-available"],
    "only an available agent can be taken",
  );
  eq(o.agent.find((x) => x.id === "a-paused")!.sub, "Đang tạm dừng · chưa Sẵn sàng", "a disabled agent says its state and that it is not ready");
  eq(o.agent.find((x) => x.id === "a-weird")!.enabled, false, "an unknown state is disabled");
  eq(
    o.agent.find((x) => x.id === "bare"),
    { id: "bare", label: "Chưa có định nghĩa", sub: "chưa có định nghĩa", enabled: false },
    "a Role with no definition is listed disabled",
  );
  eq(o.agent.length, 7, "every definition and the Role with none");
  eq(o.agent.find((x) => x.id === "a-available")!.label, "Role available", "named by the host's Role");
  eq(
    o.team,
    [{ id: "tm-1", label: "Đội A", sub: "Trưởng nhóm: Role paused (Đang tạm dừng)", enabled: true }],
    "an Đội is always enabled, with its lead's name and state under it",
  );
  eq(
    o.use.map((x) => [x.id, x.enabled]),
    [
      ["wu-1", true],
      ["wu-2", false],
      ["wu-3", true],
      ["wu-4", false],
    ],
    "a use whose workflow is gone is disabled; a repo use is offered",
  );
  eq(o.use[1].sub, "quy trình đã mất", "and says why");
  eq(o.use[3].sub, "chưa đọc được quy trình", "a workflow the host lists but cannot read is not called gone");
  eq(o.use[0].label, "Duyệt PR · Sản phẩm · cả phòng ban", "a use is labelled from the lists");
  // an unreadable use is not in `uses` (the host lists it apart), so it is not offered
  eq(pickerOptions({ defs: [], hostRoles: null, teams: [], uses: [], lists }, plain), { agent: [], team: [], use: [] }, "nothing held, nothing offered");
}

// ---- AC248: what the host says now, for each answer ----
{
  const w = (n: AssigneeNow | undefined) => targetWords(n, plain);
  eq(w(undefined), null, "no typed value: the text shows as today");
  eq(w({}), null, "an empty answer is no typed value");
  eq(w({ kind: "agent", id: "a", state: "available" }), { kind: "Agent", note: "Sẵn sàng" }, "an available agent");
  eq(
    w({ kind: "agent", id: "a", state: "paused" }),
    { kind: "Agent", note: "chưa Sẵn sàng: Đang tạm dừng" },
    "an agent that is not available is shown as not available",
  );
  eq(w({ kind: "agent", id: "a", state: "terminated" })!.note, "chưa Sẵn sàng: Đã chấm dứt", "an ended agent");
  eq(w({ kind: "agent", id: "a", missing: true }), { kind: "Agent", note: "không còn trên host" }, "an agent that is gone");
  eq(w({ kind: "agent", id: "a" }), { kind: "Agent", note: "không đọc được" }, "an agent with no state");
  eq(w({ kind: "team", id: "t" }), { kind: "Đội", note: null }, "an Đội that reads");
  eq(w({ kind: "team", id: "t", missing: true }), { kind: "Đội", note: "không còn trên host" }, "an Đội that is gone");
  eq(w({ kind: "use", id: "u", workflowMissing: true }), { kind: "Cách dùng quy trình", note: "quy trình đã mất" }, "a use whose workflow is gone");
  eq(w({ unreadable: true }), { kind: null, note: "không đọc được" }, "unreadable alone: no kind word");
  eq(
    w({ kind: "use", id: "u", unreadable: true }),
    { kind: "Cách dùng quy trình", note: "không đọc được" },
    "kind and id with unreadable: the kind word stays",
  );
  eq(w({ kind: "agent", id: "a", state: "weird" })!.note, "chưa Sẵn sàng: không đọc được", "a state the Desktop does not know reads unreadable and not ready");
}

// ---- the Việc of a target (AC242) ----
{
  const items = [
    item({ id: "1", assigneeTarget: { kind: "team", id: "tm-1" } }),
    item({ id: "2", assigneeTarget: { kind: "use", id: "tm-1" } }),
    item({ id: "3", assigneeTarget: { kind: "team", id: "tm-2" } }),
    item({ id: "4" }),
    item({ id: "5", status: "done", assigneeTarget: { kind: "team", id: "tm-1" } }),
  ];
  eq(
    naming(items, "team", "tm-1").map((i) => i.id),
    ["1", "5"],
    "the rows whose typed value holds that kind and id, closed ones included",
  );
  eq(
    naming(items, "use", "tm-1").map((i) => i.id),
    ["2"],
    "the kind counts",
  );
}

// ---- every sentence has an English line ----
const sentences = new Set<string>();
const grab = (k: string, p?: Record<string, string | number>) => (sentences.add(k), plain(k, p));
for (const k of ["none", "person", "agent", "team", "use"] as const) kindWord(k, grab);
pickerErrors({ kind: "person", id: "", text: "", touched: true }, null, grab);
pickerErrors({ kind: "person", id: "", text: "Đội A", touched: true }, typed, grab);
pickerErrors({ kind: "agent", id: "", text: "", touched: true }, null, grab);
for (const n of [
  { kind: "agent", id: "a", state: "available" },
  { kind: "agent", id: "a", state: "paused" },
  { kind: "agent", id: "a", missing: true },
  { kind: "agent", id: "a" },
  { kind: "team", id: "t" },
  { kind: "use", id: "u", workflowMissing: true },
  { unreadable: true },
] as AssigneeNow[])
  targetWords(n, grab);
pickerOptions(
  {
    defs: [defn("a", "paused")],
    hostRoles: [{ id: "bare", name: "B" }],
    teams: [team("tm-1", "Đội A", "a", {})],
    uses: [use("wu-2", { workflowGone: true })],
    lists: { workflows: null, departments: [], teams: [], repos: [] },
  },
  grab,
);
eq(
  [...sentences].filter((s) => !(s in en)),
  [],
  "sentences with no line in en.ts",
);

// V3-2b: a name typed in the picker goes over into the text box when the picker goes
{
  const v = (kind: PickValue["kind"], text: string): PickValue => ({ kind, id: "", text, touched: true });
  eq(boxText(null, "ana"), "ana", "nothing picked: the box");
  eq(boxText(v("person", "Bình"), ""), "Bình", "the typed name is kept");
  eq(boxText(v("person", ""), "ana"), "", "a name the owner emptied stays empty");
  eq(boxText(v("agent", "Bình"), "ana"), "Bình", "typed, then another kind");
  eq(boxText(v("agent", ""), "ana"), "ana", "a kind with no name typed leaves the stored name: an empty box would clear it");
  eq(boxText(v("none", "Bình"), "ana"), "", "Không giao empties the box");
}

console.log("assignee.check: ok");
