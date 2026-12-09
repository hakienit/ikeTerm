import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { botInput, botTurn, type BotSnapshot, type BotTurn } from "@/lib/bot";
import type { WorkflowRun, WorkflowSummary } from "@/lib/workflows";

type HostTask = { id: string; title: string; observed: string };
type HostGate = { id: string; kind: string; taskId: string };

/** What the bot is shown of this machine's host. A part the host cannot give (an older host, no workflows) is left empty. */
async function snapshot(repos: string[]): Promise<BotSnapshot> {
  const [workflows, runs, tasks, gates] = await Promise.all([
    invoke<WorkflowSummary[]>("workflow_list").catch(() => []),
    invoke<WorkflowRun[]>("wfrun_list", { limit: 20 }).catch(() => []),
    invoke<HostTask[]>("task_list", { limit: 30 }).catch(() => []),
    invoke<HostGate[]>("gate_list", { state: "pending" }).catch(() => []),
  ]);
  return {
    repos,
    workflows: workflows.map((w) => ({ id: w.id, name: w.name, description: w.description })),
    runs: runs.map((r) => ({
      id: r.id,
      workflow: r.workflowId,
      name: r.name,
      state: r.state,
      ticket: r.ticket || undefined,
      progress: r.progress ? `${r.progress.done}/${r.progress.total}` : undefined,
    })),
    tasks: tasks.map((t) => ({ id: t.id, title: t.title, state: t.observed })),
    gates: gates.map((g) => ({ id: g.id, kind: g.kind, task: g.taskId })),
  };
}

/**
 * The bot's conversation (Phase 7, B1): kept in localStorage (IKE-255), one message at a time. Held by the app, so closing the Bot panel
 * (IKE-236) keeps it.
 */
const KEY = "iketerm.bot";
/** Turns kept on disk: the newest ones, a proposal's prompt can be large. */
const KEEP = 40;
function stored(): { turns: BotTurn[]; done: Record<string, string> } {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "");
    if (Array.isArray(v.turns)) return { turns: v.turns, done: v.done ?? {} };
  } catch {
    /* none, or not ours */
  }
  return { turns: [], done: {} };
}

export function useBot() {
  const [turns, setTurns] = useState<BotTurn[]>(() => stored().turns);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Proposals approved, by "turn:action": each is approved once. */
  const [done, setDone] = useState<Record<string, string>>(() => stored().done);
  /** The host's workflow names, by id, as the last snapshot gave them: a proposal card names its workflow as the user knows it. */
  const [names, setNames] = useState<Record<string, string>>({});
  const job = useRef<string | null>(null);
  // kept across restarts; the proposals' keys are turn indexes, so only the whole tail is cut, never the middle
  useEffect(() => {
    const cut = Math.max(0, turns.length - KEEP);
    const kept = Object.fromEntries(
      Object.entries(done)
        .filter(([k]) => +k.split(":")[0] >= cut)
        .map(([k, v]) => [`${+k.split(":")[0] - cut}:${k.split(":")[1]}`, v]),
    );
    try {
      localStorage.setItem(KEY, JSON.stringify({ turns: turns.slice(cut), done: kept }));
    } catch {
      /* full: the conversation stays in memory */
    }
  }, [turns, done]);
  async function ask(message: string, repos: string[], base: BotTurn[] = turns) {
    const m = message.trim();
    if (!m || job.current) return;
    const id = `bot-${Date.now()}`;
    job.current = id;
    setBusy(true);
    setError(null);
    const history = base;
    setTurns([...base, { from: "user", text: m }]);
    // stopped by the user: `job` no longer names this message, and what comes back of it is dropped
    const stopped = () => job.current !== id;
    try {
      const snap = await snapshot(repos);
      if (stopped()) return;
      setNames(Object.fromEntries(snap.workflows.map((w) => [w.id, w.name])));
      const answer = await invoke<unknown>("bot_ask", { id, input: botInput(snap, history, m, done), repos });
      if (stopped()) return;
      setTurns((t) => [...t, botTurn(answer, { repos, workflows: snap.workflows.map((w) => w.id) })]);
    } catch (e) {
      if (!stopped()) setError(String(e));
    } finally {
      // a stopped message is no longer this one: a newer one may be busy
      if (!stopped()) {
        job.current = null;
        setBusy(false);
      }
    }
  }
  return {
    turns,
    busy,
    error,
    done,
    names,
    ask,
    /** Sends the last message again after a failure: it takes the place of the turn that got no answer. */
    retry: (repos: string[]) => {
      const last = turns[turns.length - 1];
      if (last?.from === "user") void ask(last.text, repos, turns.slice(0, -1));
    },
    cancel: () => {
      const id = job.current;
      if (!id) return;
      job.current = null;
      // stopped at once: what the process still answers is dropped
      setBusy(false);
      void invoke("cancel_claude", { id });
    },
    markDone: (key: string, what: string) => setDone((d) => ({ ...d, [key]: what })),
    clear: () => {
      setTurns([]);
      setDone({});
      setError(null);
    },
  };
}

export type BotState = ReturnType<typeof useBot>;
