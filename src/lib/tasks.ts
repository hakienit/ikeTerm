// Tasks and Executions the ikeTerm host owns (docs/p1-agent-ops-spec.md; Linear IKE-118): their shapes on the page, the Agents board
// column each one belongs in, and what a Task needs when it is made for a card or job of the Desktop's own files. Pure code:
// src/lib/tasks.check.ts runs it under node. The Board does not show Tasks yet; this is the data it will.

export type TaskObserved = "new" | "running" | "succeeded" | "failed" | "cancelled";
export type ExecutionObserved = "starting" | "running" | "exited" | "lost";
/** The card or job in the Desktop's files a Task stands for. */
export type Legacy = { kind: "card" | "job"; id: string };

export type Task = {
  id: string;
  title: string;
  prompt: string;
  cwd: string;
  repo: string | null;
  desired: "active" | "cancelled";
  observed: TaskObserved;
  createdAt: string;
  updatedAt: string;
  legacy: Legacy | null;
  /** The ceiling the user gave the Task (Phase 3). Only `task_get` and `task_create` carry it: a list and a `task-event` do not, so absent is not "none". */
  grant?: Grant;
  /** The step of a Plan this Task was made for (Phase 3). */
  plan?: PlanLink;
  /** The step of a workflow run this Task was made for (Phase 4). */
  run?: RunLink;
  /** The root Task of a workflow run (IKE-378): no run of its own to start, the host refuses one. Absent on the others and on an older host. */
  runRoot?: boolean;
  /** Who decided it is made (IKE-223): `desktop`, `rule:<id>`, `discord`, `phone:<device id>` (a row from before: `phone:<name>`), `extension:<id>` or `plan:<id>`. None before. */
  decidedBy?: string;
  /** The queue it waited in: `api:<token>`, `monitor:<id>`, `phone-bot`, `phone-web:<device>` or `agent:<task>`. */
  origin?: string;
};

// ---- Phase 3: delegation (docs/p3-orchestrator-spec.md) ----

export type GateKind = "before_run" | "after_result" | "stage";
export type GateState = "pending" | "approved" | "rejected";
export type Limits = { maxTurns?: number; maxBudgetUsd?: number; maxSeconds?: number };
export type Permissions = { mode?: string; allow?: string[]; deny?: string[] };

/** The most every run of a Task may do. Set when the Task is made and never changed; empty lists mean the strictest meaning (spec section 9). */
export type Grant = {
  runtimes?: string[];
  modes?: ("headless" | "interactive" | "terminal")[];
  model?: string;
  permissionModes?: string[];
  allow?: string[];
  deny?: string[];
  limits?: Limits;
  dirs?: string[];
  gates?: GateKind[];
};

/** A stop that needs the user. Only the Desktop decides it (`gate_decide`). */
export type Gate = {
  id: string;
  taskId: string;
  kind: GateKind;
  state: GateState;
  /** For `after_result`: the run whose result it holds. */
  execution: string | null;
  createdAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
  /** For a `stage` gate: the run it belongs to, the stage it ends and the label the workflow gave it. */
  run?: string;
  stage?: string;
  label?: string;
  /** For a stage that ends in a push (H2b, IKE-273): what the host will push, to show before the gate is decided. */
  push?: PushGate;
  /** A fixer of the stage's checks changed files after the steps. `deciding`: one of them decides what a check runs. */
  checkFix?: { deciding: boolean };
  /** The stages passed over since the last approval before this one, by name (AC69). `reported`: by a number of findings the agents gave themselves. */
  passedOver?: { name: string; reported?: true }[];
};

export type PushCommit = { hash: string; subject: string; author: string };
export type PushPath = { path: string; committed: boolean; uncommitted: boolean; ci: boolean };
/** What a push gate holds (spec 8.2). Every address and message is redacted by the host: the page shows them as they are. */
export type PushGate = {
  remote: string;
  branch: string;
  /** The folder is on the base's branch: the host makes `branch`, which the Desktop may rename. */
  newBranch: boolean;
  base: string;
  head: string;
  stamp: string;
  textHash: string;
  rev: number;
  commits: PushCommit[];
  total: number;
  paths: PushPath[];
  pathsTotal: number;
  added: number;
  removed: number;
  /** A changed path is one a CI system runs: only the Desktop approves. */
  ci: boolean;
  title: string;
  body: string;
  blocked?: string;
  pushing?: boolean;
  committed?: string;
  pushed?: string;
  url?: string;
  error?: string;
};

export type PlanState = "proposed" | "approved" | "running" | "done" | "failed" | "cancelled";
export type StepState = "pending" | "running" | "succeeded" | "failed" | "skipped" | "cancelled";
/** A stage of a workflow run can also end `defects_left`: its fix loop ran out with blocker or high findings still there. */
export type StageState = StepState | "defects_left";
export type Step = {
  key: string;
  title: string;
  prompt: string;
  dependsOn: string[];
  /** The user approves this step before it runs. */
  gate: boolean;
  state: StepState;
  /** The Task made for the step, once it was started or held at its gate. */
  task?: string;
  /** Why the step failed or was skipped, when it had no run to say so. */
  note?: string;
};
/** What an agent proposed for a Task. A list and a `task-event` leave `steps` out; `plan_get` has them. */
export type Plan = {
  id: string;
  taskId: string;
  state: PlanState;
  /** The run of the agent that proposed it. */
  execution: string | null;
  createdAt: string;
  decidedAt?: string;
  decidedBy?: string;
  steps?: Step[];
};
export type PlanLink = { plan: string; step: string };
/** `step` is `.fix` for the fixer of a stage's fix loop; `round` counts the fix rounds of the stage (0 for the first). */
export type RunLink = { run: string; stage: string; step: string; round: number };
/** Where a Plan's steps run. Only `local` is there; `cwd` is the folder of every step (the Task's own by default). */
export type Placement = { host?: "local"; cwd?: string };

export type Execution = {
  id: string;
  taskId: string;
  attempt: number;
  session: string;
  desired: "running" | "stopped";
  observed: ExecutionObserved;
  claudeSession: string | null;
  // Phase 2 (a host from before sends none of these: a terminal run).
  runtime?: string;
  mode?: "terminal" | "headless" | "interactive";
  runtimeSession?: string | null;
  costUsd?: number | null;
  turns?: number | null;
  /** The final text: only `task_get` has it, a `task-event` has not. */
  result?: string | null;
  /** Tools the runtime refused: held like `result`. */
  denied?: string[];
  /** How a run of a runtime ended (a terminal run has none: its exit code says). */
  outcome?: "succeeded" | "failed" | "cancelled" | "limit_reached" | null;
  /** Why it failed: one short sentence from the adapter, public. */
  failure?: string | null;
  limitKind?: string | null;
  limitResetsAt?: string | null;
  /** What a run is doing while it runs. */
  runPhase?: "running" | "waiting" | "idle" | null;
  /** Who decided this run starts (IKE-223); none for a run from before. */
  decidedBy?: string;
  /** Whether the host's fence held when the run started (IKE-271); none for a run from before and for a terminal session. */
  fenced?: boolean;
  /** The names (never the values) of the host's environment variables the run was not given (IKE-272); none for a run from before. */
  envDropped?: string[];
  startedAt: string;
  endedAt: string | null;
  exitCode: number | null;
};

/** The `task-event` the host's pushes reach the page as. */
export type TaskEvent = {
  /** The host the change is from: `local` (or none, from before several hosts) is this machine. */
  hostId?: string;
  kind: string;
  task: Task;
  execution: Execution | null;
  /** For `gate.created` and `gate.decided`. */
  gate?: Gate | null;
  /** For the `plan.*` kinds: the Plan, without its steps. */
  plan?: Plan | null;
  /** For the `wfrun.*` kinds: the run, without its stages. */
  run?: import("./workflows.ts").WorkflowRun | null;
};

/** The columns of the Agents board. */
export type AgentColumn = "you" | "run" | "review" | "done";

/**
 * The column of a Task: waiting on the user (never run, or it failed), running, waiting for a look (it succeeded), closed (cancelled).
 * A succeeded Task is "waiting for review": a Claude that exits with 0 may only have been closed by the user, so the user decides.
 */
const COLUMN: Record<TaskObserved, AgentColumn> = { new: "you", running: "run", succeeded: "review", failed: "you", cancelled: "done" };
export const taskColumn = (t: Pick<Task, "observed">): AgentColumn => COLUMN[t.observed];

/**
 * The tasks list after an event: the Task replaced (or added first), newest first. Another Task's event leaves the rest as they were. A gate
 * a Plan or a run changing is not a change to the Task its event names (the Task of the gate, or the one the Plan or run is for): the list stays.
 */
export const applyTaskEvent = (tasks: Task[], e: TaskEvent): Task[] =>
  e.kind.startsWith("plan.") || e.kind.startsWith("gate.") || e.kind.startsWith("wfrun.") ? tasks : [e.task, ...tasks.filter((t) => t.id !== e.task.id)];

/** What `task_create` takes for a ticket given to an agent: the Task stands for the assignment (`card`) or its job (`job`). */
export function taskForGiven(p: { repo: string; ticket: string; key: string; prompt: string; cwd: string | null; jobId?: string }) {
  return {
    title: p.ticket,
    prompt: p.prompt,
    cwd: p.cwd ?? p.repo,
    repo: p.repo,
    legacy: p.jobId ? ({ kind: "job", id: p.jobId } as Legacy) : ({ kind: "card", id: p.key } as Legacy),
  };
}

export type RunMode = "headless" | "interactive";

/** What a run of a runtime may use (`execution_run`); all of it is optional. */
export type RunOptions = {
  /** `claude`; `fake` only in debug builds. `runtime_list` says which the host has. */
  runtime: string;
  /** `headless` when absent. */
  mode?: RunMode;
  /** The host may keep this start until there is a place (V3-4); only the owner's own press sends it. */
  canWait?: boolean;
  model?: string;
  permissions?: { mode?: string; allow?: string[]; deny?: string[] };
  limits?: { maxTurns?: number; maxBudgetUsd?: number; maxSeconds?: number };
  /** `"last"`: go on from the Task's last run of this runtime. */
  resume?: "last";
  /** For this run only; the Task's prompt is used when absent. */
  prompt?: string;
  /** The Claude configuration folder of the account to use. */
  account?: string;
  /** `interactive` only: the terminal the page builds as for a tab (the session id, its size and the command). */
  terminal?: { id: string; cols: number; rows: number; command: string[]; cwd?: string; primary?: string };
};

/** The arguments of `execution_run` for a Task: only what was given is sent, so the host's defaults hold for the rest. */
export function runArgs(task: string, o: RunOptions) {
  const { terminal: t, ...rest } = o;
  const args: Record<string, unknown> = { task, ...rest };
  if (t) Object.assign(args, { id: t.id, cols: t.cols, rows: t.rows, command: t.command, cwd: t.cwd, primary: t.primary });
  return Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined));
}

/**
 * The arguments of `task_create` with a grant. A host that does not list `delegation` (`HostStatus.delegation`) would drop the grant and run
 * the Task with no ceiling, so this refuses to build the call, as the link does when it is sent one.
 */
export function taskArgs(
  task: ReturnType<typeof taskForGiven> | { title: string; prompt: string; cwd: string; repo?: string; legacy?: Legacy; grant?: Grant },
  host: { delegation: boolean },
) {
  const t = task as { grant?: Grant };
  if (t.grant !== undefined && !host.delegation) throw new Error("this host does not hold grants: a Task with a grant is not made for it");
  return Object.fromEntries(Object.entries(task).filter(([, v]) => v !== undefined));
}

/** How a Plan's steps run, as the user's decision gives it (`plan_decide`). The host keeps it in memory only. */
export type PlanRunOptions = {
  /** `claude` when absent. */
  runtime?: string;
  model?: string;
  account?: string;
  env?: Record<string, string>;
  envRemove?: string[];
  /** For every step: a step with none cannot edit files or run commands. Each step still runs under the Grant of the Task the Plan is for. */
  permissions?: Permissions;
  limits?: Limits;
  /** Steps at once: 2 when absent, held to 1..4 by the host. */
  maxParallel?: number;
  placement?: Placement;
};

const given = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/** The arguments of `plan_decide`. A rejection carries no run options: nothing runs. */
export const planDecideArgs = (id: string, approve: boolean, o: PlanRunOptions = {}) => (approve ? given({ id, approve, ...o }) : { id, approve });

/** The arguments of `plan_propose`: only what was given, so the host's defaults hold for the rest. */
export const planProposeArgs = (task: string, o: Pick<PlanRunOptions, "runtime" | "model" | "account" | "env" | "envRemove"> = {}) => given({ task, ...o });
