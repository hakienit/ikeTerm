import { retryProblem, type Retry } from "./retry.ts";
import { conditionProblem, type Condition } from "./condition.ts";
import type { GateRule } from "./gates.ts";
import { stageChecksOk } from "./checks.ts";
import { hasHidden } from "./transcript.ts";
import type { BoardColumn } from "./boardColumns.ts";
import type { ViecColumn } from "./viecColumns.ts";

/**
 * ikeTerm's own agent framework: the roles of a development team, the workflows made of them, and, per repo, which
 * agent the repo already has stands for each role. It lives in ikeTerm's data folder and is the same for every repo.
 * The PM / Orchestrator is not a role here: it is the user's own Claude tab, which runs the workflow and asks the user
 * at each gate.
 */

export type Role = {
  id: string;
  name: string;
  /** One line for lists. */
  summary: string;
  /** What the role does and how it works, written for the model. */
  instruction: string;
  /** Used when no repo agent is bound to the role. A bound role keeps the repo agent's own model and effort. */
  model?: string;
  effort?: string;
  /** MCP servers to use and to avoid: a hint written into the prompt. ikeTerm never edits MCP config. */
  mcp: string[];
  avoidMcp: string[];
  inputs: string;
  outputs: string;
  /** When the role may say it is done. */
  done: string;
  /** Words that find the role's agent in a repo by name (`qa` finds `qa-engineer`, `demo-qa-engineer`). */
  keys: string[];
  /** Skills of ikeTerm's library or the global `~/.claude/skills` that every run of the role carries into its prompt. */
  skills?: { scope: "iketerm" | "global"; name: string }[];
  /** Shipped with ikeTerm: restored by "Khôi phục mẫu" if deleted. */
  builtin?: boolean;
};

/** `retry`: the step runs again by itself after it failed (section 17 of the canvas spec). */
export type Step = { id: string; role: string; task: string; retry?: Retry };

export type Stage = {
  id: string;
  name: string;
  /** The steps run one after another, or all at once. */
  arrangement: "sequence" | "parallel";
  /** "auto": one Workflow script runs the stage. "manual": it waits for the user to start it. */
  mode: "auto" | "manual";
  steps: Step[];
  /** After the steps, findings go to `fixer`, who fixes and the steps run again, at most `max` times. */
  fixLoop: { fixer: string; max: number } | null;
  /** A label makes the stage end in a gate the user approves; empty means none. */
  gate: string;
  /** The stage ends in a push the user approves (H2b): the host pushes the branch and opens the pull request. Absent means off. */
  push?: boolean;
  /** Names of checks of the run's repo that must read "Đạt" before the stage ends (V4-5, 13.1). Only a run on a host holds to them. */
  checks?: string[];
  /** When the stage runs (16.1); absent: always. Only a run on a host reads it. */
  condition?: Condition;
};

/** The stage with these required checks. None is no key, so a workflow without them keeps the hash its approvals were given for. */
export function withChecks(stage: Stage, names: string[]): Stage {
  const next = { ...stage, checks: names };
  if (!names.length) delete (next as Stage).checks;
  return next;
}

export type FrameworkWorkflow = { id: string; name: string; description: string; stages: Stage[]; builtin?: boolean };

/** The agent a repo has (a `.claude/agents` name) that stands for a role in that repo. */
export type Binding = { repo: string; role: string; agent: string };

/** How a repo's tickets are closed by default: the Claude tab is asked, or ikeTerm does it with Integrations. */
export type CloseVia = "claude" | "integration";
export type Framework = {
  version: 1;
  roles: Role[];
  workflows: FrameworkWorkflow[];
  bindings: Binding[];
  closeVia?: Record<string, CloseVia>;
  /** A repo's own skills, by repo then role: only runs in that repo carry them. */
  repoSkills?: Record<string, Record<string, string[]>>;
  /** The columns of a repo's Tasks board, each with its handler. Absent: the starter set. */
  boards?: Record<string, BoardColumn[]>;
  /** The columns of a repo's Việc board (V1-8), by the Việc repo string the host gives. Read through `setFor`, which takes any value: the file is not trusted. */
  viecColumns?: Record<string, ViecColumn[]>;
};

export const MAX_FIX_ROUNDS = 5;
export const emptyFramework = (): Framework => ({ version: 1, roles: [], workflows: [], bindings: [] });
export const newId = () => Math.random().toString(36).slice(2, 10);

/** The words of an agent name: `demo-qa-engineer` is demo, qa, engineer. */
const words = (name: string) =>
  name
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/**
 * The repo agent that stands for a role, found by name: a key matches a word of the name (`qa` finds `demo-qa-engineer`;
 * a key of four letters or more also finds a longer word, `review` finds `reviewer`). The best match holds most of the
 * role's keys, then the shortest name, then the first alphabetically. Null when none matches. The user confirms it.
 */
export function suggestAgent(role: Pick<Role, "keys">, agents: string[]): string | null {
  const keys = role.keys.map((k) => k.trim().toLowerCase()).filter(Boolean);
  if (keys.length === 0) return null;
  const hit = (k: string, ws: string[]) => ws.some((w) => w === k || (k.length >= 4 && w.startsWith(k)));
  const scored = agents
    .map((a) => ({ a, hits: keys.filter((k) => hit(k, words(a))).length }))
    .filter((x) => x.hits > 0)
    .sort((x, y) => y.hits - x.hits || x.a.length - y.a.length || x.a.localeCompare(y.a));
  return scored[0]?.a ?? null;
}

export const closeViaFor = (fw: Pick<Framework, "closeVia">, repo: string): CloseVia => fw.closeVia?.[repo] ?? "claude";

export function bindingFor(fw: Framework, repo: string, role: string): string | null {
  return fw.bindings.find((b) => b.repo === repo && b.role === role)?.agent ?? null;
}

// where the host lets an emoji's joiner and selectors stand
const PICTOGRAPH =
  /[\u00a9\u00ae\u203c\u2049\u2122\u2139\u2194-\u21aa\u231a-\u23ff\u24c2\u25aa-\u27bf\u2934\u2935\u2b05-\u2b55\u3030\u303d\u3297\u3299\u{1f000}-\u{1faff}]/u;

/** The host's rule for the name of a workflow, stage, role or gate (`clear_name` in src-tauri/src/host/workflow.rs): nothing hidden, but for
 * what makes an emoji. */
export function clearName(name: string): boolean {
  const all = [...name];
  return all.every((c, i) => {
    const prev = all[i - 1] ?? " ";
    const next = all[i + 1] ?? " ";
    if ((c === "\ufe0e" || c === "\ufe0f") && (PICTOGRAPH.test(prev) || (/[0-9#*]/.test(prev) && next === "\u20e3"))) return true;
    if (c === "\u200d" && (PICTOGRAPH.test(prev) || prev === "\ufe0f") && PICTOGRAPH.test(next)) return true;
    return !hasHidden(c);
  });
}

/** What the host compares two workflow or stage names by (`name_key`): not case, and not an emoji's joiner and selectors. */
export const nameKey = (name: string): string =>
  name
    .trim()
    .replace(/\u200d|\ufe0e|\ufe0f/g, "")
    .toLowerCase();

/**
 * The names a host refuses, as sentences. Saving stops on them, as on a name taken; a run in a Claude tab does not, so they are not among the
 * `workflowProblems`.
 */
export function nameProblems(wf: FrameworkWorkflow, roles: Pick<Role, "id" | "name">[], say: (s: string) => string = (s) => s): string[] {
  const unclear = new Set(roles.filter((r) => !clearName(r.name)).map((r) => r.id));
  const out: string[] = [];
  if (!clearName(wf.name)) out.push(say("Tên quy trình có ký tự ẩn: gõ lại bằng tay."));
  for (const s of wf.stages) {
    if (!clearName(s.name)) out.push(`${say("Giai đoạn có tên chứa ký tự ẩn")}: ${s.name}`);
    if (!clearName(s.gate ?? "")) out.push(`${say("Giai đoạn có điểm chờ duyệt chứa ký tự ẩn")}: ${s.name}`);
    if (s.steps.some((p) => unclear.has(p.role)) || (s.fixLoop && unclear.has(s.fixLoop.fixer)))
      out.push(`${say("Giai đoạn dùng role có tên chứa ký tự ẩn")}: ${s.name}`);
  }
  return out;
}

/** What stops a workflow from running, as sentences for the user. Empty when it is sound. */
export function workflowProblems(wf: FrameworkWorkflow, roles: Pick<Role, "id">[], say: (s: string) => string = (s) => s): string[] {
  const ids = new Set(roles.map((r) => r.id));
  const out: string[] = [];
  if (wf.name.trim() === "") out.push(say("Quy trình chưa có tên."));
  if (wf.stages.length === 0) out.push(say("Quy trình chưa có giai đoạn nào."));
  const seen = new Set<string>();
  for (const [at, s] of wf.stages.entries()) {
    const key = nameKey(s.name);
    const condition = conditionProblem(wf.stages, at);
    if (condition) out.push(`${say(condition)}: ${s.name}`);
    const retry = retryProblem(s);
    if (retry) out.push(`${say(retry)}: ${s.name}`);
    if (key === "") out.push(say("Có giai đoạn chưa có tên."));
    else if (seen.has(key)) out.push(`${say("Hai giai đoạn trùng tên")}: ${s.name}`);
    seen.add(key);
    if (s.steps.length === 0) out.push(`${say("Giai đoạn chưa có bước nào")}: ${s.name}`);
    // the host refuses such a list, and with it the whole save
    if (s.checks?.some(hasHidden)) out.push(`${say("Giai đoạn có tên kiểm tra chứa ký tự ẩn")}: ${s.name}`);
    else if (s.checks && !stageChecksOk(s.checks))
      out.push(
        `${say("Giai đoạn có danh sách kiểm tra không hợp lệ (tối đa 10 tên khác nhau, mỗi tên 1 đến 40 ký tự, không có dấu cách ở đầu hoặc cuối)")}: ${s.name}`,
      );
    for (const st of s.steps) {
      if (!ids.has(st.role)) out.push(`${say("Bước dùng role không tồn tại")}: ${s.name}`);
      else if (st.task.trim() === "") out.push(`${say("Bước chưa có việc")}: ${s.name}`);
    }
    if (s.fixLoop) {
      if (!ids.has(s.fixLoop.fixer)) out.push(`${say("Vòng sửa dùng người sửa không tồn tại")}: ${s.name}`);
      if (!(s.fixLoop.max >= 1 && s.fixLoop.max <= MAX_FIX_ROUNDS)) out.push(`${say("Vòng sửa phải từ 1 đến 5 lần")}: ${s.name}`);
    }
  }
  return out;
}

/** Variables in a step's task that a run does not fill (only {{task}} {{ticket}} {{prev}}): they reach the prompt as typed. A warning, not a problem. */
export function unknownVars(task: string): string[] {
  const found = [...task.matchAll(/\{\{([^{}]*)\}\}/g)].filter((m) => m[1].trim() !== "" && !["task", "ticket", "prev"].includes(m[1])).map((m) => m[0]);
  return [...new Set(found)];
}

/** A new stage with one step run by this role: what both ways of editing add. */
export const stageFor = (role: string): Stage => ({
  id: newId(),
  name: "",
  arrangement: "sequence",
  mode: "auto",
  steps: [{ id: newId(), role, task: "" }],
  fixLoop: null,
  gate: "",
});

/** The stages (or any ordered list) with entry i moved one place up (-1) or down (1); unchanged at either end. */
export function moveStage<T>(stages: T[], i: number, d: -1 | 1): T[] {
  const to = i + d;
  if (to < 0 || to >= stages.length) return stages;
  const next = [...stages];
  [next[i], next[to]] = [next[to], next[i]];
  return next;
}

/** "name (2)", or the next number no other item has. */
export function copyName(name: string, all: Pick<FrameworkWorkflow, "name">[]): string {
  const taken = new Set(all.map((o) => nameKey(o.name)));
  for (let n = 2; ; n++) if (!taken.has(nameKey(`${name} (${n})`))) return `${name} (${n})`;
}

/** Whether another workflow already has this name (case, extra spaces and what `nameKey` leaves out aside). Saving is stopped on it; running is not. */
export function nameTaken(wf: Pick<FrameworkWorkflow, "id" | "name">, all: Pick<FrameworkWorkflow, "id" | "name">[]): boolean {
  const key = (n: string) => nameKey(n).replace(/\s+/g, " ");
  return key(wf.name) !== "" && all.some((o) => o.id !== wf.id && key(o.name) === key(wf.name));
}

/**
 * Adds the shipped roles and workflows the user does not have (a built-in deleted, or one added by a newer version).
 * What the user has stays as it is, edits included. Roles first as they were, then the restored ones.
 */
export function mergeSeed(fw: Framework, seed: { roles: Role[]; workflows: FrameworkWorkflow[] }): Framework {
  const haveRole = new Set(fw.roles.map((r) => r.id));
  const haveWf = new Set(fw.workflows.map((w) => w.id));
  return {
    ...fw,
    roles: [...fw.roles, ...seed.roles.filter((r) => !haveRole.has(r.id))],
    workflows: [...fw.workflows, ...seed.workflows.filter((w) => !haveWf.has(w.id))],
  };
}

/** Whether a parsed value is a saved framework this version reads, down to the fields the app reads: a bad file must not reach the pages (a role with no mcp list blanked Settings). */
export const isFramework = (v: unknown): v is Framework => {
  const f = v as Partial<Framework> | null;
  if (!f || f.version !== 1 || !Array.isArray(f.roles) || !Array.isArray(f.workflows) || !Array.isArray(f.bindings)) return false;
  const str = (x: unknown) => typeof x === "string";
  return (
    f.roles.every((r) => str(r?.id) && str(r.name) && str(r.instruction) && Array.isArray(r.mcp) && Array.isArray(r.avoidMcp) && Array.isArray(r.keys)) &&
    f.workflows.every(
      (w) =>
        str(w?.id) &&
        str(w.name) &&
        Array.isArray(w.stages) &&
        w.stages.every(
          (s) =>
            str(s?.id) &&
            str(s.name) &&
            Array.isArray(s.steps) &&
            s.steps.every((p) => str(p?.role) && str(p.task) && (p.retry === undefined || (typeof p.retry === "object" && p.retry !== null))) &&
            (s.checks === undefined || (Array.isArray(s.checks) && s.checks.every(str))) &&
            // its shape is for `workflowProblems` to say: a bad condition must not cost the whole file
            (s.condition === undefined || (typeof s.condition === "object" && s.condition !== null)),
        ),
    ) &&
    f.bindings.every((b) => str(b?.repo) && str(b.role) && str(b.agent))
  );
};

/** The framework and gate rules in one file, to carry to another machine or share. */
export type Bundle = { kind: "iketerm-framework"; version: 1; framework: Framework; gateRules: GateRule[] };

/** A bundle read from a file's text, or null when the text is not one (or its framework is damaged). */
export function readBundle(text: string): Bundle | null {
  try {
    const v = JSON.parse(text) as Partial<Bundle>;
    if (v.kind !== "iketerm-framework" || v.version !== 1 || !isFramework(v.framework) || !Array.isArray(v.gateRules)) return null;
    const str = (x: unknown) => typeof x === "string";
    const ok = v.gateRules.every((g) => str(g?.id) && str(g.workflow) && str(g.field) && str(g.equals) && Array.isArray(g.actions));
    return ok ? (v as Bundle) : null;
  } catch {
    return null;
  }
}

/** Items of `cur` and `inc` by id, the file's version for an id both have; `cur`'s order first. */
export function mergeById<T extends { id: string }>(cur: T[], inc: T[]): T[] {
  const byId = new Map(inc.map((x) => [x.id, x]));
  return [...cur.map((x) => byId.get(x.id) ?? x), ...inc.filter((x) => !cur.some((c) => c.id === x.id))];
}

/** A framework from a file merged into the current one: roles and workflows by id, bindings by repo and role; the file wins. */
export function mergeFramework(cur: Framework, inc: Framework): Framework {
  const key = (b: Binding) => `${b.repo}\n${b.role}`;
  const incKeys = new Set(inc.bindings.map(key));
  return {
    ...cur,
    roles: mergeById(cur.roles, inc.roles),
    workflows: mergeById(cur.workflows, inc.workflows),
    bindings: [...cur.bindings.filter((b) => !incKeys.has(key(b))), ...inc.bindings],
    repoSkills: { ...cur.repoSkills, ...inc.repoSkills },
  };
}

// ---- a host's list of workflows ----

/** A workflow this app or the host cannot read is listed with its id, its name and no stage; no valid one has none. */
export const unreadable = (w: { id: string; stages?: number }): boolean => w.stages === 0;
/** Those of a list that can be picked. */
export const readable = <T extends { id: string; stages?: number }>(list: readonly T[]): T[] => list.filter((w) => !unreadable(w));
/** The choices of a picker: the workflows that can be read and, when the chosen one cannot, that one too, off, with why. */
export const flowOptions = (list: readonly { id: string; name: string; stages?: number }[], chosen: string, why: string): [string, string, string?][] =>
  list.filter((w) => !unreadable(w) || w.id === chosen).map((w) => (unreadable(w) ? [w.id, w.name, why] : [w.id, w.name]));
