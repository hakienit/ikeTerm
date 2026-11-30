import type { BoardColumn } from "./boardColumns.ts";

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
  /** Words that find the role's agent in a repo by name (`qa` finds `qa-engineer`, `hba-qa-engineer`). */
  keys: string[];
  /** Skills of ikeTerm's library or the global `~/.claude/skills` that every run of the role carries into its prompt. */
  skills?: { scope: "iketerm" | "global"; name: string }[];
  /** Shipped with ikeTerm: restored by "Khôi phục mẫu" if deleted. */
  builtin?: boolean;
};

export type Step = { id: string; role: string; task: string };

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
};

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
};

export const MAX_FIX_ROUNDS = 5;
export const emptyFramework = (): Framework => ({ version: 1, roles: [], workflows: [], bindings: [] });
export const newId = () => Math.random().toString(36).slice(2, 10);

/** The words of an agent name: `hba-qa-engineer` is hba, qa, engineer. */
const words = (name: string) => name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/**
 * The repo agent that stands for a role, found by name: a key matches a word of the name (`qa` finds `hba-qa-engineer`;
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

/** What stops a workflow from running, as sentences for the user. Empty when it is sound. */
export function workflowProblems(wf: FrameworkWorkflow, roles: Pick<Role, "id">[], say: (s: string) => string = (s) => s): string[] {
  const ids = new Set(roles.map((r) => r.id));
  const out: string[] = [];
  if (wf.name.trim() === "") out.push(say("Workflow chưa có tên."));
  if (wf.stages.length === 0) out.push(say("Workflow chưa có chặng nào."));
  const seen = new Set<string>();
  for (const s of wf.stages) {
    const key = s.name.trim().toLowerCase();
    if (key === "") out.push(say("Có chặng chưa có tên."));
    else if (seen.has(key)) out.push(`${say("Hai chặng trùng tên")}: ${s.name}`);
    seen.add(key);
    if (s.steps.length === 0) out.push(`${say("Chặng chưa có bước nào")}: ${s.name}`);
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

/** Whether another workflow already has this name (case and extra spaces aside). Saving is stopped on it; running is not. */
export function nameTaken(wf: Pick<FrameworkWorkflow, "id" | "name">, all: Pick<FrameworkWorkflow, "id" | "name">[]): boolean {
  const key = (n: string) => n.trim().replace(/\s+/g, " ").toLowerCase();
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
