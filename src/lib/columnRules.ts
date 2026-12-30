// Column rules on the Desktop (docs/v1-8-column-rules-spec.md 3.6, 3.9, 12.10 F2): what a rule of a status says, its state words, the reason lines of a
// refused trigger, the form a rule is written in, and the conversion of the old per-repo auto columns. Pure code (no Tauri import):
// src/lib/columnRules.check.ts runs it under node. The host holds the rules; the Desktop only reads, saves and approves them.
import type { BoardColumn } from "./boardColumns.ts";
import type { MonitorRule } from "./hostMonitors.ts";
import type { ItemStatus } from "./viec.ts";
import { DEFAULT_RUN_SETTINGS, levelOf, settingsArgs, settingsErrors, settingsOf, type PermLevel, type RunSettings } from "./workflows.ts";

export type RuleStatus = "todo" | "doing" | "review";
export type RuleState = "waiting" | "void" | "stopped" | "armed";
export type RuleVoid = "rule" | "workflow" | "fence";
export type RuleReason =
  | "void"
  | "not_approved"
  | "stopped"
  | "unfenced"
  | "hour_cap"
  | "given"
  | "item_busy"
  | "folder_busy"
  | "item_gate"
  | "audit_key"
  | "host_stopping"
  | "agent_off"
  | "agent_ceiling"
  | "failed";
export type ColumnRule = {
  id: string;
  repo: string;
  status: RuleStatus;
  workflow: string;
  prompt: string;
  rule: MonitorRule;
  state: RuleState;
  approvalHash: string;
  void?: RuleVoid;
  approvedAt?: string;
  refused?: { item: string; reason: RuleReason; at: string };
  createdAt: string;
};
export type ColumnRulesOk = { rules: ColumnRule[] };

/** What the owner sends to save: an empty `id` makes a new rule; the host ignores the fields it sets itself. */
export type RuleSave = { id: string; repo: string; status: RuleStatus; workflow: string; prompt: string; rule: MonitorRule };

type Say = (key: string, params?: Record<string, string | number>) => string;
const plain: Say = (k, p) => k.replace(/\{(\w+)\}/g, (_, n: string) => String(p?.[n]));
const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

export const RULE_STATUSES: RuleStatus[] = ["todo", "doing", "review"];
export const isRuleStatus = (s: unknown): s is RuleStatus => s === "todo" || s === "doing" || s === "review";
export const PROMPT_MAX = 8192;
export const PER_HOUR_MAX = 20;

// ---- state, void, refusal: fixed words, never a text of the host ----

export function stateWord(r: Pick<ColumnRule, "state"> | null, say: Say = plain): string {
  if (!r) return say("Chưa có quy tắc");
  return r.state === "armed" ? say("Đang bật") : r.state === "void" ? say("Mất hiệu lực") : r.state === "stopped" ? say("Host đang dừng") : say("Chưa duyệt");
}

/** The sentence under a void rule; `fence` is V1-7's sentence (`automaticStop.ts`), the same key. */
export function voidSentence(v: RuleVoid | undefined, say: Say = plain): string {
  return v === "fence"
    ? say("Quy tắc mất hiệu lực: host đã được rào, duyệt lại")
    : v === "workflow"
      ? say("Quy tắc mất hiệu lực: quy trình hoặc role của nó đã đổi từ lúc duyệt, duyệt lại")
      : say("Quy tắc mất hiệu lực: quy tắc đã đổi từ lúc duyệt, duyệt lại");
}

export const REASONS: RuleReason[] = [
  "void",
  "not_approved",
  "stopped",
  "unfenced",
  "hour_cap",
  "given",
  "item_busy",
  "folder_busy",
  "item_gate",
  "audit_key",
  "host_stopping",
  "agent_off",
  "agent_ceiling",
  "failed",
];
/** A word the host sent, read as one of ours: anything else is `failed`. */
export const asReason = (x: unknown): RuleReason => (REASONS.includes(x as RuleReason) ? (x as RuleReason) : "failed");

export function reasonWord(reason: RuleReason, say: Say = plain): string {
  switch (asReason(reason)) {
    case "void":
      return say("quy tắc mất hiệu lực");
    case "not_approved":
      return say("quy tắc chưa được duyệt");
    case "stopped":
      return say("host đang dừng việc tự chạy");
    case "unfenced":
      return say("host chưa được rào và bạn chưa cho phép chạy không rào");
    case "hour_cap":
      return say("hết lượt trong giờ");
    case "given":
      return say("Việc này vừa được giao tay");
    case "item_busy":
      return say("Việc này đang có lần chạy");
    case "folder_busy":
      return say("thư mục đang có lần chạy khác");
    case "item_gate":
      return say("Việc đã đổi repo hoặc chưa có repo");
    case "audit_key":
      return say("khóa ghi kiểm toán chưa dùng được");
    case "host_stopping":
      return say("host đang tắt");
    case "agent_off":
      return say("agent chưa Sẵn sàng");
    case "agent_ceiling":
      return say("vượt trần của agent");
    default:
      return say("host không bắt đầu được lần chạy");
  }
}

/** "Quy tắc không chạy: <reason>", the line of the card and of the box (Q31 = a). */
export const refusalLine = (reason: RuleReason, say: Say = plain): string => say("Quy tắc không chạy: {reason}", { reason: reasonWord(reason, say) });

// ---- the rules of a repo ----

export const ruleOf = (rules: ColumnRule[], status: ItemStatus): ColumnRule | null => rules.find((r) => r.status === status) ?? null;
export const armedCount = (rules: ColumnRule[]): number => rules.filter((r) => r.state === "armed").length;
/** The rules whose status has no column on the board: the strip keeps them in sight (D18). */
export const hiddenRules = (rules: ColumnRule[], shown: ItemStatus[]): ColumnRule[] => rules.filter((r) => !shown.includes(r.status));

// ---- the form of a rule ----

/**
 * What the box holds. A NEW rule starts empty: nothing is guessed (3.9, AC23). `set.level` is "" until the owner picks what the run may do, `set.seconds` and
 * `perHour` are "" until typed. `keepPerms` is true for a stored rule whose permissions fit none of the three levels ("Tùy chỉnh"): the level shows as none,
 * the approval approves the permissions the host holds, and picking a level replaces them (the box clears the flag).
 */
export type RuleForm = { workflow: string; prompt: string; perHour: string; set: RunSettings; keepPerms: boolean };
export const noLevel = "" as PermLevel;

export const emptyForm = (): RuleForm => ({
  workflow: "",
  prompt: "",
  perHour: "",
  set: { ...DEFAULT_RUN_SETTINGS, level: noLevel, seconds: "" },
  keepPerms: false,
});

/** The form of a saved rule: its stored values. Permissions that are none of the three levels are kept as they are, not shown as read only. */
export function formOf(r: ColumnRule | null): RuleForm {
  if (!r) return emptyForm();
  const set = settingsOf({ permissions: r.rule.permissions, limits: r.rule.limits, model: r.rule.model, effort: r.rule.effort });
  const kind = r.rule.permissions ? levelOf(r.rule.permissions) : null;
  const custom = kind === "custom" || kind === "default";
  return {
    workflow: r.workflow,
    prompt: r.prompt,
    perHour: String(r.rule.perHour),
    set: r.rule.permissions && !custom ? set : { ...set, level: noLevel },
    keepPerms: custom,
  };
}

/** Said under the permission control when the stored permissions fit none of the three levels; null otherwise. */
export const customPermsNote = (f: RuleForm, say: Say = plain): string | null =>
  f.keepPerms && !f.set.level ? say("Quyền hiện tại: Tùy chỉnh. Duyệt sẽ duyệt đúng quyền host đang giữ; chọn một mức bên dưới để thay.") : null;

export const promptBytes = (s: string): number => new TextEncoder().encode(s).length;

export type FormProblem = "workflow" | "prompt_empty" | "prompt_long" | "per_hour" | "seconds" | "settings" | "level";
/**
 * What stops a save. The time limit must be typed (a rule never runs a step with a default one); a cost limit the host holds instead (`hasBudget`) also
 * counts. The permission level is not asked here: a rule with none is saved and cannot be approved (`approveWhy`); the conversion asks it (`candidateProblems`).
 */
export function formProblems(f: RuleForm, hasBudget = false): FormProblem[] {
  const out: FormProblem[] = [];
  if (f.workflow === "") out.push("workflow");
  if (f.prompt.trim() === "") out.push("prompt_empty");
  else if (promptBytes(f.prompt) > PROMPT_MAX) out.push("prompt_long");
  const n = f.perHour.trim();
  if (!/^\d+$/.test(n) || Number(n) < 1 || Number(n) > PER_HOUR_MAX) out.push("per_hour");
  if (f.set.seconds.trim() === "" && !hasBudget) out.push("seconds");
  if (Object.keys(settingsErrors({ ...f.set, level: f.set.level || "read" })).length > 0) out.push("settings");
  return out;
}

/** The sentence of a form problem. */
export function problemText(p: FormProblem, say: Say = plain): string {
  return p === "workflow"
    ? say("Chọn một quy trình của host.")
    : p === "prompt_empty"
      ? say("Nhập chỉ dẫn cho lần chạy.")
      : p === "prompt_long"
        ? say("Chỉ dẫn tối đa {max} byte.", { max: PROMPT_MAX })
        : p === "per_hour"
          ? say("Số lần chạy mỗi giờ từ 1 đến {max}.", { max: PER_HOUR_MAX })
          : p === "seconds"
            ? say("Nhập giới hạn thời gian của mỗi bước, từ 10 đến 7200 giây.")
            : p === "level"
              ? say("Chọn quyền của lần chạy.")
              : say("Kiểm lại lệnh được chạy, số lượt và thời gian.");
}

/**
 * The rule the form says; call it on a form with no problem. A budget the host already holds is kept, since the form has no field for it. Without a level
 * there is no `permissions`: the host saves it and refuses the approval; with `keepPerms` the stored permissions stay (`prev`).
 */
export function ruleFrom(f: RuleForm, prev?: MonitorRule | null): MonitorRule {
  const a = settingsArgs({ ...f.set, level: f.set.level || "read" });
  const limits = { ...a.limits, ...(prev?.limits?.maxBudgetUsd !== undefined ? { maxBudgetUsd: prev.limits.maxBudgetUsd } : {}) };
  const permissions = f.set.level ? a.permissions : f.keepPerms ? prev?.permissions : undefined;
  return {
    perHour: Number(f.perHour),
    ...(permissions ? { permissions } : {}),
    limits,
    ...(a.model ? { model: a.model } : {}),
    ...(a.effort ? { effort: a.effort } : {}),
  };
}

/** `existing` is the rule the host holds (or only its id, on a retry): an empty id makes a new rule, an id updates it. */
export const savePayload = (f: RuleForm, repo: string, status: RuleStatus, existing: { id: string; rule?: MonitorRule } | null): RuleSave => ({
  id: existing?.id ?? "",
  repo,
  status,
  workflow: f.workflow,
  prompt: f.prompt,
  rule: ruleFrom(f, existing?.rule),
});

/** Whether the form differs from what the host holds, compared as forms (the box then asks to save before it approves). */
export const formDirty = (f: RuleForm, r: ColumnRule | null): boolean => r === null || JSON.stringify(f) !== JSON.stringify(formOf(r));

/** The cost limit a stored rule holds. The form has no field for it: the box and the confirm show it as text, so a cost-only rule shows its limit. */
export const budgetOf = (r: ColumnRule | null): number | undefined => r?.rule.limits?.maxBudgetUsd;

/** What `host_status` says of this machine's host, as the timer's gate reads it: up or not, and whether it lists the cap (`null`: down). */
export type HostRulesSeen = { up: boolean; cap: boolean | null };
/**
 * Whether the Desktop's old tracker timer may run (12.1 decision 7): only while the host is up and lists no column rules, and it was never seen listing them
 * in this session. A host that is down, not yet read, or was seen holding rules may hold rules, so the Desktop never types by its own timer then.
 */
export const timerAllowed = (seen: HostRulesSeen | null, sawCap: boolean): boolean => seen !== null && seen.up && seen.cap === false && !sawCap;
/** The last known `true` is kept: once the cap was seen it stays seen for the session, whatever a later read says. */
export const sawCapAfter = (was: boolean, seen: HostRulesSeen): boolean => was || seen.cap === true;

/** What the approval needs in the rule (3.1): permissions, and a time limit of 10 to 7200 seconds or a cost limit. A cap of turns alone is not enough. */
export const limitsOk = (rule: MonitorRule): boolean => {
  const sec = rule.limits?.maxSeconds;
  const usd = rule.limits?.maxBudgetUsd;
  // the host refuses ANY time limit outside 10 to 7200 seconds at save and approve, even with a cost limit beside it: the same test here
  if (sec !== undefined && !(Number.isInteger(sec) && sec >= 10 && sec <= 7200)) return false;
  return !!rule.permissions && (sec !== undefined || (typeof usd === "number" && Number.isFinite(usd) && usd > 0));
};

/** Why the box does not offer the approval yet, or null. */
export function approveWhy(r: ColumnRule | null, dirty: boolean, say: Say = plain): string | null {
  if (!r) return say("Lưu quy tắc trước khi duyệt.");
  if (dirty) return say("Lưu thay đổi trước khi duyệt.");
  if (!r.rule.permissions) return say("Chọn quyền của lần chạy trước khi duyệt.");
  if (!limitsOk(r.rule)) return say("Cần giới hạn thời gian hoặc chi phí trước khi duyệt.");
  return null;
}

// ---- the old per-repo set: keys, notice and offer (12.4 "the one key") ----

/** The keys of `framework.boards` (Desktop folders) whose main worktree, as the host would store it, is `repo`. `mains[i]` is the answer for `keys[i]`. */
export const matchBoards = (keys: string[], mains: (string | null)[], repo: string): string[] => (repo === "" ? [] : keys.filter((_, i) => mains[i] === repo));

const hasAuto = (old: BoardColumn[]) => old.some((c) => c.auto === true);

/** The notice: a host with the cap, old columns that still act by themselves, and no rule of the repo armed (the old auto-run no longer runs). */
export const noticeShown = (old: BoardColumn[], repo: string, rules: ColumnRule[], cap: boolean): boolean =>
  cap && repo !== "" && hasAuto(old) && !rules.some((r) => r.repo === repo && r.state === "armed");

/** The offer: a host with the cap, an old set of the repo (any column), and no set of its own for the repo yet. */
export const offerShown = (old: BoardColumn[], sets: unknown, repo: string, cap: boolean): boolean =>
  cap && repo !== "" && old.length > 0 && !(sets && typeof sets === "object" && !Array.isArray(sets) && own(sets, repo));

// ---- the conversion of the auto-run rules (3.6) ----

export type Dropped = "stage" | "max" | "statuses";
export type RuleConvCode = "candidate" | "candidate_no_status" | "collision" | "not_listed" | "unreadable" | "lead" | "prompt";
/** What happens to one old auto column: a candidate rule (the owner fills it in) or nothing. `dropped` names what has no place in a host rule. */
export type RuleConvLine = { name: string; code: RuleConvCode; dropped: Dropped[]; index: number; /** the other columns of a collision */ with?: string[] };
export type Candidate = { index: number; column: string; workflow: string; status: RuleStatus | null };

const ROLE_RULE: Record<string, RuleStatus> = { todo: "todo", doing: "doing", review: "review" };

/**
 * Each old column with `auto` on, read as 3.6 says. A `workflow` handler naming a workflow the host lists, with role todo, doing or review, is a candidate for
 * that status; with no role or role done, a candidate with no status; a workflow the host does not list (`source: "repo"` among them), the lead handler and a
 * prompt handler are not converted. A column without `auto` is untouched and has no line. Read as untrusted: the file is only checked at its top level.
 * The host keeps one rule per (repo, status): when two or more candidates map to one status none of them is converted, nothing is guessed (`collision`);
 * the owner makes that rule by hand.
 */
export function convertRules(old: BoardColumn[], hostWorkflows: string[], cannotRead: string[] = []): { candidates: Candidate[]; lines: RuleConvLine[] } {
  const candidates: Candidate[] = [];
  const lines: RuleConvLine[] = [];
  (Array.isArray(old) ? (old as unknown[]) : []).forEach((raw, index) => {
    if (!raw || typeof raw !== "object") return;
    const c = raw as Partial<Record<keyof BoardColumn, unknown>>;
    if (c.auto !== true) return;
    const name = typeof c.name === "string" ? c.name : "";
    const h = (c.handler ?? null) as { kind?: unknown; choice?: { source?: unknown; id?: unknown }; stage?: unknown } | null;
    const dropped: Dropped[] = [];
    if (h?.kind === "workflow" && typeof h.stage === "number") dropped.push("stage");
    dropped.push("max");
    if (Array.isArray(c.statuses) && c.statuses.length > 0) dropped.push("statuses");
    if (h?.kind === "prompt") return void lines.push({ name, code: "prompt", dropped, index });
    if (h?.kind !== "workflow") return;
    const choice = h.choice;
    if (choice?.source === "lead") return void lines.push({ name, code: "lead", dropped, index });
    const id = typeof choice?.id === "string" ? choice.id : "";
    if (choice?.source === "iketerm" && cannotRead.includes(id)) return void lines.push({ name, code: "unreadable", dropped, index });
    if (choice?.source !== "iketerm" || id === "" || !hostWorkflows.includes(id)) return void lines.push({ name, code: "not_listed", dropped, index });
    const status = typeof c.role === "string" && own(ROLE_RULE, c.role) ? ROLE_RULE[c.role] : null;
    candidates.push({ index, column: name, workflow: id, status });
    lines.push({ name, code: status ? "candidate" : "candidate_no_status", dropped, index });
  });
  const byStatus = (st: RuleStatus | null) => (st ? candidates.filter((c) => c.status === st) : []);
  const clash = candidates.filter((c) => byStatus(c.status).length > 1);
  for (const c of clash) {
    const l = lines.find((x) => x.index === c.index)!;
    l.code = "collision";
    l.with = byStatus(c.status)
      .filter((o) => o !== c)
      .map((o) => o.column);
  }
  return { candidates: candidates.filter((c) => !clash.includes(c)), lines };
}

/** `auto` false on every column of the repo, converted or not (PM decision C); every other field as it was. */
export const retireBoards = (old: BoardColumn[]): BoardColumn[] =>
  Array.isArray(old) ? old.map((c) => (c && typeof c === "object" ? { ...c, auto: false } : c)) : [];

export function ruleLineText(l: RuleConvLine, say: Say = plain): string {
  return l.code === "candidate"
    ? say("Thành quy tắc cột: bạn viết chỉ dẫn, chọn quyền, giới hạn và số lần chạy mỗi giờ.")
    : l.code === "collision"
      ? say(
          "Không chuyển: cột {names} cũng thành quy tắc cho cùng một trạng thái, mà mỗi trạng thái chỉ có một quy tắc. Bạn tự làm một quy tắc cho trạng thái đó.",
          {
            names: (l.with ?? []).join(", "),
          },
        )
      : l.code === "candidate_no_status"
        ? say("Thành quy tắc cột nếu bạn chọn một trạng thái; cột không có vai trò Chưa giao, Đang làm hay Chờ duyệt. Trạng thái tracker cũ không dùng.")
        : l.code === "unreadable"
          ? say("Không chuyển: phiên bản này chưa đọc được quy trình của cột. Bạn tự làm quy tắc cho nó.")
          : l.code === "lead"
            ? say("Không chuyển: host không có quy trình chủ trì để bắt đầu. Bạn tự làm quy tắc cho nó.")
            : l.code === "prompt"
              ? say("Không chuyển: host không gõ chỉ dẫn vào tab.")
              : say("Không chuyển: host không có quy trình này. Bạn tự làm quy tắc cho nó.");
}

export const droppedText = (d: Dropped, say: Say = plain): string =>
  d === "stage"
    ? say("giai đoạn của job cũ không chuyển")
    : d === "max"
      ? say("số lần chạy cùng lúc không chuyển; số lần mỗi giờ và một lần chạy một lúc trong thư mục thay nó")
      : say("trạng thái tracker không chuyển; tracker không còn tự khởi chạy việc nào");

/** A candidate as the owner fills it in. `status` is "" until chosen when the old column had none. */
export type CandidateForm = { status: RuleStatus | ""; form: RuleForm };
export const candidateForm = (c: Candidate): CandidateForm => ({ status: c.status ?? "", form: { ...emptyForm(), workflow: c.workflow } });
/** A candidate with no status chosen is skipped; every other one needs a template, a permission level, a time limit and an hourly count in bounds. */
export const candidateProblems = (c: CandidateForm): FormProblem[] =>
  c.status === "" ? [] : [...formProblems(c.form), ...(c.form.set.level ? [] : (["level"] as const))];
/** Two candidates the owner gives the same status would write one rule twice: each of them is marked. */
export const statusClash = (cs: CandidateForm[]): boolean[] => cs.map((c) => c.status !== "" && cs.filter((o) => o.status === c.status).length > 1);
export const candidateReady = (cs: CandidateForm[]): boolean => cs.every((c) => candidateProblems(c).length === 0) && !statusClash(cs).some(Boolean);
