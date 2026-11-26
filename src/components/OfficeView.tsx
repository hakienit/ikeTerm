import { Button } from "@/components/ui/button";
import { Floating } from "@/components/ui/floating";
import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { confirmDialog } from "@/components/ConfirmHost";
import { basename, branchOf, tabDir } from "@/lib/worktrees";
import { hosts } from "@/lib/terminals";
import { tr, useLang } from "@/lib/i18n";
import { officeMode } from "@/lib/officeMode";
import { currentThemeId } from "@/lib/themes";
import { useBackgroundSessions, useLedger, useListeningPorts, usageText } from "@/lib/tracking";
import { RATES } from "@/lib/ledger";
import {
  mountOffice,
  type OfficeAction,
  type OfficeAgent,
  type OfficeData,
  type OfficeMonitor,
  type OfficeMonitorEvent,
  type OfficeScene,
  type OfficeSession,
} from "@/office/scene.js";
import type { Activity, AgentInfo, Tab, TabUsage, Worktree } from "@/types";

/** How long the Office keeps its scene after the view is left, unless music plays. */
const RELEASE_MS = 120_000;

/** A busy agent whose transcript has not moved for this long shows as stuck (same rule as the Agents board's note). */
const STUCK_MS = 10 * 60_000;
/** One stable empty list, so a missing prop does not rebuild the scene data on every render. */
const NONE: never[] = [];
/** Rooms past this make the Office heavy on an 8 GB machine; the app holds at most MAX_REPOS repos (state.rs). */
const ROOMS_WARN = 8;
const MAX_REPOS = 10;

export type MonitorAction = "run" | "toggle" | "edit";

/** What `session_digest` returns. */
type Digest = {
  model: string | null;
  effort: string | null;
  contextUsed: number | null;
  started: number | null;
  lastActivity: number | null;
  messages: OfficeSession["messages"];
  runs: OfficeSession["runs"];
};

type Props = {
  /** Shown or kept mounted behind the terminal, so music and history survive switching views. */
  visible: boolean;
  /** Agent tabs of every repo. */
  tabs: Tab[];
  agents: Record<string, AgentInfo>;
  /** Subagents and background commands by session id, polled by the app. */
  activity: Record<string, Activity>;
  worktrees: Record<string, Worktree[]>;
  /** Repos added to the sidebar: each gets a room even with no tab. */
  repos?: string[];
  usage: Record<string, TabUsage>;
  queued: Record<string, string>;
  /** Pastes and submits now when the agent is idle or waiting, else queues it. */
  onOpen: (tab: Tab) => void;
  /** Opens an agent tab in a worktree and pastes `prompt` once the agent is up. */
  onAssign: (repo: string | null, cwd: string | null, kind: string, prompt: string) => void;
  onError: (message: string) => void;
  /** Monitors of every repo, for the Monitor room. */
  monitors?: OfficeMonitor[];
  /** Newest first. Events already here when the view mounts are only logged, not called out. */
  monitorEvents?: (OfficeMonitorEvent & { id: string })[];
  onMonitor?: (id: string, action: MonitorAction) => void;
  /** Stops one background command of an agent tab. */
  onStopTask?: (tab: Tab, taskId: string) => void;
  /** Sends `prompt` to tab `tabId` now when it is idle or waiting, else queues it (a run again from the Office card). */
  onSend?: (tabId: string, prompt: string) => void;
  /** Opens the tab with its worktree's Changes panel (a delivery review from the Office card). */
  onChanges?: (tab: Tab) => void;
  /** Quick Access from the Office's HUD: the Terminal or Agents view, or the Monitor panel. */
  onQuick?: (target: "terminal" | "agents" | "monitor") => void;
};

const write = (id: string, data: string) => invoke("pty_write", { id, data });
/** A slash command typed into Claude Code: the text, then Enter in its own write so it is not taken as a paste. */
const command = async (id: string, text: string) => {
  await write(id, text);
  await new Promise((r) => setTimeout(r, 120));
  await write(id, "\r");
};

/** Agents as people in a 3D office: one room per repo, one corner per worktree, one desk per agent tab. */
export default function OfficeView({
  visible,
  tabs,
  agents,
  activity,
  worktrees,
  repos = NONE,
  usage,
  queued,
  onOpen,
  onAssign,
  onError,
  monitors = NONE,
  monitorEvents = NONE,
  onMonitor,
  onStopTask,
  onSend,
  onChanges,
  onQuick,
}: Props) {
  const lang = useLang();
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<OfficeScene | null>(null);
  /** Set when the scene could not start, such as without WebGL. */
  const [failed, setFailed] = useState<string | null>(null);
  /** The many-rooms warning was closed (until the app starts again). */
  const [roomsOk, setRoomsOk] = useState(false);
  // The scene keeps one set of callbacks for its lifetime; they read the latest props through this ref.
  const live = useRef({
    tabs,
    agents,
    onOpen,
    onAssign,
    onError,
    onMonitor,
    onStopTask,
    onSend,
    onChanges,
    onQuick,
    keys: new Map<string, { repo: string | null; cwd: string | null }>(),
  });
  live.current = { ...live.current, tabs, agents, onOpen, onAssign, onError, onMonitor, onStopTask, onSend, onChanges, onQuick };

  const ports = useListeningPorts(
    tabs.flatMap((t) => (t.pid ? [t.pid] : [])),
    visible,
  );
  const background = useBackgroundSessions(visible);

  const data = useMemo<OfficeData>(() => {
    const now = Date.now();
    const toAgent = (t: Tab): OfficeAgent => {
      const a = agents[t.id];
      const act = a?.sessionId ? activity[a.sessionId] : undefined;
      const stuck = a?.status === "busy" && a.lastActivity && now - a.lastActivity > STUCK_MS;
      const permission = a?.status === "waiting" && /permission/i.test(a.waitingFor ?? "");
      return {
        id: t.id,
        name: t.title,
        status: t.exited ? "idle" : stuck ? "stuck" : (a?.status ?? "idle"),
        waitingFor: a?.waitingFor ?? null,
        topic: t.topic ?? "",
        branch: branchOf(t, worktrees) ?? "",
        cpu: usage[t.id] ? usageText(usage[t.id]) : null,
        subs: (act?.subagents ?? []).map((s) => ({ id: s.id, type: s.agentType, description: s.description, done: s.finished })),
        tasks: (act?.tasks ?? []).map((k) => ({ id: k.id, description: k.description || k.tail.split("\n").pop() || k.id, running: k.running })),
        // Claude Code's permission prompt takes 1, 2 or Esc; other questions are answered in the chat.
        ask: permission ? { q: a?.waitingFor ?? "", options: ["Cho phép", "Luôn cho phép", "Từ chối"] } : null,
        queued: queued[t.id] ?? null,
        exited: t.exited,
      };
    };
    const keys = new Map<string, { repo: string | null; cwd: string | null }>();
    const byRepo = new Map<string, Tab[]>();
    for (const t of tabs) byRepo.set(t.repo ?? "", [...(byRepo.get(t.repo ?? "") ?? []), t]);
    // every added repo gets a room, even with no tab open yet
    for (const r of repos) if (!byRepo.has(r)) byRepo.set(r, []);
    const projects = [...byRepo].map(([repo, list]) => {
      const name = repo ? basename(repo) : "—";
      const byDir = new Map<string, Tab[]>();
      for (const t of list) byDir.set(tabDir(t) ?? "", [...(byDir.get(tabDir(t) ?? "") ?? []), t]);
      // and every worktree a corner, so an agent can be assigned there
      for (const w of worktrees[repo] ?? []) if (!w.prunable && !byDir.has(w.path)) byDir.set(w.path, []);
      if (!byDir.size) byDir.set(repo, []);
      return {
        name,
        worktrees: [...byDir].map(([dir, wtTabs], i) => {
          keys.set(`${name}|${i}`, { repo: repo || null, cwd: wtTabs[0]?.cwd ?? (dir || null) });
          return {
            name: dir ? basename(dir) : name,
            branch: (wtTabs[0] ? branchOf(wtTabs[0], worktrees) : worktrees[repo]?.find((w) => w.path === dir)?.branch) ?? "",
            ports: wtTabs.flatMap((t) => (t.pid ? (ports[t.pid] ?? []) : [])).map((p) => ({ port: p.port, command: p.command })),
            agents: wtTabs.map(toAgent),
          };
        }),
      };
    });
    live.current.keys = keys;
    const tabSessions = new Set(Object.values(agents).map((a) => a.sessionId));
    const yard = background
      .filter((b) => !tabSessions.has(b.sessionId))
      .map((b): OfficeAgent => ({
        id: "bg:" + b.sessionId,
        name: b.name ?? basename(b.cwd),
        status: b.status ?? "busy",
        topic: b.cwd,
        branch: "",
        subs: [],
        tasks: [],
      }));
    return { projects, yard, monitors };
  }, [tabs, repos, agents, worktrees, usage, queued, activity, ports, background, monitors]);

  // The scene lives behind the terminal while music plays, or for two minutes after the view is left; then it is
  // destroyed and gives its memory back (about 700 MB in the built app, 2026-11-19). Opening the view mounts it again.
  const [alive, setAlive] = useState(visible);
  if (visible && !alive) setAlive(true); // opening the view brings the scene back
  useEffect(() => {
    if (visible) return;
    const t = setInterval(() => {
      if (!scene.current?.music()) setAlive(false);
    }, RELEASE_MS);
    return () => clearInterval(t);
  }, [visible]);
  // the machine's RAM, read before the scene is made: an 8 GB machine starts without post-processing buffers
  // (docs/office-master-plan.md, D5); null where it is unknown (off macOS)
  const [ram, setRam] = useState<number | null | undefined>(undefined);
  useEffect(() => {
    invoke<{ totalBytes: number } | null>("system_memory")
      .then((m) => setRam(m ? m.totalBytes / 2 ** 30 : null))
      .catch(() => setRam(null));
  }, []);
  useEffect(() => {
    const el = host.current;
    if (!el || !alive || ram === undefined) return;
    const tabOf = (id: string) => live.current.tabs.find((t) => t.id === id);
    const fail = (e: unknown) => live.current.onError(String(e));
    let s: OfficeScene;
    try {
      s = mountOffice(
        el,
        {
          terminal: (id) => hosts.get(id) ?? null,
          // Status is polled, so the prompt may have closed since the pin was drawn; then the key would land in the input box.
          answer: (id, index) => {
            if (live.current.agents[id]?.status === "waiting") void write(id, ["1", "2", "\x1b"][index] ?? "\x1b").catch(fail);
          },
          act: (id, action: OfficeAction) => {
            const tab = tabOf(id);
            if (!tab) return;
            if (action === "open") return live.current.onOpen(tab);
            if (action === "changes") return live.current.onChanges?.(tab);
            if (action === "stop") return void write(id, "\x1b").catch(fail);
            // A slash command only on an idle agent: on a prompt its Enter would approve it, while busy it lands in the input.
            const slash = { compact: "/compact", clear: "/clear", exit: "/exit" }[action as string];
            if (slash && live.current.agents[id]?.status === "idle") void command(id, slash).catch(fail);
          },
          assign: (key, kind, prompt) => {
            const at = live.current.keys.get(key);
            if (at) live.current.onAssign(at.repo, at.cwd, kind, prompt);
          },
          session: async (id) => {
            const sessionId = id.startsWith("bg:") ? id.slice(3) : live.current.agents[id]?.sessionId;
            if (!sessionId) return null;
            const d = await invoke<Digest | null>("session_digest", { sessionId });
            if (!d) return null;
            // ponytail: the window size is not in the transcript; 1M is assumed once a session goes past 200k.
            return { ...d, contextLimit: (d.contextUsed ?? 0) > 200_000 ? 1_000_000 : 200_000 };
          },
          send: (id, prompt) => live.current.onSend?.(id, prompt),
          // a delivery's reference: the worktree's branch and commit now (GDD v0.3 §7.6)
          head: async (id) => {
            const tab = tabOf(id),
              cwd = tab ? (tabDir(tab) ?? tab.repo) : null;
            if (!cwd) return null;
            const run = (argv: string[]) =>
              invoke<{ code: number | null; stdout: string }>("monitor_exec", { cwd, argv, stdin: null, secret: null, timeoutSecs: 20 }).then((o) =>
                o.code === 0 ? o.stdout.trim() : "",
              );
            const [commit, branch] = await Promise.all([run(["git", "rev-parse", "--short", "HEAD"]), run(["git", "branch", "--show-current"])]);
            return commit ? { commit, branch } : null;
          },
          confirm: (message) => confirmDialog(message, { kind: "warning", title: "Office" }),
          playerOrigin: () => invoke<string>("player_origin"),
          setup: () => invoke("claude_setup"),
          quick: (target) => live.current.onQuick?.(target),
          // the web view has no Pointer Lock: the window holds the cursor in place and hides it while walk view looks
          pointer: async (on) => {
            const w = getCurrentWindow();
            await w.setCursorGrab(on);
            await w.setCursorVisible(!on);
          },
          monitor: (id, action) => live.current.onMonitor?.(id, action),
          stopTask: (id, taskId) => {
            const tab = live.current.tabs.find((t) => t.id === id);
            if (tab) live.current.onStopTask?.(tab, taskId);
          },
        },
        { lang, mode: officeMode(), appTheme: currentThemeId(), debug: import.meta.env.DEV, ramGB: ram ?? undefined },
      );
    } catch (e) {
      el.innerHTML = "";
      setFailed(String(e));
      return;
    }
    setFailed(null);
    scene.current = s;
    return () => {
      s.destroy();
      el.innerHTML = "";
      scene.current = null;
    };
  }, [lang, alive, ram]);

  useEffect(() => scene.current?.update(data), [data, lang, alive, ram]);
  // the Office's virtual revenue, read only while the view is shown
  const earned = useLedger(
    useMemo(() => [...new Set([...repos, ...tabs.map((t) => t.repo).filter((r): r is string => !!r)])], [repos, tabs]),
    visible,
  );
  useEffect(() => scene.current?.setEarnings(earned && { ...earned, rates: RATES }), [earned, lang, alive, ram]);
  // Each event once per scene, oldest first. A new scene (first mount, language change) gets the existing ones as quiet history.
  const seen = useRef<{ scene: OfficeScene | null; ids: Set<string> }>({ scene: null, ids: new Set() });
  useEffect(() => {
    const s = scene.current;
    if (!s) return;
    const quiet = seen.current.scene !== s;
    if (quiet) seen.current = { scene: s, ids: new Set() };
    for (const e of [...monitorEvents].reverse()) if (!seen.current.ids.has(e.id)) s.monitorEvent(e, quiet);
    seen.current.ids = new Set(monitorEvents.map((e) => e.id));
  }, [monitorEvents, data, lang, alive, ram]);
  useEffect(() => {
    scene.current?.setActive(visible);
    if (visible) scene.current?.setOptions({ mode: officeMode() });
  }, [visible, lang, alive, ram]);
  const theme = currentThemeId();
  useEffect(() => scene.current?.setOptions({ appTheme: theme }), [theme, alive, ram]);

  return (
    <div
      className={visible ? "absolute inset-0 z-10 bg-background" : "pointer-events-none absolute size-px overflow-hidden opacity-0"}
      aria-hidden={!visible}
      inert={!visible}
    >
      <div ref={host} className="absolute inset-0" />
      {data.projects.length > ROOMS_WARN && !roomsOk && (
        <Floating
          role="status"
          className="absolute top-3 left-1/2 z-20 flex max-w-[calc(100%-24px)] -translate-x-1/2 items-center gap-3 border-state-waiting/50 bg-popover/95 px-3 py-2 text-xs"
        >
          <span>
            {tr("Office đang có {n} phòng: trên {warn} repo Office nặng hơn, nhất là trên máy 8 GB. ikeTerm giữ tối đa {max} repo.", {
              n: data.projects.length,
              warn: ROOMS_WARN,
              max: MAX_REPOS,
            })}
          </span>
          <Button
            variant="ghost"
            size="icon-xs"
            type="button"
            className="text-muted-foreground hover:text-foreground"
            aria-label={tr("Đóng")}
            onClick={() => setRoomsOk(true)}
          >
            ✕
          </Button>
        </Floating>
      )}
      {failed && (
        <div role="alert" className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-muted-foreground">
          {tr("Office cần WebGL, máy này không bật được WebGL.")}
        </div>
      )}
    </div>
  );
}
