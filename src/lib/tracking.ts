import { useEffect, useMemo, useRef, useState } from "react";
import { agentPid } from "@/lib/attach";
import { invoke } from "@tauri-apps/api/core";
import { agentCommits, agentGhPrs, agentGlabMrs, earnings, forgeOf, sumTokens, type AgentPr, type Earnings } from "@/lib/ledger";
import type { UsageRow, AgentInfo, ShellInfo, Tab, TabUsage, WorktreeStatus, Activity, ListeningPort, BackgroundSession } from "@/types";

const POLL_MS = 3000;

/** Calls `load` now and every `ms`. While the window is hidden (WebKit also hides an occluded or background window)
 * it slows to every 5 × `ms` instead of stopping, so a missed "visible" event never leaves the data stale. Showing or
 * focusing the window loads at once. One load at a time: a show or focus during a load does not start a second loop.
 * A `load` that returns null skips that tick. */
export function usePoll<T>(load: () => Promise<T | null> | null, apply: (value: T) => void, deps: unknown[], ms = POLL_MS) {
  useEffect(() => {
    let timer: number | undefined;
    let stopped = false;
    let running = false;
    async function tick() {
      window.clearTimeout(timer);
      timer = undefined;
      if (running || stopped) return;
      running = true;
      try {
        const value = await load();
        if (!stopped && value !== null) apply(value);
      } catch (e) {
        console.error(e);
      } finally {
        running = false;
      }
      if (!stopped) timer = window.setTimeout(tick, document.hidden ? ms * 5 : ms);
    }
    const now = () => {
      if (!document.hidden) void tick();
    };
    document.addEventListener("visibilitychange", now);
    window.addEventListener("focus", now);
    void tick();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", now);
      window.removeEventListener("focus", now);
    };
  }, deps);
}

/** Replace state only when the content changed, so an unchanged poll does not re-render the app. */
function keepIfSame<T>(next: T) {
  return (prev: T) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next);
}

/** `byId` without the tabs that are no longer in `key` ("id:pid,…"). The same object while neither changes: a new one
 * on every render made the app's tabs, the sidebar and the Office data recompute on every render. */
function useLiveOnly<T>(byId: Record<string, T>, key: string): Record<string, T> {
  return useMemo(() => {
    const ids = new Set(key.split(",").map((k) => k.slice(0, k.lastIndexOf(":"))));
    return Object.fromEntries(Object.entries(byId).filter(([id]) => ids.has(id)));
  }, [byId, key]);
}

/** Claude Code state by tab id, for live tabs that run a command. A tab without a session is absent. */
export function useAgents(tabs: Tab[]): Record<string, AgentInfo> {
  const [agents, setAgents] = useState<Record<string, AgentInfo>>({});
  // A Shell tab attached to a background session is read through that session's pid: attach writes no session file.
  const live = tabs.filter((t) => (t.command.length > 0 || t.attach) && !t.exited && agentPid(t) !== null);
  const key = live.map((t) => `${t.id}:${agentPid(t)}`).join();
  usePoll(
    () => (live.length === 0 ? null : invoke<Record<number, AgentInfo>>("agent_status", { pids: live.map(agentPid) })),
    (byPid) => {
      setAgents((prev) => {
        const now = Date.now();
        const next: Record<string, AgentInfo> = {};
        // ponytail: `since` is the first poll that saw the status, so it restarts at app launch and is up to one poll late.
        for (const t of live) {
          const info = byPid[agentPid(t)!];
          if (info) next[t.id] = { ...info, since: prev[t.id]?.status === info.status ? prev[t.id].since : now };
        }
        return JSON.stringify(prev) === JSON.stringify(next) ? prev : next;
      });
    },
    [key],
  );
  // Drop the state of tabs that went away without waiting for the next poll.
  return useLiveOnly(agents, key);
}

/** Folder and foreground command of each live Shell tab, by tab id. Empty where the platform cannot tell (Windows). */
export function useShellInfo(tabs: Tab[]): Record<string, ShellInfo> {
  const [info, setInfo] = useState<Record<string, ShellInfo>>({});
  const live = tabs.filter((t) => t.command.length === 0 && !t.exited && t.pid !== null);
  const key = live.map((t) => `${t.id}:${t.pid}`).join();
  usePoll(
    () => (live.length === 0 ? null : invoke<Record<number, ShellInfo>>("shell_info", { pids: live.map((t) => t.pid) })),
    (byPid) => setInfo(keepIfSame(Object.fromEntries(live.filter((t) => byPid[t.pid!]).map((t) => [t.id, byPid[t.pid!]])))),
    [key],
  );
  return useLiveOnly(info, key);
}

/** CPU and memory of each live tab, by tab id. Empty where the platform cannot tell (Windows). */
export function useTabUsage(tabs: Tab[]): Record<string, TabUsage> {
  const [usage, setUsage] = useState<Record<string, TabUsage>>({});
  const live = tabs.filter((t) => !t.exited && t.pid !== null);
  const key = live.map((t) => `${t.id}:${t.pid}`).join();
  usePoll(
    () => (live.length === 0 ? null : invoke<Record<number, TabUsage>>("tab_usage", { pids: live.map((t) => t.pid) })),
    // Rounded as shown (whole percent, whole MB), so a reading that looks the same does not re-render the app.
    (byPid) =>
      setUsage(
        keepIfSame(
          Object.fromEntries(
            live.filter((t) => byPid[t.pid!]).map((t) => [t.id, { cpu: Math.round(byPid[t.pid!].cpu), rssKb: Math.round(byPid[t.pid!].rssKb / 1024) * 1024 }]),
          ),
        ),
      ),
    [key],
  );
  return useLiveOnly(usage, key);
}

/** `12% · 340 MB`, or `· 1.2 GB` from 1024 MB. */
export function usageText(u: TabUsage): string {
  const mb = u.rssKb / 1024;
  return `${Math.round(u.cpu)}% · ${mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`}`;
}

/** Changed files and ahead/behind by worktree path. Git calls run one after another in Rust. */
export function useWorktreeStatus(paths: string[]): Record<string, WorktreeStatus> {
  const [status, setStatus] = useState<Record<string, WorktreeStatus>>({});
  usePoll(
    () => (paths.length === 0 ? null : invoke<Record<string, WorktreeStatus>>("worktree_status", { paths })),
    (next) => setStatus(keepIfSame(next)),
    [paths.join("\n")],
  );
  return status;
}

/** Keeps each repo's primary branch up to date with origin (fetch, fast-forward only) every 5 minutes, and when the
 * window comes back, at most once a minute. `items` are [repo, branch] pairs. */
export function usePrimarySync(items: [string, string][]) {
  const last = useRef(0);
  usePoll(
    () => {
      if (items.length === 0 || Date.now() - last.current < 60_000) return null;
      last.current = Date.now();
      return invoke("branch_sync", { items });
    },
    () => {},
    [items.join("\n")],
    5 * 60_000,
  );
}

/** Disk use of each worktree folder in bytes, by path. Walking a folder with `node_modules` takes a while, so it reloads every 5 minutes. */
export function useWorktreeDisk(paths: string[]): Record<string, number> {
  const [disk, setDisk] = useState<Record<string, number>>({});
  usePoll(
    () => (paths.length === 0 ? null : invoke<Record<string, number>>("worktree_disk", { paths })),
    (next) => setDisk(keepIfSame(next)),
    [paths.join("\n")],
    5 * 60_000,
  );
  return disk;
}

/** Subagents and background commands per session id. `sessions` maps a session id to its `claude` pid. */
export function useSessionActivity(sessions: Record<string, number>, enabled = true): Record<string, Activity> {
  const [activity, setActivity] = useState<Record<string, Activity>>({});
  const key = JSON.stringify(sessions);
  usePoll(
    () => (enabled && key !== "{}" ? invoke<Record<string, Activity>>("session_activity", { sessions }) : null),
    (next) => setActivity(keepIfSame(next)),
    [key, enabled],
    5000,
  );
  return activity;
}

/** TCP ports each tab's process tree listens on, keyed by tab pid. */
export function useListeningPorts(pids: number[], enabled = true): Record<number, ListeningPort[]> {
  const [ports, setPorts] = useState<Record<number, ListeningPort[]>>({});
  const key = pids.join(",");
  usePoll(
    () => (enabled && pids.length > 0 ? invoke<Record<number, ListeningPort[]>>("listening_ports", { pids }) : null),
    (next) => setPorts(keepIfSame(next)),
    [key, enabled],
    10000,
  );
  return ports;
}

/** Live Claude sessions that no tab runs, such as `claude --bg`. */
export function useBackgroundSessions(enabled = true): BackgroundSession[] {
  const [sessions, setSessions] = useState<BackgroundSession[]>([]);
  usePoll(
    () => (enabled ? invoke<BackgroundSession[]>("background_sessions") : null),
    (next) => setSessions(keepIfSame(next)),
    [enabled],
    5000,
  );
  return sessions;
}

/** Model, effort and context used of a Claude session, read from the end of its transcript. */
export type SessionInfo = { model: string | null; effort: string | null; contextUsed: number | null };

/** Session info by session id, for the sessions on screen. Every 10 s: the transcript is read from disk each time. */
export function useSessionInfo(sessionIds: string[]): Record<string, SessionInfo> {
  const [info, setInfo] = useState<Record<string, SessionInfo>>({});
  usePoll(
    () =>
      sessionIds.length === 0
        ? null
        : Promise.all(sessionIds.map((sessionId) => invoke<SessionInfo | null>("session_digest", { sessionId }).catch(() => null))).then((all) =>
            Object.fromEntries(
              sessionIds.flatMap((id, i) => (all[i] ? [[id, { model: all[i]!.model, effort: all[i]!.effort, contextUsed: all[i]!.contextUsed }]] : [])),
            ),
          ),
    (next) => setInfo(keepIfSame(next)),
    [sessionIds.join()],
    10_000,
  );
  return info;
}

/** The Mac's physical memory and its free percentage, every 15 s. Null elsewhere than macOS. */
type SystemMemory = { totalBytes: number; freePercent: number } | null;
export function useSystemMemory(): SystemMemory {
  const [mem, setMem] = useState<SystemMemory>(null);
  usePoll(
    () => invoke<SystemMemory>("system_memory"),
    (next) => setMem(keepIfSame<SystemMemory>(next)),
    [],
    15_000,
  );
  return mem;
}

type Exec = { code: number | null; stdout: string; stderr: string };
const run = (cwd: string, argv: string[]) =>
  invoke<Exec>("monitor_exec", { cwd, argv, stdin: null, secret: null, timeoutSecs: 60 })
    .then((o) => (o.code === 0 ? o.stdout : ""))
    .catch(() => "");
/**
 * The Office's virtual revenue (src/lib/ledger.ts) over `repos`: agent commits from git, agent PRs from `gh`, agent MRs
 * from `glab`. A forge CLI that is missing or not logged in counts no PRs; commits still count. Read every 5 minutes.
 */
export function useLedger(repos: string[], enabled: boolean): Earnings | null {
  const [value, setValue] = useState<Earnings | null>(null);
  usePoll(
    async () => {
      if (!enabled || !repos.length) return null;
      const commits = new Set<string>(),
        prs: AgentPr[] = [];
      for (const repo of repos) {
        const log = await run(repo, ["git", "log", "--all", "-i", "--grep=^co-authored-by: claude", "--format=%H%x1f%B%x1e"]);
        for (const h of agentCommits(log)) commits.add(h);
        const forge = forgeOf(await run(repo, ["git", "remote", "get-url", "origin"]));
        if (forge === "github")
          prs.push(
            ...agentGhPrs(await run(repo, ["gh", "pr", "list", "--author", "@me", "--state", "all", "--limit", "200", "--json", "number,state,body"])).map(
              (p) => ({ ...p, id: `${repo}#${p.id}` }),
            ),
          );
        else if (forge === "gitlab")
          prs.push(
            ...agentGlabMrs(await run(repo, ["glab", "api", "projects/:fullpath/merge_requests?author_username=:username&state=all&per_page=100"])).map(
              (m) => ({ ...m, id: `${repo}!${m.id}` }),
            ),
          );
      }
      // the AI cost: every Claude Code session's tokens on this machine (the Usage view's data), all time
      const rows = await invoke<UsageRow[]>("usage_query", { since: "2000-01-01T00" }).catch(() => [] as UsageRow[]);
      return earnings({ commits: [...commits], prs, tokens: sumTokens(rows) });
    },
    (next) => setValue((cur) => (JSON.stringify(cur) === JSON.stringify(next) ? cur : next)),
    [repos.join("\n"), enabled],
    5 * 60_000,
  );
  return value;
}
