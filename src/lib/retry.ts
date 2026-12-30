/**
 * The retry policy of a step (docs/v5-run-canvas-spec.md, section 17): how many more times it runs after it failed, and after how long.
 * The host judges and runs it; this is the page's mirror of its shape. Pure: src/lib/retry.check.ts runs it under node.
 */
import type { Tr } from "./automaticStop.ts";
import type { Stage } from "./framework.ts";
import type { HostLook } from "./workflowPut.ts";

/** `extra`: further attempts, 1 to 3. `wait`: seconds before each, 0 to 600. */
export type Retry = { extra: number; wait: number };
export const MAX_EXTRA = 3;
export const MAX_WAIT = 600;
export const DEFAULT_RETRY: Retry = { extra: 1, wait: 30 };

export const hasRetry = (w: { stages: readonly Stage[] }): boolean => w.stages.some((s) => s.steps.some((p) => p.retry !== undefined));

/**
 * The most a run can cost, as a multiple of itself without retries: every step runs at most as often as the one with the most tries. The run's
 * cap of 10 more tries only lowers it. 0: no step has a policy.
 */
export function costTimes(stages: readonly Stage[] = []): number {
  const extra = Math.max(0, ...stages.flatMap((s) => s.steps.map((p) => p.retry?.extra ?? 0)));
  return extra && extra + 1;
}

/**
 * What an approval says of that cost. "unknown": the host's copy is being read or could not be, which must not read as "no retry". null:
 * nothing to say, also of a workflow the host has not and of a host that keeps none.
 */
export function approvalCost(read: HostLook): number | "unknown" | null {
  if (!read) return "unknown";
  if (!("look" in read)) return read.code === "host_too_old" ? null : "unknown";
  if (read.look.state === "unreadable") return "unknown";
  return costTimes(read.look.workflow?.stages) || null;
}

/** The two fields the host knows: it refuses any other. */
export const cleanRetry = (r: Retry): Retry => ({ extra: r.extra, wait: r.wait });

const whole = (n: unknown, least: number, most: number) => Number.isInteger(n) && (n as number) >= least && (n as number) <= most;

/** What is wrong with the policies of a stage's steps, as the key of a sentence; undefined: nothing. */
export function retryProblem(stage: Stage): string | undefined {
  const held = stage.steps.flatMap((p) => (p.retry === undefined ? [] : [p.retry]));
  if (!held.length) return undefined;
  if (stage.mode === "manual") return "Giai đoạn chờ người không tự thử lại";
  if (held.some((r) => !whole(r.extra, 1, MAX_EXTRA))) return "Số lần thử lại từ 1 đến 3";
  if (held.some((r) => !whole(r.wait, 0, MAX_WAIT))) return "Thời gian chờ trước khi thử lại từ 0 đến 600 giây";
  return undefined;
}

// a step of a run that waits (17.8, 17.9)

/** `attempt`: the lần chạy that comes; `at`: when it is due. */
export type RetryWait = { attempt: number; after: "failed" | "lost"; at: string; wait: number };

/** Whole seconds until it is due: never more than the policy's wait, whatever this computer's clock says, and 0 for a time that is over. */
export function secondsLeft(r: Pick<RetryWait, "at" | "wait">, now: number): number {
  const left = Math.ceil((Date.parse(r.at) - now) / 1000);
  return left > 0 ? Math.min(left, r.wait) : 0;
}

const two = (n: number) => String(n).padStart(2, "0");
/** "còn mm:ss"; once the time is over the step only waits for a place among the runs. */
export const countdownWord = (tr: Tr, left: number): string =>
  left > 0 ? tr("còn {time}", { time: `${two(Math.floor(left / 60))}:${two(left % 60)}` }) : tr("chờ tới lượt");

export const retryLine = (tr: Tr, r: RetryWait): string =>
  r.after === "lost"
    ? tr("Tự thử lại lần {attempt} sau khi mất liên lạc", { attempt: r.attempt })
    : tr("Tự thử lại lần {attempt} sau khi hỏng", { attempt: r.attempt });

const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;

/** Calls `listener` each second until the answer is called. One timer for all of them, and none when there is none. */
export function onSecond(listener: () => void): () => void {
  listeners.add(listener);
  timer ??= setInterval(() => listeners.forEach((f) => f()), 1000);
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    clearInterval(timer);
    timer = undefined;
  };
}

/** Calls `told` each second until `r` is due, and no more. For a time that is over, nothing is started. */
export function untilDue(r: Pick<RetryWait, "at" | "wait">, told: () => void, now: () => number = Date.now): () => void {
  if (!secondsLeft(r, now())) return () => {};
  const stop = onSecond(() => {
    told();
    if (!secondsLeft(r, now())) stop();
  });
  return stop;
}
