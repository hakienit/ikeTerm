import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { basename } from "@/lib/worktrees";
import { tr } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import {
  addToBatch,
  buildPrompt,
  cutText,
  byAuthor,
  diff,
  due,
  parseOutput,
  readSaved,
  template,
  TOOL_NAME,
  type EventStatus,
  type Integrations,
  type Item,
  type Line,
  type Monitor,
  type MonitorEvent,
  type Pending,
  type Snapshot,
} from "@/lib/monitor";

type ExecOutput = { code: number | null; stdout: string; stderr: string };

/** Events that wait for the user to send them, as one prompt. */
export type InboxItem = { id: string; monitorId: string; at: number; lines: Line[]; prompt: string; read?: boolean };

type Store = {
  monitors: Monitor[];
  snapshots: Record<string, Snapshot>;
  lastRun: Record<string, number>;
  errors: Record<string, string>;
  events: MonitorEvent[];
  inbox: InboxItem[];
  /** Events held back to go out together, per monitor with a batch window. */
  pending: Record<string, Pending>;
};
const EMPTY: Store = { monitors: [], snapshots: {}, lastRun: {}, errors: {}, events: [], inbox: [], pending: {} };
const MAX_EVENTS = 200;
const TICK_MS = 15_000;

/** Runs every request of a monitor in its repo and returns their outputs; a failing request throws its message. */
async function fetchAll(m: Monitor, cfg: Integrations): Promise<unknown[]> {
  const t = template(m);
  const outputs: unknown[] = [];
  for (const r of t.requests(m, cfg)) {
    const out = await invoke<ExecOutput>("monitor_exec", { cwd: m.repo, argv: r.argv, stdin: r.stdin ?? null, secret: r.secret ?? null, timeoutSecs: 30 });
    if (out.code === null) throw new Error(tr("{command}: quá 30 giây", { command: r.argv[0] }));
    if (out.code !== 0) throw new Error(cutText((out.stderr || out.stdout).trim(), 300) || `${r.argv[0]} exit ${out.code}`);
    outputs.push(t.raw ? out.stdout : parseOutput(out.stdout));
  }
  return outputs;
}

/** Items a monitor sees now, for the dialog's dry run. */
export async function dryRun(m: Monitor, cfg: Integrations): Promise<Item[]> {
  if (m.kind === "agent") return [];
  if (m.kind === "cron") {
    const [out] = await fetchAll(m, cfg);
    return out === undefined ? [] : [{ id: "output", state: "", title: cutText(String(out).trim(), 300) }];
  }
  return template(m).items(await fetchAll(m, cfg), m, cfg);
}

/**
 * Monitors and what they found, saved in ~/.iketerm/monitors.json. Every 15 s each due monitor runs once (never two runs of
 * one monitor at a time); new and changed items go to `deliver`, which sends them to the target tab or says to hold them.
 */
export function useMonitors(
  cfg: Integrations,
  deliver: (m: Monitor, prompt: string) => EventStatus,
  notify: (m: Monitor, count: number) => void,
  /** Gives a new issue to an agent by itself, for a monitor that was set to: true when it did (the line is then not sent as a prompt). */
  claim?: (m: Monitor, line: Line) => boolean,
) {
  const [store, setStore] = useState<Store>(EMPTY);
  const loaded = useRef(false);
  const live = useRef({ store, cfg, deliver, notify, claim });
  live.current = { store, cfg, deliver, notify, claim };
  const running = useRef(new Set<string>());

  useEffect(() => {
    // Saving starts only after a good load: a damaged or unreadable file is left as it is, not overwritten with an empty one.
    invoke<string | null>("monitors_load")
      .then((json) => {
        const saved = json ? readSaved(json) : {};
        if (!saved)
          throw new Error(
            tr("monitors.json bị hỏng, nên monitor chưa được nạp và file không bị ghi đè. Sửa hoặc xoá file ~/.iketerm/monitors.json rồi mở lại app."),
          );
        setStore({ ...EMPTY, ...saved } as Store);
        loaded.current = true;
      })
      .catch((e) => toast.error(e instanceof Error ? e.message : tr("Không đọc được monitor: {error}", { error: String(e) })));
  }, []);
  const json = JSON.stringify(store);
  useEffect(() => {
    if (loaded.current) invoke("monitors_save", { json }).catch((e) => toast.error(tr("Không lưu được monitor: {error}", { error: String(e) })));
  }, [json]);

  /** Sends lines as one prompt now: to the tab, or to the inbox when `deliver` holds them. */
  function send(m: Monitor, all: Line[], at: number) {
    // New issues that the app gives to an agent by itself are not also sent as a prompt.
    const claimed = m.assign?.on ? all.filter((l) => l.item?.fresh && live.current.claim?.(m, l)) : [];
    if (claimed.length) {
      setStore((s) => ({
        ...s,
        pending: (() => {
          const { [m.id]: _, ...rest } = s.pending;
          return rest;
        })(),
        events: [
          ...claimed.map((l) => ({ id: crypto.randomUUID(), monitorId: m.id, at, text: l.text, url: l.url, status: "assigned" as const })),
          ...s.events,
        ].slice(0, MAX_EVENTS),
      }));
    }
    const lines = all.filter((l) => !claimed.includes(l));
    if (lines.length === 0) return;
    const prompt = buildPrompt(m, lines, TOOL_NAME[m.tool], basename(m.repo));
    const status = live.current.deliver(m, prompt);
    live.current.notify(m, lines.length);
    setStore((s) => {
      const { [m.id]: _, ...pending } = s.pending;
      return {
        ...s,
        pending,
        events: [
          ...lines.map((l) => ({ id: crypto.randomUUID(), monitorId: m.id, at, text: l.text, url: l.url, status, target: m.target?.name })),
          ...s.events,
        ].slice(0, MAX_EVENTS),
        inbox: status === "held" ? [{ id: crypto.randomUUID(), monitorId: m.id, at, lines, prompt }, ...s.inbox].slice(0, 100) : s.inbox,
      };
    });
  }

  /** A run's lines: sent now, or kept with the batch until the monitor's window has passed. */
  function emit(m: Monitor, lines: Line[], at: number) {
    if (lines.length === 0) return;
    const { pending, flush } = addToBatch(live.current.store.pending[m.id], lines, m, at);
    if (flush) send(m, pending.lines, at);
    else setStore((s) => ({ ...s, pending: { ...s.pending, [m.id]: pending } }));
  }

  /** Batches whose window has passed go out, even when their monitor found nothing new this time. */
  function flushDue(now: number) {
    for (const [id, p] of Object.entries(live.current.store.pending)) {
      const m = live.current.store.monitors.find((x) => x.id === id);
      if (m && (!m.batchSec || now - p.since >= m.batchSec * 1000)) send(m, p.lines, now);
    }
  }

  /** `saved` is a monitor just saved, before the store has it. */
  async function run(id: string, force = false, saved?: Monitor) {
    const m = saved ?? live.current.store.monitors.find((x) => x.id === id);
    if (!m || m.kind === "agent" || running.current.has(id) || (!force && (!m.on || !due(m, live.current.store.lastRun[id], new Date())))) return;
    running.current.add(id);
    const at = Date.now();
    try {
      const cfg = live.current.cfg;
      let lines: Line[] = [];
      let next: Snapshot | undefined;
      if (m.kind === "cron") {
        const [out] = await fetchAll(m, cfg);
        lines = [{ text: tr("Đến giờ theo lịch {cron}", { cron: m.params.cron ?? "" }) + (out ? `\n${cutText(String(out).trim(), 4000)}` : "") }];
      } else {
        const t = template(m);
        const prev = live.current.store.snapshots[id] ?? null;
        const found = diff(prev, t.items(await fetchAll(m, cfg), m, cfg));
        next = found.next;
        lines = byAuthor(found.changes, m)
          .filter((c) => t.wants(c, m))
          .map((c) => ({
            text: t.describe(c),
            url: c.item.url,
            ...(m.kind === "issue" ? { item: { id: c.item.id, title: c.item.title, fresh: c.from === null } } : {}),
          }));
        if (!prev) {
          const text = tr("Lần chạy đầu: {count} item ghi làm mốc, không gửi", { count: Object.keys(next).length });
          setStore((s) => ({
            ...s,
            events: [{ id: crypto.randomUUID(), monitorId: id, at, text, status: "baseline" as const }, ...s.events].slice(0, MAX_EVENTS),
          }));
        }
      }
      setStore((s) => {
        const { [id]: _, ...errors } = s.errors;
        return { ...s, errors, lastRun: { ...s.lastRun, [id]: at }, snapshots: next ? { ...s.snapshots, [id]: next } : s.snapshots };
      });
      emit(m, lines, at);
    } catch (e) {
      setStore((s) => ({ ...s, lastRun: { ...s.lastRun, [id]: at }, errors: { ...s.errors, [id]: e instanceof Error ? e.message : String(e) } }));
    } finally {
      running.current.delete(id);
    }
  }

  useEffect(() => {
    const tick = () => {
      live.current.store.monitors.forEach((m) => void run(m.id));
      flushDue(Date.now());
    };
    const first = setTimeout(tick, 3000);
    const timer = setInterval(tick, TICK_MS);
    return () => (clearTimeout(first), clearInterval(timer));
  }, []);

  const patch = (id: string, change: Partial<Monitor>) => setStore((s) => ({ ...s, monitors: s.monitors.map((m) => (m.id === id ? { ...m, ...change } : m)) }));
  return {
    ...store,
    /** Adds a monitor or replaces the one with its id. A changed fetch starts again from a baseline. */
    save(m: Monitor) {
      setStore((s) => {
        const old = s.monitors.find((x) => x.id === m.id);
        const same = old && JSON.stringify([old.kind, old.tool, old.params]) === JSON.stringify([m.kind, m.tool, m.params]);
        const { [m.id]: _s, ...snapshots } = s.snapshots;
        const { [m.id]: _e, ...errors } = s.errors;
        return {
          ...s,
          monitors: old ? s.monitors.map((x) => (x.id === m.id ? m : x)) : [...s.monitors, m],
          snapshots: same ? s.snapshots : snapshots,
          errors: same ? s.errors : errors,
        };
      });
      if (m.on) setTimeout(() => void run(m.id, true, m));
    },
    remove(id: string) {
      setStore((s) => {
        const { [id]: _, ...pending } = s.pending;
        return { ...s, pending, monitors: s.monitors.filter((m) => m.id !== id), inbox: s.inbox.filter((i) => i.monitorId !== id) };
      });
    },
    toggle(id: string) {
      const m = store.monitors.find((x) => x.id === id);
      if (m) patch(id, { on: !m.on });
    },
    setAllOn(on: boolean) {
      setStore((s) => ({ ...s, monitors: s.monitors.map((m) => ({ ...m, on })) }));
    },
    runNow: (id: string) => void run(id, true),
    /** Events the app found itself (Agent → agent), sent like a run's. */
    fire(m: Monitor, lines: Line[]) {
      const at = Date.now();
      setStore((s) => ({ ...s, lastRun: { ...s.lastRun, [m.id]: at } }));
      emit(m, lines, at);
    },
    /** Removes an inbox item; the caller has sent it, or the user dropped it. */
    takeInbox(id: string) {
      setStore((s) => ({ ...s, inbox: s.inbox.filter((i) => i.id !== id) }));
    },
    /** Marks inbox items read: they stay, waiting to be sent, but no longer count in the badge. */
    markInboxRead(ids: string[]) {
      const read = new Set(ids);
      setStore((s) => ({ ...s, inbox: s.inbox.map((i) => (read.has(i.id) ? { ...i, read: true } : i)) }));
    },
    logSent(item: InboxItem, target: string) {
      setStore((s) => ({
        ...s,
        events: [
          ...item.lines.map((l) => ({
            id: crypto.randomUUID(),
            monitorId: item.monitorId,
            at: Date.now(),
            text: l.text,
            url: l.url,
            status: "sent" as const,
            target,
          })),
          ...s.events,
        ].slice(0, MAX_EVENTS),
      }));
    },
  };
}
export type Monitors = ReturnType<typeof useMonitors>;
