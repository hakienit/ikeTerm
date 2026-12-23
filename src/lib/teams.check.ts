// Run: node --experimental-strip-types src/lib/teams.check.ts
import { nameNfc, plain, type AgentDef } from "./agentDefs.ts";
import { en } from "./en.ts";
import {
  agentChoices,
  agentName,
  anyReady,
  departmentChanged,
  departmentErrors,
  departmentForm,
  departmentSaveArgs,
  deleteArgs,
  fillDepartment,
  fillDepartments,
  fillTeam,
  fillTeams,
  findSent,
  folderName,
  folderRepo,
  hasUnnamed,
  headChoices,
  hostFormDepartment,
  hostFormTeam,
  leadChoices,
  memberChoices,
  pickInOrder,
  readWords,
  recordEffect,
  repoChoices,
  repoName,
  repoOptions,
  sameDepartmentContent,
  sameForm,
  sameTeamContent,
  stateOf,
  teamChanged,
  teamErrors,
  teamForm,
  teamSaveArgs,
  teamWords,
  type Department,
  type Team,
} from "./teams.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
const yes = (v: boolean, what: string) => eq(v, true, what);

const defn = (role: string, state: string): AgentDef => ({ role, state }) as unknown as AgentDef;
const defs = [defn("dev", "available"), defn("qa", "paused"), defn("lead", "available"), defn("old", "terminated"), defn("wip", "draft")];
const roles = [
  { id: "dev", name: "Dev của host" },
  { id: "qa", name: "QA" },
];
const team = (over: Partial<Team> = {}): Team => ({
  id: "tm-000000000101",
  version: 4,
  name: "Đội kiểm thử",
  description: "mô tả",
  lead: "lead",
  members: ["qa", "dev", "lead"],
  repos: ["a".repeat(32)],
  department: "dp-000000000201",
  createdAt: "t0",
  updatedAt: "t1",
  states: { dev: "available", qa: "paused", lead: "available" },
  ...over,
});
const dept = (over: Partial<Department> = {}): Department => ({
  id: "dp-000000000201",
  version: 2,
  name: "Sản phẩm",
  description: "",
  lead: "lead",
  repos: [],
  createdAt: "t0",
  updatedAt: "t1",
  states: { lead: "available" },
  ...over,
});

// ---- AC251: an answer shaped as the host sends it is filled (the keys it leaves out put back) ----
{
  const t = fillTeam({
    id: "tm-1",
    version: 1,
    name: "N",
    description: "",
    lead: "dev",
    members: ["dev"],
    repos: [],
    createdAt: "a",
    updatedAt: "b",
    states: { dev: "available" },
  });
  eq(t.department, null, "an unset department is null");
  eq(fillTeams({ teams: [{ id: "tm-1", name: "N" }] }).unreadable, [], "an empty unreadable is put back");
  eq(fillTeams({ teams: [], unreadable: [{ id: "tm-9", version: 3 }] }).unreadable, [{ id: "tm-9", version: 3 }], "an unreadable row keeps its id and version");
  eq(fillTeams(null), { teams: [], unreadable: [] }, "no answer is an empty list");
  eq(fillTeams({ teams: [{}] }).teams[0].members, [], "a missing list is empty");
  eq(fillTeam({ states: { a: "paused", b: 5 } }).states, { a: "paused" }, "only string states are kept");
  const d = fillDepartments({ departments: [{ id: "dp-1", name: "P", lead: "dev" }] }).departments[0];
  eq([d.repos, d.states, d.description], [[], {}, ""], "a department's missing keys are put back");
  eq(fillDepartment({ id: "dp-1" }).version, 0, "a missing version is 0");
}

// ---- AC225: an agent is shown by the host's name and the host's state ----
{
  eq(agentName("dev", roles), "Dev của host", "the host's Role name");
  eq(agentName("old", roles), "old", "no such Role: the id");
  eq(agentName("dev", null), "dev", "the host's Roles not read: the id");
  eq(agentName("dev", [{ id: "dev", name: "" }]), "dev", "an empty name is the id");
  eq(stateOf("qa", defs), "paused", "the host's definition list gives the state");
  eq(stateOf("zz", defs, { zz: "available" }), "available", "else the record's own states");
  eq(stateOf("zz", defs), "unreadable", "else unreadable");
  const c = agentChoices(["dev", "qa"], { defs, hostRoles: roles, keep: [] });
  eq(
    c.map((x) => [x.name, x.state, x.enabled]),
    [
      ["Dev của host", "available", true],
      ["QA", "paused", false],
    ],
    "an agent is shown by the host's name and the host's state",
  );
}

// ---- AC228: who is offered ----
{
  const t = team();
  const m = memberChoices(defs, t, roles);
  eq(
    m.slice(0, 3).map((x) => x.id),
    ["qa", "dev", "lead"],
    "the held members first, in the order the host answered",
  );
  eq(m.find((x) => x.id === "qa")!.enabled, true, "a paused member the Đội holds is kept enabled");
  eq(m.find((x) => x.id === "old")!.enabled, false, "a new member that is terminated is disabled");
  eq(m.find((x) => x.id === "wip")!.enabled, false, "a new member that is a draft is disabled");
  eq(m.find((x) => x.id === "old")!.state, "terminated", "a disabled agent still says its state");
  eq(
    memberChoices(defs, null, roles)
      .filter((x) => x.enabled)
      .map((x) => x.id),
    ["dev", "lead"],
    "a new Đội offers the available agents only",
  );
  eq(memberChoices(defs, t, roles).length, 5, "no agent is listed twice");
  eq(
    memberChoices([], t, roles).map((x) => x.state),
    ["paused", "available", "available"],
    "a held member with no definition read shows the record's own state",
  );
  const l = leadChoices(["qa", "dev"], defs, t, roles);
  eq(
    l.map((x) => [x.id, x.enabled]),
    [
      ["qa", false],
      ["dev", true],
    ],
    "a paused member is not a lead choice unless it is the current lead",
  );
  eq(
    leadChoices(["qa", "dev"], defs, team({ lead: "qa" }), roles).map((x) => x.enabled),
    [true, true],
    "the lead the record has is kept",
  );
  eq(leadChoices(["qa"], defs, null, roles)[0].enabled, false, "a new lead must be available");
  const h = headChoices(defs, dept({ lead: "qa", states: { qa: "paused" } }), roles);
  eq([h[0].id, h[0].enabled, h.filter((x) => x.id === "qa").length], ["qa", true, 1], "the head the record has is kept and listed once");
  eq(
    headChoices(defs, null, roles)
      .filter((x) => x.enabled)
      .map((x) => x.id),
    ["dev", "lead"],
    "a new department's head is an available agent",
  );
  yes(anyReady(defs), "an available agent exists");
  yes(!anyReady([defn("qa", "paused")]), "no available agent");
  eq(pickInOrder(["a", "b", "c"], ["c", "a"], "b", true), ["a", "b", "c"], "a pick keeps the order shown");
  eq(pickInOrder(["a", "b", "c"], ["a", "b"], "a", false), ["b"], "an unpick");
}

// ---- AC229, AC230: what is sent ----
{
  const t = team();
  const f = teamForm(t);
  eq(f.members, ["qa", "dev", "lead"], "the form holds the members as the host answered them");
  const rename = teamSaveArgs(t, { ...f, name: "Mới" });
  eq(Object.keys(rename), ["id", "version", "name", "description", "lead", "members", "repos", "department"], "the keys of a save");
  eq(rename.members, t.members, "a rename sends the members exactly as answered, a paused one included");
  eq(rename.lead, "lead", "and the lead");
  eq([rename.id, rename.version], [t.id, 4], "the id and the version last answered");
  const created = teamSaveArgs(null, { ...teamForm(null), name: "N", lead: "dev", members: ["dev"] });
  eq(Object.keys(created), ["version", "name", "description", "lead", "members", "repos"], "a create has no id and no department key");
  eq(created.version, 0, "a create is version 0");
  eq("department" in teamSaveArgs(t, { ...f, department: "" }), false, "no department key for none");
  eq(teamSaveArgs(t, { ...f, department: "dp-x" }).department, "dp-x", "a department is sent");
  for (const bad of [
    "state",
    "states",
    "status",
    "token",
    "secret",
    "env",
    "dirs",
    "gates",
    "ceiling",
    "budget",
    "limits",
    "decider",
    "decidedBy",
    "createdAt",
  ])
    yes(!(bad in rename) && !(bad in created), `no key named ${bad}`);
  const d = dept();
  const ds = departmentSaveArgs(d, departmentForm(d));
  eq(Object.keys(ds), ["id", "version", "name", "description", "lead", "repos"], "a department save carries exactly its keys");
  eq(Object.keys(departmentSaveArgs(null, departmentForm(null))), ["version", "name", "description", "lead", "repos"], "a new department has no id");
  eq(
    deleteArgs({ id: "x", version: 3, name: "n" } as { id: string; version: number }),
    { id: "x", version: 3 },
    "a delete carries the id and the version only",
  );
  // the lists are copies: changing the sent list does not change the form
  const sent = teamSaveArgs(t, f);
  sent.members.push("zz");
  eq(f.members.length, 3, "the form's list is not shared with the request");
}

// ---- names go out in NFC ----
{
  const composed = "\u0110\u1ed9i";
  const decomposed = "\u0110o\u0323\u0302i";
  yes(composed.length !== decomposed.length, "the two spellings differ");
  eq(teamSaveArgs(null, { ...teamForm(null), name: ` ${decomposed} ` }).name, composed, "a decomposed Đội name goes out composed and trimmed");
  eq(departmentSaveArgs(null, { ...departmentForm(null), name: decomposed }).name, nameNfc(decomposed), "a department name goes through nameNfc");
  eq(
    teamSaveArgs(null, { ...teamForm(null), name: composed }).name,
    teamSaveArgs(null, { ...teamForm(null), name: decomposed }).name,
    "one request value for both spellings",
  );
}

// ---- errors, dirty ----
{
  const say = plain;
  eq(teamErrors({ ...teamForm(null) }, say), { name: "Nhập tên.", members: "Chọn ít nhất một thành viên.", lead: "Chọn trưởng nhóm." }, "an empty new form");
  eq(
    teamErrors({ ...teamForm(null), name: "N", members: ["dev"], lead: "qa" }, say),
    { lead: "Trưởng nhóm phải là một thành viên." },
    "the lead is one of the members",
  );
  eq(teamErrors({ ...teamForm(null), name: "N", members: ["dev"], lead: "dev" }, say), {}, "a filled form");
  eq(teamErrors({ ...teamForm(null), name: "  ", members: ["dev"], lead: "dev" }, say), { name: "Nhập tên." }, "a name of spaces");
  eq(departmentErrors(departmentForm(null), say), { name: "Nhập tên.", lead: "Chọn người đứng đầu." }, "an empty department");
  yes(sameForm(teamForm(team()), teamForm(team())), "a form equals the form of its record");
  yes(!sameForm(teamForm(team()), { ...teamForm(team()), members: ["dev", "qa", "lead"] }), "a reorder is a change the owner typed");
}

// ---- AC231, AC232: the host's form and a read while the form is open ----
{
  const sent = teamSaveArgs(team(), {
    ...teamForm(team()),
    name: " Mới ",
    members: ["lead", "dev", "dev"],
    repos: ["b".repeat(32), "a".repeat(32)],
    description: "a\r\nb",
  });
  const h = hostFormTeam(sent);
  eq(h.members, ["dev", "lead"], "members sorted and de-duplicated");
  eq(h.repos, ["a".repeat(32), "b".repeat(32)], "repos sorted");
  eq([h.name, h.description], ["Mới", "a\nb"], "the name is trimmed and the line ends are LF");
  yes(
    sameTeamContent(team({ name: "Mới", description: "a\nb", members: ["dev", "lead"], repos: ["a".repeat(32), "b".repeat(32)] }), h),
    "a re-read record that holds what was sent",
  );
  yes(!sameTeamContent(team({ name: "Mới", description: "a\nb", members: ["dev"], repos: ["a".repeat(32), "b".repeat(32)] }), h), "a record that differs");
  yes(sameDepartmentContent(dept(), hostFormDepartment(departmentSaveArgs(dept(), departmentForm(dept())))), "a department that holds what was sent");
  eq(findSent([team()], { id: "tm-000000000101", name: "x" })?.id, "tm-000000000101", "the record of an id");
  eq(findSent([team()], { name: " ĐỘI KIỂM THỬ " })?.id, "tm-000000000101", "a new one is found by its name");
  eq(findSent([team()], { name: "khác" }), undefined, "no such name");
  eq(
    recordEffect(false, team(), team({ version: 9 }), (a, b) => teamChanged(a, b, (k) => k).length === 0),
    "adopt",
    "no unsaved change: adopt",
  );
  eq(
    recordEffect(true, team(), null, () => true),
    "adopt",
    "the record is gone: adopt",
  );
  eq(
    recordEffect(true, team(), team({ version: 9, states: { dev: "paused" } }), (a, b) => teamChanged(a, b, (k) => k).length === 0),
    "keep",
    "only the version and the states moved: typed values stay",
  );
  eq(
    recordEffect(true, team(), team({ repos: [] }), (a, b) => teamChanged(a, b, (k) => k).length === 0),
    "elsewhere",
    "a changed content is shown, not undone",
  );
  eq(
    teamChanged(team(), team({ members: ["dev"], repos: [], department: null }), plain),
    ["Thành viên", "Repo", "Phòng ban"],
    "the labels of the changed fields, never their values",
  );
  eq(teamChanged(team(), team({ version: 9, updatedAt: "z" }), plain), [], "a version alone changes no label");
  eq(departmentChanged(dept(), dept({ lead: "dev" }), plain), ["Người đứng đầu"], "a department's lead is its head");
}

// ---- AC235: repo choices come from Việc and uses only ----
{
  const A = "a".repeat(32);
  const B = "b".repeat(32);
  const items = [
    { repo: "/work/zeta", repoId: A },
    { repo: "/work/zeta", repoId: A },
    { repo: null, repoId: null },
    { repo: "/work/alpha", repoId: B },
    { repo: "/work/no-id", repoId: null },
  ];
  const uses = [
    {
      folders: [
        { path: "C:\\work\\beta", repoId: "c".repeat(32) },
        { path: "/work/zeta2", repoId: A },
      ],
    },
  ];
  const c = repoChoices(items, uses);
  eq(
    c.map((x) => [x.id, x.name]),
    [
      [B, "alpha"],
      ["c".repeat(32), "beta"],
      [A, "zeta"],
    ],
    "each distinct id once, by folder name, a Windows path included",
  );
  eq(c.find((x) => x.id === A)!.path, "/work/zeta", "the first path that names it");
  eq(repoChoices([], []), [], "nothing to offer");
  eq(repoChoices([{ repo: "/x/y", repoId: A }], []).length, 1, "from Việc alone");
  eq(repoChoices([], uses).length, 2, "from uses alone");
  const o = repoOptions(c, ["d".repeat(32), A]);
  eq(o.length, 4, "a label no source names is added once");
  eq(o[3], { id: "d".repeat(32), path: "", name: "d".repeat(32) }, "shown by its id");
  eq(repoName("d".repeat(32), c), "d".repeat(32), "an unknown label is shown by its id");
  eq(repoName(A, c), "zeta", "a known one by its folder name");
  // V3-2b AC68, AC69: the sidebar's and chosen folders go after the Việc
  {
    eq(folderRepo("/r/app-wt", A, "/r/app"), { repo: "/r/app", repoId: A }, "a worktree is named by its repo");
    eq(folderRepo("/r/app", A, null), { repo: "/r/app", repoId: A }, "no main worktree: the folder itself");
    const sidebar = [folderRepo("/r/app-wt", A, "/r/app"), folderRepo("/r/app", A, "/r/app")];
    const one = repoChoices(sidebar, [{ folders: [{ path: "/r/app/sub", repoId: A }] }]);
    eq(one, [{ id: A, path: "/r/app", name: "app" }], "sidebar, worktree and a use's subfolder are one line, by the repo's path");
    eq(repoChoices([{ repo: "/viec/app", repoId: A }, ...sidebar], []), [{ id: A, path: "/viec/app", name: "app" }], "the Việc's path wins");
    const clone1 = folderRepo("/r/clone1", A, "/r/clone1");
    const clone2 = folderRepo("/r/clone2", A, "/r/clone2");
    eq(repoChoices([clone1], [], [clone2]), [{ id: A, path: "/r/clone2", name: "clone2" }], "two clones of one origin: the chosen folder is the one named");
    eq(hasUnnamed([A], one), false, "every id shown has a name");
    eq(hasUnnamed([A, "b".repeat(32)], one), true, "one id has none: the sidebar is read");
    eq(hasUnnamed([null, ""], []), false, "a use with no repo asks for nothing");
  }
  eq(folderName("/a/b/"), "b", "the last part, trailing slash ignored");
  eq(folderName("C:\\a\\b"), "b", "a Windows path");
}

// ---- AC234, AC226: no string of the part names a power of a lead; every sentence has an English line ----
const sentences = new Set<string>();
const grab = (k: string, p?: Record<string, string | number>) => (sentences.add(k), plain(k, p));
{
  const w = teamWords(grab);
  readWords(grab, 3);
  const power = /duyệt|bắt đầu|khởi chạy|chạy|giao việc|đề xuất|quyết định|phê duyệt|điều phối|approve|start|run|assign|propos|decid|dispatch/i;
  for (const s of sentences) {
    yes(!power.test(s), `no string names a power of a lead: ${s}`);
    if (s in en) yes(!power.test(en[s].replace(/Việc/g, "")), `nor its English: ${en[s]}`);
  }
  yes(w.leadNotReady === "Trưởng nhóm này chưa Sẵn sàng." && w.headNotReady === "Người đứng đầu này chưa Sẵn sàng.", "the two lines of AC226");
}
for (const s of ["Tên", "Mô tả", "Trưởng nhóm", "Thành viên", "Repo", "Phòng ban", "Người đứng đầu"]) grab(s);
teamErrors(teamForm(null), grab);
teamErrors({ ...teamForm(null), name: "N", members: ["dev"], lead: "qa" }, grab);
departmentErrors(departmentForm(null), grab);
teamChanged(team(), team({ members: [], repos: [], department: null, name: "x", description: "y", lead: "z" }), grab);
departmentChanged(dept(), dept({ lead: "dev", name: "x", description: "y", repos: ["a".repeat(32)] }), grab);
eq(
  [...sentences].filter((s) => !(s in en)),
  [],
  "sentences with no line in en.ts",
);

console.log("teams.check: ok");
