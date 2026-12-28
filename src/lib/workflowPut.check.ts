// Run: node --experimental-strip-types src/lib/workflowPut.check.ts
import { en } from "./en.ts";
import { withChecks, type FrameworkWorkflow, type Stage } from "./framework.ts";
import { fillLook, hostLine, putArgs, putChanges, putLines, putRoles, sameWorkflow, type HostLook } from "./workflowPut.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};

const stage = (id: string, name: string, checks: string[] = []): Stage =>
  withChecks(
    { id, name, arrangement: "sequence", mode: "auto", steps: [{ id: `p-${id}`, role: "dev", task: "{{task}}" }], fixLoop: { fixer: "fix", max: 2 }, gate: "" },
    checks,
  );
const wf = (stages: Stage[], more: Partial<FrameworkWorkflow> = {}): FrameworkWorkflow => ({
  id: "wf-1",
  name: "Feature",
  description: "",
  stages,
  ...more,
});
const mine = wf([stage("s1", "Plan"), stage("s2", "Build", ["typecheck", "test"])]);

// "the same" is of what would be sent: an absent flag, `builtin` and a field this build does not know are no difference
const theirs = wf(
  mine.stages.map((s) => ({ ...s, push: false, later: 1 }) as Stage),
  { builtin: true },
);
eq(sameWorkflow(mine, theirs), true, "the same as sent");
const bare = JSON.parse(JSON.stringify(mine, (key, v) => (key === "description" || key === "gate" ? undefined : v))) as FrameworkWorkflow;
eq(sameWorkflow(mine, bare), true, "an empty text left out");
eq(sameWorkflow(mine, wf([mine.stages[0], stage("s2", "Build", ["test", "typecheck"])])), false, "the order of the checks is stored");
eq(sameWorkflow(wf([stage("s1", "Plan")]), wf([{ ...stage("s1", "Plan"), checks: [] }])), true, "no check is no key");

const none = { name: false, description: false, added: [], removed: [], moved: [], changed: [], unchecked: [] };
eq(putChanges(mine, theirs), none, "nothing to say");
eq(putChanges(mine), { ...none, added: ["Plan", "Build"] }, "no copy there");
const [a, b, c] = [stage("a", "A"), stage("b", "B"), stage("c", "C")];
eq(putChanges(wf([c, a, b]), wf([a, b, c])), { ...none, moved: ["C"] }, "one stage moved, not three");
eq(putChanges(wf([b, a]), wf([a, b])).moved.length, 1, "a swap");
eq(
  putChanges(wf([stage("s2", "Build2", ["Test"])], { name: "F2", description: "d" }), wf([stage("s1", "Plan", ["lint"]), mine.stages[1]])),
  {
    name: true,
    description: true,
    added: [],
    removed: ["Plan"],
    moved: [],
    changed: ["Build2"],
    unchecked: [
      { stage: "Plan", check: "lint" },
      { stage: "Build2", check: "typecheck" },
      { stage: "Build2", check: "test" },
    ],
  },
  "names, a stage gone, and every required check that goes",
);

eq(
  putChanges(wf([stage("s1", "Plan", ["Lint"])]), wf([stage("s1", "Plan", ["lint"])])).unchecked,
  [{ stage: "Plan", check: "lint" }],
  "a name changed in its case only goes",
);

eq(putRoles(mine, { roles: [{ id: "fix" } as never] }), { added: ["dev"], kept: ["fix"] }, "roles");

const sound = [
  { id: "dev", name: "Dev" },
  { id: "fix", name: "Fix" },
];
const line = (read: HostLook, unsaved = false) => hostLine(read, mine, unsaved, sound);
const look = (state: "absent" | "there" | "unreadable", more: object = {}): HostLook => ({ look: { state, roles: [], stageChecks: true, ...more } });
const table: [HostLook, string, boolean][] = [
  [look("there", { workflow: theirs }), "Bản trên {host} giống bản này.", false],
  [look("there", { workflow: wf([]) }), "Bản trên {host} khác bản này.", true],
  [look("absent"), "{host} chưa có quy trình này.", true],
  [look("there", { workflow: theirs, extension: "Kit" }), "Bản trên {host} đi cùng extension {name}, chỉ đổi được bằng extension đó.", false],
  [look("unreadable"), "ikeTerm này không đọc được bản trên {host}. Cập nhật ikeTerm rồi thử lại.", false],
  [{ code: "host_too_old", message: "x" }, "Host này chưa nhận quy trình từ trình sửa. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.", false],
  [{ code: "no_host", message: "x" }, "Host chưa sẵn sàng.", false],
  [null, "Đang đọc…", false],
];
for (const [read, key, put] of table) {
  const got = line(read);
  eq([got.key, got.put, got.blocked], [key, put, undefined], key);
  eq(key in en, true, `English of ${key}`);
  eq(line(read, true).blocked !== undefined, put, `an unsaved edit holds the button back: ${key}`);
}
eq(line(look("absent"), true).blocked! in en, true, "English of why it is off");
const why = (w: typeof mine, roles = sound, unsaved = false) => hostLine(look("absent"), w, unsaved, roles).blocked!;
const names = [{ id: "dev", name: "D\u{200b}ev" }, sound[1]];
eq(
  [why(mine, names), why(mine, names) in en, why(mine, names, true)],
  ["Sửa tên có ký tự ẩn trước khi lưu lên host.", true, line(look("absent"), true).blocked],
  "a name the host refuses",
);
const noRole = why(mine, []);
eq([noRole, noRole in en], ["Sửa lỗi của quy trình trước khi lưu lên host.", true], "a workflow with a problem");
eq(why(wf([stage("s1", "Plan", [" test"])])), noRole, "a check name the host would refuse");
eq(sameWorkflow({ ...mine, name: ` ${mine.name} ` }, mine), true, "the host trims a workflow's name");
eq(fillLook({ state: "unreadable", stageChecks: true }).stageChecks, true, "said whatever the copy is");
// `mine` requires checks: a host that takes none is an older host to it, and a workflow without them still goes
const plain = wf([stage("s1", "Plan")]);
const older = "Host này chưa nhận quy trình từ trình sửa. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.";
for (const read of [look("absent", { stageChecks: false }), look("there", { workflow: plain, stageChecks: false })]) {
  eq([line(read, true).key, line(read).put], [older, false], "no put of stage checks");
  eq(hostLine(read, plain, false, sound).key === older, false, "a workflow without checks");
}
eq(fillLook({ state: "there", workflow: plain, roles: [], stageChecks: true }), { state: "there", workflow: plain, roles: [], stageChecks: true }, "the flag");
eq(line({ code: "internal", message: "boom" }), { error: "boom", put: false, retry: true }, "a failed read says the host's words");
eq([line({ code: "no_host", message: "x" }).retry, line(look("absent")).retry], [true, undefined], "only an unread host is asked again");

eq(
  [fillLook(undefined).state, fillLook({ state: "there" }).state, fillLook({ state: "later", roles: [] }).state, fillLook({ state: "absent" })],
  ["unreadable", "unreadable", "unreadable", { state: "absent", roles: [], stageChecks: false }],
  "what is not an answer is never read as no copy",
);
const roles = ["dev", "fix", "qa"].map((id) => ({
  id,
  name: id,
  summary: "",
  instruction: "",
  mcp: [],
  avoidMcp: [],
  inputs: "",
  outputs: "",
  done: "",
  keys: [],
}));
const put = putArgs(mine, roles, theirs);
eq([put.roles.map((r) => (r as { id: string }).id), put.seen === theirs, putArgs(mine, roles, undefined).seen], [["dev", "fix"], true, null], "what is put");

const say = (key: string, params: Record<string, string | number> = {}) => {
  eq(key in en, true, `English of ${key}`);
  return `${key}|${Object.values(params).join(",")}`;
};
const every = putLines(
  say,
  { name: true, description: true, added: ["A"], removed: ["B"], moved: ["C"], changed: ["D"], unchecked: [{ stage: "S", check: "t\u200b" }] },
  { added: ["qa"], kept: ["dev"] },
  "N",
);
eq([every.length, every.filter((l) => l.warn).map((l) => l.text)], [9, ["Giai đoạn {stage} không còn cần kiểm tra {name}.|S,t⟨U+200B⟩"]], "a line for each");
eq(putLines(say, putChanges(mine, theirs), { added: [], kept: [] }, mine.name), [], "nothing changes, nothing listed");

console.log("workflowPut ok");
