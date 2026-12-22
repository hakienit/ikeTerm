import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { mapTree, type PaneNode } from "@/lib/paneTree";
import { tr } from "@/lib/i18n";
import { readSession, resumeCommand, snapshot, type SavedSession } from "@/lib/session";
import { basename } from "@/lib/worktrees";
import type { AgentInfo, HostSession, HostStatus, Preset, Tab } from "@/types";

/** A terminal that runs the user's default shell is a Shell tab, whose command is empty. */
const SHELLS = new Set(["zsh", "bash", "sh", "fish", "dash", "powershell", "powershell.exe", "pwsh", "pwsh.exe", "cmd", "cmd.exe"]);
const shellCommand = (argv: string[]) => argv.length <= 1 && SHELLS.has(basename(argv[0] ?? "").toLowerCase());

type Deps = {
  presets: Preset[];
  rawTabs: Tab[];
  activeId: string | null;
  agents: Record<string, AgentInfo>;
  grid: boolean;
  paneTree: PaneNode | null;
  panes: string[];
  /** Creation counter for `Tab.seq`. */
  nextSeq: React.RefObject<number>;
  addTab: (preset: Preset) => string;
  setTabs: (update: (open: Tab[]) => Tab[]) => void;
  setRepo: (repo: string | null) => void;
  setActiveId: (id: string | null) => void;
  setGrid: (on: boolean) => void;
  setPaneTree: (tree: PaneNode | null) => void;
  setPanes: (ids: string[]) => void;
  setError: (message: string | null) => void;
};

/**
 * The open tabs across runs: the last run's tabs come back once the presets are known, each Claude tab resuming its
 * session (one shell tab when nothing was saved), and the tabs are saved after every change from then on. Returns
 * whether the restore has run. The restore waits for the host's start, up to 30 s while the window works, so it adds to the tabs
 * opened meanwhile and leaves the user in the one they are in.
 */
export function useSessionStore(d: Deps) {
  const started = useRef(false);
  const [ready, setReady] = useState(false);
  /** The page as it is when the restore runs, and every tab it had before: a host session of one of those has its tab. */
  const latest = useRef(d);
  latest.current = d;
  const before = useRef(new Set<string>());
  if (!ready) for (const t of d.rawTabs) before.current.add(t.id);
  useEffect(() => {
    const { presets, nextSeq } = d;
    if (presets.length === 0 || started.current) return;
    started.current = true;
    // What the ikeTerm host holds, when terminals run through it: those terminals outlive the page, so the tabs find them again.
    const hostSessions = invoke<HostStatus>("host_status").then(
      (s) => (s.mode === "host" ? s.sessions : []),
      () => [] as HostSession[],
    );
    const session = invoke<string | null>("load_session");
    // The saved tabs keep their numbers, so a tab opened before they are back takes a later one.
    void session.then(
      (json) => {
        const tabs = (json && readSession(json)?.tabs) || [];
        nextSeq.current = Math.max(nextSeq.current, ...tabs.map((t) => (t.seq ?? -1) + 1));
      },
      () => {},
    );
    Promise.all([session, hostSessions])
      .then(([json, held]) => {
        const saved: SavedSession | null = json ? readSession(json) : null;
        if (json && !saved) throw new Error(tr("file phiên bị hỏng"));
        const byId = new Map(held.map((h) => [h.session, h]));
        const claimed = new Set<string>();
        const opened: Tab[] = (saved?.tabs ?? []).map((s) => {
          const id = s.id ?? crypto.randomUUID();
          const there = s.id ? byId.get(s.id) : undefined;
          if (there) claimed.add(there.session);
          return {
            id,
            seq: s.seq ?? nextSeq.current++,
            title: s.title.replace(/ \d+$/, ""),
            name: s.name ?? null,
            muted: s.muted === true,
            // A terminal that exists is attached to, not started again: its command stays as it was run.
            command: there?.observed === "exited" || !there ? resumeCommand(s) : s.command,
            account: s.account,
            sessionId: s.sessionId,
            repo: s.repo,
            cwd: s.cwd,
            pid: there?.observed === "running" ? there.pid : null,
            exited: false,
            run: 0,
            ...(there ? { host: there.observed === "exited" ? ("ended" as const) : ("live" as const) } : {}),
          };
        });
        // A terminal the host runs that no saved tab owns (the file was lost, or the tab was closed and the terminal kept): a tab of its own.
        for (const h of held.filter((x) => !claimed.has(x.session) && !before.current.has(x.session) && x.observed !== "exited")) {
          opened.push({
            id: h.session,
            seq: nextSeq.current++,
            title: presets.find((p) => p.command[0] && p.command[0] === h.argv[0])?.name ?? (basename(h.argv[0] ?? "") || "Shell"),
            name: null,
            muted: false,
            command: shellCommand(h.argv) ? [] : h.argv,
            account: null,
            repo: null,
            cwd: h.cwd,
            pid: h.pid,
            exited: false,
            run: 0,
            host: "live",
          });
        }
        const now = latest.current;
        const busy = now.rawTabs.length > 0;
        if (opened.length === 0) return void (busy || d.addTab(presets[0]));
        nextSeq.current = Math.max(nextSeq.current, ...opened.map((t) => (t.seq ?? -1) + 1));
        d.setTabs((open) => [...opened, ...open]);
        if (!busy) {
          const current = opened[Math.min(saved?.active ?? 0, opened.length - 1)];
          d.setRepo(current.repo);
          d.setActiveId(current.id);
        }
        // a grid the user has already made is theirs; the saved one takes the active tab into a pane (`usePaneGrid`)
        if (now.grid) return;
        d.setGrid(saved?.grid === true);
        d.setPaneTree(mapTree(saved?.tree ?? null, (i) => opened[i]?.id ?? null));
        d.setPanes((saved?.panes ?? []).flatMap((i) => (opened[i] ? [opened[i].id] : [])));
      })
      .catch((e) => {
        d.setError(tr("Không khôi phục được phiên trước: {error}", { error: String(e) }));
        if (latest.current.rawTabs.length === 0) d.addTab(presets[0]);
      })
      // Same render as the tabs above, so the save below never sees an empty list.
      .finally(() => setReady(true));
  }, [d.presets]);

  // Nothing is saved before the restore above has run.
  const sessionJson = JSON.stringify(snapshot(d.rawTabs, d.activeId, d.agents, { grid: d.grid, tree: d.paneTree, paneIds: d.panes }));
  useEffect(() => {
    if (ready) invoke("save_session", { json: sessionJson }).catch((e) => d.setError(tr("Không lưu được các tab đang mở: {error}", { error: String(e) })));
  }, [ready, sessionJson]);
  return ready;
}
