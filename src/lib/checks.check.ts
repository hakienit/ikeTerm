// Run: node --experimental-strip-types src/lib/checks.check.ts
// @ts-expect-error The project has no @types/node. Node runs this file.
import { readFileSync } from "node:fs";
import type { CheckEvent, CheckList, CheckResults, CheckRun, HostStatus } from "@/types";
import {
  addCheckProblem,
  checkSuggestions,
  arrived,
  networkLine,
  noFenceWords,
  runsNone,
  fenceHelp,
  noRunWords,
  fillChecks,
  formOf,
  formOk,
  isEmpty,
  MAX_CHECKS,
  newRow,
  noNetwork,
  prepareProblem,
  rowProblem,
  sameForm,
  suggestion,
  toSave,
  visibleCommand,
  voidWhy,
  ago,
  anyOpen,
  canRunRequired,
  requiredNames,
  changedWords,
  checksGate,
  duration,
  fillResults,
  gateOfError,
  headline,
  isCheckEvent,
  isRunEnd,
  keptOutput,
  metaLine,
  notes,
  reader,
  rowState,
  runLocked,
  STATE_WORD,
  withRuns,
} from "./checks.ts";
import { en } from "./en.ts";
import { moveStage as moved } from "./framework.ts";
import { translate } from "./translate.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
// a sentence with no line in en.ts fails here
const tr = (key: string, params?: Record<string, string | number>) => {
  if (!(key in en)) throw new Error(`no English for: ${key}`);
  return translate("vi", key, params);
};

const list: CheckList = {
  id: "cl-1",
  repo: "/r/app",
  checks: [{ name: "test", command: "npm test", minutes: 10, required: true }],
  prepare: "npm ci",
  state: "approved",
  approvedAt: "2026-12-25T00:00:00Z",
};

// what is saved goes back as it came, with the canFence the question showed
eq(toSave("/r/app", formOf(list), true), { repo: "/r/app", checks: list.checks, prepare: "npm ci", canFence: true }, "round trip");
eq(sameForm(formOf(list), formOf(list)), true, "row ids do not make a form unsaved");
const edit = (patch: object, prepare = "npm ci") => ({ checks: [{ ...formOf(list).checks[0], ...patch }], prepare });
eq(sameForm(edit({ command: " npm test " }, " npm ci "), formOf(list)), true, "spaces at the ends are not a change");
for (const [what, patch] of [
  ["command", { command: "npm t" }],
  ["minutes", { minutes: "11" }],
  ["required", { required: false }],
  ["name", { name: "unit" }],
] as const)
  eq(sameForm(edit(patch), formOf(list)), false, `a changed ${what} is unsaved`);
eq(sameForm(edit({}, ""), formOf(list)), false, "a changed preparing command is unsaved");
const two = { checks: [newRow("a", "x"), newRow("b", "y")], prepare: "" };
eq(sameForm({ ...two, checks: moved(two.checks, 0, 1) }, two), false, "a new order is unsaved");
eq(
  [moved([1, 2, 3], 2, -1), moved([1, 2], 0, -1), moved([1, 2], 1, 1)],
  [
    [1, 3, 2],
    [1, 2],
    [1, 2],
  ],
  "move",
);

// the removal is an empty form
eq(toSave("/r/app", formOf(null), false), { repo: "/r/app", checks: [], prepare: null, canFence: false }, "removal");
eq([isEmpty(formOf(null)), isEmpty(formOf(list))], [true, false], "empty");

// AC2: the guessed commands, as unsaved rows
const guess = suggestion({ install: "npm ci", test: "npm test" });
eq(toSave("/r", guess, false).checks, [{ name: "test", command: "npm test", minutes: 10, required: true }], "test guess");
eq(guess.prepare, "npm ci", "install guess is the preparing command");
eq([isEmpty(suggestion({ install: null, test: null })), isEmpty(suggestion(null))], [true, true], "nothing guessed");

// limits
const row = (patch: object) => [{ ...newRow("test", "npm test"), ...patch }];
const bad = (patch: object) => rowProblem(tr, row(patch), 0);
eq(bad({}), null, "a good row");
eq(bad({ name: " " }), "Đặt tên cho kiểm tra.", "no name");
eq(bad({ name: "x".repeat(41) }), "Tên dài tối đa 40 ký tự.", "long name");
eq(bad({ name: "ế".repeat(40) }), null, "40 characters, not bytes");
eq(bad({ command: "" }), "Nhập lệnh cho kiểm tra.", "no command");
eq(bad({ command: "ế".repeat(334) }), "Lệnh dài tối đa 1000 byte.", "1002 bytes");
for (const minutes of ["0", "61", "1.5", "", "abc", "-1"]) eq(bad({ minutes }), "Thời gian tối đa từ 1 đến 60 phút.", `minutes ${minutes}`);
for (const minutes of ["1", "60", " 5 "]) eq(bad({ minutes }), null, `minutes ${minutes}`);
const twice = [newRow("Test", "a"), newRow("test ", "b")];
eq([rowProblem(tr, twice, 0), rowProblem(tr, twice, 1)], [null, "Hai kiểm tra trùng tên."], "the second of a name, whatever its case");
eq(prepareProblem(tr, { checks: [], prepare: "npm ci" }), "Lệnh chuẩn bị cần ít nhất một kiểm tra.", "preparing command alone");
eq([formOk(tr, formOf(list)), formOk(tr, formOf(null)), formOk(tr, { checks: [], prepare: "x" })], [true, true, false], "form");
const many = (n: number) => ({ checks: Array.from({ length: n }, (_, i) => newRow(`c${i}`, "x")), prepare: "" });
eq([formOk(tr, many(MAX_CHECKS)), formOk(tr, many(MAX_CHECKS + 1))], [true, false], "ten checks");

eq(
  fillChecks({ canFence: true, canRun: true, os: "linux", repo: "/r/app", lists: [list] }),
  { canFence: true, canRun: true, os: "linux", repo: "/r/app", lists: [list] },
  "answer",
);
eq(fillChecks(undefined), { canFence: false, canRun: false, os: null, repo: null, lists: [] }, "no answer");
eq(fillChecks({ os: null }).os, null, "a host that does not say its system");

// AC54 (10.7): only a Linux host that runs no check has its own words
const AC10 = "Host này chưa chạy được kiểm tra. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.";
eq(
  ["linux", "macos", "windows", null, undefined, "Linux"].map(noRunWords),
  ["Kiểm tra có hàng rào chưa chạy được trên máy Linux này ở bản này.", AC10, AC10, AC10, AC10, AC10],
  "the words for a host that runs no check",
);
// a Linux host that cannot fence says what may be in the way; another system says nothing more
eq(
  ["linux", "macos", "windows", null, undefined, "Linux"].map((os) => fenceHelp(os, false)),
  ["Trên Linux, bubblewrap có thể chưa được cài hoặc đang bị AppArmor chặn. Cách mở: Cài đặt › Agent, mục Sandbox.", null, null, null, null, null],
  "the help of the fence warning",
);
eq(
  ["linux", "macos"].map((os) => fenceHelp(os, true)),
  ["Sandbox đang tắt trong Cài đặt › Agent.", "Sandbox đang tắt trong Cài đặt › Agent."],
  "the switch is named before anything else",
);
eq(
  [runsNone(false, "linux"), runsNone(true, "linux"), runsNone(false, "windows"), runsNone(false, null)],
  [true, false, false, false],
  "only a Linux host runs none for good",
);
const [mine, theirs] = ["local", "h1"].map(noFenceWords);
eq([mine.slice(0, 7), theirs.slice(0, 8), mine.slice(7) === theirs.slice(8)], ["Máy này", "Host này", true], "the warning names the machine");
for (const key of [mine, theirs]) tr(key);
// AC63: the last line of the approval question
eq(
  [
    networkLine(true, true, "linux"),
    networkLine(true, false, "macos"),
    networkLine(true, false, "linux"),
    networkLine(false, true, null),
    networkLine(false, false, null),
  ],
  [
    "Lệnh kiểm tra chạy trong hàng rào, và có thể kết nối tới các tên miền được phép trong Cài đặt.",
    "Lệnh kiểm tra chạy trong hàng rào và không có mạng.",
    null,
    null,
    null,
  ],
  "the network line",
);
for (const key of [
  fenceHelp("linux", false)!,
  fenceHelp("linux", true)!,
  noRunWords("linux"),
  noRunWords(null),
  networkLine(true, true, null)!,
  networkLine(true, false, null)!,
])
  tr(key);

// a save with no answer: the list read again says whether it arrived
const sent = toSave("/r/app", formOf(list), true);
eq(arrived(sent, list), true, "the sent list is held");
eq(arrived(sent, { ...list, state: "void", void: "fence" }), false, "held but not approved");
eq(arrived({ ...sent, prepare: null }, list), false, "another list is held");
eq([arrived(sent, null), arrived(toSave("/r/app", formOf(null), true), null)], [false, true], "no list: only a removal arrived");

// what the question shows of a command: nothing in it is invisible
eq(visibleCommand("npm run test\ufe0f a\u200cb\u200dc\u202e"), "npm run test⟨U+FE0F⟩ a⟨U+200C⟩b⟨U+200D⟩c⟨U+202E⟩", "hidden characters of a command are marked");
eq(visibleCommand("npm run test -- -t 'Việt'"), "npm run test -- -t 'Việt'", "a plain command is as written");

// ---- V4-3: the part on a Việc and a Task ----
const NOW = Date.parse("2026-12-27T10:00:00Z");
const run = (patch: Partial<CheckRun> = {}): CheckRun => ({
  id: "r1",
  name: "test",
  command: "npm test",
  state: "passed",
  askedAt: "2026-12-27T09:56:00Z",
  startedAt: "2026-12-27T09:56:15Z",
  endedAt: "2026-12-27T09:56:57Z",
  exitCode: 0,
  fenced: true,
  ...patch,
});
const results = (patch: Partial<CheckResults> = {}): CheckResults => ({
  repo: "/r/app",
  list,
  checks: [
    { name: "test", required: true, run: run() },
    { name: "lint", required: false, run: null },
  ],
  prepare: null,
  ...patch,
});
const one = (r: CheckRun | null, required = true) => results({ checks: [{ name: "test", required, run: r }] });

// the gate (10.7): no flag draws nothing, `checks` alone (V4-1) does not open it, only `false` is an old host; another host is asked
const status = (checksRun?: boolean | null) => ({ checksRun }) as HostStatus;
eq(
  [
    checksGate(null, true),
    checksGate(status(undefined), true),
    checksGate(status(undefined), false),
    checksGate(status(null), true),
    checksGate(status(false), true),
    checksGate(status(true), true),
    checksGate(status(null), false),
    checksGate(status(false), false),
  ],
  ["down", null, null, "down", "old", "go", "go", "go"],
  "gate",
);
eq(checksGate({ checks: true } as HostStatus, true), null, "V4-1's flag opens nothing");
eq(["host_too_old", "no_host", "host_stopping", "internal"].map(gateOfError), ["old", "down", "down", null], "refusals");

// AC27: what makes it read again, and nothing else
eq(
  [
    isCheckEvent({ hostId: "local", folder: "/r/app" }, "local", "/r/app"),
    isCheckEvent({ hostId: null, folder: "/r/app/" }, "local", "/r/app"),
    isCheckEvent({ hostId: "h1", folder: "/r/app" }, "local", "/r/app"),
    isCheckEvent({ hostId: "local", folder: "/r/other" }, "local", "/r/app"),
    isCheckEvent({ hostId: "local", folder: "/r/app" }, "local", null),
  ],
  [true, true, false, false, false],
  "a check event of this folder",
);
const ended = (kind: string, cwd = "/r/app", hostId?: string) => isRunEnd({ kind, hostId, task: { cwd } }, "local", "/r/app");
eq(
  [
    ended("execution.exited"),
    ended("execution.lost"),
    ended("execution.running"),
    ended("task.updated"),
    ended("execution.exited", "/r/x"),
    ended("execution.exited", "/r/app", "h1"),
  ],
  [true, true, false, false, false, false],
  "only the end of a lần chạy here",
);
{
  let reads = 0;
  const gates: (() => void)[] = [];
  const read = reader(() => new Promise<void>((done) => (reads++, gates.push(done))));
  const tick = () => new Promise((r) => setTimeout(r, 0));
  void read(false);
  void read(false); // StrictMode's second effect shares it
  eq(reads, 1, "one read on open");
  gates.shift()!();
  await tick();
  eq(reads, 1, "nothing follows by itself");
  void read(true);
  void read(true);
  void read(true); // told twice while one is out: one more, not two
  gates.shift()!();
  await tick();
  eq(reads, 3, "one out, one queued");
  gates.shift()!();
  await tick();
  eq(reads, 3, "and no more");
  void read(false);
  void read(true);
  void read(false); // a caller who only shares does not take back what was told
  gates.shift()!();
  await tick();
  eq(reads, 5, "still one queued");
  gates.shift()!();
  await tick();
}

// state words: "Cũ" over a result that no longer counts, never run, and a state from a newer host
eq(
  [
    rowState(null),
    rowState(run()),
    rowState(run({ stale: "content" })),
    rowState(run({ state: "failed", stale: "self" })),
    rowState(run({ state: "stopped", stale: "content" })),
  ],
  ["never", "passed", "stale", "stale", "stopped"],
  "row state",
);
eq(rowState(run({ state: "novel" as CheckRun["state"] })), "refused", "an unknown state");

// the header badge, and only required checks count
eq(headline(results()), { kind: "met" }, "the optional one does not count");
eq(headline(one(run({ stale: "approval" }))), { kind: "unmet", count: 1 }, "Cũ does not count");
eq(headline(one(null)), { kind: "unmet", count: 1 }, "never run does not count");
eq(headline(one(run({ state: "running" }))), { kind: "open" }, "something goes");
eq(headline(results({ prepare: run({ name: "", state: "waiting" }) })), { kind: "open" }, "the preparing command goes too");
eq(headline(one(run({ state: "failed" }), false)), null, "nothing required: nothing to say");

// locks: by the list and the folder, never by why an old run was refused
eq(
  [
    runLocked(results()),
    runLocked(results({ list: { ...list, state: "void" } })),
    runLocked(results({ folderGone: true })),
    runLocked(one(run({ state: "refused", reason: "approval" }))),
  ],
  [false, true, true, false],
  "locks",
);
eq([anyOpen(results()), anyOpen(results({ prepare: run({ state: "running" }) }))], [false, true], "open rows");

eq([duration(tr, 42_000), duration(tr, 600_000), duration(tr, 72_000), duration(tr, -5)], ["42 giây", "10 phút", "1 phút 12 giây", "0 giây"], "durations");
eq(
  [ago(tr, "2026-12-27T09:59:30Z", NOW), ago(tr, "2026-12-27T09:57:00Z", NOW), ago(tr, "2026-12-26T14:00:00Z", NOW), ago(tr, "junk", NOW)],
  ["vừa xong", "3 phút trước", "20 giờ trước", "vừa xong"],
  "how long ago",
);

const meta = (patch: Partial<CheckRun>) => metaLine(tr, run(patch), 10, NOW);
eq(meta({}), "42 giây · 3 phút trước", "passed");
eq(meta({ passedAfterFail: true }), "42 giây · 3 phút trước · đạt sau khi từng không đạt trên cùng nội dung", "passed after a fail");
eq(meta({ state: "failed", exitCode: 1 }), "mã thoát 1 · 42 giây · 3 phút trước", "failed");
eq(meta({ state: "failed", exitCode: undefined }), "3 phút trước", "a program that did not start has no code");
eq(meta({ state: "timeout", startedAt: "2026-12-27T09:46:57Z" }), "dừng sau 10 phút · 3 phút trước", "timeout");
eq(meta({ state: "timeout", startedAt: undefined }), "3 phút trước", "no start: no time to say");
eq(meta({ state: "stopped", startedAt: undefined }), "3 phút trước", "stopped while it waited");
eq(meta({ state: "running", endedAt: undefined, startedAt: "2026-12-27T09:58:48Z" }), "1 phút 12 giây · tối đa 10 phút", "running");
eq(meta({ stale: "content" }), "lần trước: Đạt · 3 phút trước", "stale");
eq(
  ["run", "check", "port", "place", undefined, "quota"].map((waitsFor) => meta({ state: "waiting", waitsFor: waitsFor as CheckRun["waitsFor"] })),
  ["Chờ lần chạy trong thư mục kết thúc", "Chờ host rảnh: mỗi lúc một kiểm tra", "Chờ cổng đã khai được trả lại", "Chờ chỗ chạy", "", ""],
  "why it waits",
);
eq(metaLine(tr, null, 10, NOW), "", "never run");

const said = (patch: Partial<CheckRun>, r: Partial<CheckResults> = {}) => notes(tr, run(patch), results(r)).map((n) => n.text);
eq(said({}), [], "a fresh pass says nothing");
eq(
  (["approval", "command", "self", "run", "content"] as const).map((stale) => said({ stale })[0]),
  [
    "Danh sách phải duyệt lại, nên kết quả này không còn được tính.",
    "Lệnh trong danh sách đã đổi từ lần chạy đó.",
    "Lệnh đã đổi file, hoặc không đo lại được nội dung.",
    "Một lần chạy đã bắt đầu trong lúc kiểm tra chạy.",
    "Nội dung thư mục đã đổi sau lần kiểm tra này.",
  ],
  "why it is Cũ",
);
eq(said({ stale: "unmeasured" }, { unmeasured: "Git không nhận tệp x\u202e." }), ["Git không nhận tệp x⟨U+202E⟩."], "the host's sentence, nothing hidden");
eq(said({ stale: "unmeasured" }), ["Không đo được nội dung thư mục."], "none from the host");
eq(notes(tr, run({ state: "refused", message: "Thư mục không còn." }), results()), [{ tone: "warn", text: "Thư mục không còn." }], "refused");
eq(notes(tr, run({ state: "failed", exitCode: undefined, message: "Không khởi động được pnpm." }), results())[0].tone, "error", "program");
eq(said({ fenced: false }), ["Lệnh đã chạy với toàn quyền của bạn trên máy đó."], "unfenced");
eq(said({ fenced: false, state: "running", endedAt: undefined }), [], "not said of a run that goes");
eq(said({ state: "stopped", reason: "stop" }), ["Đã dừng cùng mọi việc tự động."], "stopped with all automatic work");
eq(said({ state: "stopped" }), [], "the owner's own stop says no more than Đã dừng");
eq(said({ state: "lost" }), ["Host khởi động lại khi lệnh đang chạy. Không tự chạy lại."], "lost");
eq(said({ flagged: ["package\u200b.json"] }), ["Tác tử đã sửa package⟨U+200B⟩.json: nó quyết định kiểm tra chạy gì."], "flagged");

// AC26: the output is plain text with its control characters seen, and a tag and an address are text
const out = keptOutput(tr, run({ output: "\u001b[31m<img src=x> https://e.invalid\rx\n\tok", outputBytes: 300_000 }));
eq(out.text, "⟨U+001B⟩[31m<img src=x> https://e.invalid⟨U+000D⟩x\n\tok", "plain text");
eq(out.note, "40 B cuối trong 293 KiB đầu ra, đã lọc khóa bí mật. Mở ra ở dòng cuối.", "the last part of it");
eq(keptOutput(tr, run({ output: "ok", outputBytes: 60 })).note, "Toàn bộ đầu ra, đã lọc khóa bí mật.", "all of it");
const sized = (outputBytes: number) => keptOutput(tr, run({ output: "ok", outputBytes })).note!.startsWith("Toàn bộ");
eq([sized(8192), sized(8193)], [true, false], "whole up to 8 KiB");
eq(keptOutput(tr, run({ outputKept: false })), { note: "Không giữ đầu ra: không lọc được khóa bí mật trong đó.", text: null }, "not kept");
eq(keptOutput(tr, run()), { note: null, text: null }, "nothing printed");

eq(changedWords(tr, null, results()), "", "the first read says nothing");
eq(changedWords(tr, one(run({ state: "running" })), one(run({ state: "failed" }))), "test: Không đạt", "a changed word is told");
eq(changedWords(tr, results(), results()), "", "nothing changed");
const hidden = (r: CheckRun) => results({ checks: [{ name: "te\u202est", required: true, run: r }] });
eq(changedWords(tr, hidden(run({ state: "running" })), hidden(run())), "te⟨U+202E⟩st: Đạt", "nothing hidden in the name that is read out");

const waiting = run({ id: "r2", state: "waiting" });
eq(withRuns(results(), [waiting]).checks[0].run, waiting, "the answer of a press is shown");
eq(withRuns(one(run({ id: "r2", state: "running" })), [waiting]).checks[0].run?.state, "running", "a later read of that run stays");
eq(withRuns(results(), [run({ id: "p1", name: "", state: "waiting" })]).prepare?.id, "p1", "the preparing command");

eq(
  ["toString", "constructor"].map((state) => rowState(run({ state: state as CheckRun["state"] }))),
  ["refused", "refused"],
  "no inherited name is a state",
);
eq(fillResults(undefined), { repo: null, list: null, checks: [], prepare: null }, "no answer");

for (const word of Object.values(STATE_WORD)) tr(word);

// the wire shapes the host, this page and the mock share
const wire = JSON.parse(readFileSync(new URL("./check_fixtures.json", import.meta.url), "utf8")) as {
  folder: string;
  pageEvent: { name: string; payload: CheckEvent };
  runs: Record<string, CheckRun>;
  results: Record<string, CheckResults>;
};
for (const [name, answer] of Object.entries(wire.results)) eq(fillResults(answer), answer, `${name} is read as it is`);
eq(isCheckEvent(wire.pageEvent.payload, "local", wire.folder), true, "the push of the fixture");
for (const [name, r] of Object.entries(wire.runs)) {
  const shown = notes(tr, r, results()).map((n) => n.text);
  if (r.message) eq(shown[0], r.message, `${name}: the host's sentence as it came`);
  if (r.stale) eq([rowState(r), shown.length > 0], ["stale", true], `${name}: Cũ, and why`);
  if (r.waitsFor) eq(metaLine(tr, r, 10, NOW) !== "", true, `${name}: why it waits`);
  metaLine(tr, r, 10, NOW);
  keptOutput(tr, r);
}
const all = Object.values(wire.runs);
const seen = (pick: (r: CheckRun) => string | undefined) => [...new Set(all.map(pick).filter(Boolean))].sort();
eq(
  seen((r) => r.state),
  ["failed", "lost", "passed", "refused", "running", "stopped", "timeout", "waiting"],
  "every state",
);
eq(
  seen((r) => r.reason),
  ["approval", "fence", "folder", "gone", "port", "prepare", "program", "stop", "unmeasured"],
  "every reason",
);
eq(
  seen((r) => r.stale),
  ["approval", "command", "content", "run", "self", "unmeasured"],
  "every stale",
);
eq(
  seen((r) => r.waitsFor),
  ["check", "place", "port", "run"],
  "every wait",
);
eq([headline(wire.results.approved), runLocked(wire.results.void), runLocked(wire.results.folderGone)], [{ kind: "unmet", count: 1 }, true, true], "results");
// "Chạy kiểm tra" beside the close question
eq(
  [
    canRunRequired(wire.results.approved),
    canRunRequired(wire.results.void),
    canRunRequired(wire.results.folderGone),
    canRunRequired(wire.results.outsideGit),
    canRunRequired(results({ checks: [{ name: "test", required: false, run: null }] })),
  ],
  [true, false, false, false, false],
  "only a list that can run and requires a check",
);
// only the required names of the approved list go to the host
const listed = (required: boolean, name: string) => ({ name, command: `npm run ${name}`, minutes: 5, required });
const mixed = { ...wire.results.approved.list!, checks: [listed(true, "test"), listed(false, "lint"), listed(true, "e2e")] };
eq([requiredNames(results({ list: mixed })), requiredNames(results({ list: null }))], [["test", "e2e"], []], "required names");
eq(fillResults(results({ folderGone: true, unmeasured: "x" })), results({ folderGone: true, unmeasured: "x" }), "answer");

// ports of a check (10.7): typed by any separator, sent by number and sorted, left out when there is none
const withPorts = (ports: string) => ({ prepare: "", checks: [{ ...newRow("e2e", "npm run e2e"), ports }] });
const sentPorts = (ports: string) => toSave("/r/app", withPorts(ports), true).checks[0].localPorts;
eq(sentPorts("5173, 4173  65535,1024"), [1024, 4173, 5173, 65535], "sorted by number");
eq("localPorts" in toSave("/r/app", withPorts(" , "), true).checks[0], false, "no port, no key");
eq(sameForm(withPorts("5173,4173"), withPorts("4173, 5173")), true, "the order typed changes nothing");
eq(sameForm(withPorts(""), withPorts("4173")), false, "a port is a change");
eq(formOf({ ...list, checks: [{ ...list.checks[0], localPorts: [4173, 5173] }] }).checks[0].ports, "4173, 5173", "a stored list's ports");
const problem = (ports: string) => rowProblem(tr, withPorts(ports).checks, 0);
const tooMany = Array.from({ length: 21 }, (_, i) => 2000 + i).join(",");
eq(problem(tooMany.slice(0, tooMany.lastIndexOf(","))), null, "20 ports");
eq(problem("1024 65535"), null, "both ends");
eq(problem(tooMany), "Mỗi kiểm tra mở tối đa 20 cổng.", "21 ports");
for (const bad of ["1023", "65536", "41a3", "4173.5", "-4173", "1e4"]) eq(problem(bad), "Cổng phải từ 1024 đến 65535.", bad);
eq(problem("4173, 04173"), "Một cổng được khai hai lần.", "twice, by number");

// no network (10.7): a sentence under the row, never for a command that ran with no fence, and the state word stays
const cut = wire.runs.noNetwork;
eq([rowState(cut), noNetwork(cut), noNetwork(wire.runs.passed), noNetwork({ ...cut, fenced: false })], ["passed", true, false, false], "no network");
eq(notes(tr, cut, results()).length, 1, "one sentence for it");

// why a list is to be approved again (11.4): every known word has its own sentence, with its English; an unknown one says nothing
const whys = (["fence", "changed", "network"] as const).map((r) => voidWhy(r)!);
eq(new Set(whys).size, 3, "three reasons, three sentences");
for (const why of whys) tr(why);
eq([voidWhy(undefined), voidWhy("later" as never), voidWhy("toString" as never)], [null, null, null], "an unknown word");

// the checks a stage requires (13.1): the limits and sentences of a repo's list
const ten = Array.from({ length: 10 }, (_, i) => `c${i}`);
eq(addCheckProblem(tr, ["test"], " lint "), null, "a second name");
eq(
  [
    addCheckProblem(tr, [], " "),
    addCheckProblem(tr, ["Test"], "test"),
    addCheckProblem(tr, [], "x".repeat(41)) !== null,
    addCheckProblem(tr, ten, "c") !== null,
  ],
  [tr("Đặt tên cho kiểm tra."), tr("Hai kiểm tra trùng tên."), true, true],
  "what cannot be added",
);
// the host's set of hidden characters, one of each kind; a space, an accent and an emoji pass
const ofKind = [0, 9, 0x7f, 0x85, 0xa0, 0xad, 0x34f, 0x61c, 0x115f, 0x17b5, 0x180e, 0x200b, 0x200d, 0x2003, 0x2028, 0x202e, 0x2060, 0x206f, 0x2800];
for (const code of [...ofKind, 0x3000, 0x3164, 0xfe0f, 0xfeff, 0xffa0, 0xfffb, 0xe0001, 0xe01ef])
  eq(addCheckProblem(tr, [], `a${String.fromCodePoint(code)}b`), tr("Tên hoặc lệnh có ký tự ẩn: gõ lại bằng tay."), `U+${code.toString(16)}`);
for (const name of ["kiểm tra", "e2e: web", "✅ lint", "a\u2065b"]) eq(addCheckProblem(tr, [], name), null, name);

eq(checkSuggestions(["lint", "Test", "test", "e2e", "bad\u200b"], ["E2E"], ""), ["lint", "Test"], "each once, not the chosen, none hidden");
eq(checkSuggestions(["lint", "Test"], [], " es "), ["Test"], "what is typed narrows");

console.log("checks ok");
