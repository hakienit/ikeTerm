// The Task view (IKE-168, docs/p5-remote-host-spec.md 5i): the Tasks of one host, this machine's or a remote one, read-only. Pure code:
// hostTasks.check.ts runs it under node.

import { applyTaskEvent, type Execution, type Task, type TaskEvent } from "./tasks.ts";

/** A Task as the page keeps it: ids belong to one host, so it is told which. */
export type HostTask = Task & { hostId: string };

/**
 * The Tasks a person made, newest change first. A step of a Plan or of a workflow run is a Task too, and so is the root Task of a run: they
 * belong to the run's own screen, so they stay out here. `hidden` holds the ids of the roots of the host's runs.
 */
export const shownTasks = (tasks: Task[], hidden: ReadonlySet<string>): Task[] =>
  tasks.filter((t) => !t.run && !t.plan && !hidden.has(t.id)).sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));

/** The list of one host after a push from that host (the caller keeps the lists apart by host). */
export const applyHostTaskEvent = (tasks: Task[], e: TaskEvent): Task[] => applyTaskEvent(tasks, e);

/** The root Task of a run is not shown with the Tasks: a `wfrun.*` push or the host's run list names it. */
export const rootsOf = (runs: { taskId: string }[]): Set<string> => new Set(runs.map((r) => r.taskId));

/** What the executions of a Task say in one word, the newest first. */
export type ExecutionLine = { id: string; attempt: number; state: string; result: string | null; failure: string | null };

const OUTCOME: Record<string, string> = { succeeded: "xong", failed: "hỏng", cancelled: "đã hủy", limit_reached: "chạm giới hạn" };

export function executionsOf(executions: Execution[]): ExecutionLine[] {
  return [...executions]
    .sort((a, b) => b.attempt - a.attempt)
    .map((e) => ({
      id: e.id,
      attempt: e.attempt,
      state:
        e.observed === "exited" || e.observed === "lost"
          ? e.outcome
            ? OUTCOME[e.outcome]
            : e.observed === "lost"
              ? "mất"
              : "đã kết thúc"
          : e.runPhase === "waiting"
            ? "chờ bạn"
            : "đang chạy",
      result: e.result ?? null,
      failure: e.failure ?? null,
    }));
}
