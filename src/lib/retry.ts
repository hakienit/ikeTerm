/**
 * The retry policy of a step (docs/v5-run-canvas-spec.md, section 17): how many more times it runs after it failed, and after how long.
 * The host judges and runs it; this is the page's mirror of its shape. Pure: src/lib/retry.check.ts runs it under node.
 */
import type { Stage } from "./framework.ts";

/** `extra`: further attempts, 1 to 3. `wait`: seconds before each, 0 to 600. */
export type Retry = { extra: number; wait: number };
export const MAX_EXTRA = 3;
export const MAX_WAIT = 600;
export const DEFAULT_RETRY: Retry = { extra: 1, wait: 30 };

export const hasRetry = (w: { stages: readonly Stage[] }): boolean => w.stages.some((s) => s.steps.some((p) => p.retry !== undefined));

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
