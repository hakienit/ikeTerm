// Run: node --experimental-strip-types src/lib/home.check.ts
// @ts-expect-error The project has no @types/node. Node runs this file.
import { readFileSync } from "node:fs";
import {
  applyRead,
  askedBy,
  fenceOf,
  homeLists,
  hostLines,
  newHost,
  oneLine,
  stopAsk,
  stuckRows,
  waitingTasks,
  type HomeHost,
  type HomePart,
  type HomeTab,
} from "./home.ts";
import type { Gate, Plan, Task } from "./tasks.ts";
import { translate } from "./translate.ts";
import type { QueuedRequest } from "./useApiRequests.ts";
import type { ItemCard } from "./viec.ts";
import type { RunStage, WorkflowRun } from "./workflows.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
const vi = (k: string, p?: Record<string, string | number>) => translate("vi", k, p);

const NOW = Date.parse("2026-12-23T12:00:00Z");
const at = (hoursAgo: number) => new Date(NOW - hoursAgo * 3_600_000).toISOString();

const task = (id: string, observed: Task["observed"], more: Partial<Task> = {}) =>
  ({ id, title: `T ${id}`, observed, createdAt: at(50), updatedAt: at(1), ...more }) as Task;
const run = (id: string, state: WorkflowRun["state"], more: Partial<WorkflowRun> = {}) =>
  ({ id, name: `R ${id}`, taskId: `root-${id}`, state, createdAt: at(3), stages: [], ...more }) as WorkflowRun;
const manual = { id: "s1", name: "Kiểm tay", manual: true, state: "running", steps: [{ state: "running" }] } as unknown as RunStage;
const gate = (id: string, more: Partial<Gate> = {}) => ({ id, taskId: `t-${id}`, kind: "before_run", state: "pending", createdAt: at(2), ...more }) as Gate;
const plan = (id: string, state: Plan["state"], more: Partial<Plan> = {}) => ({ id, taskId: `proot-${id}`, state, createdAt: at(5), ...more }) as Plan;
const host = (more: Partial<HomeHost>): HomeHost => ({ ...newHost("local", "Máy này"), state: "ok", fence: "fenced", ...more });
// unless said, the proposals of every host were read
type Input = Parameters<typeof homeLists>[1];
const lists = (hosts: HomeHost[], more: Partial<Input> = {}) =>
  homeLists(
    vi,
    {
      hosts,
      tabs: [],
      monitor: 0,
      requests: [],
      reads: Object.fromEntries(hosts.map((h) => [h.id, null])),
      cards: [],
      agents: [],
      roleName: (r) => r.toUpperCase(),
      repoOf: () => null,
      ...more,
    },
    NOW,
  );
const keys = (s: { rows: { key: string }[] }) => s.rows.map((r) => r.key);

// ---- the fence ----
eq(fenceOf(null), "open", "a host before the fence");
eq(fenceOf({ off: true }), "open", "fence off");
eq(fenceOf({ off: false, missing: "bwrap" }), "open", "fence missing on the OS");
eq(fenceOf({ off: false, missing: null }), "fenced", "fence on");

// ---- one read ----
const ok = (value: unknown): PromiseSettledResult<unknown> => ({ status: "fulfilled", value });
const no = (reason: string): PromiseSettledResult<unknown> => ({ status: "rejected", reason });
const PARTS: HomePart[] = ["tasks", "running", "runs", "goingRuns", "stages", "gates", "held", "plans", "proposed", "fence", "stop", "places"];
const parts = (over: Partial<Record<HomePart, PromiseSettledResult<unknown>>>) =>
  Object.fromEntries(PARTS.map((p) => [p, over[p] ?? ok(p === "fence" ? { off: false } : p === "stop" || p === "places" ? null : [])])) as Record<
    HomePart,
    PromiseSettledResult<unknown>
  >;

const whole = run("w", "running", { stages: [manual] });
const before = host({ tasks: [task("a", "succeeded")], runs: [whole], gates: [gate("g1"), gate("g2", { state: "approved", push: {} as Gate["push"] })] });
const failed = applyRead(before, parts({ tasks: no("down") }));
eq([failed.state, failed.error, failed.tasks.length, failed.runs.length, failed.gates.length], ["failed", "down", 1, 1, 2], "a failed read keeps every row");
const partly = applyRead(before, parts({ goingRuns: no("x"), stages: no("x"), gates: no("y"), fence: no("z") }));
eq(partly.state, "ok", "partly read");
eq(partly.fence, "unknown", "a failed fence read");
eq(
  partly.missing.map((m) => m.part),
  ["goingRuns", "stages", "gates"],
  "the fence is not a missing part",
);
eq([partly.runs[0]?.id, partly.runs[0]?.stages.length], ["w", 1], "a running run known before stays, with its stages");
eq(
  partly.gates.map((g) => g.id),
  ["g1"],
  "pending gates kept; the approved ones are what was answered",
);
eq(
  applyRead(before, parts({ held: no("y") })).gates.map((g) => g.id),
  ["g2"],
  "approved gates kept",
);
eq(applyRead(before, parts({ runs: ok([run("w", "done")]), goingRuns: no("x"), stages: no("x") })).runs[0]?.state, "done", "an answer that ended wins");
eq(applyRead(before, parts({ runs: ok([run("w", "running")]), goingRuns: ok([run("w", "running")]), stages: ok([whole]) })).runs.length, 1, "each run once");
eq(
  applyRead(before, parts({ runs: ok([run("w", "running")]), goingRuns: ok([run("w", "running")]), stages: ok([whole]) })).runs[0]?.stages.length,
  1,
  "with stages",
);
eq(
  applyRead(before, parts({ runs: ok([run("w", "running")]), goingRuns: ok([run("w", "running")]), stages: no("x") })).runs[0]?.stages.length,
  1,
  "stages not read: kept",
);
eq(applyRead(before, parts({ stop: ok({ stopped: true }) })).stopped, true, "the switch");

// a failed or unread fence is never the word read before
eq(applyRead(before, parts({ tasks: no("down"), fence: no("down") })).fence, "unknown", "host failed, fence not read");
eq(applyRead(before, parts({ tasks: no("down"), fence: ok({ off: true }) })).fence, "open", "host failed, fence read");

// plan_list is cut at 500: a proposed Plan older than that comes from the second read
const old = plan("old", "proposed");
eq(
  applyRead(before, parts({ proposed: ok([old]) })).plans.map((p) => p.id),
  ["old"],
  "a proposed Plan beyond the newest 500",
);
eq(
  applyRead(before, parts({ plans: ok([plan("old", "running")]), proposed: ok([old]) })).plans.map((p) => p.state),
  ["running"],
  "the whole list wins",
);
eq(applyRead(before, parts({ proposed: ok([plan("d", "done")]) })).plans, [], "only proposed ones are taken from the second read");
eq(
  applyRead(host({ plans: [old] }), parts({ proposed: no("x") })).plans.map((p) => p.id),
  ["old"],
  "kept when its read fails",
);

// ---- what a run waits for ----
const pushGate = gate("p", {
  kind: "stage",
  run: "w",
  stage: "s2",
  state: "approved",
  createdAt: at(4),
  push: { pushing: false, error: "no" } as Gate["push"],
});
const stageGate = gate("s", { kind: "stage", run: "w", stage: "s1", label: "Kế hoạch" });
const waiting = lists([host({ runs: [whole], gates: [stageGate, pushGate] })]);
eq(keys(waiting.need), ["run-local-w"], "one row however many wait");
eq(keys(waiting.running), [], "a waiting run is not also running");
eq(waiting.need.rows[0]?.note, "Cần bạn duyệt giai đoạn: Kế hoạch · Push chưa xong · Bước tay: Kiểm tay", "why it waits, in the order of waitingFor");
eq(waiting.need.rows[0]?.at, at(4), "the oldest gate");
eq(waiting.need.rows[0]?.open, { agents: { layout: "runs", hostId: "local", run: "w" } }, "opens the run");
eq(waiting.need.rows[0]?.fence, "fenced", "the fence of its host");
const donePush = { ...pushGate, push: { pushed: "x", pushing: false } as unknown as Gate["push"] };
eq(keys(lists([host({ runs: [run("w", "running")], gates: [donePush] })]).running), ["run-local-w"], "a finished push waits for nothing");

// ---- gates, Plans, proposals, order ----
const request = {
  id: "q",
  hostId: "local",
  hostName: "Máy này",
  tokenId: "monitor:m",
  tokenName: "CI",
  kind: "task",
  body: { title: "Đề xuất" },
  createdAt: at(1),
} as unknown as QueuedRequest;
const tabs: HomeTab[] = [
  { id: "new", title: "new", repo: "r", wait: "hỏi", busy: false, since: NOW - 1000 },
  { id: "old", title: "old", repo: "r", wait: "hỏi", busy: true, since: NOW - 9000 },
  { id: "busy", title: "busy", repo: null, wait: null, busy: true },
];
const need = lists([host({ stopped: true, gates: [gate("g"), stageGate], plans: [plan("p", "proposed")] })], { tabs, monitor: 2, requests: [request] });
eq(keys(need.need), ["stop-local", "tab-old", "tab-new", "plan-local-p", "gate-local-g", "request-local-q", "monitor"], "order; no row for a stage gate");
eq(keys(need.running), ["tab-busy"], "a waiting tab is not also running");
eq(need.need.rows[4]?.title, "t-g", "a Task not read: its id");
eq(need.need.rows.at(-1)?.title, "Monitor: 2 việc cần xem", "Monitor");
eq(need.need.rows.find((r) => r.key === "request-local-q")?.note, "từ monitor CI", "origin");
eq(lists([newHost("local", "Máy này")], { requests: [request] }).need.rows[0]?.fence, undefined, "no fence word before the host answered");
eq(lists([{ ...newHost("h", "h"), state: "off" }], { requests: [{ ...request, hostId: "h" }] }).need.rows, [], "a host not connected gives no row");
eq(askedBy(vi, { tokenId: "phone-bot", tokenName: "" }), "Bot điện thoại", "the bot");

// ---- states ----
eq(lists([host({}), newHost("h", "h")]).need.state, "reading", "one host not answered");
eq(lists([host({}), host({ state: "failed" })]).need.state, "partial", "one failed");
eq(lists([host({ missing: [{ part: "gates", error: "x" }] })]).done.state, "partial", "one part missing");
eq(lists([host({}), { ...newHost("h", "h"), state: "off" }]).need.state, "ready", "off counts as answered");

// ---- were the proposals read ----
const unread = lists([host({})], { reads: {} });
eq([unread.need.state, unread.running.state, unread.done.state], ["reading", "ready", "ready"], "proposals not read yet: only Cần bạn waits");
const refused = lists([host({})], { reads: { local: "database is locked" } });
eq([refused.need.state, refused.running.state], ["partial", "ready"], "proposals not read: only Cần bạn is partial");
for (const none of ["this host has no proposal queue yet; stop its terminals", "host này chưa có hàng chờ đề xuất; dừng các terminal"]) {
  eq(lists([host({})], { reads: { local: none } }).need.state, "ready", "a host with no queue is no failure");
  eq(hostLines(vi, [host({})], { local: none }), [], "and no line");
}
// the phrases are the Rust side's: a changed wording turns this red
const rust = readFileSync("src-tauri/src/pty_host.rs", "utf8") as string;
for (const phrase of ["chưa có hàng chờ đề xuất", "no proposal queue"]) eq(rust.includes(phrase), true, `pty_host.rs still says "${phrase}"`);
eq(hostLines(vi, [host({})], { local: "database is locked" }), [{ id: "local", text: "Máy này: đọc thiếu đề xuất", error: "database is locked" }], "the line");
eq(lists([{ ...newHost("h", "h"), state: "off" }], { reads: {} }).need.state, "ready", "a host not connected is not waited for");

// ---- running and finished ----
const many = Array.from({ length: 200 }, (_, i) => task(`n${i}`, "succeeded", { updatedAt: at(30) }));
// AC15: a running Task older than the newest 200 comes from the second read only
const older = lists([host({ tasks: many, running: [task("old", "running", { updatedAt: at(100) })] })]);
eq(keys(older.running), ["task-local-old"], "a running Task older than the newest 200");
eq(older.done.notes, ["Chỉ xét 200 Task mới nhất"], "200 Tasks read");
eq(lists([host({ tasks: many.slice(1), running: [task("old", "running")] })]).done.notes, [], "running Tasks do not count");
// AC24: 100 pending gates
const hundred = Array.from({ length: 100 }, (_, i) => gate(`g${i}`));
eq(lists([host({ gates: hundred })]).need.notes, ["Chỉ xét 100 mục chờ duyệt mới nhất"], "100 pending gates");
eq(lists([host({ gates: hundred.slice(1) })]).need.notes, [], "99 pending gates");
// the two reads are not one moment
const twice = lists([host({ tasks: [task("x", "succeeded")], running: [task("x", "running", { updatedAt: at(2) })] })]);
eq([keys(twice.running), keys(twice.done)], [[], ["task-local-x"]], "each Task once, the newest winning");

// AC43: a run that failed on a check names it; no other run does, whatever it carries
const unmet = lists([
  host({
    runs: [
      run("f", "failed", { failedChecks: ["test", "li\u200dnt"], endedAt: at(1) }),
      run("g", "failed", { failedChecks: [], endedAt: at(2) }),
      run("h", "failed", { endedAt: at(3) }),
      run("i", "done", { failedChecks: ["test"], endedAt: at(4) }),
    ],
  }),
]);
eq(
  unmet.done.rows.map((r) => r.note),
  ["Quy trình · Kiểm tra chưa đạt: test, li⟨U+200D⟩nt", "Quy trình", "Quy trình", "Quy trình"],
  "the checks a run failed on",
);
const full = lists([
  host({
    tasks: [
      task("own", "failed"),
      task("root-d", "new"),
      task("proot-run", "succeeded"),
      task("proot-done", "succeeded"),
      task("step", "succeeded", { plan: { plan: "done", step: "a" }, updatedAt: at(0.5) }),
      task("gated", "succeeded"),
      task("stale", "succeeded", { updatedAt: at(25) }),
      task("cancelled", "cancelled"),
    ],
    runs: [run("d", "done", { endedAt: at(2) }), run("c", "cancelled", { endedAt: at(2) })],
    gates: [gate("g", { taskId: "gated" })],
    plans: [plan("run", "approved"), plan("done", "done"), plan("no", "cancelled")],
  }),
]);
eq(keys(full.running), ["plan-local-run"], "a running Plan is one row; its root is not");
eq(full.running.rows[0]?.title, "T proot-run", "with its root Task's title");
eq(keys(full.done), ["plan-local-done", "task-local-own", "run-local-d"], "finished, newest first");
eq(full.done.rows[0]?.at, at(0.5), "a Plan ended when its last step moved");
eq(
  full.done.rows.map((r) => r.outcome),
  ["ok", "failed", "ok"],
  "Xong or Lỗi",
);
eq(lists([host({ tasks: many.map((t) => ({ ...t, updatedAt: at(1) })) })]).done.rows.length, 20, "20 at most");

// ---- what a work row says (V3-3): folder, Việc, agents ----
const rooted = (repo: string | null, cwd: string) => (id: string) => task(id, "new", { repo, cwd });
const folderOf = (repo: string | null, cwd: string, repoOf: Input["repoOf"] = () => null, id = "local") =>
  lists([host({ id, tasks: [task("t", "running", { repo, cwd })] })], { repoOf }).running.rows[0]?.folder;
// AC71
eq(folderOf("/r/app", "/w/x"), { name: "app", path: "/r/app" }, "the Task's repo");
eq(
  folderOf(null, "/w/app-1/sub", () => "/r/app"),
  { name: "app", path: "/r/app" },
  "else the sidebar's repo the folder belongs to",
);
eq(
  folderOf(null, "/w/app-1", () => null),
  { name: "app-1", path: "/w/app-1" },
  "else the folder itself",
);
eq(folderOf("", "/w/app-1")?.name, "app-1", "an empty repo is no repo");
eq(folderOf(null, "/w/app-1", () => "/r/app", "h1")?.name, "app-1", "the sidebar's repos are this machine's only");
for (const path of ["C:\\r\\app", "\\\\?\\C:\\r\\app", "/r/app"]) eq(folderOf(path, "/x")?.name, "app", `the name of ${path}`);

const going = (role: string, taskId: string, run?: string) => ({
  role,
  now: "running" as const,
  going: [{ execution: `e-${taskId}`, task: taskId, ...(run ? { run } : {}), startedAt: at(1), state: "running" as const }],
});
const agentsNow = [going("qa", "s1", "w"), going("dev", "s1", "w"), going("pm", "solo"), going("sa", "ps"), going("x", "other")];
const card1 = (taskId: string, key: string) => ({ item: { key }, newest: { task: taskId } }) as unknown as ItemCard;
const work = (id: string) =>
  lists(
    [
      host({
        id,
        tasks: [
          rooted("/r/app", "/x")("root-w"),
          rooted("/r/lib", "/x")("proot-p"),
          task("solo", "running", { repo: "/r/solo" }),
          task("ps", "running", { plan: { plan: "p", step: "a" } }),
          task("old", "succeeded", { repo: "/r/solo" }),
        ],
        runs: [run("w", "running"), run("m", "running", { stages: [manual] }), run("d", "done", { endedAt: at(1) })],
        plans: [plan("p", "running")],
      }),
    ],
    {
      agents: agentsNow,
      cards: [card1("root-w", "IKE-1"), card1("solo", "IKE-2"), card1("proot-p", "IKE-3")],
    },
  );
const local = work("local");
const rowOf = (s: { rows: ReturnType<typeof lists>["running"]["rows"] }, key: string) => s.rows.find((r) => r.key === key);
const says = (r: ReturnType<typeof rowOf>) => [r?.folder?.name, r?.viec, r?.agents];
// AC72, AC74
eq(says(rowOf(local.running, "run-local-w")), ["app", "IKE-1", ["QA", "DEV"]], "a run: its root's folder and Việc, the agents of the run in the host's order");
eq(says(rowOf(local.running, "task-local-solo")), ["solo", "IKE-2", ["PM"]], "a Task");
eq(says(rowOf(local.running, "plan-local-p")), ["lib", "IKE-3", ["SA"]], "a Plan: the agents of its step Tasks");
eq(says(rowOf(local.need, "run-local-m")), [undefined, undefined, undefined], "a run whose root was not read, with nothing going");
eq(
  lists([host({ tasks: [rooted("/r/app", "/x")("root-m")], runs: [run("m", "running", { stages: [manual] })] })]).need.rows[0]?.folder?.name,
  "app",
  "a run that waits is a work row",
);
eq([rowOf(local.done, "task-local-old")?.folder, rowOf(local.done, "run-local-d")?.folder], [undefined, undefined], "a finished row is not one");
// the same ids on another host: no Việc and no agent
const far = work("h1");
eq(says(rowOf(far.running, "task-h1-solo")), ["solo", undefined, undefined], "a remote host shows its folder only");
eq(says(rowOf(far.running, "run-h1-w")), ["app", undefined, undefined], "also for a run");
// AC94: no name yet, no agent; each name once
const solo = host({ tasks: [task("solo", "running")] });
eq(lists([solo], { agents: [going("pm", "solo")], roleName: () => undefined }).running.rows[0]?.agents, undefined, "no name yet");
eq(lists([solo], { agents: [going("a", "solo"), going("b", "solo")], roleName: () => "Dev" }).running.rows[0]?.agents, ["Dev"], "each name once");
// AC75: the failed activity read is on the line only
eq(
  hostLines(vi, [host({}), host({ id: "h1", name: "h1" })], {}, "hỏng"),
  [{ id: "local", text: "Máy này: đọc thiếu agent", error: "hỏng" }],
  "the activity read failed",
);

// ---- stopping (V3-3) ----
const stopHost = (id: string, more: Partial<HomeHost> = {}) =>
  host({
    id,
    tasks: [task("solo", "running")],
    runs: [run("w", "running"), run("m", "running", { stages: [manual] }), run("d", "done", { endedAt: at(1) })],
    plans: [plan("p", "running"), plan("q", "proposed")],
    ...more,
  });
const tab = (id: string, more: Partial<HomeTab> = {}): HomeTab => ({ id, title: id, repo: null, wait: null, busy: true, ...more });
const stops = (s: { rows: ReturnType<typeof lists>["running"]["rows"] }) => Object.fromEntries(s.rows.flatMap((r) => (r.stop ? [[r.key, r.stop]] : [])));
const stoppable = lists([stopHost("local"), stopHost("h1")], { tabs: [tab("a"), tab("asks", { wait: "Bash" }), tab("idle", { busy: false })] });
// AC76, AC80: the kind, and the host and id of that row
eq(
  stops(stoppable.running),
  {
    "tab-a": { kind: "tab", tab: "a" },
    "run-local-w": { kind: "run", hostId: "local", id: "w" },
    "plan-local-p": { kind: "plan", hostId: "local", id: "p" },
    "task-local-solo": { kind: "task", hostId: "local", id: "solo" },
    "run-h1-w": { kind: "run", hostId: "h1", id: "w" },
    "plan-h1-p": { kind: "plan", hostId: "h1", id: "p" },
    "task-h1-solo": { kind: "task", hostId: "h1", id: "solo" },
  },
  "each running row has the stop of its kind",
);
eq(stoppable.running.rows.length, 7, "and no running row is without one");
eq(
  [stops(stoppable.need), stops(stoppable.done), keys(stoppable.need).includes("tab-asks")],
  [{}, {}, true],
  "no row that waits or has ended has one, nor a busy tab that waits",
);
// AC84
const gone = lists([stopHost("h1", { state: "failed" })]);
eq([gone.running.rows.length > 0, stops(gone.running)], [true, {}], "the rows of a host whose last read failed have no stop");

// AC78: the question
const asked = (kind: "task" | "run" | "plan" | "request") => stopAsk(vi, { title: "Sửa đăng nhập", host: "Máy này" }, kind);
eq(asked("task"), { title: "Hủy Task", ok: "Hủy Task", message: "“Sửa đăng nhập” trên Máy này.\nTask sẽ bị hủy và không chạy lại được." }, "Task");
eq(
  asked("run"),
  { title: "Hủy lần chạy", ok: "Hủy lần chạy", message: "“Sửa đăng nhập” trên Máy này.\nLần chạy sẽ kết thúc và các bước đang chạy được yêu cầu dừng." },
  "a workflow run",
);
eq(
  asked("plan"),
  { title: "Hủy Plan", ok: "Hủy Plan", message: "“Sửa đăng nhập” trên Máy này.\nCác bước chưa chạy sẽ không chạy; các bước đang chạy bị hủy." },
  "Plan",
);
eq(oneLine("a\r\n\n b\t\u2028c\u202ed\u200be\u0000f"), "a b c d e f", "one line, whatever it holds");
eq(oneLine(`no\r\n\u202eway ${"x".repeat(200)}`, Infinity), `no way ${"x".repeat(200)}`, "the host's words: cleaned, never cut");
eq(oneLine("x".repeat(120)), "x".repeat(120), "120 characters stay");
eq(oneLine("x".repeat(121)), `${"x".repeat(120)}…`, "121 are cut");
eq(oneLine("😀".repeat(121)), `${"😀".repeat(120)}…`, "never half a character");
eq(
  stopAsk(vi, { title: "{host}\nTask", host: "h\n1" }, "task").message.split("\n"),
  ["“{host} Task” trên h 1.", "Task sẽ bị hủy và không chạy lại được."],
  "neither a title nor a host's name can add a line or be filled in",
);

// ---- the run queue (V3-5) ----
{
  const wait = (taskId: string, request: string, hoursAgo = 1, more = {}) => ({ task: taskId, request, askedAt: at(hoursAgo), ...more });
  const gone = (taskId: string, request: string, reason: string, hoursAgo = 1) => ({ request, task: taskId, askedAt: at(9), removedAt: at(hoursAgo), reason });
  const places = (more: Partial<NonNullable<HomeHost["places"]>>) => ({ going: 1, waiting: [], removed: [], ...more });
  const idle = (id: string, observed: Task["observed"] = "new", more: Partial<Task> = {}) => task(id, observed, { updatedAt: at(20), ...more });
  // AC148, AC150: after the running rows, oldest first, each host its own rows and line
  const q = lists(
    [
      host({ tasks: [task("up", "running"), idle("w", "failed", { repo: "/r/app" })], places: places({ limit: 2, going: 2, waiting: [wait("w", "rq", 1)] }) }),
      host({ id: "h1", name: "h1", tasks: [idle("w")], places: places({ going: 3, waiting: [wait("w", "rq", 5)] }) }),
    ],
    { cards: [card1("w", "IKE-7")] },
  );
  eq(keys(q.running), ["task-local-up", "wait-h1-rq", "wait-local-rq"], "the waits follow the running rows, oldest first");
  const waitRow = q.running.rows[2];
  eq(
    [waitRow.title, waitRow.outcome, waitRow.note, waitRow.at, waitRow.fence, waitRow.folder?.name, waitRow.viec, waitRow.agents],
    ["T w", "waiting", undefined, at(1), "fenced", "app", "IKE-7", undefined],
    "what a waiting row holds",
  );
  eq(
    [waitRow.stop, q.running.rows[1].stop],
    [
      { kind: "request", hostId: "local", id: "rq" },
      { kind: "request", hostId: "h1", id: "rq" },
    ],
    "the request's id and its host, never the Task's id",
  );
  eq(q.running.notes, ["Máy này: đang chạy 2/2 lần chạy không giao diện", "h1: đang chạy 3 lần chạy không giao diện"], "how full each host is");
  eq([keys(q.done), keys(q.need)], [[], []], "a waiting Task that failed before is no finished row");
  eq(lists([host({ places: places({ waiting: [wait("unread", "rq")] }) })]).running.rows[0]?.title, "unread", "a Task not read shows its id");
  const down = lists([host({ state: "failed", tasks: [idle("w")], places: places({ waiting: [wait("w", "rq")] }) })]);
  eq([keys(down.running), down.running.rows[0]?.stop], [["wait-local-rq"], undefined], "a failed host keeps the row without the button");
  // running wins: a Task that runs, or that changed since the ask, does not wait
  const over = lists([
    host({
      tasks: [task("up", "running"), task("ran", "succeeded", { updatedAt: at(0.5) })],
      places: places({ waiting: [wait("up", "r1"), wait("ran", "r2")] }),
    }),
  ]);
  eq([keys(over.running), keys(over.done), over.running.notes], [["task-local-up"], ["task-local-ran"], []], "a wait that is over");
  // AC149
  const next = lists([
    host({
      runs: [run("a", "running")],
      plans: [plan("p", "running")],
      places: places({
        waiting: [
          { task: "s1", run: "a", askedAt: at(1) },
          { task: "s2", plan: "p", askedAt: at(1) },
        ],
      }),
    }),
  ]);
  eq(
    next.running.rows.map((r) => [r.key, r.note]),
    [
      ["run-local-a", "Quy trình · bước tiếp chờ chỗ chạy"],
      ["plan-local-p", "Plan · bước tiếp chờ chỗ chạy"],
    ],
    "the next step waits; the step has no row",
  );
  eq(next.running.notes.length, 1, "and its host has the line");
  // AC153
  const again = host({ tasks: [idle("w", "failed")], places: places({ waiting: [wait("w", "rq")] }) });
  eq([...waitingTasks(again)], ["w"], "the Tasks that wait");
  eq([...waitingTasks(host({ places: places({ waiting: [{ task: "s", run: "a", askedAt: at(1) }] }) }))], [], "a step is none");
  const stuckWait = stuckRows(vi, {
    cards: [
      { item: { id: "1", key: "IKE-1", title: "a", status: "doing", updatedAt: at(1), blocked: false }, newest: { state: "failed", task: "w" } },
      {
        item: { id: "2", key: "IKE-2", title: "b", status: "doing", updatedAt: at(1), blocked: true, blockedReason: null },
        newest: { state: "failed", task: "w" },
      },
      { item: { id: "3", key: "IKE-3", title: "c", status: "doing", updatedAt: at(1), blocked: false }, newest: { state: "failed", task: "x" } },
    ] as unknown as ItemCard[],
    loaded: true,
    current: true,
    error: null,
    more: {},
    waiting: waitingTasks(again),
  });
  eq(
    stuckWait.rows.map((r) => [r.key, r.note, r.outcome]),
    [
      ["viec-2", "IKE-2 · Bị chặn", undefined],
      ["viec-3", "IKE-3 · Lượt giao mới nhất hỏng", "failed"],
    ],
    "a failure with a wait behind it does not make a Việc stuck",
  );
  // AC154, AC155
  const droppedOf = lists([
    host({
      tasks: [idle("old"), idle("back"), idle("up", "running"), idle("changed", "succeeded", { updatedAt: at(0.5) }), idle("mine"), idle("s1"), idle("s2")],
      places: places({
        waiting: [wait("back", "r9", 0.1)],
        removed: [
          gone("mine", "r8", "cancelled", 1),
          gone("mine", "r7", "old", 3),
          gone("old", "r1", "old", 2),
          gone("back", "r2", "old"),
          gone("up", "r3", "old"),
          gone("changed", "r4", "old"),
          gone("lost", "r5", "gone", 4),
          gone("far", "r6", "made-up", 25),
          gone("s1", "r10", "stopped", 5),
          gone("s2", "r11", "stopped", 6),
        ],
      }),
    }),
  ]);
  eq(
    droppedOf.done.rows.map((r) => [r.key, r.title, r.note, r.outcome]),
    [
      ["task-local-changed", "T changed", "Task", "ok"],
      ["removed-local-r1", "T old", "Đã chờ quá 24 giờ", "dropped"],
      ["removed-local-r5", "lost", "Task không còn", "dropped"],
      ["removed-local-stopped", "2 lệnh chờ bị bỏ vì đã dừng mọi việc tự động", undefined, "dropped"],
    ],
    "the dropped rows",
  );
  eq(droppedOf.done.rows[2].open, { agents: { layout: "hosttasks", hostId: "local" } }, "a Task that is gone opens the list");
  // two removals of one Task in the same second: the first the host sends is the newer
  const same = lists([host({ tasks: [idle("t")], places: places({ removed: [gone("t", "b", "cancelled", 2), gone("t", "a", "old", 2)] }) })]);
  eq(keys(same.done), [], "the newer removal wins a tie");
  // a list that could not be read keeps the one before; null is a host without the limit
  const kept = host({ places: places({ waiting: [wait("w", "rq")] }) });
  const unread = applyRead(kept, parts({ places: no("locked") }));
  eq([unread.places, unread.missing.map((m) => m.part)], [kept.places, ["places"]], "kept, and said");
  eq(applyRead(kept, parts({ places: ok(null) })).places, null, "no limit of runs");
  eq(hostLines(vi, [unread], { local: null })[0]?.text, "Máy này: đọc thiếu lệnh chờ", "AC158");
  eq(stopAsk(vi, { title: "Sửa", host: "h1" }, "request").message, "“Sửa” trên h1.\nLệnh chạy đang chờ sẽ bị bỏ. Task giữ nguyên.", "AC151");
}

// ---- Việc that are stuck ----
const card = (id: string, status: string, more: { blocked?: boolean; state?: string } = {}) =>
  ({
    item: { id, key: `IKE-${id}`, title: id, status, blocked: !!more.blocked, blockedReason: more.blocked ? "chờ khóa" : null, updatedAt: at(1) },
    newest: more.state ? { state: more.state } : null,
  }) as unknown as ItemCard;
const board = {
  cards: [
    card("1", "todo", { blocked: true }),
    card("2", "doing", { state: "failed" }),
    card("3", "done", { state: "failed" }),
    card("4", "cancelled", { blocked: true }),
    card("5", "doing", { state: "succeeded" }),
  ],
  loaded: true,
  current: true,
  error: null,
  more: { done: true },
  waiting: new Set<string>(),
};
const stuck = stuckRows(vi, board);
eq(keys(stuck), ["viec-1", "viec-2"], "blocked or failed, not closed");
eq(stuck.rows[0]?.note, "IKE-1 · Bị chặn: chờ khóa", "with the reason");
eq(stuck.notes, [], "a closed status that has more says nothing");
// AC22
eq(stuckRows(vi, { ...board, more: { todo: true } }).notes, ["Chỉ xét 600 Việc đổi gần nhất của mỗi trạng thái"], "more than was read");
eq(stuckRows(vi, { ...board, loaded: false }).state, "reading", "not read yet");
eq(stuckRows(vi, { ...board, cards: [], current: false }).state, "reading", "the cards are of another view");
eq(stuckRows(vi, { ...board, error: {} }).state, "partial", "not read");

// ---- the hosts strip ----
eq(
  hostLines(
    vi,
    [
      host({}),
      { ...newHost("a", "a"), state: "off" },
      host({ id: "b", name: "b", state: "failed", error: "hết giờ" }),
      host({ id: "c", name: "c", state: "old" }),
      host({
        id: "d",
        name: "d",
        missing: [
          { part: "gates", error: "khóa" },
          { part: "held", error: "khóa" },
          { part: "stop", error: "khác" },
        ],
      }),
    ],
    {},
  ),
  [
    { id: "a", text: "a: chưa nối" },
    { id: "b", text: "b: không đọc được", error: "hết giờ" },
    { id: "c", text: "Host này cũ: chỉ thấy phiên terminal" },
    { id: "d", text: "d: đọc thiếu mục chờ duyệt, công tắc dừng", error: "khóa · khác" },
  ],
  "one line per host that is not read whole",
);

// ---- AC20, AC96: what Home may call: reads, and the three cancels ----
const COMMANDS = [
  "remote_hosts",
  "hosts_connected",
  "host_status",
  "task_list",
  "wfrun_list",
  "wfrun_get",
  "gate_list",
  "plan_list",
  "sandbox_get",
  "automatic_get",
  "session_digest",
  "task_cancel",
  "wfrun_cancel",
  "plan_cancel",
  "host_place_list",
  "host_place_cancel",
];
const LIBS = [
  "home",
  "useHome",
  "hostTasks",
  "workflows",
  "pushGate",
  "automaticStop",
  "gates",
  "i18n",
  "utils",
  "tracking",
  "worktrees",
  "attach",
  "teams",
  "toast",
  "places",
];
const NAMED: Record<string, string[]> = {
  "@/components/JobPanel": ["jobOfTab", "tabWait", "jobLabel"],
  "@/lib/useViec": ["useViecBoard", "useViecCaps", "useViecConsumer"],
  "@/lib/useAgentBoard": ["useAgentActivity", "useHostRoles"],
  "@/components/ConfirmHost": ["confirmDialog"],
  "@/lib/checks": ["visibleCommand"],
};
const CORE = "@tauri-apps/api/core";

/** What a file of Home does that it may not: a command or an import outside the lists. */
function breaks(file: string, source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");
  const out: string[] = [];
  for (const m of code.matchAll(/\binvoke\b(?!\s*[,}])(?:<[^()]*>)?\s*\(\s*([^,)]*)/g)) {
    const name = /^"(\w+)"$/.exec(m[1].trim())?.[1];
    if (!name || !COMMANDS.includes(name)) out.push(`command ${m[1]}`);
  }
  if (/\bimport\s*\(|\brequire\s*\(/.test(code)) out.push("a dynamic import");
  for (const m of code.matchAll(/^(import|export)\s+(type\s+)?([^;]*?)\s*from\s+"([^"]+)"/gm)) {
    const [, , typeOnly, what, spec] = m;
    if (typeOnly) continue;
    const from = spec.replace(/^\.\//, "@/lib/").replace(/\.ts$/, "");
    const names = (/\{([^}]*)\}/.exec(what)?.[1] ?? "")
      .split(",")
      .map((n) => n.trim())
      .filter((n) => n && !n.startsWith("type "));
    if (from in NAMED) {
      if (!what.startsWith("{") || names.some((n) => !NAMED[from].includes(n))) out.push(`${from}: ${what}`);
    } else if (from === CORE) {
      if (file.endsWith("home.ts") || what.replace(/\s/g, "") !== "{invoke}") out.push(`${from}: ${what}`);
    } else if (
      !["react", "lucide-react", "@/components/AgentStatus", "@/types"].includes(from) &&
      !from.startsWith("@/components/ui/") &&
      !LIBS.some((l) => from === `@/lib/${l}`)
    )
      out.push(from);
  }
  return out;
}
for (const file of ["src/components/HomeView.tsx", "src/lib/useHome.ts", "src/lib/home.ts"])
  eq(breaks(file, readFileSync(file, "utf8") as string), [], `${file} keeps to the lists`);
// each cancel stands once, in useHome.ts, and nowhere else in Home
for (const cancel of ["task_cancel", "wfrun_cancel", "plan_cancel", "host_place_cancel"])
  eq(
    ["src/lib/useHome.ts", "src/components/HomeView.tsx", "src/lib/home.ts"].map(
      (file) => (readFileSync(file, "utf8") as string).split(`"${cancel}"`).length - 1,
    ),
    [1, 0, 0],
    `one ${cancel}`,
  );
// the scan does fail on what it is for
eq(breaks("x.tsx", 'invoke("wfrun_resume", a)').length, 1, "a command that starts");
eq(breaks("x.tsx", 'invoke("host_place_limit", a)').length, 1, "a command that sets the limit");
eq(breaks("x.tsx", 'invoke<Gate>("gate_decide", a)').length, 1, "a deciding command");
eq(breaks("x.tsx", "invoke(name)").length, 1, "a command that is not a literal");
eq(breaks("x.tsx", 'import { ApiQueue } from "@/components/ApiQueue";').length, 1, "a forbidden import");
eq(breaks("x.tsx", 'import { itemClose } from "@/lib/useViec";').length, 1, "a write of the board");

console.log("home ok");
