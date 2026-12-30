// Workflows the ikeTerm host owns and runs (Phase 4, docs/p4-workflow-spec.md): their shapes on the page, what the Desktop sends the host
// (its Framework, once; the arguments of a run), and what the page reads from a run. Pure code: src/lib/workflows.check.ts runs it under node.
import { cleanRetry, hasRetry, type RetryWait } from "./retry.ts";
import { clearName, nameKey, nameProblems, workflowProblems, type Binding, type Framework, type FrameworkWorkflow, type Role } from "./framework.ts";
import { pushOpen } from "./pushGate.ts";
import type { Tr } from "./automaticStop.ts";
import { cleanCondition } from "./condition.ts";
import { visible } from "./transcript.ts";
import type { Gate, Limits, Permissions, StageState, StepState } from "./tasks.ts";
import type { CheckState } from "@/types";

export type RunState = "running" | "done" | "failed" | "cancelled";

export type Tone = "waiting" | "busy" | "error" | "outline";

/** The words and colour of a state the host sent: a newer host may send one that no table of this Desktop has (IKE-395). */
export function stateLook<S extends string>(state: string, labels: Record<S, string>, tones?: Record<S, Tone>): { label: string; tone: Tone } {
  if (!Object.hasOwn(labels, state)) return { label: "không đọc được", tone: "outline" };
  return { label: labels[state as S], tone: tones?.[state as S] ?? "outline" };
}

/** What the steps of a run found, merged: a later step's value replaces an earlier one's. */
export type RunTrace = { branch?: string; commit?: string; mr?: string; liveTest?: "pass" | "fail"; report?: string };

/** `task` is the Task made for the step in the stage's current round, none until it starts (and none for a step of a manual stage). */
/** `retry`: it failed and waits to run again; its `state` stays `running` (17.8). */
export type RunStep = { id: string; role: string; task?: string; state: StepState; note?: string; retry?: RetryWait };

/** A Task of a stage's fix loop that is not one of its `steps`: a step of a round before, or a fixer (`step` is `.fix`). `round` counts from 0. */
export type LoopTask = { step: string; round: number; task: string };

/** A check a stage requires (13.5). `state` is the word to show: the one the stage stored, else the row's own while it waits or runs. */
export type StageCheck = { name: string; state: CheckState | "never" | "stale"; id?: string; exitCode?: number; flagged?: string[]; fenced?: false };

export type RunStage = {
  /** Skipped because its condition was not true (16.4). */
  passedOver?: true;
  id: string;
  name: string;
  state: StageState;
  /** The round of the fix loop the stage is in: 0 for the first run of its steps. */
  round: number;
  /** The stage waits for the user to say it is done (`wfrun_stage_done`). */
  manual: boolean;
  note?: string;
  steps: RunStep[];
  /** In the order made (IKE-389). Absent: no fix loop, or an older host. */
  loopTasks?: LoopTask[];
  /** Absent: no required check, or an older host. */
  checks?: StageCheck[];
  /** The fixer Tasks of the required checks, oldest first. They are not in `loopTasks`. */
  checkFixes?: string[];
};

/** A row of a fix loop. `role`: the step's Role, none for the fixer. `fix`: the n of "Vòng sửa {n}"; 0 is the first run of the steps. */
export type LoopRow = { task: string; role?: string; fix: number };

/** `now`: the fixer of the round the stage is in. `before`: everything else, in the host's order. */
export function loopRows(s: RunStage): { now: LoopRow[]; before: LoopRow[] } {
  const out = { now: [] as LoopRow[], before: [] as LoopRow[] };
  for (const l of s.loopTasks ?? []) {
    if (!l.task) continue;
    const fixer = l.step === ".fix";
    // the fixer of round n works after the steps of round n: its Task is named "fix n+1"
    const row: LoopRow = fixer
      ? { task: l.task, fix: l.round + 1 }
      : { task: l.task, role: s.steps.find((p) => p.id === l.step)?.role ?? l.step, fix: l.round };
    out[fixer && l.round === s.round ? "now" : "before"].push(row);
  }
  return out;
}

/** One run of a workflow. A list and a `task-event` leave `stages` empty; `wfrun_get` has them. */
export type WorkflowRun = {
  id: string;
  workflowId: string;
  /** The workflow's name when the run began. */
  name: string;
  /** The Task made for the run: it holds the user's words and the Grant. */
  taskId: string;
  state: RunState;
  ticket: string;
  createdAt: string;
  endedAt?: string;
  decidedBy: string;
  /** The queue the run waited in before approval (IKE-223). */
  origin?: string;
  /** Why the host ended the run by itself: `stop` is the kill switch (V1-7); the Desktop reads any other word as none. None for every other run and for a host before it. */
  endReason?: string;
  trace: RunTrace;
  /** How the steps were started; none for a run from before the host kept it. */
  settings?: StartedWith;
  /** Stages ended well of all of them, so a list says how far a run got without its stages (a host that does not say it: none). */
  progress?: { done: number; total: number };
  stages: RunStage[];
  /** The checks of the stage the run failed on, in a list too. Told to a proven Desktop only. */
  failedChecks?: string[];
};

/**
 * `host_workflow_look` (13.6): the host's copy of one workflow. `extension`: it came with that one, and only it can change it. `roles`: every
 * Role on the host, none when unreadable. `stageChecks`: the asked host takes a workflow whose stages require checks (cap `workflow.checks`);
 * filled by the app from the host's caps, not on the wire.
 */
export type HostWorkflow = {
  state: "absent" | "there" | "unreadable";
  workflow?: FrameworkWorkflow;
  extension?: string;
  roles: Role[];
  stageChecks?: boolean;
  /** The host's copy is a graph, and it takes conditions (cap `graphs`): the app fills both, as it does `stageChecks` (16.4). */
  graph?: boolean;
  conditions?: boolean;
  /** It takes a retry policy (cap `retries`): filled by the app, as `conditions` is (17.8). */
  retries?: boolean;
};
/** `host_workflow_put`: the ids of the roles the host added, and of those it keeps as it has them. */
export type WorkflowPutOk = { workflow: FrameworkWorkflow; added: string[]; kept: string[] };

/**
 * What the host keeps of `wfrun_start` for a run: never the env, the account or a Grant. `runtime` is kept by a host that lets a run go on
 * (IKE-233); `unkept`: the run was started with variables (to set or to remove) or an account, so it cannot go on as it ran.
 */
export type StartedWith = { permissions?: Permissions; limits?: Limits; model?: string; effort?: string; runtime?: string; unkept?: boolean };

/** `extension`: the extension it came with, whose approved permissions a run stays within. */
export type WorkflowSummary = { id: string; name: string; description: string; stages: number; steps: number; builtin: boolean; extension?: string };

/** What `wfrun_start` takes. Only what is given is sent, so the host's defaults hold for the rest. */
export type RunStartOptions = {
  ticket?: string;
  /** `claude` when absent. */
  runtime?: string;
  model?: string;
  /** `--effort` for every step; none: each role's own, for a role with no repo agent. */
  effort?: string;
  account?: string;
  env?: Record<string, string>;
  envRemove?: string[];
  permissions?: Permissions;
  limits?: Limits;
  /** Steps at once in a parallel stage: 2 when absent, held to 1..4 by the host. */
  maxParallel?: number;
};

const given = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/** What `framework_import` takes: the Framework's roles and workflows, field by field (the host refuses a field it does not know). */
export function hostImport(fw: Pick<Framework, "roles" | "workflows">) {
  const role = (r: Role) =>
    given({
      id: r.id,
      name: r.name,
      summary: r.summary,
      instruction: r.instruction,
      // "" is the picker's "default": the host takes a word or nothing
      model: r.model || undefined,
      effort: r.effort || undefined,
      mcp: r.mcp,
      avoidMcp: r.avoidMcp,
      inputs: r.inputs,
      outputs: r.outputs,
      done: r.done,
      keys: r.keys,
      skills: r.skills?.map((s) => ({ scope: s.scope, name: s.name })),
      builtin: r.builtin,
    });
  const workflow = (w: FrameworkWorkflow) =>
    given({
      id: w.id,
      name: w.name,
      description: w.description,
      builtin: w.builtin,
      stages: w.stages.map((s) => ({
        id: s.id,
        name: s.name,
        arrangement: s.arrangement,
        mode: s.mode,
        steps: s.steps.map((p) => ({ id: p.id, role: p.role, task: p.task, ...(p.retry ? { retry: cleanRetry(p.retry) } : {}) })),
        fixLoop: s.fixLoop ? { fixer: s.fixLoop.fixer, max: s.fixLoop.max } : null,
        gate: s.gate,
        // the host refuses a field it does not know (an older one): send it only when on
        ...(s.push ? { push: true } : {}),
        ...(s.checks?.length ? { checks: s.checks } : {}),
        ...(s.condition ? { condition: cleanCondition(s.condition) } : {}),
      })),
    });
  return { roles: fw.roles.map(role), workflows: fw.workflows.map(workflow) };
}

/**
 * The part of the Framework a host takes: one role or workflow it refuses would cost the whole `framework_import`. `left` is the ids of the
 * workflows that stay here; `conditional` those that have a condition, `retried` those with a retry policy and no condition: only
 * "Lưu lên host" carries either (16.8, 17.9).
 */
export function importable(fw: Pick<Framework, "roles" | "workflows">) {
  const seen = new Set<string>();
  const workflows = fw.workflows.filter((w) => {
    const key = nameKey(w.name);
    if (seen.has(key) || workflowProblems(w, fw.roles).length + nameProblems(w, fw.roles).length > 0) return false;
    seen.add(key);
    return true;
  });
  const conditional = workflows.filter((w) => w.stages.some((s) => s.condition));
  const retried = workflows.filter((w) => hasRetry(w) && !conditional.includes(w));
  return {
    roles: fw.roles.filter((r) => clearName(r.name)),
    workflows: workflows.filter((w) => !conditional.includes(w) && !retried.includes(w)),
    left: fw.workflows.filter((w) => !workflows.includes(w)).map((w) => w.id),
    conditional: conditional.map((w) => w.id),
    retried: retried.map((w) => w.id),
  };
}

/** What a hand-over to `hostId` left here, by workflow id: those the host would refuse, and those with stage checks it did not take. */
export type Stayed = { hostId: string; refused: string[]; checked: string[]; conditional: string[]; retried: string[] };

/** `took`: how many workflows the host answered it took; fewer than were sent are those the forward keeps from a host without `workflow.checks`. */
export function stayedFrom(hostId: string, take: ReturnType<typeof importable>, took = take.workflows.length): Stayed {
  const checked = took < take.workflows.length ? take.workflows.filter((w) => w.stages.some((s) => s.checks?.length)).map((w) => w.id) : [];
  return { hostId, refused: take.left, checked, conditional: take.conditional, retried: take.retried };
}

/** What to say now, or null. A workflow the host holds (`held`) or the Framework no longer has is not named; a name is the Framework's now. */
export function leftHere(tr: Tr, stayed: Stayed, fw: Pick<Framework, "workflows">, held: { id: string }[] = []): string | null {
  const names = (ids: string[]) =>
    fw.workflows
      .filter((w) => ids.includes(w.id) && !held.some((h) => h.id === w.id))
      .map((w) => visible(w.name.trim() || w.id))
      .join(", ");
  const refused = names(stayed.refused);
  const checked = names(stayed.checked);
  const conditional = names(stayed.conditional);
  const retried = names(stayed.retried);
  const said = [
    refused && tr("Chưa chuyển lên host vì host không nhận: {names}. Sửa trong Framework rồi lưu lên host.", { names: refused }),
    checked && tr("Chưa chuyển lên host vì host chưa nhận giai đoạn có kiểm tra: {names}.", { names: checked }),
    conditional && tr('Chưa chuyển lên host vì có điều kiện: {names}. Dùng "Lưu lên host" ở từng quy trình.', { names: conditional }),
    retried && tr('Chưa chuyển lên host vì có tự thử lại: {names}. Dùng "Lưu lên host" ở từng quy trình.', { names: retried }),
  ];
  return said.filter(Boolean).join(" ") || null;
}

/** A window event: a workflow was written to the host named in `detail` (or may have been), so its list is read again. */
export const WORKFLOWS_CHANGED = "iketerm:workflows-changed";

/** Whether a host is asked to take the Framework: it holds workflows and has none yet (an `exists` answer later is no error to show). */
export const shouldImport = (host: { workflows: boolean }, fw: Pick<Framework, "roles" | "workflows">, held: number) =>
  host.workflows && held === 0 && fw.workflows.length > 0;

/** The roles a workflow calls: its steps' and its fix loops' fixers, each once, in order. */
export function rolesOf(w: Pick<FrameworkWorkflow, "stages">): string[] {
  const out: string[] = [];
  for (const s of w.stages) for (const id of [...s.steps.map((p) => p.role), ...(s.fixLoop ? [s.fixLoop.fixer] : [])]) if (!out.includes(id)) out.push(id);
  return out;
}

/** Every check some stage requires, each once: what a run in a Claude tab leaves undone (13.1). Exact names, as the host compares them. */
export const requiredChecks = (w: Pick<FrameworkWorkflow, "stages">): string[] => [...new Set(w.stages.flatMap((s) => s.checks ?? []))];

/** The repo agent each role of the workflow works as in `repo`: the Framework's bindings, for the roles that have one. */
export function agentsFor(fw: { bindings: Binding[] }, repo: string, w: Pick<FrameworkWorkflow, "stages">): Record<string, string> {
  const out: Record<string, string> = {};
  for (const role of rolesOf(w)) {
    const agent = fw.bindings.find((b) => b.repo === repo && b.role === role)?.agent;
    if (agent) out[role] = agent;
  }
  return out;
}

/**
 * The arguments of `wfrun_start`: the workflow, what the user wants done, the folder, how the steps run, and the repo agent of each role
 * (`agents`, sent only when there are some, and only for `claude`: the host refuses it for another runtime).
 */
export function runArgs(
  w: Pick<FrameworkWorkflow, "id" | "stages">,
  task: string,
  cwd: string,
  fw: { bindings: Binding[] },
  repo: string | null,
  o: RunStartOptions = {},
) {
  const agents = repo && (o.runtime ?? "claude") === "claude" ? agentsFor(fw, repo, w) : {};
  return { start: given({ workflow: w.id, task, cwd, ...o, agents: Object.keys(agents).length ? agents : undefined }) };
}

/** What the steps of a run may do in the folder: read only, also edit files, also run the commands listed. `bypassPermissions` is no level (the host refuses it). */
export type PermLevel = "read" | "edit" | "run";

/** What the Run dialog holds. Numbers stay text so an empty field means "the default". */
export type RunSettings = { level: PermLevel; commands: string; turns: string; seconds: string; model: string; effort: string };
export const DEFAULT_RUN_SETTINGS: RunSettings = { level: "read", commands: "", turns: "", seconds: "", model: "", effort: "" };
export const DEFAULT_TURNS = 25;
export const DEFAULT_SECONDS = 600;

/** One `Bash(...)` pattern per line, blank lines left out. */
export const commandLines = (text: string): string[] =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

const inRange = (s: string, lo: number, hi: number) => s.trim() === "" || (/^\d+$/.test(s.trim()) && Number(s) >= lo && Number(s) <= hi);

/** What is wrong with the settings: the 1-based line of the first bad command, and whether turns or seconds are out of range. Only the "run" level reads the commands. */
export function settingsErrors(s: RunSettings): { commandLine?: number; turns?: true; seconds?: true } {
  const e: { commandLine?: number; turns?: true; seconds?: true } = {};
  if (s.level === "run") {
    const bad = commandLines(s.commands).findIndex((l) => {
      const inner = /^Bash\((.+)\)$/.exec(l)?.[1].trim();
      return !inner || inner === "*" || inner === ":*" || l.length > 200 || [...l].some((c) => c < " " || c === "\x7f");
    });
    if (bad >= 0) e.commandLine = bad + 1;
  }
  if (!inRange(s.turns, 1, 200)) e.turns = true;
  if (!inRange(s.seconds, 10, 7200)) e.seconds = true;
  return e;
}

/** What `wfrun_start` takes for these settings (no Grant). An empty number is the default, so a step never runs with no limit. */
export function settingsArgs(s: RunSettings): RunStartOptions {
  const commands = s.level === "run" ? commandLines(s.commands) : [];
  const permissions: Permissions =
    s.level === "read"
      ? { allow: ["Read", "Grep", "Glob"], deny: ["Bash", "Edit", "Write", "NotebookEdit"] }
      : s.level === "edit" || !commands.length
        ? { mode: "acceptEdits", deny: ["Bash"] }
        : { mode: "acceptEdits", allow: commands };
  return {
    permissions,
    limits: { maxTurns: Number(s.turns) || DEFAULT_TURNS, maxSeconds: Number(s.seconds) || DEFAULT_SECONDS },
    model: s.model || undefined,
    effort: s.effort || undefined,
  };
}

/** Where the last choice of the Run dialog is kept (also read by the give dialog of a Việc). */
export const RUN_SETTINGS_KEY = "iketerm.runSettings";

/** The last choice as it was stored; anything unreadable is the default. */
export function parseRunSettings(raw: string | null): RunSettings {
  try {
    const v = JSON.parse(raw ?? "null") as Partial<RunSettings> | null;
    const str = (x: unknown) => (typeof x === "string" ? x : "");
    return {
      level: v?.level === "edit" || v?.level === "run" ? v.level : "read",
      commands: str(v?.commands),
      turns: str(v?.turns),
      seconds: str(v?.seconds),
      model: str(v?.model),
      effort: str(v?.effort),
    };
  } catch {
    return DEFAULT_RUN_SETTINGS;
  }
}

const sameSet = (a: string[] = [], b: string[]) => a.length === b.length && b.every((x) => a.includes(x));

/** The level the permissions a run started with are, the reverse of `settingsArgs`; what is none of the three is "custom", and none given is Claude's own default. */
export function levelOf(p: Permissions = {}): PermLevel | "default" | "custom" {
  const mode = p.mode && p.mode !== "default" ? p.mode : undefined;
  const allow = p.allow ?? [];
  const deny = p.deny ?? [];
  if (!mode && !allow.length && !deny.length) return "default";
  if (!mode && sameSet(allow, ["Read", "Grep", "Glob"]) && sameSet(deny, ["Bash", "Edit", "Write", "NotebookEdit"])) return "read";
  if (mode === "acceptEdits" && !allow.length && sameSet(deny, ["Bash"])) return "edit";
  if (mode === "acceptEdits" && allow.length && allow.every((c) => /^Bash\(.+\)$/.test(c)) && !deny.length) return "run";
  return "custom";
}

/** The settings a stored start shows as: the reverse of `settingsArgs`. What is no level of the dialog (custom permissions) reads as the strictest, read only. */
export function settingsOf(o: { permissions?: Permissions | null; limits?: Limits | null; model?: string | null; effort?: string | null }): RunSettings {
  const level = levelOf(o.permissions ?? {});
  const text = (n?: number) => (n === undefined ? "" : String(n));
  return {
    level: level === "edit" || level === "run" ? level : "read",
    commands: level === "run" ? (o.permissions?.allow ?? []).join("\n") : "",
    turns: text(o.limits?.maxTurns),
    seconds: text(o.limits?.maxSeconds),
    model: o.model ?? "",
    effort: o.effort ?? "",
  };
}

/** The runs list after an event: a run already listed is replaced where it is, a new one goes first (newest first). Only the `wfrun.*` kinds carry a run. */
export const applyRunEvent = (runs: WorkflowRun[], e: { kind: string; run?: WorkflowRun | null }): WorkflowRun[] => {
  const run = e.run;
  if (!e.kind.startsWith("wfrun.") || !run) return runs;
  return runs.some((r) => r.id === run.id) ? runs.map((r) => (r.id === run.id ? run : r)) : [run, ...runs];
};

/** A run started again from the start (IKE-233): the Run dialog opens with what it ran, each field still the user's to change. */
export type AgainRun = { hostId: string; workflow: string; task: string; cwd: string; ticket: string; settings?: StartedWith };

/** What going on from the failed step runs again (IKE-233): the first stage that did not succeed, and its steps that did not. */
export function resumeFrom(run: Pick<WorkflowRun, "stages">): { stage: RunStage; steps: RunStage["steps"] } | null {
  // a passed-over stage is not run again, as the host leaves it
  const stage = run.stages.find((s) => s.state !== "succeeded" && !s.passedOver);
  return stage ? { stage, steps: stage.steps.filter((p) => p.state !== "succeeded") } : null;
}

/**
 * Whether a run may go on from its failed step: it failed or was cancelled, on a host that kept how it ran (a host that keeps the runtime is one
 * that lets a run go on), without variables or an account, and not with defects left. The host checks it all again, and refuses a run that
 * ended on a gate the user rejected.
 */
export const resumable = (run: Pick<WorkflowRun, "state" | "settings" | "stages">) =>
  (run.state === "failed" || run.state === "cancelled") && !!run.settings?.runtime && !run.settings.unkept && resumeFrom(run)?.stage.state !== "defects_left";

/** The stage a running run is in: the first that has not ended. */
export const currentStage = (run: Pick<WorkflowRun, "stages">): RunStage | null =>
  run.stages.find((s) => s.state === "pending" || s.state === "running") ?? null;

/** What a run waits for from the user: a manual stage to be marked done, a gate on a stage to be decided, or a push gate (pending, blocked, pushing or failed). */
export type Waiting = { kind: "stage_done"; stage: string } | { kind: "gate" | "push"; stage: string; gate: string; label: string };

/** `gates` are the gates of the run's root Task (`gate_list`). Nothing is waited for once the run has ended. */
export function waitingFor(run: WorkflowRun, gates: Gate[]): Waiting[] {
  if (run.state !== "running") return [];
  const out: Waiting[] = [];
  for (const g of gates) {
    if (g.kind !== "stage" || g.run !== run.id || !g.stage) continue;
    if (g.push) {
      if (pushOpen(g)) out.push({ kind: "push", stage: g.stage, gate: g.id, label: g.label ?? "" });
    } else if (g.state === "pending") out.push({ kind: "gate", stage: g.stage, gate: g.id, label: g.label ?? "" });
  }
  for (const s of run.stages)
    if (s.manual && s.state === "running" && s.steps.some((p) => p.state !== "succeeded")) out.push({ kind: "stage_done", stage: s.id });
  return out;
}

/** How far a run is: stages that succeeded of all of them. */
export const progress = (run: Pick<WorkflowRun, "stages" | "progress">) =>
  run.stages.length
    ? { done: run.stages.filter((s) => s.state === "succeeded" || s.passedOver).length, total: run.stages.length }
    : (run.progress ?? { done: 0, total: 0 });

/** The short line a run's row says about how it ran: the level of its permissions, then the model when one was set. None for a run from before this was kept. */
export function howShort(s?: StartedWith): { level: PermLevel | "default" | "custom"; model?: string } | null {
  return s ? { level: levelOf(s.permissions), ...(s.model ? { model: s.model } : {}) } : null;
}

/** The host of this machine: the `hostId` of a command or push that names none. */
export const LOCAL_HOST = "local";

/** A run and the host it is on: a run id is only unique within one host, so the page keys a run by both. */
export type HostRun = WorkflowRun & { hostId: string };

export const runKey = (hostId: string, id: string) => `${hostId}/${id}`;

/** Where the connection to a host is (`host_connect`, `host-state`). */
export type ConnState = {
  state: "connecting" | "connected" | "retrying" | "lost" | "failed";
  attempt?: number;
  seconds?: number;
  error?: string;
  message?: string;
};

/** The runs of every host in one list, newest first, each with its host. Equal times keep the hosts' order. */
export function mergeRuns(by: Record<string, WorkflowRun[]>, order: string[]): HostRun[] {
  const all = order.flatMap((hostId) => (by[hostId] ?? []).map((r) => ({ ...r, hostId })));
  return all
    .map((r, i) => [r, i] as const)
    .sort(([a, i], [b, j]) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : i - j))
    .map(([r]) => r);
}

/** The runs of every host after an event from `hostId`: only that host's list changes. */
export function applyHostRunEvent(
  by: Record<string, WorkflowRun[]>,
  hostId: string,
  e: { kind: string; run?: WorkflowRun | null },
): Record<string, WorkflowRun[]> {
  const mine = by[hostId] ?? [];
  const next = applyRunEvent(mine, e);
  return next === mine ? by : { ...by, [hostId]: next };
}
