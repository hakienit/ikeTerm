// Workflows the ikeTerm host owns and runs (Phase 4, docs/p4-workflow-spec.md): their shapes on the page, what the Desktop sends the host
// (its Framework, once; the arguments of a run), and what the page reads from a run. Pure code: src/lib/workflows.check.ts runs it under node.
import type { Binding, Framework, FrameworkWorkflow, Role } from "./framework.ts";
import type { Gate, Limits, Permissions, StageState, StepState } from "./tasks.ts";

export type RunState = "running" | "done" | "failed" | "cancelled";

/** What the steps of a run found, merged: a later step's value replaces an earlier one's. */
export type RunTrace = { branch?: string; commit?: string; mr?: string; liveTest?: "pass" | "fail"; report?: string };

/** `task` is the Task made for the step in the stage's current round, none until it starts (and none for a step of a manual stage). */
export type RunStep = { id: string; role: string; task?: string; state: StepState; note?: string };

export type RunStage = {
  id: string;
  name: string;
  state: StageState;
  /** The round of the fix loop the stage is in: 0 for the first run of its steps. */
  round: number;
  /** The stage waits for the user to say it is done (`wfrun_stage_done`). */
  manual: boolean;
  note?: string;
  steps: RunStep[];
};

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
  trace: RunTrace;
  stages: RunStage[];
};

export type WorkflowSummary = { id: string; name: string; description: string; stages: number; steps: number; builtin: boolean };

/** What `wfrun_start` takes. Only what is given is sent, so the host's defaults hold for the rest. */
export type RunStartOptions = {
  ticket?: string;
  /** `claude` when absent. */
  runtime?: string;
  model?: string;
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
        steps: s.steps.map((p) => ({ id: p.id, role: p.role, task: p.task })),
        fixLoop: s.fixLoop ? { fixer: s.fixLoop.fixer, max: s.fixLoop.max } : null,
        gate: s.gate,
      })),
    });
  return { roles: fw.roles.map(role), workflows: fw.workflows.map(workflow) };
}

/** Whether a host is asked to take the Framework: it holds workflows and has none yet (an `exists` answer later is no error to show). */
export const shouldImport = (host: { workflows: boolean }, fw: Pick<Framework, "roles" | "workflows">, held: number) =>
  host.workflows && held === 0 && fw.workflows.length > 0;

/** The roles a workflow calls: its steps' and its fix loops' fixers, each once, in order. */
export function rolesOf(w: Pick<FrameworkWorkflow, "stages">): string[] {
  const out: string[] = [];
  for (const s of w.stages) for (const id of [...s.steps.map((p) => p.role), ...(s.fixLoop ? [s.fixLoop.fixer] : [])]) if (!out.includes(id)) out.push(id);
  return out;
}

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

/** The runs list after an event: a run already listed is replaced where it is, a new one goes first (newest first). Only the `wfrun.*` kinds carry a run. */
export const applyRunEvent = (runs: WorkflowRun[], e: { kind: string; run?: WorkflowRun | null }): WorkflowRun[] => {
  const run = e.run;
  if (!e.kind.startsWith("wfrun.") || !run) return runs;
  return runs.some((r) => r.id === run.id) ? runs.map((r) => (r.id === run.id ? run : r)) : [run, ...runs];
};

/** The stage a running run is in: the first that has not ended. */
export const currentStage = (run: Pick<WorkflowRun, "stages">): RunStage | null =>
  run.stages.find((s) => s.state === "pending" || s.state === "running") ?? null;

/** What a run waits for from the user: a manual stage to be marked done, or a gate on a stage to be decided. */
export type Waiting = { kind: "stage_done"; stage: string } | { kind: "gate"; stage: string; gate: string; label: string };

/** `gates` are the gates of the run's root Task (`gate_list`). Nothing is waited for once the run has ended. */
export function waitingFor(run: WorkflowRun, gates: Gate[]): Waiting[] {
  if (run.state !== "running") return [];
  const out: Waiting[] = [];
  for (const g of gates)
    if (g.kind === "stage" && g.run === run.id && g.state === "pending" && g.stage)
      out.push({ kind: "gate", stage: g.stage, gate: g.id, label: g.label ?? "" });
  for (const s of run.stages)
    if (s.manual && s.state === "running" && s.steps.some((p) => p.state !== "succeeded")) out.push({ kind: "stage_done", stage: s.id });
  return out;
}

/** How far a run is: stages that succeeded of all of them. */
export const progress = (run: Pick<WorkflowRun, "stages">) => ({ done: run.stages.filter((s) => s.state === "succeeded").length, total: run.stages.length });
