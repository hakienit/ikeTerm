import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open } from "@tauri-apps/plugin-dialog";
import { ConfirmHost, confirmDialog } from "@/components/ConfirmHost";
import { Activity, BellOff, Cpu, FolderOpen, GitBranch, Plus, RotateCw, Sparkles, Square, TerminalSquare, TriangleAlert, X } from "lucide-react";
import { BrowserPanel } from "@/components/BrowserPanel";
import { PreviewPanel } from "@/components/PreviewPanel";
import { ChangesPanel } from "@/components/ChangesPanel";
import { KIND_META, MonitorPanel, clock, everyText, monitorSummary } from "@/components/MonitorPanel";
import { MonitorDialog } from "@/components/MonitorDialog";
import { TasksPanel } from "@/components/TasksPanel";
import { SessionsPanel } from "@/components/SessionsPanel";
import { NewPaneDialog } from "@/components/NewPaneDialog";
import { jiraSecret, sentrySecret, setPlatform, setTranslator, TOOL_NAME, type Monitor } from "@/lib/monitor";
import { useMonitors, type InboxItem } from "@/lib/useMonitors";
import { FanOutDialog } from "@/components/FanOutDialog";
import { JumpDialog } from "@/components/JumpDialog";
import { AskPanel } from "@/components/AskPanel";
import { NewTaskDialog, type NewWorkspace } from "@/components/NewTaskDialog";
import { autoRenameOn, primarySyncOn, branchFromTopic } from "@/lib/workspaceName";
import { SnippetDialog } from "@/components/SnippetDialog";
import { SearchBar } from "@/components/SearchBar";
import { QuickLaunch } from "@/components/QuickLaunch";
import { AgentDot, StatusPill, queueNote, stuckNote } from "@/components/AgentStatus";
import { Sidebar, TabIcon, basename, branchOf, loadPrimary, primaryOf, tabDir, worktreeColor } from "@/components/Sidebar";
import { TopBar, type View } from "@/components/TopBar";
import { SettingsPage, type Section } from "@/components/SettingsPage";
import { RenameDialog } from "@/components/RenameDialog";
import { UpdateBanner } from "@/components/UpdateBanner";
import { AgentsBoard } from "@/components/AgentsBoard";
// three.js is large, so the Office view loads on first use.
const OfficeView = lazy(() => import("@/components/OfficeView"));
import { TerminalView } from "@/components/TerminalView";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Toaster } from "@/components/Toaster";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuShortcut, ContextMenuTrigger } from "@/components/ui/context-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Kbd } from "@/components/ui/kbd";
import { tr, useLang } from "@/lib/i18n";
import { contextWindow, freshCommand, isClaudeCommand, modelName, resumeCommand, snapshot, tokensText, type SavedSession } from "@/lib/session";
import { bracketedPaste, submitPrompt } from "@/lib/paste";
import { notifyDone, notifyOn } from "@/lib/notify";
import { gb, memoryLevel, type MemoryLevel } from "@/lib/memory";
import { shellQuote } from "@/lib/shellQuote";
import { terminals, zoomFont } from "@/lib/terminals";
import {
  usageText,
  useAgents,
  useBackgroundSessions,
  useSessionInfo,
  useSystemMemory,
  useSessionActivity,
  useShellInfo,
  useTabUsage,
  useWorktreeDisk,
  usePrimarySync,
  useWorktreeStatus,
} from "@/lib/tracking";
import { withLabels } from "@/lib/tabName";
import { cn } from "@/lib/utils";
import { PaneDividers, usePaneSplits, type Splits } from "@/components/PaneDividers";
import {
  needsYou,
  type LoadedConfig,
  type PastSession,
  type ClaudeAccount,
  type Preset,
  type RepoScripts,
  type Snippet,
  type Tab,
  type Worktree,
  type WorktreeState,
} from "@/types";

const isMac = navigator.platform.startsWith("Mac");
// Monitor prompts follow the app language; custom commands run in PowerShell on Windows.
setTranslator(tr);
setPlatform(navigator.platform.startsWith("Win"));
const mod = isMac ? "⌘" : "Ctrl⇧";
const MAX_PANES = 16;
/** Smallest pane the grid lays out, in px: about 40 columns and 10 rows of a 13 px terminal. */
const PANE_MIN_W = 320;
const PANE_MIN_H = 200;
// Cmd +/-/0 on macOS, Ctrl +/-/0 on Windows. Shift is allowed because "+" needs it on most layouts.
const ZOOM_KEYS: Record<string, number> = { Equal: 1, NumpadAdd: 1, Minus: -1, NumpadSubtract: -1, Digit0: 0, Numpad0: 0 };

type Ask = { key: string; tabId: string; selection: string; question: string; cwd: string | null };

export default function App() {
  // Renders the whole tree again when the language changes.
  useLang();
  const [presets, setPresets] = useState<Preset[]>([]);
  /** Creation counter for `Tab.seq`. */
  const nextSeq = useRef(0);
  /** Tabs as stored. `tabs` below is the same list with each `title` replaced by its display name. */
  const [rawTabs, setTabs] = useState<Tab[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [repo, setRepo] = useState<string | null>(null);
  const [recent, setRecent] = useState<string[]>([]);
  // Errors and notices go to the toasts in the corner. Null used to clear a banner; a toast is closed by the person or by its timer.
  const setError = (message: string | null) => void (message && toast.error(message));
  /** A short message about something the app did. The progress one ("creating…") is closed when the work ends. */
  const noticeId = useRef<number | null>(null);
  const setNotice = (message: string | null, kind: "info" | "success" = "info") => {
    if (noticeId.current !== null) toast.dismiss(noticeId.current);
    noticeId.current = message ? toast[kind](message) : null;
  };
  /** Set when the installed Claude Code is a release ikeTerm was not checked against. */
  const [untested, setUntested] = useState<string | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  /** Stack trace found in each Shell tab, by tab id. */
  const [traces, setTraces] = useState<Record<string, string>>({});
  const [launchOpen, setLaunchOpen] = useState(false);
  const [grid, setGrid] = useState(false);
  /** Tabs in the pane grid, in pane order: any worktree of any repo. Empty: the selected repo's tabs. */
  const [panes, setPanes] = useState<string[]>([]);
  const [newPaneOpen, setNewPaneOpen] = useState(false);
  const visibleRef = useRef<string[]>([]);
  const gridRef = useRef(false);
  /** The pane that had focus last, which a tab picked from outside the grid replaces. */
  const lastPane = useRef<string | null>(null);
  /** Divider positions of the pane grid, per layout. Saved with the session. */
  const [paneSplits, setPaneSplits] = useState<Record<string, Splits>>({});
  const [view, setView] = useState<View>("terminal");
  // The Office view mounts on first open and then stays mounted behind the terminal, so its music and history survive.
  const officeSeen = useRef(false);
  if (view === "office") officeSeen.current = true;
  const [worktrees, setWorktrees] = useState<Record<string, Worktree[]>>({});
  const [postCreate, setPostCreate] = useState("");
  const [maxBusy, setMaxBusy] = useState(3);
  const [settingsSection, setSettingsSection] = useState<Section>("appearance");

  /** Opens Settings on a section. It is mounted only while open, so the section is read when it opens. */
  const openSettings = (section: Section = "appearance") => {
    setSettingsSection(section);
    setSettingsOpen(true);
  };
  const [searchOpen, setSearchOpen] = useState(false);
  const [changesOpen, setChangesOpen] = useState(false);
  const [jumpOpen, setJumpOpen] = useState(false);
  const [fanOpen, setFanOpen] = useState(false);
  /** Tabs the last fan-out sent to, so Cmd+Shift+B can go back to them. */
  const lastSent = useRef<string[]>([]);
  const [snippetsOpen, setSnippetsOpen] = useState(false);
  const [snippets, setSnippets] = useState<Snippet[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [accounts, setAccounts] = useState<ClaudeAccount[]>([]);
  useEffect(() => {
    if (!settingsOpen) invoke<ClaudeAccount[]>("claude_accounts").then(setAccounts, () => setAccounts([]));
  }, [settingsOpen]);
  const [config, setConfig] = useState<LoadedConfig | null>(null);
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("iketerm.sidebarCollapsed") === "1");
  const toggleCollapsed = () =>
    setCollapsed((c) => {
      localStorage.setItem("iketerm.sidebarCollapsed", c ? "0" : "1");
      return !c;
    });
  const [renaming, setRenaming] = useState<Tab | null>(null);
  const [newTaskRepo, setNewTaskRepo] = useState<string | null>(null);

  const agents = useAgents(rawTabs);
  const shells = useShellInfo(rawTabs);
  const usage = useTabUsage(rawTabs);
  // Memory of every tab's process tree against the Mac's: warn before the machine starts to swap and stall.
  const system = useSystemMemory();
  const tabsBytes = Object.values(usage).reduce((n, u) => n + u.rssKb * 1024, 0);
  const memLevel = system ? memoryLevel(tabsBytes, system.totalBytes, system.freePercent) : "ok";
  const lastMemLevel = useRef<MemoryLevel>("ok");
  useEffect(() => {
    if (memLevel !== "ok" && lastMemLevel.current === "ok" && notifyOn("waiting"))
      notifyDone(
        tr("Máy sắp hết RAM: các tab ikeTerm dùng {used}, máy còn {free}% trống. Đóng bớt tab hoặc lệnh nền.", {
          used: gb(tabsBytes),
          free: system?.freePercent ?? 0,
        }),
      ).catch(console.error);
    lastMemLevel.current = memLevel;
  }, [memLevel]);
  const tabs = useMemo(() => withLabels(rawTabs, agents, shells), [rawTabs, agents, shells]);
  // Tabs of the current repo, in strip order. Other repos' tabs stay mounted but hidden.
  const shown = tabs.filter((t) => t.repo === repo);
  // Agent tabs of every repo for the Office; memoized so its data is not rebuilt on every render.
  const agentTabs = useMemo(() => tabs.filter((t) => t.command.length > 0), [tabs]);
  // Subagents and background commands per session, shared by the sidebar and the Office.
  const sessions = useMemo(
    () => Object.fromEntries(agentTabs.flatMap((t) => (agents[t.id]?.sessionId && t.pid ? [[agents[t.id].sessionId!, t.pid]] : []))),
    [agentTabs, agents],
  );
  const activity = useSessionActivity(sessions);
  // ---------- Background work: commands and subagents of each agent tab, and `--bg` sessions ----------
  const [tasksOpen, setTasksOpen] = useState(false);
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const allBackground = useBackgroundSessions();
  const tabSessions = new Set(Object.values(agents).map((a) => a.sessionId));
  const background = allBackground.filter((b) => !tabSessions.has(b.sessionId));
  const runningTasks = (id: string) => {
    const act = agents[id]?.sessionId ? activity[agents[id].sessionId!] : undefined;
    return (act?.tasks.filter((k) => k.running).length ?? 0) + (act?.subagents.filter((s) => !s.finished).length ?? 0);
  };
  const tasksCount = agentTabs.reduce((n, t) => n + runningTasks(t.id), 0) + background.length;
  async function stopTask(tab: Tab, taskId: string) {
    if (!tab.pid) return;
    try {
      const n = await invoke<number>("task_stop", { pid: tab.pid, task: taskId });
      setNotice(n > 0 ? tr("Đã dừng lệnh nền {id}.", { id: taskId }) : tr("Lệnh nền {id} đã kết thúc từ trước.", { id: taskId }), "success");
    } catch (e) {
      setError(String(e));
    }
  }
  async function stopBackground(pid: number) {
    const ok = await confirmDialog(tr("Dừng phiên Claude chạy nền này? Việc đang làm dở sẽ bị ngắt."), { title: tr("Dừng phiên"), kind: "warning" }).catch(
      () => false,
    );
    if (ok) await invoke("background_session_stop", { pid }).catch((e) => setError(String(e)));
  }
  const runningSubagents = useMemo(
    () =>
      Object.fromEntries(
        agentTabs.flatMap((t) => {
          const sid = agents[t.id]?.sessionId;
          const n = sid ? (activity[sid]?.subagents.filter((s) => !s.finished).length ?? 0) : 0;
          return n > 0 ? [[t.id, n]] : [];
        }),
      ),
    [agentTabs, agents, activity],
  );
  // Every worktree the sidebar lists, so counts show before a repo is selected. Rust runs the git calls one by one.
  const worktreeStatus = useWorktreeStatus(Object.values(worktrees).flatMap((list) => list.map((w) => w.path)));
  usePrimarySync(
    Object.entries(worktrees).flatMap(([r, list]) => {
      const b = primaryOf(r, list)?.branch;
      return b ? [[r, b] as [string, string]] : [];
    }),
  );
  const worktreeDisk = useWorktreeDisk(Object.values(worktrees).flatMap((list) => list.filter((w) => !w.prunable).map((w) => w.path)));
  const busyCount = Object.values(agents).filter((a) => a.status === "busy").length;
  const needCount = Object.values(agents).filter(needsYou).length;
  useEffect(() => {
    invoke("keep_awake", { on: busyCount > 0 }).catch(() => {});
  }, [busyCount > 0]);

  useEffect(() => {
    invoke<LoadedConfig>("load_config").then(applyConfig);
    invoke<{ version: string; tested: boolean } | null>("claude_version")
      .then((v) => v && !v.tested && setUntested(v.version))
      .catch(console.error);
    invoke<string[]>("recent_repos")
      .then(setRecent)
      .catch((e) => setError(String(e)));
  }, []);

  // Worktrees can change outside the app, so reload them when the repo list changes and on window focus.
  useEffect(() => {
    const reload = () => recent.forEach((r) => void refreshWorktrees(r));
    reload();
    window.addEventListener("focus", reload);
    return () => window.removeEventListener("focus", reload);
  }, [recent]);

  // Open the tabs of the last run, each Claude tab resuming its session. With nothing saved, open one shell tab.
  const started = useRef(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (presets.length === 0 || started.current) return;
    started.current = true;
    invoke<string | null>("load_session")
      .then((json) => {
        const saved: SavedSession | null = json ? JSON.parse(json) : null;
        if (!saved || saved.tabs.length === 0) return addTab(presets[0]);
        const opened: Tab[] = saved.tabs.map((s) => ({
          id: crypto.randomUUID(),
          seq: s.seq ?? nextSeq.current++,
          title: s.title.replace(/ \d+$/, ""),
          name: s.name ?? null,
          muted: s.muted === true,
          command: resumeCommand(s),
          account: s.account,
          repo: s.repo,
          cwd: s.cwd,
          pid: null,
          exited: false,
          run: 0,
        }));
        nextSeq.current = Math.max(nextSeq.current, ...opened.map((t) => (t.seq ?? -1) + 1));
        setTabs(opened);
        const current = opened[Math.min(saved.active, opened.length - 1)];
        setRepo(current.repo);
        setActiveId(current.id);
        setGrid(saved.grid === true);
        setPaneSplits(saved.splits ?? {});
        setPanes((saved.panes ?? []).flatMap((i) => (opened[i] ? [opened[i].id] : [])));
      })
      .catch((e) => {
        setError(tr("Không khôi phục được phiên trước: {error}", { error: String(e) }));
        addTab(presets[0]);
      })
      // Same render as the tabs above, so the save below never sees an empty list.
      .finally(() => setReady(true));
  }, [presets]);

  // Prompts waiting for a new Claude tab to start. A session file means Claude is up (after the trust prompt, if the folder is new).
  // The prompt is pasted, never submitted: the user presses Enter.
  const pendingPrompts = useRef<Record<string, string>>({});
  useEffect(() => {
    for (const [id, prompt] of Object.entries(pendingPrompts.current)) {
      if (!agents[id]) continue;
      delete pendingPrompts.current[id];
      invoke("pty_write", { id, data: bracketedPaste(prompt) }).catch((e) => setError(String(e)));
    }
  }, [agents]);

  // One prompt per tab, sent when its agent turns idle. ponytail: lives in memory, so a restart drops it. Persist if people queue long jobs.
  const [queued, setQueued] = useState<Record<string, string>>({});
  const dropQueued = (id: string) => setQueued(({ [id]: _, ...rest }) => rest);
  useEffect(() => {
    for (const [id, prompt] of Object.entries(queued)) {
      if (agents[id]?.status !== "idle") continue;
      dropQueued(id);
      submitPrompt(id, prompt).catch((e) => setError(String(e)));
    }
  }, [agents, queued]);

  // Queued prompts live in memory, so closing the window loses them. Ask first. ponytail: Cmd+Q on macOS skips the close event and is not guarded.
  const queuedCount = useRef(0);
  queuedCount.current = Object.keys(queued).length;
  useEffect(() => {
    const unlisten = getCurrentWindow().onCloseRequested(async (e) => {
      const count = queuedCount.current;
      // Cancel takes focus, so Enter or Esc keeps the window and the prompts.
      const quit =
        count === 0 ||
        (await confirmDialog(tr("Còn {count} prompt xếp hàng chưa gửi. Thoát sẽ mất chúng.", { count }), {
          title: tr("Thoát ikeTerm"),
          kind: "warning",
          okLabel: tr("Thoát"),
          cancelLabel: tr("Ở lại"),
        }));
      if (!quit) e.preventDefault();
    });
    return () => void unlisten.then((off) => off());
  }, []);

  // An agent that goes from busy to idle while the window is not focused: tell the user.
  // ponytail: polling stops while the window is hidden or minimized, so those cases get no notice.
  const lastStatus = useRef<Record<string, string>>({});
  useEffect(() => {
    for (const t of tabs) {
      const now = agents[t.id]?.status;
      const branch = branchOf(t, worktrees);
      const where = branch ? ` (${branch})` : "";
      if (lastStatus.current[t.id] === "busy" && now === "idle" && !document.hasFocus() && !t.muted && notifyOn("done")) {
        notifyDone(tr("{title} đã xong{where}", { title: t.title, where })).catch(console.error);
      }
      if (lastStatus.current[t.id] !== "waiting" && now === "waiting" && !document.hasFocus() && !t.muted && notifyOn("waiting")) {
        notifyDone(tr("{title} cần bạn{where}", { title: t.title, where })).catch(console.error);
      }
      if (now) lastStatus.current[t.id] = now;
      else delete lastStatus.current[t.id];
    }
  }, [agents]);

  // Save the open tabs after every change. Nothing is saved before the restore above has run.
  const sessionJson = JSON.stringify(snapshot(rawTabs, activeId, agents, { grid, splits: paneSplits, paneIds: panes }));
  useEffect(() => {
    if (ready) invoke("save_session", { json: sessionJson }).catch(console.error);
  }, [ready, sessionJson]);

  // The search bar belongs to one tab, so it closes when another tab becomes active.
  useEffect(() => setSearchOpen(false), [activeId]);
  // Picking a tab by any route (sidebar, Cmd+J, Cmd+Shift+N, a new tab) shows its terminal, never a board that hides it.
  const stayInOffice = useRef(false);
  useEffect(() => {
    if (stayInOffice.current) stayInOffice.current = false;
    else setView("terminal");
  }, [activeId]);

  // Dropped files become shell-quoted paths typed into the active tab, with no Enter.
  useEffect(() => {
    const unlisten = getCurrentWebview().onDragDropEvent((e) => {
      if (e.payload.type !== "drop" || !activeId || e.payload.paths.length === 0) return;
      terminals.get(activeId)?.paste(e.payload.paths.map((p) => shellQuote(p, !isMac)).join(" ") + " ");
    });
    return () => void unlisten.then((fn) => fn());
  }, [activeId]);

  // Cmd+R (Ctrl+Shift+R) reloads the page. The open tabs are saved on every change and come back; queued prompts do not.
  async function reloadApp() {
    const count = queuedCount.current;
    const go =
      count === 0 ||
      (await confirmDialog(tr("Còn {count} prompt xếp hàng chưa gửi. Tải lại sẽ mất chúng.", { count }), {
        title: tr("Tải lại ikeTerm"),
        kind: "warning",
        okLabel: tr("Tải lại"),
        cancelLabel: tr("Ở lại"),
      }));
    if (go) location.reload();
  }

  // The macOS app menu's own items (Settings…, Reload) arrive as a `menu` event.
  const menuActions = useRef<Record<string, () => void>>({});
  menuActions.current = { settings: () => openSettings(), reload: () => void reloadApp() };
  useEffect(() => {
    const unlisten = listen<string>("menu", (e) => menuActions.current[e.payload]?.());
    return () => void unlisten.then((off) => off());
  }, []);

  // Keys are caught in the capture phase so the terminal never sees them.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      // Zoom uses plain Ctrl on Windows, so it is checked before the Ctrl+Shift rule below.
      const zoomKey = isMac ? e.metaKey : e.ctrlKey;
      const zoom = zoomKey && !e.altKey ? ZOOM_KEYS[e.code] : undefined;
      if (zoom !== undefined) {
        zoomFont(zoom);
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      const modifier = isMac ? e.metaKey : e.ctrlKey && e.shiftKey;
      // The Settings page covers the app, so app shortcuts wait until it closes.
      if (!modifier || settingsOpen) return;
      const digit = /^Digit([1-9])$/.exec(e.code);
      if (e.code === "KeyT" && presets.length > 0) {
        setLaunchOpen(true);
      } else if (e.code === "KeyW" && activeId) {
        closeTab(activeId);
      } else if (e.code === "KeyA" && e.shiftKey) {
        openAsk();
      } else if (e.code === "KeyU" && e.shiftKey) {
        openSettings("usage");
      } else if (e.code === "KeyP" && e.shiftKey && activeId) {
        setSnippetsOpen(true);
      } else if (e.code === "KeyG" && e.shiftKey) {
        setChangesOpen((o) => !o);
      } else if (e.code === "KeyN" && !e.shiftKey) {
        setNewTaskRepo(active?.repo ?? repo ?? recent[0] ?? "");
      } else if (e.code === "KeyN" && e.shiftKey) {
        // Next agent that waits on you, in any repo, wrapping around after the active tab.
        const waiting = tabs.filter((t) => needsYou(agents[t.id]) && t.id !== activeId);
        if (waiting.length === 0) return;
        const from = tabs.findIndex((t) => t.id === activeId);
        selectTab(waiting.find((t) => tabs.indexOf(t) > from) ?? waiting[0]);
      } else if (e.code === "KeyB" && e.shiftKey) {
        // Back to the tab the last fan-out sent to, the first one still open.
        const sent = tabs.find((t) => lastSent.current.includes(t.id));
        if (!sent) return;
        selectTab(sent);
      } else if (e.code === "KeyV" && e.shiftKey) {
        togglePreview();
      } else if (e.code === "KeyJ") {
        setJumpOpen(true);
      } else if (e.code === "KeyR" && !(isMac && e.shiftKey)) {
        void reloadApp();
      } else if (e.code === "Comma") {
        openSettings();
      } else if (e.code === "KeyB" && !e.shiftKey && view !== "office") {
        // in the Office, ⌘B hides the Office's own menu instead
        toggleCollapsed();
      } else if (e.code === "KeyD" && e.shiftKey) {
        setNewPaneOpen(true);
      } else if (e.code === "KeyD" && active) {
        splitPane(shellPreset, active);
      } else if (e.code === "KeyF" && activeId) {
        setSearchOpen(true);
      } else if (digit && shown[Number(digit[1]) - 1]) {
        setActiveId(shown[Number(digit[1]) - 1].id);
      } else {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [presets, tabs, activeId, repo, agents, settingsOpen, view]);

  async function refreshWorktrees(path: string) {
    try {
      const list = await invoke<Worktree[]>("worktree_list", { repo: path });
      setWorktrees((prev) => ({ ...prev, [path]: list }));
    } catch {
      // The repo may have been moved or deleted. Keep the last known list.
    }
  }

  // Each repo's primary worktree follows its upstream (as in Orca): fetched and fast-forwarded every few minutes when it
  // has no edits or commits of its own. Rust leaves anything else as it is.
  const worktreesNow = useRef(worktrees);
  worktreesNow.current = worktrees;
  useEffect(() => {
    const sync = () => {
      if (!primarySyncOn()) return;
      for (const [r, list] of Object.entries(worktreesNow.current)) {
        const p = primaryOf(r, list);
        if (!p || p.prunable) continue;
        invoke<{ branch: string; pulled: number }>("primary_sync", { path: p.path }).then(
          (s) => {
            if (!s?.pulled) return;
            void refreshWorktrees(r);
            toast.info(tr("Primary {repo} đã cập nhật {branch} (+{n} commit).", { repo: basename(r), branch: s.branch, n: s.pulled }));
          },
          () => {}, // no upstream, offline, detached: try again next time
        );
      }
    };
    const first = setTimeout(sync, 20_000);
    const timer = setInterval(sync, 5 * 60_000);
    return () => (clearTimeout(first), clearInterval(timer));
  }, []);

  /** The account new Claude tabs run with right now: the chosen one while multiple accounts are on, else the system one. */
  function claudeAccountNow(): string | null {
    return config?.claudeAccounts && config.claudeAccount ? config.claudeAccount : null;
  }

  function addTab(preset: Preset, target: string | null = repo, cwd: string | null = null, configDir: string | null = null) {
    const tab: Tab = {
      ...(configDir ? { configDir } : {}),
      account: configDir ?? claudeAccountNow(),
      id: crypto.randomUUID(),
      seq: nextSeq.current++,
      title: preset.name,
      command: preset.command,
      repo: target,
      cwd,
      pid: null,
      exited: false,
      run: 0,
    };
    setTabs((prev) => [...prev, tab]);
    setRepo(target);
    setActiveId(tab.id);
    // With the grid on, a new tab is a new pane next to the others instead of replacing one.
    if (gridRef.current) setPanes((p) => [...(p.length ? p : visibleRef.current), tab.id].slice(-MAX_PANES));
    return tab.id;
  }

  /** Splits a pane: a new tab beside `from`, in its worktree, with the grid on. The grid holds MAX_PANES (4×4). */
  function splitPane(preset: Preset | undefined, from: Tab) {
    if (!preset) return;
    if (tabs.filter((t) => t.repo === from.repo).length >= MAX_PANES) {
      setError(tr("Tối đa {max} pane (lưới 4×4). Đóng bớt tab rồi chia tiếp.", { max: MAX_PANES }));
      return;
    }
    setGrid(true);
    addTab(preset, from.repo, from.cwd);
  }

  /** Drag state of a pane being moved by its header. Pointer events, not HTML5 drag and drop: Tauri's file-drop handler eats the latter in the webview. */
  const [drag, setDrag] = useState<{ from: string; over: string | null } | null>(null);
  function startPaneDrag(e: React.PointerEvent, id: string) {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    const [x0, y0] = [e.clientX, e.clientY];
    let moved = false;
    let over: string | null = null;
    const paneAt = (x: number, y: number) => {
      const hit = document.elementsFromPoint(x, y).find((el) => el.closest("[data-pane]"));
      return hit?.closest("[data-pane]")?.getAttribute("data-pane") ?? null;
    };
    const move = (ev: PointerEvent) => {
      // A few pixels of wiggle is a click, not a drag.
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
      moved = true;
      const hit = paneAt(ev.clientX, ev.clientY);
      over = hit === id ? null : hit;
      setDrag({ from: id, over });
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", end);
      setDrag(null);
    };
    const up = () => {
      end();
      // The tab order follows too, so the sidebar and ⌘1–9 match what is on screen.
      if (moved && over) {
        if (grid) swapPanes(id, over);
        swapTabs(id, over);
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", end);
  }

  function swapTabs(a: string, b: string) {
    setTabs((prev) => {
      const next = [...prev];
      const [i, j] = [next.findIndex((t) => t.id === a), next.findIndex((t) => t.id === b)];
      if (i >= 0 && j >= 0) [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  }

  function patchTab(id: string, patch: Partial<Tab>) {
    setTabs((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  }

  /** Office "Giao việc": an agent tab of the chosen kind in that worktree, with the prompt pasted once Claude is up. */
  function assignTask(target: string | null, cwd: string | null, kind: string, prompt: string) {
    const agentsPresets = presets.filter((p) => p.command.length > 0);
    const preset = agentsPresets.find((p) => p.command.join(" ").includes(kind)) ?? agentsPresets[0] ?? presets[0];
    const id = addTab(preset, target, cwd);
    // ponytail: the paste waits for a Claude session file. Office offers Claude only; other agents need their own ready signal.
    if (prompt) pendingPrompts.current[id] = prompt;
    stayInOffice.current = true; // the new desk appears in the office; the user stays there
  }
  /** Esc interrupts the turn that Claude Code is on and keeps the tab and the session. ponytail: background commands it started keep running. Kill the process tree if people need that. */
  function stopAgent(id: string) {
    invoke("pty_write", { id, data: "\x1b" }).catch((e) => setError(String(e)));
  }

  async function closeTab(id: string) {
    const closing = tabs.find((t) => t.id === id);
    if (!closing) return;
    if (agents[id]?.status === "busy") {
      const ok = await confirmDialog(tr('Agent trong tab "{title}" đang chạy. Đóng tab sẽ dừng agent.', { title: closing.title }), {
        title: tr("Đóng tab"),
        kind: "warning",
      });
      if (!ok) return;
    } else if (shells[id]?.command) {
      const ok = await confirmDialog(
        tr('Tab "{title}" đang chạy {command}. Đóng tab sẽ dừng lệnh này.', { title: closing.title, command: shells[id].command! }),
        {
          title: tr("Đóng tab"),
          kind: "warning",
        },
      );
      if (!ok) return;
    }
    removeTabs([id]);
  }

  /** Closes tabs without asking. The active tab passes to a neighbour in its repo. */
  function removeTabs(ids: string[]) {
    const active = tabs.find((t) => t.id === activeId);
    if (active && ids.includes(active.id)) {
      const siblings = tabs.filter((t) => t.repo === active.repo);
      const i = siblings.indexOf(active);
      const next = [...siblings.slice(i + 1), ...siblings.slice(0, i).reverse()].find((t) => !ids.includes(t.id));
      setActiveId(next?.id ?? null);
    }
    setTabs((prev) => prev.filter((t) => !ids.includes(t.id)));
    for (const id of ids) {
      dropQueued(id);
      setTrace(id, null);
    }
    if (ask && ids.includes(ask.tabId)) setAsk(null);
  }

  /** Selects the first tab in a worktree, or opens a Claude tab there when it has none. */
  function openWorktree(target: string, wt: Worktree) {
    const cwd = wt.isMain ? null : wt.path;
    const existing = tabs.find((t) => t.repo === target && t.cwd === cwd);
    if (existing) selectTab(existing);
    else addTab(presets.find((p) => p.command.length > 0) ?? presets[0], target, cwd);
  }

  function applyConfig(config: LoadedConfig) {
    setConfig(config);
    setPresets(config.presets);
    setPostCreate(config.worktreePostCreate);
    setMaxBusy(config.maxBusyAgents);
    setSnippets(config.snippets);
    if (config.error) setError(`config.json: ${config.error}`);
  }

  /**
   * Makes new Claude tabs run with another account. Open Claude tabs are closed, not restarted: the user reopens what
   * they need. Asks first with the count, and says how many are still working. Shell and sign-in tabs stay.
   */
  async function switchAccount(configDir: string | null, name: string) {
    const closing = tabs.filter((t) => !t.configDir && isClaudeCommand(t.command));
    const working = closing.filter((t) => agents[t.id]?.status === "busy" || agents[t.id]?.status === "waiting").length;
    const ok =
      closing.length === 0 ||
      (await confirmDialog(
        tr("Chuyển tài khoản Claude sang {name} sẽ đóng {count} tab Claude. Mở lại tab mới khi cần.", { name, count: closing.length }) +
          (working > 0 ? "\n" + tr("{count} tab đang chạy sẽ bị dừng.", { count: working }) : ""),
        { title: tr("Chuyển tài khoản Claude"), kind: "warning", okLabel: tr("Chuyển và đóng"), cancelLabel: tr("Hủy") },
      ).catch(() => false));
    if (!ok) return;
    try {
      applyConfig(await invoke<LoadedConfig>("save_config", { patch: { claudeAccount: configDir } }));
    } catch (e) {
      setError(String(e));
      return;
    }
    setSettingsOpen(false);
    setView("terminal");
    removeTabs(closing.map((t) => t.id));
    setNotice(tr("Đã chuyển tài khoản Claude sang {name}. Đã đóng {count} tab Claude.", { name, count: closing.length }), "success");
  }

  /** Opens a past Claude session in a new tab of `target`, in folder `cwd`. */
  function resumeSession(target: string, cwd: string, s: PastSession) {
    const claude = presets.find((p) => p.command[0]?.split(/[\\/]/).pop()?.startsWith("claude")) ?? { name: "Claude", command: ["claude"] };
    addTab({ name: claude.name, command: [...freshCommand(claude.command), "--resume", s.sessionId] }, target, cwd);
  }

  /** Swaps two panes of the grid, or puts `id` (from the sidebar) where `over` is. */
  function swapPanes(id: string, over: string) {
    setPanes((p) => {
      const next = [...(p.length ? p : visibleRef.current)];
      const [i, j] = [next.indexOf(id), next.indexOf(over)];
      if (j < 0) return next;
      if (i >= 0) [next[i], next[j]] = [next[j], next[i]];
      else next[j] = id;
      return next;
    });
  }

  /** Drags a tab row from the sidebar: dropped on a pane it takes that pane's place, dropped elsewhere on the grid it becomes a new pane. */
  const [sideDrag, setSideDrag] = useState<{ tab: Tab; x: number; y: number; over: string | null; grid: boolean } | null>(null);
  function dragFromSidebar(tab: Tab, e: React.PointerEvent) {
    if (e.button !== 0) return;
    const [x0, y0] = [e.clientX, e.clientY];
    let moved = false;
    let last: { over: string | null; grid: boolean } = { over: null, grid: false };
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 8) return;
      moved = true;
      const els = document.elementsFromPoint(ev.clientX, ev.clientY);
      const pane =
        els
          .find((el) => el.closest("[data-pane]"))
          ?.closest("[data-pane]")
          ?.getAttribute("data-pane") ?? null;
      last = { over: pane, grid: els.some((el) => el.closest("[data-pane-grid]")) };
      setSideDrag({ tab, x: ev.clientX, y: ev.clientY, ...last });
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", end);
      setSideDrag(null);
    };
    const up = () => {
      end();
      if (!moved || !last.grid) return;
      const current = panes.length ? panes : visibleRef.current;
      setGrid(true);
      setView("terminal");
      if (last.over && last.over !== tab.id) swapPanes(tab.id, last.over);
      else if (!current.includes(tab.id)) {
        if (current.length >= MAX_PANES) return setError(tr("Tối đa {max} pane (lưới 4×4). Đóng bớt tab rồi chia tiếp.", { max: MAX_PANES }));
        setPanes([...current, tab.id]);
      }
      setRepo(tab.repo);
      setActiveId(tab.id);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", end);
  }

  function selectTab(tab: Tab) {
    setRepo(tab.repo);
    setActiveId(tab.id);
    // Also when the tab is already active, so the effect on `activeId` would not fire.
    setView("terminal");
  }

  function selectRepo(path: string | null) {
    setRepo(path);
    setActiveId(tabs.find((t) => t.repo === path)?.id ?? null);
  }

  /** Asks about the selected text, or about `trace` when given. */
  function openAsk(trace?: string, tabId = activeId) {
    if (!tabId) return;
    const selection = trace ?? terminals.get(tabId)?.getSelection().trim() ?? "";
    if (!selection) {
      setError(tr("Chọn text trong terminal trước khi hỏi Claude."));
      return;
    }
    const tab = tabs.find((t) => t.id === tabId);
    const question = trace ? tr("Giải thích lỗi này và cách sửa.") : tr("Giải thích đoạn này.");
    setAsk({ key: crypto.randomUUID(), tabId, selection, question, cwd: tab ? tabDir(tab) : null });
  }

  function setTrace(id: string, trace: string | null) {
    setTraces((prev) => {
      if ((prev[id] ?? null) === trace) return prev;
      const { [id]: _, ...rest } = prev;
      return trace === null ? rest : { ...rest, [id]: trace };
    });
  }

  async function openRepo() {
    try {
      const picked = await open({ directory: true, multiple: false });
      if (typeof picked !== "string") return;
      const root = await invoke<string>("repo_root", { path: picked });
      setRecent(await invoke<string[]>("add_recent_repo", { path: root }));
      selectRepo(root);
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  }

  async function createTask(
    target: string,
    name: string,
    branch: string,
    prompt?: string,
    { base = null, preset, setup: runSetup = true }: { base?: string | null; preset?: Preset; setup?: boolean } = {},
  ): Promise<string> {
    const wt = await invoke<Worktree>("worktree_add", { repo: target, name, branch, base });
    await refreshWorktrees(target);
    // An empty post-create command means the install command guessed from the repo, if any.
    const setup = runSetup ? postCreate.trim() || (await invoke<RepoScripts>("repo_scripts", { path: wt.path }).catch(() => null))?.install : null;
    if (setup) {
      // Run the post-create command in its own tab, then leave a shell open there.
      const command = isMac ? ["/bin/sh", "-c", `${setup}; exec "\${SHELL:-/bin/zsh}" -l`] : ["powershell.exe", "-NoExit", "-Command", setup];
      addTab({ name: "Setup", command }, target, wt.path);
    }
    const id = addTab(preset ?? presets.find((p) => p.command.length > 0) ?? presets[0], target, wt.path);
    if (prompt) pendingPrompts.current[id] = prompt;
    return wt.path;
  }

  // Branches ikeTerm named itself, by worktree path. Once a Claude tab there has a session title, the branch takes it (as Orca does).
  const [autoBranches, setAutoBranches] = useState<Record<string, { repo: string; branch: string }>>(() => {
    try {
      return JSON.parse(localStorage.getItem("iketerm.autoBranches") ?? "{}");
    } catch {
      return {};
    }
  });
  useEffect(() => localStorage.setItem("iketerm.autoBranches", JSON.stringify(autoBranches)), [autoBranches]);
  const renamingBranch = useRef(new Set<string>());
  useEffect(() => {
    for (const [path, { repo: target, branch }] of Object.entries(autoBranches)) {
      const topic = rawTabs.find((t) => t.command.length > 0 && tabDir(t) === path && t.topic)?.topic;
      if (!topic || renamingBranch.current.has(path)) continue;
      const to = branchFromTopic(topic);
      if (!to || !autoRenameOn()) continue;
      renamingBranch.current.add(path);
      const forget = () =>
        setAutoBranches(({ [path]: _, ...rest }) => {
          renamingBranch.current.delete(path);
          return rest;
        });
      // Renamed, pushed or switched since: either way it is done, never tried again.
      invoke<string>("branch_rename", { path, from: branch, to }).then(
        () => void refreshWorktrees(target).then(forget),
        (e) => {
          toast.warning(tr("Không đổi được tên branch {branch}: {error}", { branch, error: String(e) }));
          forget();
        },
      );
    }
  }, [rawTabs, autoBranches]);

  /** "New workspace" closes at once; the worktree is made in the background, with a notice while it runs (as in Orca). */
  function createWorkspace(w: NewWorkspace) {
    setNotice(tr("Đang tạo workspace {name}…", { name: w.name }));
    setView("terminal");
    createTask(w.repo, w.name, w.branch, w.prompt, { base: w.base, preset: w.preset, setup: w.setup }).then(
      (path) => {
        setNotice(null);
        if (w.auto) setAutoBranches((b) => ({ ...b, [path]: { repo: w.repo, branch: w.branch } }));
      },
      (e) => {
        setNotice(null);
        setError(tr("Không tạo được workspace {name}: {error}", { name: w.name, error: String(e) }));
      },
    );
  }

  async function removeWorktree(target: string, wt: Worktree) {
    try {
      // A worktree whose directory is gone has nothing to lose: git only drops its record.
      const state = wt.prunable ? { dirty: true, unpushed: false } : await invoke<WorktreeState>("worktree_check", { path: wt.path });
      // A detached worktree has no branch to keep.
      const kept = wt.branch ? "\n" + tr("Branch {branch} được giữ lại.", { branch: wt.branch }) : "";
      const risks = [state.dirty && tr("có thay đổi chưa commit"), state.unpushed && tr("có commit chưa push")].filter(Boolean);
      const ok = await confirmDialog(
        wt.prunable
          ? tr("Thư mục worktree {path} đã mất. Bỏ bản ghi của nó trong git?", { path: wt.path }) + kept
          : tr("Xóa thư mục worktree {path}?\n{warning}", {
              path: wt.path,
              warning: risks.length
                ? tr("Cảnh báo: {risks}.", { risks: risks.join(tr(" và ")) }) +
                  (state.dirty ? " " + tr("Thay đổi chưa commit được cất vào git stash.") : "") +
                  "\n"
                : "",
            }) + kept.trimStart(),
        { title: tr("Xóa worktree"), kind: "warning", okLabel: tr("Xóa"), cancelLabel: tr("Hủy") },
      );
      if (!ok) return;
      // Kill the tabs' processes first: Windows will not delete a directory that is some process's cwd.
      await Promise.all(tabs.filter((t) => t.cwd === wt.path).map((t) => invoke("pty_kill", { id: t.id })));
      await invoke("worktree_remove", { repo: target, path: wt.path, force: state.dirty });
      const gone = tabs.filter((t) => t.cwd === wt.path).map((t) => t.id);
      setTabs((prev) => prev.filter((t) => t.cwd !== wt.path));
      if (activeId && gone.includes(activeId)) setActiveId(null);
      await refreshWorktrees(target);
      toast.success(tr("Đã xóa worktree {name}.", { name: wt.branch ?? basename(wt.path) }));
    } catch (e) {
      setError(String(e));
    }
  }

  const tabLabel = (t: Tab) => [t.repo ? basename(t.repo) : tr("Không thuộc repo"), branchOf(t, worktrees), t.title].filter(Boolean).join(" › ");
  const claudeTabs = tabs.filter((t) => t.command.length > 0 && !t.exited);

  // ---------- Monitors: fetch on a schedule, send what changed to a Claude tab ----------
  const [monitorOpen, setMonitorOpen] = useState(() => localStorage.getItem("iketerm.monitorOpen") === "1");
  const toggleMonitor = () =>
    setMonitorOpen((o) => {
      localStorage.setItem("iketerm.monitorOpen", o ? "0" : "1");
      return !o;
    });
  const [browserOpen, setBrowserOpen] = useState(() => localStorage.getItem("iketerm.browserOpen") === "1");
  const toggleBrowser = () =>
    setBrowserOpen((o) => {
      localStorage.setItem("iketerm.browserOpen", o ? "0" : "1");
      return !o;
    });
  const [previewOpen, setPreviewOpen] = useState(() => localStorage.getItem("iketerm.previewOpen") === "1");
  const togglePreview = () =>
    setPreviewOpen((o) => {
      localStorage.setItem("iketerm.previewOpen", o ? "0" : "1");
      return !o;
    });
  // a file shown in ikePreview from a terminal opens its panel
  useEffect(() => {
    const show = () =>
      setPreviewOpen((o) => {
        if (!o) localStorage.setItem("iketerm.previewOpen", "1");
        return true;
      });
    window.addEventListener("iketerm:preview", show);
    return () => window.removeEventListener("iketerm:preview", show);
  }, []);
  // a link opened in ikeTerm's browser from a terminal opens the panel too
  useEffect(() => {
    const show = () =>
      setBrowserOpen((o) => {
        if (!o) localStorage.setItem("iketerm.browserOpen", "1");
        return true;
      });
    window.addEventListener("iketerm:browse", show);
    return () => window.removeEventListener("iketerm:browse", show);
  }, []);
  const [monitorEdit, setMonitorEdit] = useState<Monitor | "new" | null>(null);
  const [toolsReady, setToolsReady] = useState({ glab: false, gh: false, jira: false, sentry: false });
  // Checked again each time the dialog opens, so a sign-in done meanwhile counts.
  useEffect(() => {
    for (const t of ["glab", "gh"] as const)
      invoke<{ signedIn: boolean }>("tool_status", { tool: t }).then(
        (s) => setToolsReady((r) => ({ ...r, [t]: s.signedIn })),
        () => {},
      );
    const host = config?.jira?.host;
    if (host)
      invoke<boolean>("secret_exists", { name: jiraSecret(host) }).then(
        (ok) => setToolsReady((r) => ({ ...r, jira: ok })),
        () => {},
      );
    const sentryHost = config?.sentry?.host;
    if (sentryHost)
      invoke<boolean>("secret_exists", { name: sentrySecret(sentryHost) }).then(
        (ok) => setToolsReady((r) => ({ ...r, sentry: ok })),
        () => {},
      );
  }, [monitorEdit, config?.jira?.host, config?.sentry?.host]);
  const skipsPermissions = (t: Tab) => [...t.command, ...(config?.claudeArgs ?? [])].includes("--dangerously-skip-permissions");
  /** The open tab a monitor sends to: its session first, then its name. */
  const monitorTab = (m: Monitor) =>
    claudeTabs.find((t) => t.repo === m.repo && !!m.target?.sessionId && agents[t.id]?.sessionId === m.target.sessionId) ??
    claudeTabs.find((t) => t.repo === m.repo && t.title === m.target?.name);
  /** Submits now when the tab is idle with nothing queued, else adds to its queued prompt. */
  function sendMonitorPrompt(id: string, prompt: string): "sent" | "queued" {
    if (agents[id]?.status === "idle" && !(id in queued)) {
      submitPrompt(id, prompt).catch((e) => setError(String(e)));
      return "sent";
    }
    setQueued((q) => ({ ...q, [id]: q[id] ? `${q[id]}\n\n${prompt}` : prompt }));
    return "queued";
  }
  const monitors = useMonitors(
    { jira: config?.jira ?? null, sentry: config?.sentry ?? null },
    (m, prompt) => {
      if (m.deliver === "inbox") return "held";
      const tab = monitorTab(m);
      // Text from outside should not reach a tab that runs every tool without asking: it waits for the user.
      if (tab) return skipsPermissions(tab) ? "held" : sendMonitorPrompt(tab.id, prompt);
      const claude = presets.find((p) => isClaudeCommand(p.command));
      if (m.whenClosed !== "open" || !claude) return "held";
      const id = addTab(claude, m.repo, null);
      setQueued((q) => ({ ...q, [id]: prompt }));
      return "queued";
    },
    (m, count) => {
      if (!document.hasFocus() && notifyOn("done")) notifyDone(tr("Monitor {name}: {count} sự kiện", { name: m.name, count })).catch(console.error);
    },
  );
  function sendInbox(item: InboxItem, tabId?: string) {
    const m = monitors.monitors.find((x) => x.id === item.monitorId);
    const tab = tabId ? claudeTabs.find((t) => t.id === tabId) : m && monitorTab(m);
    if (!tab) {
      setError(tr("Không thấy tab {name} đang mở. Mở lại tab đó hoặc chọn Tab khác.", { name: m?.target?.name ?? "" }));
      return;
    }
    sendMonitorPrompt(tab.id, item.prompt);
    monitors.takeInbox(item.id);
    monitors.logSent(item, tab.title);
  }
  // Agent → agent: a source tab reaching the chosen state (done, needs you, maybe stuck) fires the monitor.
  const agentState = useRef<Record<string, string>>({});
  useEffect(() => {
    for (const t of claudeTabs) {
      const a = agents[t.id];
      if (!a) continue;
      const state = stuckNote(a, Date.now()) ? "stuck" : a.status;
      const before = agentState.current[t.id];
      agentState.current[t.id] = state;
      if (!before || before === state) continue;
      for (const m of monitors.monitors) {
        if (m.kind !== "agent" || !m.on || m.repo !== t.repo || (m.params.when ?? "idle") !== state) continue;
        if (m.params.source !== a.sessionId && m.params.source !== t.title && m.params.sourceName !== t.title) continue;
        void fireAgentMonitor(m, t, a.sessionId);
      }
    }
  }, [agents]);
  async function fireAgentMonitor(m: Monitor, t: Tab, sessionId: string | null) {
    const state = { idle: tr("đã xong lượt"), waiting: tr("đang cần bạn"), stuck: tr("có thể đang kẹt") }[m.params.when ?? "idle"] ?? "";
    let text = tr("Tab {name} {state}.", { name: t.title, state });
    if (m.params.include !== "none" && sessionId) {
      const digest = await invoke<{ messages: { role: string; text: string }[] } | null>("session_digest", { sessionId }).catch(() => null);
      const last = digest?.messages.filter((x) => x.role === "agent").at(-1)?.text;
      if (last) text += `\n${last.slice(0, 3000)}`;
    }
    monitors.fire(m, [{ text }]);
  }
  const monitorTabsOf = (r: string) =>
    claudeTabs.filter((t) => t.repo === r).map((t) => ({ id: t.id, title: t.title, sessionId: agents[t.id]?.sessionId ?? null }));
  const monitorCounts: Record<string, number> = {};
  for (const m of monitors.monitors) {
    const t = m.on ? monitorTab(m) : undefined;
    if (t) monitorCounts[t.id] = (monitorCounts[t.id] ?? 0) + 1;
  }
  const monitorBadge = monitors.inbox.length + Object.keys(monitors.errors).length;
  const officeMonitors = monitors.monitors.map((m) => ({
    id: m.id,
    name: m.name,
    project: basename(m.repo),
    kind: tr(KIND_META[m.kind].label),
    tool: TOOL_NAME[m.tool],
    params: monitorSummary(m),
    every: everyText(m),
    state: (!m.on ? "paused" : monitors.errors[m.id] ? "error" : "ok") as "ok" | "error" | "paused",
    error: monitors.errors[m.id] ?? null,
    targetId: monitorTab(m)?.id ?? null,
    targetName: m.target?.name ?? "—",
    deliver: m.deliver,
    last: monitors.lastRun[m.id] ? clock(monitors.lastRun[m.id]) : null,
  }));
  const officeMonitorEvents = monitors.events
    .filter((e) => e.status !== "baseline")
    .slice(0, 50)
    .map((e) => {
      const m = monitors.monitors.find((x) => x.id === e.monitorId);
      return { id: e.id, monitorId: e.monitorId, text: e.text, targetId: m ? (monitorTab(m)?.id ?? null) : null, time: clock(e.at) };
    });

  // Grid shows the repo's tabs side by side, up to MAX_PANES (4x4). Otherwise only the active tab.
  const active = shown.find((t) => t.id === activeId);
  /** What ⌘D opens: the preset without a command, else the first one. */
  const shellPreset = presets.find((p) => p.command.length === 0) ?? presets[0];

  // Review comments go to a Claude tab in the same worktree as the Changes panel: the active one if it fits, else the first.
  const changesPath = active ? tabDir(active) : repo;
  const reviewTarget = claudeTabs.find((t) => t.id === activeId && tabDir(t) === changesPath) ?? claudeTabs.find((t) => tabDir(t) === changesPath);
  function sendReview(text: string) {
    if (!reviewTarget) return;
    invoke("pty_write", { id: reviewTarget.id, data: bracketedPaste(text) }).catch((e) => setError(String(e)));
    selectTab(reviewTarget);
    terminals.get(reviewTarget.id)?.focus();
  }

  // Branch of the active tab's worktree, for the top bar.
  const activeWorktree = active && repo ? worktrees[repo]?.find((w) => w.path === (tabDir(active) ?? "")) : undefined;
  const branch = (activeWorktree ?? (repo ? worktrees[repo]?.find((w) => w.isMain) : undefined))?.branch ?? null;
  // Size of the pane area, so the grid can drop columns before panes get too small.
  const mainRef = useRef<HTMLElement>(null);
  // Only how many columns and rows fit is kept, so dragging the window or a panel re-renders the app only when that changes.
  const [fit, setFit] = useState({ cols: 0, rows: 0 });
  useEffect(() => {
    const el = mainRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const cols = Math.max(1, Math.floor((e.contentRect.width - 14) / (PANE_MIN_W + 14)));
      const rows = Math.max(1, Math.floor((e.contentRect.height - 14) / (PANE_MIN_H + 14)));
      setFit((f) => (f.cols === cols && f.rows === rows ? f : { cols, rows }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const byId = new Map(tabs.map((t) => [t.id, t]));
  const chosen = panes.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
  const visible = grid ? (chosen.length ? chosen.slice(0, MAX_PANES) : shown.slice(0, MAX_PANES)) : active ? [active] : [];
  // A tab picked outside the grid takes the place of the pane that had focus, so the active tab is never hidden.
  if (grid && active && !visible.includes(active)) {
    const slot = visible.findIndex((t) => t.id === lastPane.current);
    visible[slot >= 0 ? slot : Math.min(visible.length, MAX_PANES - 1)] = active;
  }
  if (grid && active) lastPane.current = active.id;
  const n = visible.length;
  // 1 column for 1 pane, 2 up to 4 panes, then the nearest square, at most 4. Three panes use
  // the Deck layout: one tall pane on the left, two stacked on the right.
  const fullCols = n <= 1 ? 1 : n <= 4 ? 2 : Math.min(4, Math.ceil(Math.sqrt(n)));
  // A small window takes fewer columns, so no pane is narrower than PANE_MIN_W. Rows that do not fit scroll.
  const cols = Math.min(fullCols, fit.cols || fullCols);
  const fitted = cols < fullCols;
  const rows = n === 3 && !fitted ? 2 : Math.max(1, Math.ceil(n / cols));
  const scrolls = fit.rows > 0 && rows > fit.rows;
  const reflowed = fitted || scrolls;
  // Keep that swap: the grid's panes follow what is on screen.
  const visibleIds = visible.map((t) => t.id).join();
  useEffect(() => {
    if (grid && chosen.length && visibleIds !== chosen.map((t) => t.id).join()) setPanes(visibleIds.split(","));
  }, [grid, visibleIds]);
  visibleRef.current = visible.map((t) => t.id);
  gridRef.current = grid;
  const { splits, set: setSplits, template } = usePaneSplits(cols, rows, paneSplits, setPaneSplits);
  // Model, effort and context of the agent sessions on screen, for the pane headers and the status bar.
  const sessionInfo = useSessionInfo(visible.flatMap((t) => (agents[t.id]?.sessionId ? [agents[t.id].sessionId!] : [])));
  const infoOf = (t: Tab) => (agents[t.id]?.sessionId ? sessionInfo[agents[t.id].sessionId!] : undefined);
  // Split handles belong to the full grid; a reflowed grid has equal tracks and no handles.
  const gridStyle = reflowed
    ? { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(${PANE_MIN_H}px, 1fr))` }
    : { gridTemplateColumns: template(splits.cols), gridTemplateRows: template(splits.rows) };

  return (
    <>
      <div className="flex h-full flex-col bg-background text-foreground" inert={settingsOpen}>
        <div className="flex min-h-0 flex-1 [&:has(>[data-changes-full])>[data-workspace]]:hidden">
          {/* The Office has its own room list, so the sidebar would only repeat it. */}
          {view !== "office" && (
            <Sidebar
              repos={recent}
              repo={repo}
              tabs={tabs}
              subagents={runningSubagents}
              activeId={activeId}
              onSelectRepo={selectRepo}
              onSelectTab={selectTab}
              onCloseTab={(id) => void closeTab(id)}
              worktrees={worktrees}
              agents={agents}
              queued={queued}
              monitorCounts={monitorCounts}
              onCancelQueued={dropQueued}
              onStopTab={stopAgent}
              worktreeStatus={worktreeStatus}
              worktreeDisk={worktreeDisk}
              onListSessions={(cwd) =>
                invoke<PastSession[]>("past_sessions_in", { cwd, open: Object.values(agents).flatMap((a) => (a.sessionId ? [a.sessionId] : [])) })
              }
              onResumeSession={resumeSession}
              busyCount={busyCount}
              onOpenRepo={openRepo}
              onLaunch={() => setLaunchOpen(true)}
              onNewTask={setNewTaskRepo}
              onRemoveWorktree={removeWorktree}
              onPinRepo={(path) =>
                void invoke<string[]>("add_recent_repo", { path })
                  .then(setRecent)
                  .catch((e) => setError(String(e)))
              }
              onRemoveRepo={(path) =>
                void invoke<string[]>("remove_recent_repo", { path })
                  .then((next) => {
                    setRecent(next);
                    if (repo === path) selectRepo(next[0] ?? null);
                  })
                  .catch((e) => setError(String(e)))
              }
              onOpenWorktree={openWorktree}
              onJump={() => setJumpOpen(true)}
              onRenameTab={setRenaming}
              onDragTab={dragFromSidebar}
              collapsed={collapsed}
              onToggleCollapsed={toggleCollapsed}
            />
          )}
          <div data-workspace className="flex min-w-0 flex-1 flex-col">
            <TopBar
              collapsed={collapsed && view !== "office"}
              windowInset={isMac && view === "office"}
              onExpand={toggleCollapsed}
              view={view}
              onView={(v) => {
                // A terminal keeps keyboard focus under the board otherwise, and typing would reach it.
                if (v === "agents") (document.activeElement as HTMLElement | null)?.blur();
                setView(v);
              }}
              repo={repo}
              branch={branch}
              tabTitle={active?.title ?? null}
              grid={grid}
              onToggleGrid={() => setGrid((g) => !g)}
              onUsage={() => openSettings("usage")}
              accounts={accounts}
              inUse={config?.claudeAccounts && config.claudeAccount ? config.claudeAccount : null}
              onManageAccounts={() => openSettings("accounts")}
              onSettings={() => openSettings()}
              changes={changesOpen}
              onToggleChanges={() => setChangesOpen((o) => !o)}
              monitor={monitorOpen}
              tasks={tasksOpen}
              sessions={repo ? sessionsOpen : null}
              onToggleSessions={() => setSessionsOpen((o) => !o)}
              tasksCount={tasksCount}
              onToggleTasks={() => setTasksOpen((o) => !o)}
              onToggleMonitor={toggleMonitor}
              browser={browserOpen}
              onToggleBrowser={toggleBrowser}
              preview={previewOpen}
              onTogglePreview={togglePreview}
              monitorBadge={monitorBadge}
              onFanOut={() => setFanOpen(true)}
              needCount={needCount}
              busyCount={busyCount}
            />
            <UpdateBanner busyCount={busyCount} />
            {untested && (
              <Alert className="rounded-none">
                <AlertDescription>
                  {tr("Claude Code {version} chưa được kiểm với ikeTerm. Trạng thái agent và hàng đợi prompt có thể sai.", { version: untested })}
                </AlertDescription>
              </Alert>
            )}
            {searchOpen && activeId && <SearchBar key={activeId} tabId={activeId} onClose={() => setSearchOpen(false)} />}
            <main ref={mainRef} className="relative min-h-0 flex-1">
              {n > 1 && !reflowed && <PaneDividers splits={splits} onChange={setSplits} rowsRightOnly={n === 3} />}
              {/* `isolate` keeps xterm's z-indexed layers (the WebGL link canvas) under the Agents board, which would otherwise eat its clicks. */}
              <div
                data-pane-grid
                className={cn(
                  "absolute inset-0 isolate grid gap-3.5 p-3.5",
                  scrolls && "overflow-y-auto",
                  sideDrag?.grid && !sideDrag.over && "outline-2 -outline-offset-8 outline-primary outline-dashed",
                )}
                style={gridStyle}
              >
                {tabs.map((t) => {
                  const shownIndex = visible.findIndex((v) => v.id === t.id);
                  const isShown = shownIndex >= 0;
                  return (
                    <ContextMenu key={t.id}>
                      <ContextMenuTrigger asChild>
                        <section
                          data-pane={t.id}
                          style={isShown ? { order: shownIndex } : undefined}
                          onMouseDown={() => setActiveId(t.id)}
                          className={cn(
                            "min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border bg-terminal",
                            drag && "select-none",
                            drag?.from === t.id && "opacity-60",
                            (drag?.over === t.id || sideDrag?.over === t.id) && "ring-2 ring-primary",
                            isShown ? "flex" : "hidden",
                            isShown && visible.length === 3 && !fitted && shownIndex === 0 && "row-span-2",
                            t.id === activeId && visible.length > 1 && "border-ring shadow-[inset_0_2px_0_var(--primary)]",
                            needsYou(agents[t.id]) && t.id !== activeId && "border-amber-500 shadow-[0_0_0_1px_var(--color-amber-500)]",
                          )}
                        >
                          <div
                            data-pane-header
                            onDoubleClick={(e) => !(e.target as HTMLElement).closest("button") && setRenaming(t)}
                            onPointerDown={visible.length > 1 ? (e) => startPaneDrag(e, t.id) : undefined}
                            title={visible.length > 1 ? tr("Kéo thả lên pane khác để đổi chỗ") : undefined}
                            className={cn(
                              // A size container: as the pane narrows, model, usage and monitor info leave first, so the title, status and buttons keep fitting inside the padding.
                              "@container flex h-[42px] shrink-0 items-center gap-2.5 overflow-hidden border-b bg-sidebar px-3.5 text-xs text-muted-foreground",
                              visible.length > 1 && "cursor-grab",
                              drag && "cursor-grabbing",
                              t.id === activeId && "text-foreground",
                            )}
                          >
                            <TabIcon tab={t} className="size-3.5 shrink-0" />
                            <span className="min-w-16 flex-1 truncate">{t.title}</span>
                            {grid && visible.length > 1 && t.repo && (
                              <PaneWorktree tab={t} list={worktrees[t.repo] ?? []} showRepo={visible.some((v) => v.repo !== t.repo)} />
                            )}
                            {infoOf(t)?.model && (
                              <span className="shrink-0 truncate @max-[640px]:hidden" title={tr("Model và effort của phiên Claude")}>
                                {[modelName(infoOf(t)!.model!), infoOf(t)!.effort].filter(Boolean).join(" · ")}
                              </span>
                            )}
                            {usage[t.id] && (
                              <span title={tr("CPU và bộ nhớ của tab, gồm mọi tiến trình con")} className="shrink-0 tabular-nums @max-[520px]:hidden">
                                {usageText(usage[t.id])}
                              </span>
                            )}
                            {t.muted && <BellOff role="img" aria-label={tr("Đã tắt thông báo")} className="size-3.5 shrink-0" />}
                            {runningTasks(t.id) > 0 && (
                              <button
                                type="button"
                                className="flex shrink-0 items-center gap-1 rounded-[5px] bg-state-busy/15 px-1.5 py-0.5 text-[11px] text-state-busy hover:bg-state-busy/25"
                                aria-label={tr("{count} tác vụ nền", { count: runningTasks(t.id) })}
                                title={tr("Lệnh nền và subagent đang chạy. Bấm để xem và dừng.")}
                                onClick={() => setTasksOpen(true)}
                              >
                                <Cpu className="size-3" />
                                <span className="@max-[560px]:hidden">{tr("{count} tác vụ nền", { count: runningTasks(t.id) })}</span>
                                <span className="@min-[560px]:hidden">{runningTasks(t.id)}</span>
                              </button>
                            )}
                            {monitorCounts[t.id] > 0 && (
                              <span className="flex shrink-0 items-center gap-1 rounded-[5px] bg-primary/15 px-1.5 py-0.5 text-[11px] text-primary @max-[560px]:hidden">
                                <Activity className="size-3" />
                                {tr("nhận từ {count} monitor", { count: monitorCounts[t.id] })}
                              </span>
                            )}
                            {t.exited ? (
                              <span className="shrink-0 rounded-full bg-state-error/15 px-2 py-0.5 text-state-error">{tr("Đã thoát")}</span>
                            ) : (
                              agents[t.id] && (
                                <>
                                  <AgentDot agent={agents[t.id]} />
                                  <StatusPill agent={agents[t.id]} className="@max-[460px]:hidden" />
                                </>
                              )
                            )}
                            {t.id in queued && (
                              <span
                                title={agents[t.id] ? queueNote(agents[t.id].status) : undefined}
                                className="shrink-0 rounded-full bg-state-shell/15 px-2 py-0.5 text-state-shell @max-[500px]:hidden"
                              >
                                {tr("1 prompt chờ")}
                              </span>
                            )}
                            {!t.exited && agents[t.id] && (agents[t.id].status === "busy" || agents[t.id].status === "shell" || needsYou(agents[t.id])) && (
                              <Button
                                variant="ghost"
                                size="icon-xs"
                                aria-label={tr("Dừng {title} trong pane", { title: t.title })}
                                title={tr("Dừng việc đang làm (gửi Esc), giữ tab và phiên")}
                                onClick={() => stopAgent(t.id)}
                              >
                                <Square />
                              </Button>
                            )}
                            {traces[t.id] && (
                              <Button variant="ghost" size="xs" onClick={() => openAsk(traces[t.id], t.id)}>
                                <Sparkles data-icon="inline-start" />
                                {tr("Hỏi Claude về lỗi")}
                              </Button>
                            )}
                            {t.exited && (
                              <Button
                                variant="ghost"
                                size="xs"
                                onClick={() => patchTab(t.id, { exited: false, pid: null, command: freshCommand(t.command), run: t.run + 1 })}
                              >
                                <RotateCw data-icon="inline-start" />
                                {tr("Mở lại")}
                              </Button>
                            )}
                            <Button variant="ghost" size="icon-xs" aria-label={tr("Đóng {title}", { title: t.title })} onClick={() => void closeTab(t.id)}>
                              <X />
                            </Button>
                          </div>
                          <div className="min-h-0 flex-1">
                            <TerminalView
                              key={t.run}
                              id={t.id}
                              command={t.command}
                              cwd={tabDir(t)}
                              liveCwd={shells[t.id]?.cwd ?? null}
                              primary={t.repo ? (loadPrimary()[t.repo] ?? null) : null}
                              configDir={t.configDir ?? null}
                              active={t.id === activeId}
                              onSpawn={(pid) => patchTab(t.id, { pid })}
                              onExit={() => patchTab(t.id, { exited: true })}
                              onTrace={(trace) => setTrace(t.id, trace)}
                              onTopic={(topic) => patchTab(t.id, { topic })}
                            />
                          </div>
                          {infoOf(t)?.contextUsed != null && <ContextBar used={infoOf(t)!.contextUsed!} />}
                        </section>
                      </ContextMenuTrigger>
                      <ContextMenuContent>
                        {presets.map((p) => (
                          <ContextMenuItem key={p.name} onSelect={() => splitPane(p, t)}>
                            {tr("Chia pane với {name}", { name: p.name })}
                            {p === shellPreset && <ContextMenuShortcut>{isMac ? "⌘D" : "Ctrl⇧D"}</ContextMenuShortcut>}
                          </ContextMenuItem>
                        ))}
                        <ContextMenuSeparator />
                        <ContextMenuItem onSelect={() => setRenaming(t)}>{tr("Đổi tên tab")}</ContextMenuItem>
                        <ContextMenuItem onSelect={() => patchTab(t.id, { muted: !t.muted })}>
                          {t.muted ? tr("Bật lại thông báo tab này") : tr("Tắt thông báo tab này")}
                        </ContextMenuItem>
                        <ContextMenuItem onSelect={() => setGrid((g) => !g)}>{grid ? tr("Chỉ một pane") : tr("Xem lưới")}</ContextMenuItem>
                        {grid && visible.length > 1 && isShown && (
                          <ContextMenuItem onSelect={() => setPanes(visible.filter((v) => v.id !== t.id).map((v) => v.id))}>
                            {tr("Bỏ khỏi lưới, giữ tab")}
                          </ContextMenuItem>
                        )}
                        <ContextMenuItem onSelect={() => void closeTab(t.id)}>
                          {tr("Đóng pane")}
                          <ContextMenuShortcut>{isMac ? "⌘W" : "Ctrl⇧W"}</ContextMenuShortcut>
                        </ContextMenuItem>
                      </ContextMenuContent>
                    </ContextMenu>
                  );
                })}
              </div>
              {officeSeen.current && (
                <Suspense fallback={null}>
                  <OfficeView
                    visible={view === "office"}
                    tabs={agentTabs}
                    agents={agents}
                    activity={activity}
                    worktrees={worktrees}
                    repos={recent}
                    usage={usage}
                    queued={queued}
                    onOpen={selectTab}
                    onAssign={assignTask}
                    onError={setError}
                    monitors={officeMonitors}
                    onStopTask={(tab, taskId) => void stopTask(tab, taskId)}
                    onSend={sendMonitorPrompt}
                    onChanges={(tab) => {
                      selectTab(tab);
                      setChangesOpen(true);
                    }}
                    monitorEvents={officeMonitorEvents}
                    onMonitor={(id, action) => {
                      if (action === "run") monitors.runNow(id);
                      else if (action === "toggle") monitors.toggle(id);
                      else setMonitorEdit(monitors.monitors.find((m) => m.id === id) ?? null);
                    }}
                  />
                </Suspense>
              )}
              {view === "agents" && (
                <AgentsBoard
                  tabs={shown.filter((t) => t.command.length > 0)}
                  agents={agents}
                  worktrees={worktrees}
                  queued={queued}
                  onOpen={selectTab}
                  onStop={stopAgent}
                  tasksOf={runningTasks}
                  onTasks={() => setTasksOpen(true)}
                />
              )}
              {view === "terminal" && visible.length === 0 && !ready && (
                <div role="status" aria-label={tr("Đang tải")} className="absolute inset-0 flex flex-col gap-3 p-6">
                  <div className="h-3 w-2/5 animate-pulse rounded bg-muted motion-reduce:animate-none" />
                  <div className="h-3 w-1/4 animate-pulse rounded bg-muted motion-reduce:animate-none" />
                </div>
              )}
              {view === "terminal" && visible.length === 0 && ready && (
                <Empty className="absolute inset-0">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <TerminalSquare />
                    </EmptyMedia>
                    <EmptyTitle>{repo ? basename(repo) : "ikeTerm"}</EmptyTitle>
                    <EmptyDescription>
                      {repo ? tr("Repo này chưa có tab nào. Mở một tab để bắt đầu.") : tr("Chọn repo ở thanh bên, hoặc mở một tab Shell.")}
                    </EmptyDescription>
                  </EmptyHeader>
                  <EmptyContent>
                    <div className="flex flex-wrap justify-center gap-2">
                      {presets.map((p) => (
                        <Button key={p.name} variant="outline" size="sm" onClick={() => addTab(p)}>
                          <Plus data-icon="inline-start" />
                          {p.name}
                        </Button>
                      ))}
                      <Button variant="ghost" size="sm" onClick={() => void openRepo()}>
                        <FolderOpen data-icon="inline-start" />
                        {tr("Mở thư mục…")}
                      </Button>
                    </div>
                    <p className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <span>
                        <Kbd>{mod}T</Kbd> {tr("mở nhanh")}
                      </span>
                      <span>
                        <Kbd>{mod}W</Kbd> {tr("đóng tab")}
                      </span>
                      <span>
                        <Kbd>{mod}1–9</Kbd> {tr("chuyển tab")}
                      </span>
                    </p>
                  </EmptyContent>
                </Empty>
              )}
            </main>
            {ask && <AskPanel key={ask.key} tabId={ask.tabId} selection={ask.selection} question={ask.question} cwd={ask.cwd} onClose={() => setAsk(null)} />}
          </div>
          {changesOpen && (
            <ChangesPanel
              path={changesPath}
              repo={active ? active.repo : repo}
              worktrees={worktrees[(active ? active.repo : repo) ?? ""] ?? []}
              target={reviewTarget ? { label: reviewTarget.title } : null}
              onSend={sendReview}
              onClose={() => setChangesOpen(false)}
            />
          )}
          {sessionsOpen && repo && view !== "office" && (
            <SessionsPanel
              repo={repo}
              worktrees={worktrees[repo] ?? []}
              tabs={tabs.filter((t) => t.repo === repo)}
              agents={agents}
              onOpen={selectTab}
              onCloseTab={(id) => void closeTab(id)}
              onResume={(cwd, s) => resumeSession(repo, cwd, s)}
              onClose={() => setSessionsOpen(false)}
            />
          )}
          {tasksOpen && view !== "office" && (
            <TasksPanel
              tabs={agentTabs}
              agents={agents}
              activity={activity}
              usage={usage}
              background={background}
              onOpen={selectTab}
              onStopTurn={stopAgent}
              onStopTask={stopTask}
              onStopBackground={stopBackground}
              onClose={() => setTasksOpen(false)}
            />
          )}
          {monitorOpen && view !== "office" && (
            <MonitorPanel
              monitors={monitors}
              onNew={() => setMonitorEdit("new")}
              onEdit={setMonitorEdit}
              onSend={sendInbox}
              tabsOf={monitorTabsOf}
              onClose={toggleMonitor}
            />
          )}
          {previewOpen && view !== "office" && !settingsOpen && <PreviewPanel onClose={togglePreview} />}
          {browserOpen && view !== "office" && !settingsOpen && <BrowserPanel pids={shown.flatMap((t) => (t.pid ? [t.pid] : []))} onClose={toggleBrowser} />}
        </div>
        <JumpDialog
          key={`jump-${jumpOpen}`}
          open={jumpOpen}
          onOpenChange={setJumpOpen}
          tabs={tabs.map((t) => ({ id: t.id, label: tabLabel(t), agent: t.command.length > 0 }))}
          onTab={(id) => {
            const t = tabs.find((x) => x.id === id);
            if (t) selectTab(t);
          }}
          onSearch={async (query) => {
            const byTab = tabs.flatMap((t) => (agents[t.id]?.sessionId ? [[agents[t.id].sessionId as string, t.id]] : []));
            const hits = await invoke<{ sessionId: string; snippet: string }[]>("session_search", { sessionIds: byTab.map(([sid]) => sid), query });
            return hits.flatMap((h) => byTab.filter(([sid]) => sid === h.sessionId).map(([, tabId]) => ({ tabId, snippet: h.snippet })));
          }}
          worktrees={Object.entries(worktrees).flatMap(([r, list]) =>
            list.map((w) => ({ key: `${r}|${w.path}`, label: `${basename(r)} › ${w.branch ?? w.path}`, open: () => openWorktree(r, w) })),
          )}
        />
        <SnippetDialog
          open={snippetsOpen}
          onOpenChange={setSnippetsOpen}
          snippets={snippets}
          onPick={(s) => {
            if (!activeId) return;
            invoke("pty_write", { id: activeId, data: bracketedPaste(s.text) }).catch((e) => setError(String(e)));
            terminals.get(activeId)?.focus();
          }}
        />
        <FanOutDialog
          key={`fan-${fanOpen}`}
          open={fanOpen}
          onOpenChange={setFanOpen}
          targets={claudeTabs.map((t) => ({ id: t.id, label: tabLabel(t), status: agents[t.id]?.status ?? null }))}
          onQueue={(id, prompt) => setQueued((q) => ({ ...q, [id]: prompt }))}
          onSent={(ids) => (lastSent.current = ids)}
        />
        {monitorEdit && (
          <MonitorDialog
            repos={recent}
            edit={monitorEdit === "new" ? null : monitorEdit}
            cfg={{ jira: config?.jira ?? null, sentry: config?.sentry ?? null }}
            ready={{
              jira: toolsReady.jira && !!config?.jira,
              gitlab: toolsReady.glab,
              github: toolsReady.gh,
              sentry: toolsReady.sentry && !!config?.sentry,
              cron: true,
              shell: true,
              agent: true,
            }}
            tabsOf={monitorTabsOf}
            skipsPermissions={(id) => {
              const t = tabs.find((x) => x.id === id);
              return t ? skipsPermissions(t) : false;
            }}
            onSave={monitors.save}
            onSettings={() => {
              setMonitorEdit(null);
              openSettings("integrations");
            }}
            onClose={() => setMonitorEdit(null)}
          />
        )}
        {newPaneOpen && (
          <NewPaneDialog
            open
            repos={recent}
            worktrees={worktrees}
            presets={presets}
            initial={{ repo: active?.repo ?? repo, worktree: active ? (tabDir(active) ?? active.repo) : repo }}
            onOpen={(preset, target, cwd, prompt) => {
              setGrid(true);
              gridRef.current = true;
              setView("terminal");
              const id = addTab(preset, target, cwd);
              if (prompt) pendingPrompts.current[id] = prompt;
            }}
            onNewWorktree={setNewTaskRepo}
            onClose={() => setNewPaneOpen(false)}
          />
        )}
        {sideDrag && (
          <div
            aria-hidden
            className="pointer-events-none fixed z-50 rounded-lg border bg-popover px-2.5 py-1.5 text-xs shadow-lg"
            style={{ left: sideDrag.x + 12, top: sideDrag.y + 8 }}
          >
            {sideDrag.tab.title}
            <span className="ml-2 text-muted-foreground">
              {!sideDrag.grid ? tr("thả vào lưới pane") : sideDrag.over ? tr("thay pane này") : tr("thêm pane mới")}
            </span>
          </div>
        )}
        <RenameDialog tab={renaming} onClose={() => setRenaming(null)} onRename={(id, name) => patchTab(id, { name: name || null })} />
        <NewTaskDialog
          repo={newTaskRepo}
          repos={recent}
          worktrees={worktrees}
          presets={presets}
          onClose={() => setNewTaskRepo(null)}
          onCreate={createWorkspace}
          onOpenRepo={() => {
            setNewTaskRepo(null);
            void openRepo();
          }}
        />
        <QuickLaunch open={launchOpen} onOpenChange={setLaunchOpen} presets={presets} repos={recent} onLaunch={addTab} />
        <footer className="flex h-7 shrink-0 items-center justify-between gap-4 border-t bg-sidebar px-4 text-xs text-muted-foreground">
          <span className="flex min-w-0 items-center gap-1.5" title={repo ?? undefined}>
            <FolderOpen className="size-3.5 shrink-0" />
            <span className="truncate">{repo ?? tr("Không thuộc repo")}</span>
          </span>
          <span className="flex shrink-0 items-center gap-3 tabular-nums">
            {branch && (
              <span className="flex items-center gap-1" title={tr("Branch của worktree đang chọn")}>
                <GitBranch className="size-3.5" />
                {branch}
              </span>
            )}
            {system && (
              <span
                className={cn("flex items-center gap-1", memLevel === "warn" && "text-amber-500", memLevel === "danger" && "text-state-error")}
                title={tr(
                  "RAM của mọi tab (agent, subagent, lệnh nền, dev server) và phần RAM còn trống của máy. Cảnh báo khi các tab dùng quá nửa RAM hoặc máy còn dưới 20%.",
                )}
              >
                {memLevel !== "ok" && <TriangleAlert className="size-3.5" />}
                {tr("RAM máy {used}/{total} ({free}% trống) · tab {tabs}", {
                  used: gb((system.totalBytes * (100 - system.freePercent)) / 100),
                  total: gb(system.totalBytes),
                  free: system.freePercent,
                  tabs: gb(tabsBytes),
                })}
              </span>
            )}
            {busyCount > maxBusy && (
              <span
                className="flex items-center gap-1 text-amber-500"
                title={tr("Nhiều agent chạy cùng lúc dùng quota nhanh hơn. Ngưỡng maxBusyAgents trong config.json.")}
              >
                <TriangleAlert className="size-3.5" />
                {tr("{count} agent đang chạy (ngưỡng {max})", { count: busyCount, max: maxBusy })}
              </span>
            )}
            {shown.length} tab
          </span>
        </footer>
      </div>
      {/* Outside the inert app shell, so the page stays usable. Mounted only while open, so the form starts from the saved config each time. */}
      {config && settingsOpen && (
        <SettingsPage
          config={config}
          repo={repo}
          onSaved={applyConfig}
          onClose={() => setSettingsOpen(false)}
          onSwitchAccount={(configDir, name) => void switchAccount(configDir, name)}
          initialSection={settingsSection}
          onSignIn={(configDir) => {
            // A new account signs in in its own tab, like Orca's Add account.
            setSettingsOpen(false);
            setView("terminal");
            addTab({ name: tr("Đăng nhập Claude"), command: ["claude", "auth", "login", "--claudeai"] }, null, null, configDir);
          }}
        />
      )}
      <ConfirmHost />
      <Toaster />
    </>
  );
}

/** A Claude pane's footer: the context window used, as tokens and a percent with a meter. */
function ContextBar({ used }: { used: number }) {
  const c = contextWindow(used);
  return (
    <div
      data-context-bar
      className="flex h-7 shrink-0 items-center gap-2.5 border-t bg-sidebar px-3.5 text-xs text-muted-foreground tabular-nums"
      title={tr("Context window của phiên. Cỡ cửa sổ là ước lượng: 1M khi phiên đã quá 200k.")}
    >
      <span>
        Context {tokensText(c.used)}/{tokensText(c.limit)} tokens · {c.percent}%
      </span>
      <span className="h-1 w-24 overflow-hidden rounded-full bg-muted" aria-hidden>
        <span
          className={cn("block h-full rounded-full", c.percent >= 80 ? "bg-state-waiting" : "bg-primary")}
          style={{ width: `${Math.min(100, c.percent)}%` }}
        />
      </span>
    </div>
  );
}

/** A pane's worktree in the grid: its colour and branch, with the repo when the grid mixes repos. */
function PaneWorktree({ tab, list, showRepo }: { tab: Tab; list: Worktree[]; showRepo: boolean }) {
  const dir = tabDir(tab) ?? tab.repo;
  const wt = list.find((w) => w.path === dir) ?? list.find((w) => w.isMain);
  if (!wt) return null;
  const color = worktreeColor(wt.path, wt === primaryOf(tab.repo, list));
  return (
    <span
      className="flex max-w-48 min-w-0 shrink items-center gap-1 rounded-[5px] px-1.5 py-0.5 text-[11px] @max-[360px]:hidden"
      style={{ color, background: `color-mix(in srgb, ${color} 15%, transparent)` }}
      title={wt.path}
    >
      <GitBranch className="size-3 shrink-0" />
      <span className="truncate">
        {showRepo && tab.repo ? `${basename(tab.repo)} · ` : ""}
        {wt.branch ?? basename(wt.path)}
      </span>
    </span>
  );
}
