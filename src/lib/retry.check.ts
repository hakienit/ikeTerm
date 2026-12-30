// Run: node --experimental-strip-types src/lib/retry.check.ts
import {
  cleanRetry,
  approvalCost,
  costTimes,
  countdownWord,
  DEFAULT_RETRY,
  hasRetry,
  onSecond,
  retryLine,
  retryProblem,
  secondsLeft,
  untilDue,
  type Retry,
} from "./retry.ts";
import { workflowProblems, type Stage } from "./framework.ts";
import { hostImport, importable, leftHere, stayedFrom } from "./workflows.ts";
import { fillLook, hostLine, noRetries, putArgs, putChanges, sameWorkflow, tooBig } from "./workflowPut.ts";
import { translate } from "./translate.ts";

const eq = (got: unknown, want: unknown, why = "check") => {
  const [a, b] = [JSON.stringify(got), JSON.stringify(want)];
  if (a !== b) throw new Error(`${why}: got ${a}, want ${b}`);
};

const stage = (id: string, retry?: unknown, more: Partial<Stage> = {}): Stage => ({
  id,
  name: id.toUpperCase(),
  arrangement: "sequence",
  mode: "auto",
  steps: [{ id: "one", role: "dev", task: "t", ...(retry !== undefined && { retry: retry as Retry }) }],
  fixLoop: null,
  gate: "",
  ...more,
});
const flow = (id: string, stages: Stage[]) => ({ id, name: id, description: "", stages });
const role = { id: "dev", name: "Dev", summary: "", instruction: "i", mcp: [], avoidMcp: [], inputs: "", outputs: "", done: "", keys: [] };
const plain = flow("plain", [stage("s1")]);
const retried = flow("retried", [stage("s1", DEFAULT_RETRY)]);

// the bounds (AC39, AC51)
eq([hasRetry(plain), hasRetry(retried)], [false, true], "has");
// what an approval says of the cost: the step with the most tries, never less; nothing without a policy
const tried = (extra: number) => stage(`s${extra}`, { extra, wait: 0 });
eq([costTimes(), costTimes(plain.stages), costTimes(retried.stages), costTimes([tried(3), stage("p"), tried(1)])], [0, 0, 2, 4], "cost");
// not read is never "no retry"
const copy = (state: "there" | "absent" | "unreadable", stages?: Stage[]) => ({
  look: { state, roles: [], ...(stages && { workflow: flow("f", stages) }) },
});
const refused = (code: string) => ({ code, message: "m" });
eq(
  [null, refused("internal"), copy("unreadable")].map((r) => approvalCost(r)),
  ["unknown", "unknown", "unknown"],
  "unread",
);
eq(
  [refused("host_too_old"), copy("absent"), copy("there", plain.stages), copy("there", retried.stages)].map((r) => approvalCost(r)),
  [null, null, null, 2],
  "read",
);
eq(
  [1, 3].map((extra) => retryProblem(stage("a", { extra, wait: 0 }))),
  [undefined, undefined],
  "extra",
);
eq(retryProblem(stage("a", { extra: 3, wait: 600 })), undefined, "longest wait");
for (const extra of [0, 4, 1.5]) eq(retryProblem(stage("a", { extra, wait: 30 })), "Số lần thử lại từ 1 đến 3", `extra ${extra}`);
for (const wait of [-1, 601, 0.5]) eq(retryProblem(stage("a", { extra: 1, wait })), "Thời gian chờ trước khi thử lại từ 0 đến 600 giây", `wait ${wait}`);
eq(retryProblem(stage("a", {})), "Số lần thử lại từ 1 đến 3", "a file with an empty policy");
eq(retryProblem(stage("a", DEFAULT_RETRY, { mode: "manual" })), "Giai đoạn chờ người không tự thử lại", "manual");
eq(retryProblem(stage("a", undefined, { mode: "manual" })), undefined, "manual with none");
eq(workflowProblems(flow("w", [stage("a", { extra: 4, wait: 30 })]), [role]), ["Số lần thử lại từ 1 đến 3: A"], "a problem of the workflow");

// what is sent: the policy, with the two fields alone, and no key where there is none
eq(cleanRetry({ extra: 2, wait: 5, more: 1 } as Retry), { extra: 2, wait: 5 }, "clean");
const sent = (w: typeof plain) => hostImport({ roles: [], workflows: [w] }).workflows[0].stages as { steps: object[] }[];
eq(sent(retried)[0].steps[0], { id: "one", role: "dev", task: "t", retry: DEFAULT_RETRY }, "sent");
eq(Object.keys(sent(plain)[0].steps[0]), ["id", "role", "task"], "no key");
eq((putArgs(retried, [role], undefined).workflow as unknown as typeof retried).stages[0].steps[0].retry, DEFAULT_RETRY, "put");

// a policy makes the host's copy a graph, as a condition does (17.1, AC29)
eq(sameWorkflow(plain, { ...retried, id: "plain", name: "plain" }), false, "a policy is a difference");
eq(putChanges(retried, { ...plain, id: "retried", name: "retried" }).becomesGraph, true, "asked");
eq(putChanges(retried, retried, true).becomesGraph, undefined, "asked once");
const long = "Quy trình có {n} nút. Tự thử lại chỉ dùng được khi có tối đa 200 nút.";
eq([tooBig(retried, false, 200), tooBig(retried, false, 201), tooBig(plain, false, 201)], [undefined, long, undefined], "200 nodes");
const both = flow("both", [stage("s1", DEFAULT_RETRY), stage("s2", undefined, { condition: { fact: "stage", stage: "s1", is: "ran" } })]);
eq(tooBig(both, false, 201), "Quy trình có {n} nút. Điều kiện chỉ dùng được khi có tối đa 200 nút.", "the condition's sentence first");

// a host without the cap takes no policy (17.8)
eq(fillLook({ state: "absent", retries: true }).retries, true, "cap");
eq("retries" in fillLook({ state: "absent" }), false, "no cap");
const look = (retries: boolean) => ({ look: fillLook({ state: "absent", roles: [], conditions: true, ...(retries && { retries }) }) });
const cannot = "Host này không tự thử lại được: cần ikeTerm mới hơn, hoặc máy đó không xác nhận được chương trình cũ đã dừng.";
eq([noRetries(look(true)), noRetries(look(false))], [undefined, cannot], "off");
eq(noRetries(null), "Đang đọc…", "reading");
eq(hostLine(look(false), retried, false, [role]), { key: cannot, put: false }, "no put");
eq(hostLine(look(false), plain, false, [role]).put, true, "a plain workflow goes as before");
eq(hostLine(look(true), retried, false, [role]).put, true, "with the cap");

// the first hand-over leaves it here, and says so (17.9)
const taken = importable({ roles: [role], workflows: [plain, retried] });
eq([taken.workflows.map((w) => w.id), taken.retried, taken.conditional], [["plain"], ["retried"], []], "left out");
const vi = (key: string, p?: Record<string, string | number>) => translate("vi", key, p);
eq(
  leftHere(vi, stayedFrom("local", taken), { workflows: [plain, retried] }),
  'Chưa chuyển lên host vì có tự thử lại: retried. Dùng "Lưu lên host" ở từng quy trình.',
  "said",
);

// the count down of a wait (AC43)
const at = "2026-12-30T01:00:45Z";
const now = Date.parse("2026-12-30T01:00:00Z");
eq(
  [0, 500, 44_000, 45_000, 90_000].map((ms) => secondsLeft({ at, wait: 45 }, now + ms)),
  [45, 45, 1, 0, 0],
  "left",
);
eq(secondsLeft({ at, wait: 30 }, now), 30, "a clock that is behind never shows more than the wait");
eq(secondsLeft({ at: "?", wait: 30 }, now), 0, "a time nobody can read");
eq(
  [600, 65, 1, 0].map((s) => countdownWord(vi, s)),
  ["còn 10:00", "còn 01:05", "còn 00:01", "chờ tới lượt"],
  "words",
);
eq(
  (["failed", "lost"] as const).map((after) => retryLine(vi, { attempt: 2, after, at, wait: 45 })),
  ["Tự thử lại lần 2 sau khi hỏng", "Tự thử lại lần 2 sau khi mất liên lạc"],
  "why",
);

// one timer for all that wait, and none while nothing does
const real = { set: globalThis.setInterval, clear: globalThis.clearInterval };
const running = new Map<number, () => void>();
let made = 0;
globalThis.setInterval = ((run: () => void) => (running.set(++made, run), made)) as unknown as typeof setInterval;
globalThis.clearInterval = ((id: number) => void running.delete(id)) as unknown as typeof clearInterval;
let told = 0;
eq(running.size, 0, "none before");
const [one, two] = [onSecond(() => told++), onSecond(() => told++)];
running.forEach((run) => run());
eq([running.size, told], [1, 2], "one timer for both");
one();
eq(running.size, 1, "while one waits");
two();
eq(running.size, 0, "none after");
onSecond(() => {})();
eq([made, running.size], [2, 0], "and again");
// none while nothing waits: a time that is over starts no timer, and one that comes ends it
let clock = now;
let seen = 0;
untilDue(
  { at, wait: 45 },
  () => seen++,
  () => now + 46_000,
)();
eq([made, running.size], [2, 0], "over already");
const stop = untilDue(
  { at, wait: 45 },
  () => seen++,
  () => clock,
);
clock = now + 44_000;
running.forEach((run) => run());
eq([running.size, seen], [1, 1], "a second to go");
clock = now + 45_000;
running.forEach((run) => run());
eq([running.size, seen], [0, 2], "due: told, and no timer");
stop();
globalThis.setInterval = real.set;
globalThis.clearInterval = real.clear;

console.log("retry: ok");
