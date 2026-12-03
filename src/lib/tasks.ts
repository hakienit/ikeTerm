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
};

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
  startedAt: string;
  endedAt: string | null;
  exitCode: number | null;
};

/** The `task-event` the host's pushes reach the page as. */
export type TaskEvent = { kind: string; task: Task; execution: Execution | null };

/** The columns of the Agents board. */
export type AgentColumn = "you" | "run" | "review" | "done";

/**
 * The column of a Task: waiting on the user (never run, or it failed), running, waiting for a look (it succeeded), closed (cancelled).
 * A succeeded Task is "waiting for review": a Claude that exits with 0 may only have been closed by the user, so the user decides.
 */
const COLUMN: Record<TaskObserved, AgentColumn> = { new: "you", running: "run", succeeded: "review", failed: "you", cancelled: "done" };
export const taskColumn = (t: Pick<Task, "observed">): AgentColumn => COLUMN[t.observed];

/** The tasks list after an event: the Task replaced (or added first), newest first. Another Task's event leaves the rest as they were. */
export const applyTaskEvent = (tasks: Task[], e: TaskEvent): Task[] => [e.task, ...tasks.filter((t) => t.id !== e.task.id)];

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
