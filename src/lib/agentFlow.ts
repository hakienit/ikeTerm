import type { AgentInfo, BackgroundTask, DigestRun, FlowLink, FlowState, Subagent, Tab, WorkflowRun } from "@/types";

/** One card on the flow board: an agent of a Workflow run, the session's own agent in one prompt, a subagent or a background command. */
export type FlowCard = {
  key: string;
  kind: "agent" | "main" | "subagent" | "task" | "send" | "handoff";
  title: string;
  /** The agent type (`demo-qa-engineer`), "main" for the session's own agent, "bash" for a command. */
  type: string;
  state: FlowState;
  model?: string | null;
  tokens?: number | null;
  tools?: number | null;
  durationMs?: number | null;
  last?: string | null;
  prompt?: string | null;
  result?: string | null;
  /** A Workflow phase run again after Fix: 2, 3… */
  round?: number;
  /** The try of this agent: 2 after one failure. */
  attempt?: number;
  /** The link a SendMessage or handoff card stands for. */
  linkId?: string;
};

/** Who sent a prompt: the user, a monitor from outside, or another session through an agent → agent monitor. */
export type PromptSource = { kind: "you" | "ext" | "a2a"; text: string; linkId?: string };

export type FlowColumn = { title: string; state: FlowState; cards: FlowCard[]; source?: PromptSource };

/** A line on the kanban: the agent `to` took the result of `from`. */
export type FlowEdge = { from: string; to: string; kind: "next" | "retry" | "loop"; live: boolean };

/** A column runs while one card runs; it failed when a card failed; it is done when every card is; else it has not started. */
export function columnState(cards: FlowCard[]): FlowState {
  if (cards.some((c) => c.state === "running")) return "running";
  if (cards.some((c) => c.state === "failed")) return "failed";
  if (cards.some((c) => c.state === "stopped")) return "stopped";
  return cards.length > 0 && cards.every((c) => c.state === "done") ? "done" : "queued";
}

/** The run's phases in the script's order, each with the agents it ran. A phase that ran no agent stays, empty. */
export function workflowColumns(run: WorkflowRun): FlowColumn[] {
  const { rounds, attempts } = workflowGraph(run);
  return run.phases.map((title) => {
    const cards: FlowCard[] = run.agents
      .filter((a) => a.phase === title)
      .map((a) => ({
        round: rounds[a.id],
        attempt: attempts[a.id],
        key: a.id || a.label,
        kind: "agent",
        title: a.label,
        type: a.agentType,
        state: a.state,
        model: a.model,
        tokens: a.tokens,
        tools: a.toolCalls,
        durationMs: a.durationMs,
        last: a.lastTool,
        prompt: a.prompt,
        result: a.result,
      }));
    return { title, state: columnState(cards), cards };
  });
}

/**
 * A session without a Workflow script: one column per prompt that did something beyond answering (started a subagent, sent a
 * message to another tab, handed off), holding the session's own agent and what it started. A prompt that was only answered is
 * the chat, which the Chat strip shows; it gets no column. A subagent whose Agent call is not in a listed prompt (older, or started by another subagent) and every running
 * background command go in the last column. `live` is true while the session works on its latest prompt.
 */
export function sessionColumns(
  runs: DigestRun[],
  subagents: Subagent[],
  tasks: BackgroundTask[],
  live: boolean,
  ctx?: { tabId: string; links: FlowLink[] },
): FlowColumn[] {
  const placed = new Set<string>();
  const columns = runs.map((r, i) => {
    const last = i === runs.length - 1;
    const main: FlowCard = {
      key: `main-${r.id || i}`,
      kind: "main",
      title: r.prompt,
      type: "main",
      state: last && live ? "running" : "done",
      tokens: r.outputTokens,
      tools: r.tools,
      durationMs: Date.parse(r.last) - Date.parse(r.started) || null,
      prompt: r.prompt,
    };
    const subs = subagents.filter((s) => s.toolUseId && r.agentCalls?.includes(s.toolUseId));
    subs.forEach((s) => placed.add(s.id));
    const extra: FlowCard[] = [];
    if (ctx) {
      // SendMessage calls of the prompt, and agent → agent monitors this session fired before the next prompt
      for (const [k, m] of (r.sent ?? []).entries()) {
        const l = ctx.links.find((x) => x.kind === "msg" && x.from.tabId === ctx.tabId && x.to.label && x.events.some((e) => e.text === m.text));
        extra.push({
          key: `send-${r.id}-${k}`,
          kind: "send",
          title: `→ ${l?.to.label ?? m.to}: "${m.text}"`,
          type: "SendMessage",
          state: "done",
          prompt: m.text,
          linkId: l?.id,
        });
      }
      const from = Date.parse(r.started),
        until = runs[i + 1] ? Date.parse(runs[i + 1].started) : Infinity;
      for (const l of ctx.links.filter((x) => x.kind === "a2a" && x.from.tabId === ctx.tabId))
        for (const e of l.events.filter((x) => x.at >= from && x.at < until))
          extra.push({
            key: `handoff-${l.id}-${e.at}`,
            kind: "handoff",
            title: `→ ${l.to.label}`,
            type: "handoff",
            state: e.status === "error" ? "failed" : "done",
            prompt: e.text,
            linkId: l.id,
          });
    }
    return { title: r.prompt, cards: [main, ...subs.map(subagentCard), ...extra], source: ctx ? promptSource(r, ctx.tabId, ctx.links) : undefined };
  });
  const rest: FlowCard[] = [
    ...subagents.filter((s) => !placed.has(s.id) && !s.finished).map(subagentCard),
    ...tasks
      .filter((t) => t.running)
      .map((t): FlowCard => ({
        key: `task-${t.id}`,
        kind: "task",
        title: t.description || t.id,
        type: "bash",
        state: "running",
        last: t.tail.split("\n").at(-1),
      })),
  ];
  if (rest.length > 0) {
    if (columns.length === 0) columns.push({ title: "", cards: [], source: undefined });
    columns.at(-1)!.cards.push(...rest);
  }
  // A column that holds only its prompt is the chat, not the flow.
  return columns.filter((c) => c.cards.some((k) => k.kind !== "main")).map((c) => ({ ...c, state: columnState(c.cards) }));
}

function subagentCard(s: Subagent): FlowCard {
  return { key: `sub-${s.id}`, kind: "subagent", title: s.description || s.agentType, type: s.agentType || "subagent", state: s.finished ? "done" : "running" };
}

/**
 * Who took whose result, read from the order Claude Code lists a run's agents in (the file does not say). Agents of one
 * phase in a row are one step. An agent of the same type right after a failed one in its step is a retry of it. Any other
 * agent took the results of the step before, minus failures that were retried. A step whose phase comes earlier in the
 * script than the step before is a loop back, and that phase's next round. ponytail: order-based, so a script that runs
 * agents of one phase one after another shows them side by side; read the script's own calls if that matters.
 */
export function workflowGraph(run: WorkflowRun): { edges: FlowEdge[]; rounds: Record<string, number>; attempts: Record<string, number> } {
  const steps: { phase: string; agents: WorkflowRun["agents"] }[] = [];
  for (const a of run.agents) {
    if (steps.at(-1)?.phase === a.phase) steps.at(-1)!.agents.push(a);
    else steps.push({ phase: a.phase, agents: [a] });
  }
  const seen: Record<string, number> = {};
  const roundOf = steps.map((s) => (seen[s.phase] = (seen[s.phase] ?? 0) + 1));
  const repeated = new Set(Object.keys(seen).filter((p) => seen[p] > 1));
  const edges: FlowEdge[] = [];
  const rounds: Record<string, number> = {};
  const attempts: Record<string, number> = {};
  const retried = new Set<string>();
  steps.forEach((step, si) => {
    step.agents.forEach((a, ai) => {
      if (repeated.has(a.phase)) rounds[a.id] = roundOf[si];
      const failed = step.agents
        .slice(0, ai)
        .reverse()
        .find((b) => b.agentType === a.agentType && b.state === "failed" && !retried.has(b.id));
      if (failed) {
        retried.add(failed.id);
        attempts[a.id] = a.attempt ?? (attempts[failed.id] ?? 1) + 1;
        edges.push({ from: failed.id, to: a.id, kind: "retry", live: a.state === "running" });
        return;
      }
      if (a.attempt && a.attempt > 1) attempts[a.id] = a.attempt;
      const prev = steps[si - 1];
      if (!prev) return;
      const kept = prev.agents.filter((b) => !retried.has(b.id));
      const back = run.phases.indexOf(a.phase) < run.phases.indexOf(prev.phase);
      for (const b of kept.length ? kept : prev.agents) edges.push({ from: b.id, to: a.id, kind: back ? "loop" : "next", live: a.state === "running" });
    });
  });
  return { edges, rounds, attempts };
}

/** The worst thing in a link's events, for its colour: an error, else an event held for you, else its kind. */
export const linkTone = (l: FlowLink) => (l.events.some((e) => e.status === "error") ? "error" : l.events.some((e) => e.status === "held") ? "held" : l.kind);
export const eventsSince = (l: FlowLink, since: number) => l.events.filter((e) => e.at >= since).length;

/**
 * Who sent a prompt. A monitor's prompt carries a `<monitor-event>` block; the monitor is the one aimed at this tab with
 * the latest event before the prompt started. ponytail: matched by time, so two monitors firing at the same tab within
 * seconds may swap; keep the event id in the prompt if that matters.
 */
export function promptSource(run: DigestRun, tabId: string, links: FlowLink[]): PromptSource {
  if (!run.monitor) return { kind: "you", text: "" };
  const at = Date.parse(run.started) + 10_000;
  let best: { l: FlowLink; e: FlowLink["events"][number] } | null = null;
  for (const l of links) {
    if (l.to.tabId !== tabId || l.kind === "msg") continue;
    for (const e of l.events) if (e.at <= at && e.status !== "held" && (!best || e.at > best.e.at)) best = { l, e };
  }
  return best
    ? { kind: best.l.kind === "a2a" ? "a2a" : "ext", text: `${best.l.from.label} · ${best.e.text}`, linkId: best.l.id }
    : { kind: "ext", text: "monitor" };
}

/** The tab a SendMessage `to` names: its title, its agent name, or its session id. */
export const tabNamed = (tabs: Tab[], agents: Record<string, AgentInfo>, to: string) =>
  tabs.find((t) => t.title === to || agents[t.id]?.name === to || agents[t.id]?.sessionId === to);

/**
 * SendMessage links between open sessions, one per pair, read from each session's transcript. A message to something that
 * is not an open tab (a subagent of the session, an unknown name) is left out.
 */
export function messageLinks(tabs: Tab[], agents: Record<string, AgentInfo>, runs: Record<string, DigestRun[]>): FlowLink[] {
  const byPair = new Map<string, FlowLink>();
  for (const t of tabs) {
    for (const r of runs[t.id] ?? []) {
      for (const m of r.sent ?? []) {
        const to = tabNamed(tabs, agents, m.to);
        if (!to || to.id === t.id) continue;
        const id = `msg:${t.id}>${to.id}`;
        if (!byPair.has(id))
          byPair.set(id, {
            id,
            kind: "msg",
            name: `SendMessage ${t.title} → ${to.title}`,
            on: true,
            from: { tabId: t.id, label: t.title, sub: "SendMessage" },
            to: { tabId: to.id, label: to.title, sub: "SendMessage" },
            events: [],
          });
        byPair.get(id)!.events.push({ at: Date.parse(r.started) || 0, text: m.text, status: "sent" });
      }
    }
  }
  for (const l of byPair.values()) l.events.sort((a, b) => b.at - a.at);
  return [...byPair.values()];
}

/** The run to show first: a running one, else none so the session's own prompts show. */
export const liveRun = (runs: WorkflowRun[] | undefined) => runs?.find((r) => r.status === "running") ?? null;

/** The run a session's flow opens on: the running one, else the newest (runs come newest first), else none (prompts). */
export const defaultRun = (runs: WorkflowRun[] | undefined) => liveRun(runs) ?? runs?.[0] ?? null;

/**
 * A run of an ikeTerm job's stage is named `ike-<job>-<n>`. For this tab's job it gives the workflow and stage names;
 * for another job's run only the stage number; null for a repo's own run.
 */
export function jobRunOf(name: string, job?: { id: string; workflow: { name: string; stages: { name: string }[] } } | null) {
  const m = /^ike-([0-9a-z]+)-(\d+)$/.exec(name);
  if (!m) return null;
  const n = Number(m[2]);
  const mine = job?.id === m[1];
  return { workflow: mine ? job.workflow.name : "", stage: mine ? (job.workflow.stages[n - 1]?.name ?? "") : "", n };
}

const COLUMN_ORDER = ["you", "run", "review", "done"];

/**
 * The list view's groups: one per repo, rows in the board's column order (Cần bạn, Đang chạy, Chờ review, Xong) and oldest
 * first inside a column; repos with the most urgent row first, ties in the order they first appear.
 */
export function listGroups<T>(items: T[], repoOf: (t: T) => string | null, colOf: (t: T) => string, sinceOf: (t: T) => number) {
  const rankOf = (t: T) => COLUMN_ORDER.indexOf(colOf(t));
  const repos = [...new Set(items.map(repoOf))];
  return repos
    .map((repo, at) => {
      const rows = items.filter((t) => repoOf(t) === repo).sort((a, b) => rankOf(a) - rankOf(b) || sinceOf(a) - sinceOf(b));
      return { repo, items: rows, top: rows.length ? rankOf(rows[0]) : COLUMN_ORDER.length, at };
    })
    .sort((a, b) => a.top - b.top || a.at - b.at)
    .map(({ repo, items }) => ({ repo, items }));
}
