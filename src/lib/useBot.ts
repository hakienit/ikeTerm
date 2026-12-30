import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { botInput, botTurn, ended, type BotSnapshot, type BotTurn } from "@/lib/bot";
import { tr } from "@/lib/i18n";

import type { WorkflowRun, WorkflowSummary } from "@/lib/workflows";
import { readable } from "./framework.ts";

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
    workflows: readable(workflows).map((w) => ({ id: w.id, name: w.name, description: w.description })),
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
/** What a card made, kept watching until it ends: the Task or run, and the card's gist for the words told then. */
export type Made = { key: string; kind: "task" | "run"; id: string; what: string };
function stored(): { turns: BotTurn[]; done: Record<string, string>; watch: Made[] } {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "");
    if (Array.isArray(v.turns)) return { turns: v.turns, done: v.done ?? {}, watch: Array.isArray(v.watch) ? v.watch : [] };
  } catch {
    /* none, or not ours */
  }
  return { turns: [], done: {}, watch: [] };
}

export function useBot() {
  const [turns, setTurns] = useState<BotTurn[]>(() => stored().turns);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Proposals approved, by "turn:action": each is approved once. */
  const [done, setDone] = useState<Record<string, string>>(() => stored().done);
  /** The host's workflow names, by id, as the last snapshot gave them: a proposal card names its workflow as the user knows it. */
  const [names, setNames] = useState<Record<string, string>>({});
  /** What approved cards made and has not ended: looked at until it has (IKE-259). */
  const [watch, setWatch] = useState<Made[]>(() => stored().watch);
  const job = useRef<string | null>(null);
  // what the user approved is told in the chat when it ends, in the host's words and with no call to the model; the card and the
  // conversation line say it too, so the next question knows
  useEffect(() => {
    if (!watch.length) return;
    const timer = setInterval(async () => {
      const [tasks, runs] = await Promise.all([
        invoke<HostTask[]>("task_list", { limit: 30 }).catch(() => null),
        invoke<WorkflowRun[]>("wfrun_list", { limit: 20 }).catch(() => null),
      ]);
      if (!tasks || !runs) return;
      const over: { m: Made; text: string | null }[] = [];
      for (const m of watch) {
        const state = m.kind === "task" ? tasks.find((t) => t.id === m.id)?.observed : runs.find((r) => r.id === m.id)?.state;
        // gone from the lists (old, or deleted): nothing to tell
        if (state === undefined) over.push({ m, text: null });
        const end = ended(state);
        if (end) {
          const how = end === "ok" ? tr("xong") : end === "failed" ? tr("bị lỗi") : tr("đã bị hủy");
          over.push({ m, text: tr("{what} ({id}): {how}.", { what: m.what, id: m.id, how }) });
        }
      }
      if (!over.length) return;
      const told = over.filter((o) => o.text);
      setDone((d) => ({ ...d, ...Object.fromEntries(told.map((o) => [o.m.key, o.text!])) }));
      setTurns((t) => [...t, ...told.map((o) => ({ from: "bot" as const, text: o.text! }))]);
      setWatch((w) => w.filter((x) => !over.some((o) => o.m.key === x.key)));
    }, 5000);
    return () => clearInterval(timer);
  }, [watch]);
  // kept across restarts; the proposals' keys are turn indexes, so only the whole tail is cut, never the middle
  useEffect(() => {
    const cut = Math.max(0, turns.length - KEEP);
    const shift = (k: string) => `${+k.split(":")[0] - cut}:${k.split(":")[1]}`;
    const keep = (k: string) => +k.split(":")[0] >= cut;
    const kept = Object.fromEntries(
      Object.entries(done)
        .filter(([k]) => keep(k))
        .map(([k, v]) => [shift(k), v]),
    );
    const kw = watch.filter((m) => keep(m.key)).map((m) => ({ ...m, key: shift(m.key) }));
    try {
      localStorage.setItem(KEY, JSON.stringify({ turns: turns.slice(cut), done: kept, watch: kw }));
    } catch {
      /* full: the conversation stays in memory */
    }
  }, [turns, done, watch]);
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
    markDone: (key: string, what: string, made?: Omit<Made, "key">) => {
      setDone((d) => ({ ...d, [key]: what }));
      if (made) setWatch((w) => [...w, { ...made, key }]);
    },
    clear: () => {
      setTurns([]);
      setDone({});
      setWatch([]);
      setError(null);
    },
  };
}

export type BotState = ReturnType<typeof useBot>;
