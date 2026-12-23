/**
 * Workflow gates. A Workflow script cannot wait for a person: a gate is a value the run returns (for example
 * `status: "GATE1"`), and the lead reruns the workflow with new args once the person approved. Field names are each
 * repo's own, so the user declares rules in ikeTerm: which field of the run's `result` means which gate. Rules live in
 * ikeTerm, never in the repo. A button prefills a prompt the user reads and sends; ikeTerm never sends an approval.
 */

import type { SessionDigest } from "../types.ts";

export type GateAction = { label: string; prompt: string };

export type GateRule = {
  id: string;
  /** A repo root, or null for every repo that has a workflow of this name. */
  repo: string | null;
  workflow: string;
  /** Shown on the card, for example "Chờ duyệt kế hoạch". */
  label: string;
  /** Dot path into the run's result, for example `status` or `plan.state`. */
  field: string;
  /** The gate holds when the field's value, as text, equals this. */
  equals: string;
  /** Dot path of a result line to quote on the card (optional). */
  show: string;
  /** At most three buttons; each prompt may use {{workflow}}, {{runId}} and {{result.path}}. */
  actions: GateAction[];
};

export type GateRun = { id: string; name: string; status: string; updated?: number | null; result?: unknown };

export type GateView = { rule: GateRule; runId: string; workflow: string; shown: string; result: unknown; actions: GateAction[] };

/** The value at a dot path (`plan.files.1`); undefined when any step is missing. */
export function pathGet(value: unknown, path: string): unknown {
  let at = value;
  for (const key of path.split(".").filter(Boolean)) {
    if (at === null || typeof at !== "object") return undefined;
    at = (at as Record<string, unknown>)[key];
  }
  return at;
}

const text = (v: unknown): string => (v === undefined || v === null ? "" : typeof v === "string" ? v : JSON.stringify(v));

export function ruleMatches(rule: GateRule, repo: string | null, workflow: string, result: unknown): boolean {
  if (rule.workflow !== workflow || (rule.repo !== null && rule.repo !== repo)) return false;
  const value = pathGet(result, rule.field);
  return value !== undefined && value !== null && text(value) === rule.equals;
}

/** Fills {{workflow}}, {{runId}} and {{result.path}}; a missing value is empty and an object is JSON. */
export function fillTemplate(template: string, ctx: { runId: string; workflow: string; result: unknown }): string {
  return template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, name: string) =>
    name === "runId" ? ctx.runId : name === "workflow" ? ctx.workflow : name.startsWith("result.") ? text(pathGet(ctx.result, name.slice(7))) : "",
  );
}

/**
 * The gate a session holds, if any. Only its newest run can hold one, and only a finished run that returned a result
 * a rule matches. A prompt the user sent after the run ended answers the gate. `runs` are newest first; `lastPromptAt`
 * is when the session's latest prompt was sent (ms), null when unknown.
 */
export function activeGate(rules: GateRule[], repo: string | null, runs: GateRun[], lastPromptAt: number | null): GateView | null {
  const run = runs[0];
  if (!run || run.status !== "completed" || run.result === null || run.result === undefined) return null;
  if (lastPromptAt !== null && run.updated != null && lastPromptAt > run.updated) return null;
  const mine = rules.filter((r) => ruleMatches(r, repo, run.name, run.result));
  const rule = mine.find((r) => r.repo !== null) ?? mine[0];
  if (!rule) return null;
  const ctx = { runId: run.id, workflow: run.name, result: run.result };
  return {
    rule,
    runId: run.id,
    workflow: run.name,
    shown: rule.show ? text(pathGet(run.result, rule.show)) : "",
    result: run.result,
    actions: rule.actions.slice(0, 3).map((a) => ({ label: a.label, prompt: fillTemplate(a.prompt, ctx) })),
  };
}

/** When the session's latest prompt was sent, from its transcript (ms), or null. */
export const lastPromptAt = (d: SessionDigest | undefined) => {
  const times = (d?.runs ?? []).map((r) => Date.parse(r.started)).filter((t) => !Number.isNaN(t));
  return times.length ? Math.max(...times) : null;
};
