// Agent definitions on the Desktop (docs/v2-agent-definitions-spec.md 21 and 22, IKE-346): the host's record that sits beside a Role (its limits, its
// stored-only notes, its state), what the Roles screen shows of it, what it sends, and the notice it gives before a change. Pure code (no Tauri import,
// no React): src/lib/agentDefs.check.ts runs it under node. The host holds the record and judges every value; the Desktop never keeps a list of limits,
// of tool words or of valid values. Text goes through `say` (the screen passes `tr`), so a node run needs no browser.
import type { Role } from "./framework.ts";
import { asHostError } from "./viec.ts";
import { hostImport } from "./workflows.ts";

// ---- types: the shapes of host_proto/agent_def.rs, every key present once `fillDef` has run ----

export const RUN_MODES = ["terminal", "headless", "interactive"] as const;
export const MOVE_TARGETS = ["available", "paused", "terminated"] as const;
export const STATES = ["draft", "configured", "available", "paused", "terminated"] as const;
export type RunMode = (typeof RUN_MODES)[number];
export type MoveTarget = (typeof MOVE_TARGETS)[number];
export type AgentState = (typeof STATES)[number];

export type AgentCeiling = { modes: RunMode[]; model: string | null; permissionModes: string[]; allow: string[]; deny: string[] };
export type AgentBudget = { maxTurns: number | null; maxBudgetUsd: number | null; maxSeconds: number | null };
export type AgentLimits = { runtime: string; ceiling: AgentCeiling; budget: AgentBudget };
export type AgentRule = { scope: string; name: string };
export type AgentNotes = { systemPrompt: string; rules: AgentRule[]; memory: string; delegation: string; outputContract: string; evaluation: string };
/** `state` is the host's word: one of `STATES`, or one this Desktop does not know (shown as unreadable, no move offered). */
export type AgentDef = {
  role: string;
  version: number;
  state: string;
  limits: AgentLimits;
  notes: AgentNotes;
  limitsHash: string;
  decidedBy: string | null;
  deciderId: string | null;
  decidedAt: string | null;
  createdAt: string;
  updatedAt: string;
};
export type AgentField = { name: string; bound: boolean };
/** A record the host could not read: its Role and version, nothing else. */
export type AgentUnreadable = { role: string; version: number };
export type AgentDefsOk = { agents: AgentDef[]; fields: AgentField[]; unreadable: AgentUnreadable[] };
export type AgentDefOk = { agent: AgentDef; fields: AgentField[] };
export type DefForm = { limits: AgentLimits; notes: AgentNotes };
export type RoleSync = "same" | "differs" | "absent";
/** Where a record is shown, which decides the moves offered: the editor of a Role that reads "Khớp host", the editor of a Role that reads otherwise, a row for a Role the Desktop does not list, an unreadable record. */
export type Where = "editor" | "editor-other" | "row" | "unreadable";

export type Say = (key: string, params?: Record<string, string | number>) => string;
export const plain: Say = (k, p) => k.replace(/\{(\w+)\}/g, (_, n: string) => String(p?.[n]));

/** A name as the host will see it: trimmed and in NFC. Control and zero-width characters stay (the host refuses them). V2-7 imports this. */
export const nameNfc = (s: string): string => s.normalize("NFC").trim();

/** What a failed list call means (decision 4): the code only, never the message. */
export function capOf(e: unknown): "old" | "forbidden" | "error" {
  const { code } = asHostError(e);
  return code === "host_too_old" || code === "not_local" ? "old" : code === "forbidden" ? "forbidden" : "error";
}

// ---- fillDef: the host leaves out every empty list, unset value and empty `unreadable` (decision 14); this puts them back ----

const rec = (x: unknown): Record<string, unknown> => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");
const strOrNull = (x: unknown): string | null => (typeof x === "string" ? x : null);
const strs = (x: unknown): string[] => (Array.isArray(x) ? x.filter((v): v is string => typeof v === "string") : []);
const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);

const fillLimits = (x: unknown): AgentLimits => {
  const l = rec(x);
  const c = rec(l.ceiling);
  const b = rec(l.budget);
  return {
    runtime: str(l.runtime),
    ceiling: {
      modes: strs(c.modes) as RunMode[],
      model: strOrNull(c.model),
      permissionModes: strs(c.permissionModes),
      allow: strs(c.allow),
      deny: strs(c.deny),
    },
    budget: { maxTurns: num(b.maxTurns), maxBudgetUsd: num(b.maxBudgetUsd), maxSeconds: num(b.maxSeconds) },
  };
};
const fillRules = (x: unknown): AgentRule[] => (Array.isArray(x) ? x.map((r) => ({ scope: str(rec(r).scope), name: str(rec(r).name) })) : []);
const fillNotes = (x: unknown): AgentNotes => {
  const n = rec(x);
  return {
    systemPrompt: str(n.systemPrompt),
    rules: fillRules(n.rules),
    memory: str(n.memory),
    delegation: str(n.delegation),
    outputContract: str(n.outputContract),
    evaluation: str(n.evaluation),
  };
};
const fillAgent = (x: unknown): AgentDef => {
  const a = rec(x);
  return {
    role: str(a.role),
    version: num(a.version) ?? 0,
    state: str(a.state),
    limits: fillLimits(a.limits),
    notes: fillNotes(a.notes),
    limitsHash: str(a.limitsHash),
    decidedBy: strOrNull(a.decidedBy),
    deciderId: strOrNull(a.deciderId),
    decidedAt: strOrNull(a.decidedAt),
    createdAt: str(a.createdAt),
    updatedAt: str(a.updatedAt),
  };
};
const fillFields = (x: unknown): AgentField[] => (Array.isArray(x) ? x.map((f) => ({ name: str(rec(f).name), bound: rec(f).bound === true })) : []);

/** The answer of `host_agent_def_list`, every key put back. */
export const fillDefs = (answer: unknown): AgentDefsOk => {
  const a = rec(answer);
  return {
    agents: Array.isArray(a.agents) ? a.agents.map(fillAgent) : [],
    fields: fillFields(a.fields),
    unreadable: Array.isArray(a.unreadable) ? a.unreadable.map((u) => ({ role: str(rec(u).role), version: num(rec(u).version) ?? 0 })) : [],
  };
};
/** The answer of `host_agent_def_save` and `host_agent_def_move`, every key put back. */
export const fillDef = (answer: unknown): AgentDefOk => ({ agent: fillAgent(rec(answer).agent), fields: fillFields(rec(answer).fields) });

// ---- what each agent runs now (V3-2, `host_agent_activity`; mirrors host_proto/agent_def.rs) ----

export type AgentNowWord = "idle" | "starting" | "running" | "waiting" | "unreadable";
export type AgentLastOutcome = "succeeded" | "failed" | "cancelled" | "limit_reached" | "lost";
export type AgentGoing = { execution: string; task: string; run?: string; startedAt: string; state: Exclude<AgentNowWord, "idle"> };
export type AgentLast = { endedAt: string; outcome?: AgentLastOutcome };
export type AgentActivity = { role: string; now: AgentNowWord; going: AgentGoing[]; last?: AgentLast };

const NOW_WORDS: readonly string[] = ["idle", "starting", "running", "waiting", "unreadable"];
const OUTCOMES: readonly string[] = ["succeeded", "failed", "cancelled", "limit_reached", "lost"];
const nowWord = (x: unknown): AgentNowWord => (NOW_WORDS.includes(str(x)) ? (x as AgentNowWord) : "unreadable");

/** The answer of host_agent_activity, every key put back. An unknown `now` or `state` reads "unreadable"; an unknown outcome is left out; an entry with no role is dropped. */
export const fillActivity = (answer: unknown): AgentActivity[] => {
  const agents = rec(answer).agents;
  if (!Array.isArray(agents)) return [];
  return agents.flatMap((x) => {
    const a = rec(x);
    if (!str(a.role)) return [];
    const going = (Array.isArray(a.going) ? a.going : []).map((y): AgentGoing => {
      const g = rec(y);
      const state = nowWord(g.state);
      return {
        execution: str(g.execution),
        task: str(g.task),
        ...(str(g.run) ? { run: str(g.run) } : {}),
        startedAt: str(g.startedAt),
        state: state === "idle" ? "unreadable" : state,
      };
    });
    const l = rec(a.last);
    const last = str(l.endedAt)
      ? { endedAt: str(l.endedAt), ...(OUTCOMES.includes(str(l.outcome)) ? { outcome: l.outcome as AgentLastOutcome } : {}) }
      : undefined;
    return [{ role: str(a.role), now: nowWord(a.now), going, ...(last ? { last } : {}) }];
  });
};

// ---- the host's form: what it compares and stores (agent_defs.rs `normalize`) ----

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
// ponytail: UTF-16 order equals the host's byte order except above U+FFFF; a mismatch only shows an unneeded "changed" note
const uniq = (a: string[]): string[] => [...new Set([...a].sort(cmp))];
const lf = (t: string): string => t.replaceAll("\r\n", "\n");

/** Limits and notes as the host holds them: lists sorted and without duplicates, rules sorted by scope then name, line ends `\n`, an empty model none. Key order is fixed. */
export function hostForm(x: { limits: AgentLimits; notes: AgentNotes }): DefForm {
  const { limits: l, notes: n } = x;
  const rules = [...n.rules]
    .sort((a, b) => cmp(a.scope, b.scope) || cmp(a.name, b.name))
    .filter((r, i, all) => i === 0 || r.scope !== all[i - 1].scope || r.name !== all[i - 1].name);
  return {
    limits: {
      runtime: l.runtime,
      ceiling: {
        modes: uniq(l.ceiling.modes) as RunMode[],
        model: l.ceiling.model === "" ? null : l.ceiling.model,
        permissionModes: uniq(l.ceiling.permissionModes),
        allow: uniq(l.ceiling.allow),
        deny: uniq(l.ceiling.deny),
      },
      budget: { maxTurns: l.budget.maxTurns, maxBudgetUsd: l.budget.maxBudgetUsd, maxSeconds: l.budget.maxSeconds },
    },
    notes: {
      systemPrompt: lf(n.systemPrompt),
      rules: rules.map((r) => ({ scope: r.scope, name: r.name })),
      memory: lf(n.memory),
      delegation: lf(n.delegation),
      outputContract: lf(n.outputContract),
      evaluation: lf(n.evaluation),
    },
  };
}
const eqv = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
export const sameLimits = (a: { limits: AgentLimits }, b: { limits: AgentLimits }): boolean =>
  eqv(hostForm({ limits: a.limits, notes: blankNotes }).limits, hostForm({ limits: b.limits, notes: blankNotes }).limits);
/** Limits and notes equal in the host's form (a version or a state that moved does not count). */
export const sameContent = (a: DefForm, b: DefForm): boolean => eqv(hostForm(a), hostForm(b));

export const blankNotes: AgentNotes = { systemPrompt: "", rules: [], memory: "", delegation: "", outputContract: "", evaluation: "" };
const blankLimits = (runtime: string): AgentLimits => ({
  runtime,
  ceiling: { modes: [], model: null, permissionModes: [], allow: [], deny: [] },
  budget: { maxTurns: null, maxBudgetUsd: null, maxSeconds: null },
});

// ---- the 15 paths: a label for each, and where it lives in a form ----

export const BOUND_PATHS = [
  "runtime",
  "ceiling.modes",
  "ceiling.model",
  "ceiling.permissionModes",
  "ceiling.allow",
  "ceiling.deny",
  "budget.maxTurns",
  "budget.maxBudgetUsd",
  "budget.maxSeconds",
] as const;
export const NOTE_PATHS = ["notes.systemPrompt", "notes.rules", "notes.memory", "notes.delegation", "notes.outputContract", "notes.evaluation"] as const;
const READ: Record<string, (f: DefForm) => unknown> = {
  runtime: (f) => f.limits.runtime,
  "ceiling.modes": (f) => f.limits.ceiling.modes,
  "ceiling.model": (f) => f.limits.ceiling.model,
  "ceiling.permissionModes": (f) => f.limits.ceiling.permissionModes,
  "ceiling.allow": (f) => f.limits.ceiling.allow,
  "ceiling.deny": (f) => f.limits.ceiling.deny,
  "budget.maxTurns": (f) => f.limits.budget.maxTurns,
  "budget.maxBudgetUsd": (f) => f.limits.budget.maxBudgetUsd,
  "budget.maxSeconds": (f) => f.limits.budget.maxSeconds,
  "notes.systemPrompt": (f) => f.notes.systemPrompt,
  "notes.rules": (f) => f.notes.rules,
  "notes.memory": (f) => f.notes.memory,
  "notes.delegation": (f) => f.notes.delegation,
  "notes.outputContract": (f) => f.notes.outputContract,
  "notes.evaluation": (f) => f.notes.evaluation,
};

/** The label of a path; `null` for a path the Desktop has no label for (shown by its path, D82). None holds a label of the Role editor ("Đầu ra", "Tên", "Chỉ dẫn" ...). */
export function fieldLabel(path: string, say: Say = plain): string | null {
  switch (path) {
    case "runtime":
      return say("Runtime");
    case "ceiling.modes":
      return say("Cách chạy");
    case "ceiling.model":
      return say("Trần model");
    case "ceiling.permissionModes":
      return say("Chế độ quyền");
    case "ceiling.allow":
      return say("Công cụ được dùng");
    case "ceiling.deny":
      return say("Công cụ không bao giờ dùng");
    case "budget.maxTurns":
      return say("Số lượt tối đa");
    case "budget.maxBudgetUsd":
      return say("Chi phí tối đa (USD)");
    case "budget.maxSeconds":
      return say("Thời gian tối đa (giây)");
    case "notes.systemPrompt":
      return say("Lời nhắc hệ thống");
    case "notes.rules":
      return say("Quy tắc kèm theo");
    case "notes.memory":
      return say("Bộ nhớ");
    case "notes.delegation":
      return say("Giao lại việc");
    case "notes.outputContract":
      return say("Mẫu đầu ra");
    case "notes.evaluation":
      return say("Cách đánh giá");
    default:
      return null;
  }
}

/** The groups follow the host's flags and nothing else (AC190), in the host's order. */
export function groups(
  fields: AgentField[],
  say: Say = plain,
): { bound: { path: string; label: string | null }[]; unused: { path: string; label: string | null }[] } {
  const one = (f: AgentField) => ({ path: f.name, label: fieldLabel(f.name, say) });
  return { bound: fields.filter((f) => f.bound).map(one), unused: fields.filter((f) => !f.bound).map(one) };
}

/** The paths whose value differs between two forms, in the host's form, bound ones first. */
export function differingPaths(a: DefForm, b: DefForm): string[] {
  const x = hostForm(a);
  const y = hostForm(b);
  return [...BOUND_PATHS, ...NOTE_PATHS].filter((p) => !eqv(READ[p](x), READ[p](y)));
}

// ---- states, moves ----

export function stateWord(s: string, say: Say = plain): string {
  switch (s) {
    case "draft":
      return say("Nháp");
    case "configured":
      return say("Đã cấu hình");
    case "available":
      return say("Sẵn sàng");
    case "paused":
      return say("Đang tạm dừng");
    case "terminated":
      return say("Đã chấm dứt");
    default:
      return say("không đọc được");
  }
}
export const knownState = (s: string): boolean => (STATES as readonly string[]).includes(s);
export function moveWord(to: MoveTarget, say: Say = plain): string {
  return to === "available" ? say("Cho Sẵn sàng") : to === "paused" ? say("Tạm dừng") : say("Chấm dứt");
}

/** The targets offered for a record in a state, where it is shown (AC204 to AC207). An unknown state word gives none; the Desktop offers no move to Nháp or Đã cấu hình. */
export function movesFrom(state: string, where: Where): MoveTarget[] {
  if (where === "unreadable") return ["terminated"];
  if (!knownState(state)) return [];
  const out: MoveTarget[] = [];
  if (where === "editor" && (state === "configured" || state === "paused")) out.push("available");
  if (state === "available") out.push("paused");
  if (state !== "terminated") out.push("terminated");
  return out;
}

/** What a move sends. `rec` is a record or an unreadable one: only its Role and version are read. Throws for a target outside the three. */
export function moveArgs(rec: { role: string; version: number }, to: string): { role: string; version: number; to: MoveTarget } {
  if (!(MOVE_TARGETS as readonly string[]).includes(to)) throw new Error("a move names available, paused or terminated");
  return { role: rec.role, version: rec.version, to: to as MoveTarget };
}

// ---- the summary: the bound fields only, as the host answered them (AC193, AC195) ----

const list = (items: string[], empty: string): string => (items.length > 0 ? items.join("; ") : empty);

/** One line for each bound path and a last one on the Grant. An empty list means nothing is allowed, never "no limit"; an unset budget value is "không đặt trần". */
export function summaryLines(def: { limits: AgentLimits }, say: Say = plain): string[] {
  const { runtime, ceiling: c, budget: b } = def.limits;
  const nothing = say("không cho phép gì");
  const unset = say("không đặt trần");
  const per = (path: string, v: number | null) =>
    say("{label} (mỗi lần chạy): {value}", { label: fieldLabel(path, say) ?? path, value: v === null ? unset : v });
  return [
    `${fieldLabel("runtime", say)}: ${runtime}`,
    `${fieldLabel("ceiling.modes", say)}: ${list(c.modes, nothing)}`,
    `${fieldLabel("ceiling.model", say)}: ${c.model ?? say("theo Role")}`,
    `${fieldLabel("ceiling.permissionModes", say)}: ${list(c.permissionModes, nothing)}`,
    `${fieldLabel("ceiling.allow", say)}: ${list(c.allow, nothing)}`,
    `${fieldLabel("ceiling.deny", say)}: ${list(c.deny, say("chưa nêu công cụ nào"))}`,
    per("budget.maxTurns", b.maxTurns),
    per("budget.maxBudgetUsd", b.maxBudgetUsd),
    per("budget.maxSeconds", b.maxSeconds),
    say("Một lần chạy còn bị cắt bởi Grant của nó và bởi cài đặt riêng của nó."),
  ];
}

// ---- the notice before a change (21.3, AC202) ----

export type Notice = "first" | "pause" | "void";
/** What a save would do, from the last answered record (`null`: none yet) and the owner's form. A bound change of a Sẵn sàng agent pauses it; of a Tạm dừng agent voids the rules; a Nháp or Đã cấu hình record binds nothing. */
export function notice(last: AgentDef | null, form: DefForm): Notice | null {
  if (!last) return "first";
  if (sameLimits(last, form)) return null;
  return last.state === "available" ? "pause" : last.state === "paused" ? "void" : null;
}
export function noticeText(n: Notice, say: Say = plain): string {
  return n === "first"
    ? say(
        "Từ lần lưu này, không quy trình nào dùng Role này bắt đầu được lần chạy và không quy tắc nào dùng nó chạy, cho tới khi agent Sẵn sàng. Không có lệnh nào xoá định nghĩa, nên bạn không hoàn tác được lần lưu này.",
      )
    : n === "pause"
      ? say(
          "Agent đang Sẵn sàng sẽ quay về Tạm dừng. Các quy tắc dùng Role này sẽ mất duyệt; nếu nội dung trở về đúng bản đã duyệt, quy tắc đó chạy lại mà không hỏi.",
        )
      : say("Agent vẫn Tạm dừng. Các quy tắc dùng Role này sẽ mất duyệt; nếu nội dung trở về đúng bản đã duyệt, quy tắc đó chạy lại mà không hỏi.");
}
/** The notice of a move: Đã cấu hình to Sẵn sàng voids the rules (AC17); Chấm dứt is permanent. */
export const moveNotice = (state: string, to: MoveTarget): "void" | "end" | null =>
  to === "terminated" ? "end" : to === "available" && state === "configured" ? "void" : null;
export function moveNoticeText(n: "void" | "end", say: Say = plain): string {
  return n === "void"
    ? say("Các quy tắc dùng Role này sẽ mất duyệt; nếu nội dung trở về đúng bản đã duyệt, quy tắc đó chạy lại mà không hỏi.")
    : say("Chấm dứt là vĩnh viễn. Mã của Role không dùng lại được, và không quy trình hay quy tắc nào dùng Role này bắt đầu được lần chạy nữa.");
}
/** The confirmation of Cho Sẵn sàng: the summary of the record taken at the click, then the notice of the move. */
export function availableText(def: AgentDef, say: Say = plain): string {
  const n = moveNotice(def.state, "available");
  return [say("Agent sẽ Sẵn sàng với những gì host đang giữ:"), ...summaryLines(def, say), ...(n ? ["", moveNoticeText(n, say)] : [])].join("\n");
}

// ---- Roles: one shaping for the three states (decision 5) ----

export type HostRole = Record<string, unknown>;
/** The Role as it would be sent: `hostImport`'s shape, the name trimmed and in NFC. */
export const sendableRole = (r: Role): HostRole => ({ ...hostImport({ roles: [r], workflows: [] }).roles[0], name: nameNfc(r.name) });

const ROLE_FIELDS = [
  "id",
  "name",
  "summary",
  "instruction",
  "model",
  "effort",
  "mcp",
  "avoidMcp",
  "inputs",
  "outputs",
  "done",
  "keys",
  "skills",
  "builtin",
] as const;
/** A Role as the host's serde reads it: a missing string is "", a missing list `[]`, an empty `model` or `effort` none; the name trimmed and in NFC. */
export function canonRole(x: unknown): HostRole {
  const r = rec(x);
  return {
    id: str(r.id),
    name: nameNfc(str(r.name)),
    summary: str(r.summary),
    instruction: str(r.instruction),
    model: str(r.model) || null,
    effort: str(r.effort) || null,
    mcp: strs(r.mcp),
    avoidMcp: strs(r.avoidMcp),
    inputs: str(r.inputs),
    outputs: str(r.outputs),
    done: str(r.done),
    keys: strs(r.keys),
    skills: fillRules(r.skills),
    builtin: r.builtin === true,
  };
}
/** The names of the fields that differ, field by field (never the whole object stringified: its key order differs). */
export const differingFields = (a: HostRole, b: HostRole): string[] => ROLE_FIELDS.filter((k) => !eqv(a[k], b[k]));
export const hostRoleOf = (hostRoles: unknown[], id: string): unknown => hostRoles.find((h) => rec(h).id === id);
export const roleDiff = (r: Role, hostRoles: unknown[]): string[] => {
  const h = hostRoleOf(hostRoles, r.id);
  return h === undefined ? [] : differingFields(canonRole(sendableRole(r)), canonRole(h));
};
/** Where the Desktop's Role stands against the host's: not there, there and equal (after the shaping on both sides), or there and different. */
export function roleSync(r: Role, hostRoles: unknown[]): RoleSync {
  return hostRoleOf(hostRoles, r.id) === undefined ? "absent" : roleDiff(r, hostRoles).length === 0 ? "same" : "differs";
}
/** The word of a Role field in the push confirmation and the secret refusal. */
export function roleFieldWord(f: string, say: Say = plain): string {
  switch (f) {
    case "id":
      return say("Mã");
    case "name":
      return say("Tên");
    case "summary":
      return say("Mô tả một dòng");
    case "instruction":
      return say("Chỉ dẫn");
    case "model":
      return say("Model");
    case "effort":
      return say("Effort");
    case "mcp":
      return say("MCP nên dùng");
    case "avoidMcp":
      return say("MCP không dùng");
    case "inputs":
      return say("Đầu vào");
    case "outputs":
      return say("Đầu ra");
    case "done":
      return say("Tiêu chí xong");
    case "keys":
      return say("Từ khoá tìm agent");
    case "skills":
      return say("Skill của role");
    default:
      return say("Mẫu");
  }
}
/** The confirmation of the push: the host's Role changes now (AC189, 21.3). `fields` are the names of what differs; `hasDef` and `state` are the record's. */
export function pushText(sync: RoleSync, fields: string[], def: { state: string } | null, say: Say = plain): string {
  if (sync === "absent") return say("Host sẽ nhận Role này ngay.");
  const names = fields.map((f) => roleFieldWord(f, say)).join(", ");
  const rules = say("Các quy tắc dùng Role này sẽ mất duyệt; nếu nội dung trở về đúng bản đã duyệt, quy tắc đó chạy lại mà không hỏi.");
  const stays = def?.state === "available" ? [say("Agent Sẵn sàng vẫn Sẵn sàng và lần bắt đầu kế tiếp dùng bản mới.")] : [];
  return [
    say("Role trên host đổi ngay. Khác nhau ở: {fields}.", { fields: names }),
    ...(def ? [say("Phiên bản của định nghĩa tăng.")] : []),
    rules,
    ...stays,
  ].join("\n");
}

const SECRET_SHAPES = [/[a-z][a-z0-9+.-]*:\/\/[^\s/?#'"<>`)\]]*@/i, /[?&](access_token|private_token|oauth_token|token)=/i, /-----BEGIN[\s\S]*PRIVATE KEY/];
const holdsSecret = (s: unknown): boolean => typeof s === "string" && SECRET_SHAPES.some((re) => re.test(s));
/** The name of the first text field of a sendable Role that holds a shape of AC31 (an address with a user, a token query value, a private key block), or `null`. Never its text. */
export function secretField(role: HostRole): string | null {
  for (const k of ROLE_FIELDS) {
    if (k === "skills") {
      if (Array.isArray(role.skills) && role.skills.some((s) => holdsSecret(rec(s).name))) return k;
    } else if (Array.isArray(role[k]) ? (role[k] as unknown[]).some(holdsSecret) : holdsSecret(role[k])) return k;
  }
  return null;
}

// ---- the form: words one per line, numbers in text boxes ----

/** One word per line; a tool word may hold a comma in its brackets, so nothing is split on commas. */
export const listOf = (text: string): string[] =>
  text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
export const textOf = (l: string[]): string => l.join("\n");

export const TURNS_MAX = 4294967295;
export type NumberPath = "budget.maxTurns" | "budget.maxBudgetUsd" | "budget.maxSeconds";
export const NUMBER_PATHS: NumberPath[] = ["budget.maxTurns", "budget.maxBudgetUsd", "budget.maxSeconds"];
/** The value of a number box: `null` for an empty box or text that is no number in the Grant's bounds (turns 1 to 4294967295, seconds an integer from 1, cost above 0). */
export function numberValue(path: NumberPath, text: string): number | null {
  const t = text.trim();
  if (path === "budget.maxBudgetUsd") {
    if (!/^\d+([.,]\d+)?$/.test(t)) return null;
    const v = Number(t.replace(",", "."));
    return Number.isFinite(v) && v > 0 ? v : null;
  }
  if (!/^\d+$/.test(t)) return null;
  const v = Number(t);
  return Number.isSafeInteger(v) && v >= 1 && (path === "budget.maxSeconds" || v <= TURNS_MAX) ? v : null;
}
/** The line under a number box, or `null` when the box is empty (unset) or holds a good number. Text that does not parse is an error, never unset. */
export function numberError(path: NumberPath, text: string, say: Say = plain): string | null {
  if (text.trim() === "" || numberValue(path, text) !== null) return null;
  return path === "budget.maxBudgetUsd"
    ? say("Nhập một số lớn hơn 0, ví dụ 0,5 hoặc 2.")
    : say("Nhập số nguyên từ 1 đến {max}.", { max: path === "budget.maxTurns" ? TURNS_MAX : Number.MAX_SAFE_INTEGER });
}

/** What the owner types: the word lists and the numbers stay text, so a half-typed line or a comma is never lost. */
export type Draft = {
  runtime: string;
  modes: string[];
  model: string;
  permissionModes: string;
  allow: string;
  deny: string;
  maxTurns: string;
  maxBudgetUsd: string;
  maxSeconds: string;
  notes: AgentNotes;
};
const text = (v: number | null): string => (v === null ? "" : String(v));
/** The draft of a record; of `null` the draft of Q27 a: the runtime filled in (`claude`) and everything else empty. */
export const draftOf = (d: AgentDef | null): Draft => {
  const l = d?.limits ?? blankLimits("claude");
  return {
    runtime: l.runtime,
    modes: [...l.ceiling.modes],
    model: l.ceiling.model ?? "",
    permissionModes: textOf(l.ceiling.permissionModes),
    allow: textOf(l.ceiling.allow),
    deny: textOf(l.ceiling.deny),
    maxTurns: text(l.budget.maxTurns),
    maxBudgetUsd: text(l.budget.maxBudgetUsd),
    maxSeconds: text(l.budget.maxSeconds),
    notes: structuredClone(d?.notes ?? blankNotes),
  };
};
/** The form a draft stands for: a number box that is empty or wrong is unset here (`draftErrors` says which is wrong, and Save waits). A rule with no name is left out. */
export const formOf = (d: Draft): DefForm => ({
  limits: {
    runtime: d.runtime.trim(),
    ceiling: {
      modes: [...d.modes] as RunMode[],
      model: d.model.trim() === "" ? null : d.model.trim(),
      permissionModes: listOf(d.permissionModes),
      allow: listOf(d.allow),
      deny: listOf(d.deny),
    },
    budget: {
      maxTurns: numberValue("budget.maxTurns", d.maxTurns),
      maxBudgetUsd: numberValue("budget.maxBudgetUsd", d.maxBudgetUsd),
      maxSeconds: numberValue("budget.maxSeconds", d.maxSeconds),
    },
  },
  notes: { ...d.notes, rules: d.notes.rules.map((r) => ({ scope: r.scope, name: r.name.trim() })).filter((r) => r.name !== "") },
});
export const draftErrors = (d: Draft, say: Say = plain): Partial<Record<NumberPath, string>> => {
  const out: Partial<Record<NumberPath, string>> = {};
  const key = { "budget.maxTurns": d.maxTurns, "budget.maxBudgetUsd": d.maxBudgetUsd, "budget.maxSeconds": d.maxSeconds };
  for (const p of NUMBER_PATHS) {
    const e = numberError(p, key[p], say);
    if (e) out[p] = e;
  }
  return out;
};
/** Unsaved changes: the draft differs from the draft of the last answer (a reorder counts: the owner typed it). */
export const draftDirty = (d: Draft, base: AgentDef | null): boolean => !eqv(d, draftOf(base));

// ---- what is sent ----

const pickLimits = (l: AgentLimits): AgentLimits => ({
  runtime: l.runtime,
  ceiling: {
    modes: [...l.ceiling.modes],
    model: l.ceiling.model,
    permissionModes: [...l.ceiling.permissionModes],
    allow: [...l.ceiling.allow],
    deny: [...l.ceiling.deny],
  },
  budget: { maxTurns: l.budget.maxTurns, maxBudgetUsd: l.budget.maxBudgetUsd, maxSeconds: l.budget.maxSeconds },
});
const pickNotes = (n: AgentNotes): AgentNotes => ({
  systemPrompt: n.systemPrompt,
  rules: n.rules.map((r) => ({ scope: r.scope, name: r.name })),
  memory: n.memory,
  delegation: n.delegation,
  outputContract: n.outputContract,
  evaluation: n.evaluation,
});
export type SaveArgs = { role: string; version: number; limits: AgentLimits; notes: AgentNotes };
/**
 * `host_agent_def_save`'s argument: the 15 paths picked by name (an unknown key would fail the host's decode), `version` the last answered (0 for a new
 * definition). When the form's limits equal the last answer's in the host's form, `limits` is the last answer's own, so a notes-only save never re-types a
 * bound value of an available agent (AC12, AC197).
 */
export const saveArgs = (role: string, last: AgentDef | null, form: DefForm): SaveArgs => ({
  role,
  version: last?.version ?? 0,
  limits: pickLimits(last && sameLimits(last, form) ? last.limits : form.limits),
  notes: pickNotes(form.notes),
});

// ---- a read while the form is open (decision 8, AC221) ----

/** What a read does to a form: the owner has no unsaved change (`adopt`: the form becomes the answer); only the version or the state moved (`keep`: typed values stay, the next save carries the new version); the content changed elsewhere (`elsewhere`: typed values stay, Save waits for the owner's pick). */
export function readEffect(dirty: boolean, base: AgentDef | null, next: AgentDef | null): "adopt" | "keep" | "elsewhere" {
  // an ended record is final and its stored-only texts are gone: the form shows it as the host holds it
  if (!dirty || !next || next.state === "terminated") return "adopt";
  return base && sameContent(base, next) ? "keep" : "elsewhere";
}
/** The paths a read changed, against the record the owner last saw (`null`: the draft of a new definition). */
export const changedPaths = (base: AgentDef | null, next: AgentDef): string[] =>
  differingPaths(base ?? { limits: blankLimits("claude"), notes: blankNotes }, next);

// ---- reads are numbered (decision 12) ----

/** A read takes the next number when it starts. Its answer is applied only when that number is higher than the last one applied: an older answer is dropped, and one number never applies twice. */
export const applies = (applied: number, me: number): boolean => me > applied;
