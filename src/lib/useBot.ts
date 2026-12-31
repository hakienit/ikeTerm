import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { botConversation, botTurn, ended, readsWorkflows, type BotTurn, type HostState } from "@/lib/bot";
import { tr } from "@/lib/i18n";

import type { WorkflowRun, WorkflowSummary } from "@/lib/workflows";
import { readable } from "./framework.ts";

type HostTask = { id: string; title: string; observed: string };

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
  /** The host's workflow names, by id, as last read for a proposed run: a proposal card names its workflow as the user knows it. */
  const [names, setNames] = useState<Record<string, string>>({});
  /** What approved cards made and has not ended: looked at until it has (IKE-259). */
  const [watch, setWatch] = useState<Made[]>(() => stored().watch);
  const job = useRef<string | null>(null);
  /** What is known of the host: from `look`, then from each answer. */
  const [host, setHost] = useState<HostState | "loading" | null>(null);
  /** The host epoch a `bot_state` is out for. */
  const looking = useRef<number | null>(null);
  /** Asked as the panel opens, and again when the host is replaced: the host reads what its filter hides ahead of the first message. */
  function look(epoch: number) {
    if (looking.current === epoch) return;
    looking.current = epoch;
    setHost("loading");
    void invoke<{ state: HostState }>("bot_state")
      .then(
        (r) => r?.state ?? null,
        () => null,
      )
      .then((state) => {
        // a later epoch asks for itself
        if (looking.current !== epoch) return;
        looking.current = null;
        // an answer that came first knows better
        setHost((h) => (h === "loading" ? state : h));
      });
  }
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
      const answer = await invoke<{ host?: HostState }>("bot_ask", { id, message: m, conversation: botConversation(history, done), repos });
      if (stopped()) return;
      if (answer?.host) setHost(answer.host);
      // null: not read, so a proposed run cannot be checked
      const workflows = readsWorkflows(answer) ? await invoke<WorkflowSummary[]>("workflow_list").then(readable, () => null) : null;
      if (stopped()) return;
      setNames((n) => ({ ...n, ...Object.fromEntries((workflows ?? []).map((w) => [w.id, w.name])) }));
      setTurns((t) => [...t, botTurn(answer, { repos, workflows: workflows && workflows.map((w) => w.id) })]);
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
    host,
    look,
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
