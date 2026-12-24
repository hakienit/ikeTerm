// The Task view (IKE-168, docs/p5-remote-host-spec.md 5i): the Tasks of one host, this machine's or a remote one, read-only. Pure code:
// hostTasks.check.ts runs it under node.

import { applyTaskEvent, planDecideArgs, runArgs, taskArgs, type Execution, type Gate, type Task, type TaskEvent } from "./tasks.ts";
import { settingsArgs, stateLook, type RunSettings } from "./workflows.ts";

/** A Task as the page keeps it: ids belong to one host, so it is told which. */
export type HostTask = Task & { hostId: string };

/**
 * The Tasks a person made, newest change first. A step of a Plan or of a workflow run is a Task too, and so is the root Task of a run: they
 * belong to the run's own screen, so they stay out here. `hidden` holds the ids of the roots of the host's runs.
 */
export const shownTasks = (tasks: Task[], hidden: ReadonlySet<string>): Task[] =>
  tasks.filter((t) => !t.run && !t.plan && !hidden.has(t.id)).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));

/** What "Task" and Home say of a gate, by its kind. */
export const GATE_LABEL: Record<Gate["kind"], string> = {
  before_run: "Cần bạn duyệt trước khi chạy",
  after_result: "Cần bạn xem kết quả",
  stage: "Cần bạn duyệt giai đoạn",
};
/** The same words for a kind as the host sent it, which may be one this Desktop does not know (IKE-395). */
export const gateLabel = (kind: string): string => stateLook(kind, GATE_LABEL).label;

/** The list of one host after a push from that host (the caller keeps the lists apart by host). */
export const applyHostTaskEvent = (tasks: Task[], e: TaskEvent): Task[] => applyTaskEvent(tasks, e);

/**
 * A read of the Tasks that a push overtook, laid over the list shown: for each Task the newer of the two (the shown one on a tie, it holds the
 * push), and the Tasks only a push brought.
 */
export function mergeRead(read: Task[], shown: Task[] | null): Task[] {
  const by = new Map((shown ?? []).map((t) => [t.id, t]));
  const merged = read.map((t) => {
    const held = by.get(t.id);
    by.delete(t.id);
    return held && held.updatedAt >= t.updatedAt ? held : t;
  });
  return [...by.values(), ...merged];
}

/** The root Task of a run is not shown with the Tasks: a `wfrun.*` push or the host's run list names it. */
export const rootsOf = (runs: { taskId: string }[]): Set<string> => new Set(runs.map((r) => r.taskId));

/**
 * The button a Task has beside its title to start or stop it (a wait for a place has its own). The root Task of a workflow run is never started: its
 * run is used in "Quy trình" (IKE-378), and only a run of its own that still goes can be stopped, which stops that run and nothing else.
 */
export function taskAction(task: Pick<Task, "observed" | "desired" | "runRoot">, executions: Pick<Execution, "observed">[]): "start" | "stop" | null {
  if (task.runRoot) return executions.some((e) => e.observed === "starting" || e.observed === "running") ? "stop" : null;
  if (task.observed === "running") return "stop";
  return task.desired === "active" ? "start" : null;
}

/** What the executions of a Task say in one word, the newest first. */
/** `decidedBy`: who decided the run starts (IKE-223), none for a run from before. */
export type ExecutionLine = {
  id: string;
  attempt: number;
  state: string;
  /** None: a terminal run (a host from before modes). Only a headless one has a record. */
  mode?: Execution["mode"];
  result: string | null;
  failure: string | null;
  decidedBy?: string;
  fenced?: boolean;
  envDropped?: string[];
};

export const OUTCOME: Record<string, string> = { succeeded: "xong", failed: "hỏng", cancelled: "đã hủy", limit_reached: "chạm giới hạn" };

export function executionsOf(executions: Execution[]): ExecutionLine[] {
  return [...executions]
    .sort((a, b) => b.attempt - a.attempt)
    .map((e) => ({
      id: e.id,
      attempt: e.attempt,
      state:
        e.observed === "exited" || e.observed === "lost"
          ? e.outcome
            ? stateLook(e.outcome, OUTCOME).label
            : e.observed === "lost"
              ? "mất"
              : "đã kết thúc"
          : e.runPhase === "waiting"
            ? "chờ bạn"
            : "đang chạy",
      ...(e.mode ? { mode: e.mode } : {}),
      result: e.result ?? null,
      failure: e.failure ?? null,
      ...(e.decidedBy ? { decidedBy: e.decidedBy } : {}),
      ...(e.fenced !== undefined ? { fenced: e.fenced } : {}),
      ...(e.envDropped !== undefined ? { envDropped: e.envDropped } : {}),
    }));
}

/**
 * What a new Task sends: `task_create` (the words and the folder: no Grant, no env, no account) and the `execution_run` that follows it, headless,
 * under the level and limits the user chose. `claude` is the runtime: a host that has none says so when the run starts.
 */
export function newTaskArgs(title: string, prompt: string, cwd: string, set: RunSettings) {
  const { permissions, limits, model } = settingsArgs(set);
  return {
    create: taskArgs({ title: title.trim(), prompt: prompt.trim(), cwd: cwd.trim() }, { delegation: false }),
    // a start the owner pressed: a host with a limit of runs keeps it until there is a place
    run: (task: string) => runArgs(task, { runtime: "claude", mode: "headless", permissions, limits, model, canWait: true }),
  };
}

/** Running again takes the same level and limits, with the Task's own prompt. */
export const rerunArgs = (task: string, set: RunSettings) => newTaskArgs("", "", "", set).run(task);

/**
 * The gates waiting for the user after a push: one made is added, one decided is gone. A stage gate belongs to a workflow run and its own
 * screen (Quy trình), so it stays out of the Task view.
 */
export function applyGateEvent(gates: Gate[], e: Pick<TaskEvent, "kind" | "gate">): Gate[] {
  const g = e.gate;
  if (!g || g.kind === "stage" || !e.kind.startsWith("gate.")) return gates;
  const rest = gates.filter((x) => x.id !== g.id);
  return g.state === "pending" ? [g, ...rest] : rest;
}

/** `plan_decide` when the user approves a Plan: the level and limits they chose, for every step. No env, no account. */
export function planApproveArgs(plan: string, set: RunSettings, cwd?: string) {
  const { permissions, limits, model } = settingsArgs(set);
  return planDecideArgs(plan, true, { permissions, limits, model, placement: cwd ? { cwd } : undefined });
}
