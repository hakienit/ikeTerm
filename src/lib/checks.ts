// The check list of a repo and its approval (docs/v4-quality-gates-spec.md section 11, V4-1): the form, what makes it unsaved, the limits and
// what is sent. Pure code (no Tauri): src/lib/checks.check.ts runs it under node. The host owns the list and splits each command into arguments;
// nothing here does.
// The second half is the "Kiểm tra" part of a Việc and a Task (V4-3, AC25 to AC29): what a run reads as, when the host is asked, what is off.
import type { CheckList, CheckResults, CheckRun, CheckSave, CheckStale, ChecksOk, CheckState, HostStatus, RepoScripts } from "@/types";
import type { Tr } from "./automaticStop.ts";
import { hasHidden, visible } from "./transcript.ts";
import { LOCAL_HOST } from "./workflows.ts";

/** `visible`, and marking the three it lets through for text a person writes: in a command they only hide. */
export const visibleCommand = (command: string): string =>
  visible(command).replace(/\u200c|\u200d|\ufe0f/g, (c) => `⟨U+${c.codePointAt(0)!.toString(16).toUpperCase()}⟩`);

export const MAX_CHECKS = 10;
const MAX_NAME = 40;
const MAX_COMMAND = 1000;
const MAX_MINUTES = 60;
// the host's limits for the ports of one check (10.7)
const MAX_PORTS = 20;
const MIN_PORT = 1024;
const MAX_PORT = 65535;
/** The preparing command has no time field: the host stops it after this. */
export const PREPARE_MINUTES = 10;

/** `id` keys the row on the screen; it is not sent. `minutes` and `ports` stay the typed text. */
export type CheckRow = { id: number; name: string; command: string; minutes: string; required: boolean; ports: string };
export type CheckForm = { checks: CheckRow[]; prepare: string };

let rows = 0;
export const newRow = (name = "", command = "", minutes = 10, required = true, ports: number[] = []): CheckRow => ({
  id: ++rows,
  name,
  command,
  minutes: String(minutes),
  required,
  ports: ports.join(", "),
});

export const formOf = (list: CheckList | null): CheckForm => ({
  checks: (list?.checks ?? []).map((c) => newRow(c.name, c.command, c.minutes, c.required, c.localPorts)),
  prepare: list?.prepare ?? "",
});

/** What the app guesses for a repo of this machine that has no list (AC2): rows that are not saved. */
export const suggestion = (scripts: RepoScripts | null): CheckForm => ({
  checks: scripts?.test ? [newRow("test", scripts.test)] : [],
  prepare: scripts?.install ?? "",
});

/** The ports as typed, by number, sorted; what is not a whole number reads NaN, which no row may keep. */
const portsOf = (text: string): number[] =>
  text
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((p) => (/^\d+$/.test(p) ? Number(p) : NaN))
    .sort((a, b) => a - b);

export const toSave = (repo: string, form: CheckForm, canFence: boolean): CheckSave => ({
  repo,
  checks: form.checks.map((c) => {
    const localPorts = portsOf(c.ports);
    const check = { name: c.name.trim(), command: c.command.trim(), minutes: Number(c.minutes.trim()), required: c.required };
    return localPorts.length ? { ...check, localPorts } : check;
  }),
  prepare: form.prepare.trim() || null,
  canFence,
});

/** Whether two forms would save the same list. */
export const sameForm = (a: CheckForm, b: CheckForm): boolean => JSON.stringify(toSave("", a, false)) === JSON.stringify(toSave("", b, false));

/** A form with nothing in it: saving it removes the list. */
export const isEmpty = (form: CheckForm): boolean => !form.checks.length && !form.prepare.trim();

const bytes = (text: string) => new TextEncoder().encode(text).length;

/** Why a check's name cannot stand beside `others`, or null. Hidden characters are the host's to refuse. */
function nameProblem(tr: Tr, name: string, others: string[]): string | null {
  const n = name.trim();
  if (!n) return tr("Đặt tên cho kiểm tra.");
  if ([...n].length > MAX_NAME) return tr("Tên dài tối đa {count} ký tự.", { count: MAX_NAME });
  if (others.some((o) => o.trim().toLowerCase() === n.toLowerCase())) return tr("Hai kiểm tra trùng tên.");
  return null;
}

/**
 * Why a name cannot be added to the checks a stage requires (V4-5, 13.1), or null. The limits are those of a repo's list, and a hidden
 * character is refused here by the host's rule: these names reach a host only later.
 */
export function addCheckProblem(tr: Tr, names: string[], typed: string): string | null {
  if (names.length >= MAX_CHECKS) return tr("Tối đa {count} kiểm tra.", { count: MAX_CHECKS });
  if (hasHidden(typed.trim())) return tr("Tên hoặc lệnh có ký tự ẩn: gõ lại bằng tay.");
  return nameProblem(tr, typed, names);
}

/** The host's whole rule for a stage's checks: with one list it refuses, the save of the whole workflow goes. */
export const stageChecksOk = (names: string[]): boolean =>
  names.length <= MAX_CHECKS &&
  names.every((n) => n !== "" && n === n.trim() && [...n].length <= MAX_NAME && !hasHidden(n)) &&
  new Set(names.map((n) => n.toLowerCase())).size === names.length;

/** Names to offer for a stage: those of this machine's lists that it does not require yet and that hold what is typed, each once. */
export function checkSuggestions(lists: string[], chosen: string[], typed: string): string[] {
  const taken = new Set(chosen.map((c) => c.toLowerCase()));
  const want = typed.trim().toLowerCase();
  const out: string[] = [];
  for (const name of lists) {
    const key = name.toLowerCase();
    if (taken.has(key) || !key.includes(want) || hasHidden(name)) continue;
    taken.add(key);
    out.push(name);
  }
  // ponytail: the first eight; typing narrows them
  return out.slice(0, 8);
}

/** Why a row cannot be sent, one sentence, or null. The signs a command may not have are the host's to refuse. */
export function rowProblem(tr: Tr, checks: CheckRow[], i: number): string | null {
  const { name, command, minutes } = checks[i];
  const named = nameProblem(
    tr,
    name,
    checks.slice(0, i).map((c) => c.name),
  );
  if (named) return named;
  if (!command.trim()) return tr("Nhập lệnh cho kiểm tra.");
  if (bytes(command.trim()) > MAX_COMMAND) return tr("Lệnh dài tối đa {count} byte.", { count: MAX_COMMAND });
  const m = minutes.trim();
  if (!/^\d+$/.test(m) || Number(m) < 1 || Number(m) > MAX_MINUTES) return tr("Thời gian tối đa từ 1 đến {count} phút.", { count: MAX_MINUTES });
  const ports = portsOf(checks[i].ports);
  if (ports.length > MAX_PORTS) return tr("Mỗi kiểm tra mở tối đa {count} cổng.", { count: MAX_PORTS });
  if (!ports.every((p) => p >= MIN_PORT && p <= MAX_PORT)) return tr("Cổng phải từ {min} đến {max}.", { min: MIN_PORT, max: MAX_PORT });
  if (new Set(ports).size < ports.length) return tr("Một cổng được khai hai lần.");
  return null;
}

/** Why the preparing command cannot be sent, or null. */
export function prepareProblem(tr: Tr, form: CheckForm): string | null {
  const p = form.prepare.trim();
  if (!p) return null;
  if (!form.checks.length) return tr("Lệnh chuẩn bị cần ít nhất một kiểm tra.");
  return bytes(p) > MAX_COMMAND ? tr("Lệnh dài tối đa {count} byte.", { count: MAX_COMMAND }) : null;
}

export const formOk = (tr: Tr, form: CheckForm): boolean =>
  form.checks.length <= MAX_CHECKS && !prepareProblem(tr, form) && form.checks.every((_, i) => !rowProblem(tr, form.checks, i));

/** Whether the list the host holds is the one that was sent, approved: a save whose answer was lost did arrive (11.3). */
export const arrived = (sent: CheckSave, held: CheckList | null): boolean =>
  held ? held.state === "approved" && sameForm(formOf(held), formOf({ ...held, ...sent })) : !sent.checks.length;

/** The answer of host_check_list; a shape that is not one reads as a host with no list and no fence. */
export function fillChecks(answer: unknown): ChecksOk {
  const a = (answer && typeof answer === "object" ? answer : {}) as Partial<ChecksOk>;
  return {
    canFence: a.canFence === true,
    canRun: a.canRun === true,
    os: typeof a.os === "string" ? a.os : null,
    repo: typeof a.repo === "string" ? a.repo : null,
    lists: Array.isArray(a.lists) ? a.lists : [],
  };
}

const VOID_WHY: Record<NonNullable<CheckList["void"]>, string> = {
  fence: "Host này giờ rào được lệnh kiểm tra. Xem lại danh sách rồi duyệt lại.",
  changed: "Danh sách hoặc thư mục repo đã đổi từ lúc duyệt. Xem lại rồi duyệt lại.",
  network: "Danh sách được duyệt trước khi lệnh kiểm tra có quy định về mạng. Xem lại rồi duyệt lại.",
};

/** Why an approval no longer holds (11.4). Null for a word this build does not know: "Cần duyệt lại" then stands alone. */
export const voidWhy = (reason: CheckList["void"]): string | null => (reason && Object.hasOwn(VOID_WHY, reason) ? VOID_WHY[reason] : null);

// ---- running them: the part on a Việc and a Task (V4-3) ----

/** The window event that opens Settings where the check list is (AC28). */
export const OPEN_CHECK_SETTINGS = "iketerm:check-settings";
/** The window event after Settings saved a host's sandbox: whether it fences the checks may have changed. */
export const SANDBOX_SAVED = "iketerm:sandbox-saved";

export type ChecksGate = "old" | "down" | "go";

/** The `host_status` field that says this machine's host runs checks (10.7). Not `checks`: hosts have sent that since V4-1 and run nothing. */
export const CHECKS_RUN_FLAG = "checksRun" satisfies keyof HostStatus;

/**
 * The flag of 10.7: `true` checks run, `false` an old host, `null` the host is not ready, absent (a build with no run commands) nothing is drawn
 * (null). Another host's age is told by the read's own refusal. A `host_status` that fails is a host that is not ready.
 */
export function checksGate(status: HostStatus | null, local: boolean): ChecksGate | null {
  if (!status) return "down";
  const flag = status[CHECKS_RUN_FLAG];
  if (flag === undefined) return null;
  if (!local) return "go";
  return flag === null ? "down" : flag ? "go" : "old";
}

/**
 * 10.7: the words for a host that runs no check. Linux has its own, since a restart does not help there. Every other value, null or
 * none reads as an older host. The value is compared, never shown.
 */
export const noRunWords = (os: unknown): string =>
  os === "linux"
    ? "Kiểm tra có hàng rào chưa chạy được trên máy Linux này ở bản này."
    : "Host này chưa chạy được kiểm tra. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.";

/** What the warning of a host that cannot fence adds: that the sandbox is switched off, else on Linux what may be in the way and where the owner
 * looks. No command: it differs by release. */
export const fenceHelp = (os: unknown, off: boolean): string | null =>
  off
    ? "Sandbox đang tắt trong Cài đặt › Agent."
    : os === "linux"
      ? "Trên Linux, bubblewrap có thể chưa được cài hoặc đang bị AppArmor chặn. Cách mở: Cài đặt › Agent, mục Sandbox."
      : null;

/** The warning that a host cannot fence a check. "Máy này" is this machine only. */
export const noFenceWords = (hostId: string): string =>
  hostId === LOCAL_HOST
    ? "Máy này không rào được lệnh kiểm tra: mã trong thư mục sẽ chạy với toàn quyền của bạn."
    : "Host này không rào được lệnh kiểm tra: mã trong thư mục sẽ chạy với toàn quyền của bạn.";

/** A Linux host that runs no check (WSL among them): nothing runs there, so neither the warning of an unfenced run nor the line of a fence is true. */
export const runsNone = (canRun: boolean, os: unknown): boolean => !canRun && os === "linux";

/** 10.7, AC63: what the question of "Lưu và duyệt" says a fenced check may reach. Null on a host that cannot fence or that `runsNone`. */
export const networkLine = (canFence: boolean, canRun: boolean, os: unknown): string | null => {
  if (!canFence || runsNone(canRun, os)) return null;
  return canRun
    ? "Lệnh kiểm tra chạy trong hàng rào, và có thể kết nối tới các tên miền được phép trong Cài đặt."
    : "Lệnh kiểm tra chạy trong hàng rào và không có mạng.";
};

/** What a refused read says about the host; null: the read itself failed. */
export const gateOfError = (code: string): ChecksGate | null =>
  code === "host_too_old" ? "old" : code === "no_host" || code === "host_stopping" ? "down" : null;

/**
 * One read at a time (AC27). `again`: something was told since the one out was sent, so exactly one more follows it, however many ask. Without it
 * the caller shares the one out (StrictMode's second effect). `read` handles its own failures.
 */
export function reader(read: () => Promise<void>): (again: boolean) => Promise<void> {
  let out: Promise<void> | null = null;
  let more = false;
  return (again) => {
    if (out) {
      more ||= again;
      return out;
    }
    return (out = (async () => {
      try {
        do {
          more = false;
          await read();
        } while (more);
      } finally {
        out = null;
      }
    })());
  };
}

const folderKey = (path: string) => path.replace(/(?<=.)[/\\]+$/, "");

/** A `checks-changed` of this host and folder. */
export const isCheckEvent = (e: { hostId?: string | null; folder: string }, hostId: string, folder: string | null): boolean =>
  folder !== null && (e.hostId ?? LOCAL_HOST) === hostId && folderKey(e.folder) === folderKey(folder);

/** A `task-event` that says a lần chạy in this folder has ended: it may have edited what was checked (AC27). */
export const isRunEnd = (e: { hostId?: string; kind: string; task?: { cwd?: string } }, hostId: string, folder: string | null): boolean =>
  (e.kind === "execution.exited" || e.kind === "execution.lost") &&
  folder !== null &&
  (e.hostId ?? LOCAL_HOST) === hostId &&
  folderKey(e.task?.cwd ?? "") === folderKey(folder);

/** The answer of host_check_results; what is not the shape of one reads as empty. */
export function fillResults(answer: unknown): CheckResults {
  const a = (answer && typeof answer === "object" ? answer : {}) as Partial<CheckResults>;
  return {
    repo: typeof a.repo === "string" ? a.repo : null,
    list: a.list && Array.isArray(a.list.checks) ? a.list : null,
    checks: Array.isArray(a.checks) ? a.checks.filter((c) => c && typeof c.name === "string") : [],
    prepare: a.prepare ?? null,
    ...(a.folderGone && { folderGone: true as const }),
    ...(typeof a.unmeasured === "string" && { unmeasured: a.unmeasured }),
  };
}

/** The runs `check.run` answered with, put in their rows. A row that already reads that run was read later, and stays. */
export function withRuns(results: CheckResults, runs: CheckRun[]): CheckResults {
  const newer = (now: CheckRun | null, name: string) => {
    const run = runs.find((r) => r.name === name);
    return run && run.id !== now?.id ? run : now;
  };
  return { ...results, checks: results.checks.map((c) => ({ ...c, run: newer(c.run, c.name) })), prepare: newer(results.prepare, "") };
}

/** What a row reads as: the run's state, "Cũ" over a result that no longer counts, or never run. */
export type RowState = CheckState | "stale" | "never";

export const STATE_WORD: Record<RowState, string> = {
  never: "Chưa chạy",
  waiting: "Chờ chạy",
  running: "Đang chạy",
  passed: "Đạt",
  failed: "Không đạt",
  timeout: "Quá giờ",
  stopped: "Đã dừng",
  lost: "Mất liên lạc",
  refused: "Không chạy",
  stale: "Cũ",
};

export function rowState(run: CheckRun | null): RowState {
  if (!run) return "never";
  if (run.stale && (run.state === "passed" || run.state === "failed")) return "stale";
  // a state this page does not know does not count, and says no more than that it did not run
  return Object.hasOwn(STATE_WORD, run.state) ? run.state : "refused";
}

export const isOpen = (run: CheckRun | null): boolean => run?.state === "waiting" || run?.state === "running";

/** A check or the preparing command waits or runs: "Chạy kiểm tra" is off. */
export const anyOpen = (r: CheckResults): boolean => isOpen(r.prepare) || r.checks.some((c) => isOpen(c.run));

/** No run can be asked for: the list has to be approved again, or the folder is gone. Never by the reason of an old run. */
export const runLocked = (r: CheckResults): boolean => !!r.folderGone || r.list?.state === "void";

/** "Chạy kiểm tra" beside the question of "Đóng dù chưa đạt" (V4 14.2): the folder is there, and its list stands and requires a check. */
export const canRunRequired = (r: CheckResults): boolean => !runLocked(r) && r.checks.some((c) => c.required) && requiredNames(r).length > 0;
/** What that press sends: the required checks of the approved list, so never a name that is not on it (nor the list's own row). */
export const requiredNames = (r: CheckResults): string[] => (r.list?.checks ?? []).filter((c) => c.required).map((c) => c.name);

/** The header's badge: something goes, this many required checks are not "Đạt", all of them are, or nothing to say. */
export function headline(r: CheckResults): { kind: "open" } | { kind: "unmet"; count: number } | { kind: "met" } | null {
  if (anyOpen(r)) return { kind: "open" };
  const required = r.checks.filter((c) => c.required);
  const count = required.filter((c) => rowState(c.run) !== "passed").length;
  return count ? { kind: "unmet", count } : required.length ? { kind: "met" } : null;
}

export function duration(tr: Tr, ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return tr("{n} giây", { n: s });
  const rest = s % 60;
  return tr("{n} phút", { n: Math.floor(s / 60) }) + (rest ? ` ${tr("{n} giây", { n: rest })}` : "");
}

export function ago(tr: Tr, at: string, now: number): string {
  const min = Math.floor((now - Date.parse(at)) / 60_000);
  if (!(min >= 1)) return tr("vừa xong");
  return min < 60 ? tr("{n} phút trước", { n: min }) : tr("{n} giờ trước", { n: Math.floor(min / 60) });
}

/** How long an ended or a going run has taken; null when it never started. */
export function took(tr: Tr, run: CheckRun, now: number): string | null {
  if (!run.startedAt) return null;
  return duration(tr, (run.endedAt ? Date.parse(run.endedAt) : now) - Date.parse(run.startedAt));
}

const WAITS = {
  run: "Chờ lần chạy trong thư mục kết thúc",
  check: "Chờ host rảnh: mỗi lúc một kiểm tra",
  port: "Chờ cổng đã khai được trả lại",
  place: "Chờ chỗ chạy",
};

/** The line under a row. `minutes`: the time limit of this check in the list. */
export function metaLine(tr: Tr, run: CheckRun | null, minutes: number | undefined, now: number): string {
  if (!run) return "";
  const time = took(tr, run, now);
  const when = ago(tr, run.endedAt ?? run.askedAt, now);
  const code = run.exitCode === undefined ? null : tr("mã thoát {code}", { code: run.exitCode });
  const parts = (...all: (string | null | false | undefined)[]) => all.filter(Boolean).join(" · ");
  if (run.state === "waiting") return run.waitsFor && Object.hasOwn(WAITS, run.waitsFor) ? tr(WAITS[run.waitsFor]) : "";
  if (run.state === "running") return parts(time, !!minutes && tr("tối đa {count} phút", { count: minutes }));
  if (rowState(run) === "stale") return parts(tr("lần trước: {state}", { state: tr(STATE_WORD[run.state]) }), when);
  if (run.state === "passed") return parts(time, when, run.passedAfterFail && tr("đạt sau khi từng không đạt trên cùng nội dung"));
  if (run.state === "failed") return parts(code, code && time, when);
  if (run.state === "timeout") {
    // it was stopped at its limit: whole minutes, of the run itself since the list may have changed
    const count = Math.max(1, Math.round((Date.parse(run.endedAt ?? "") - Date.parse(run.startedAt ?? "")) / 60_000));
    return parts(count > 0 && tr("dừng sau {count} phút", { count }), when);
  }
  if (run.state === "stopped") return parts(time && tr("chạy được {time}", { time }), when);
  return when;
}

const STALE: Record<CheckStale, string> = {
  approval: "Danh sách phải duyệt lại, nên kết quả này không còn được tính.",
  command: "Lệnh trong danh sách đã đổi từ lần chạy đó.",
  self: "Lệnh đã đổi file, hoặc không đo lại được nội dung.",
  run: "Một lần chạy đã bắt đầu trong lúc kiểm tra chạy.",
  unmeasured: "Không đo được nội dung thư mục.",
  content: "Nội dung thư mục đã đổi sau lần kiểm tra này.",
};

export type Note = { tone: "warn" | "error"; text: string };

/** It ran in the fence with no way to the network (10.7). The state word does not change by it. */
export const noNetwork = (run: CheckRun): boolean => !!run.noNetwork && run.fenced !== false;

/** The sentences under a row. What the host wrote is shown as it came, with nothing in it invisible. */
export function notes(tr: Tr, run: CheckRun | null, results: CheckResults): Note[] {
  if (!run) return [];
  const out: Note[] = [];
  const warn = (text: string) => out.push({ tone: "warn", text });
  if (run.message) out.push({ tone: run.state === "failed" ? "error" : "warn", text: visible(run.message) });
  if (rowState(run) === "stale") {
    const stale = run.stale!;
    if (stale === "unmeasured" && results.unmeasured) warn(visible(results.unmeasured));
    else warn(tr(STALE[stale] ?? STALE.content));
  }
  if (run.state === "stopped" && run.reason === "stop") warn(tr("Đã dừng cùng mọi việc tự động."));
  if (run.state === "lost") warn(tr("Host khởi động lại khi lệnh đang chạy. Không tự chạy lại."));
  if (run.fenced === false && run.endedAt && run.startedAt) warn(tr("Lệnh đã chạy với toàn quyền của bạn trên máy đó."));
  if (noNetwork(run)) warn(tr("Host không mở được đường ra mạng cho lệnh này. Trên Linux, cài socat bằng trình quản lý gói của hệ thống rồi chạy lại."));
  for (const file of run.flagged ?? []) warn(tr("Tác tử đã sửa {file}: nó quyết định kiểm tra chạy gì.", { file: visible(file) }));
  return out;
}

/** What the host keeps of an output; the filter can make the kept text shorter than a whole one, so the total says which it is. */
const KEPT_BYTES = 8 * 1024;
const kib = (bytes: number) => (bytes < 1024 ? `${bytes} B` : `${Math.round(bytes / 1024)} KiB`);

/** The line above the kept output, and the output as plain text: control characters read as ⟨U+001B⟩. Null text: none to show. */
export function keptOutput(tr: Tr, run: CheckRun): { note: string | null; text: string | null } {
  if (run.outputKept === false) return { note: tr("Không giữ đầu ra: không lọc được khóa bí mật trong đó."), text: null };
  if (!run.output) return { note: null, text: null };
  const kept = bytes(run.output);
  const size = run.outputBytes ?? kept;
  const note =
    size > KEPT_BYTES
      ? tr("{kept} cuối trong {size} đầu ra, đã lọc khóa bí mật. Mở ra ở dòng cuối.", { kept: kib(kept), size: kib(size) })
      : tr("Toàn bộ đầu ra, đã lọc khóa bí mật.");
  return { note, text: visible(run.output) };
}

/** What a screen reader is told after a read: the rows whose word changed, each with its new one. Nothing on the first read. */
export function changedWords(tr: Tr, before: CheckResults | null, after: CheckResults | null): string {
  if (!before || !after) return "";
  return after.checks
    .filter((c) => before.checks.some((b) => b.name === c.name && rowState(b.run) !== rowState(c.run)))
    .map((c) => `${visible(c.name)}: ${tr(STATE_WORD[rowState(c.run)])}`)
    .join(". ");
}
