import { useEffect, useMemo, useRef, useState } from "react";
import { Floating } from "@/components/ui/floating";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import { ConfirmHost, confirmDialog } from "@/components/ConfirmHost";
import { BrowserPanel } from "@/components/BrowserPanel";
import { PhoneSimPanel } from "@/components/PhoneSimPanel";
import { QuickActionsPanel, type QuickRun } from "@/components/QuickActionsPanel";
import { IS_DEV_APP } from "@/lib/dev";
import { actionsFor, fill, modeOf } from "@/lib/quickActions";
import { PreviewPanel } from "@/components/preview/PreviewPanel";
import { ChangesPanel } from "@/components/changes/ChangesPanel";
import { MonitorPanel } from "@/components/MonitorPanel";
import { MonitorDialog } from "@/components/monitor-dialog/MonitorDialog";
import { WebhookDialog } from "@/components/WebhookDialog";
import { TasksPanel } from "@/components/TasksPanel";
import { SessionsDialog } from "@/components/SessionsDialog";
import { NewPaneDialog } from "@/components/NewPaneDialog";
import { setPlatform, setTranslator } from "@/lib/monitor";
import { FanOutDialog } from "@/components/FanOutDialog";
import { JumpDialog } from "@/components/JumpDialog";
import { AskPanel } from "@/components/AskPanel";
import { NewTaskDialog, type NewWorkspace } from "@/components/NewTaskDialog";
import { RunWorkflowDialog, type RunTarget, type WorkflowRun } from "@/components/RunWorkflowDialog";
import { SnippetDialog } from "@/components/SnippetDialog";
import { SearchBar } from "@/components/SearchBar";
import { QuickLaunch } from "@/components/QuickLaunch";
import { Sidebar } from "@/components/sidebar/Sidebar";
import { basename, branchOf, tabDir, removal } from "@/lib/worktrees";
import { TopBar, type View } from "@/components/TopBar";
import { SettingsPage } from "@/components/settings/SettingsPage";
import type { Section } from "@/components/settings/sections";
import { QuitDialog } from "@/components/QuitDialog";
import { RenameDialog } from "@/components/RenameDialog";
import { HostLostBanner } from "@/components/HostLostBanner";
import { AgentsBoard } from "@/components/AgentsBoard";
import { HomeView } from "@/components/HomeView";
import type { AgentsTarget } from "@/lib/home";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Toaster } from "@/components/Toaster";
import { RecordsNotice } from "@/components/RecordsNotice";
import { toast } from "@/lib/toast";
import { tr, useLang } from "@/lib/i18n";
import { freshCommand, isClaudeCommand, resumeCommand } from "@/lib/session";
import { bracketedPaste, submitPrompt } from "@/lib/paste";
import { autoName } from "@/lib/workspaceName";
import { useGateRules } from "@/lib/useGateRules";
import { useFramework } from "@/lib/useFramework";
import { useJobs } from "@/lib/useJobs";
import { useJobTrace } from "@/lib/useJobTrace";
import { addIncident, numberOf, observe, ticketRef, validBranch } from "@/lib/trace";
import { closeViaFor } from "@/lib/framework";
import { CloseTicketDialog } from "@/components/CloseTicketDialog";
import { TasksView } from "@/components/TasksView";
import { ExtensionsView } from "@/components/ExtensionPanel";
import { HostTasksView } from "@/components/HostTasksView";
import { OPEN_CHECK_SETTINGS } from "@/lib/checks";
import { onViecCaps, resetViecCaps, seeItemAssignee, useViecCaps } from "@/lib/useViec";
import { sawCapAfter, timerAllowed, type HostRulesSeen } from "@/lib/columnRules";
import { HostTimelineView } from "@/components/HostTimelineView";
import { EvalsView } from "@/components/EvalsView";
import { NotesView } from "@/components/NotesView";
import { ApiQueue } from "@/components/ApiQueue";
import { useApiRequests } from "@/lib/useApiRequests";
import { fromHost, toHost, useHostMonitors } from "@/lib/hostMonitors";
import { BotPanel } from "@/components/BotChat";
import { useBot } from "@/lib/useBot";
import { WorkflowRunsView } from "@/components/WorkflowRunsView";
import { readTicket } from "@/lib/useTickets";
import { taskText, type Ticket, type TicketDetail, type TicketSource } from "@/lib/tickets";
import { SkillDialog } from "@/components/SkillDialog";
import { withSkill } from "@/lib/skillPrompt";
import { readSkills, skillsOf } from "@/lib/skillTexts";
import { assignKey, ticketBranch, uniqueName } from "@/lib/tickets";
import { taskForGiven } from "@/lib/tasks";
import { jiraProject, assignedTo, place as placeCard, record as recordAssign, runningAuto, type GiveHow, type WorkflowChoice } from "@/lib/assign";
import { composeRun } from "@/lib/composeRun";
import { linkRecord, type Card, type Session } from "@/lib/taskBoard";
import { autoColumn, columnsFor, dropAction, type BoardColumn } from "@/lib/boardColumns";
import { TrackerStatusDialog } from "@/components/TrackerStatusDialog";
import { useTickets } from "@/lib/useTickets";
import type { Line, Monitor } from "@/lib/monitor";
import { workflowProblems } from "@/lib/framework";
import { useAssignments } from "@/lib/useAssignments";
import { agentPid, attachCommand, attachTabFor, attachTitle, attachable, tabCwd } from "@/lib/attach";
import { jobInTab, jobStages, manualPrompt, prevResult, rejectPrompt, stagePrompt, type Job, type JobDo, type RunLike } from "@/lib/jobs";
import { stageScript } from "@/lib/stageScript";
import { shellQuote } from "@/lib/shellQuote";
import { setImagesOn, terminals } from "@/lib/terminals";
import { useAgents, useSessionInfo, useSessionActivity, useShellInfo, useTabUsage } from "@/lib/tracking";
import { withLabels } from "@/lib/tabName";
import { cn } from "@/lib/utils";
import { PaneDividers } from "@/components/PaneDividers";
import type { PaneNode, Rect, Side } from "@/lib/paneTree";
import { EmptyWorkspace } from "@/app/EmptyWorkspace";
import { Pane } from "@/app/Pane";
import { setBusy as setUpdateBusy } from "@/app/updater";
import { StatusFooter } from "@/app/StatusFooter";
import { useAppKeys } from "@/app/useAppKeys";
import { useAutoBranches } from "@/app/useAutoBranches";
import { useBackgroundWork } from "@/app/useBackgroundWork";
import { useMemoryWatch } from "@/app/useMemoryWatch";
import { useMonitorBridge } from "@/app/useMonitorBridge";
import { MAX_PANES, fitSide, usePaneGrid } from "@/app/usePaneGrid";
import { usePaneDrag } from "@/app/usePaneDrag";
import { useQueuedPrompts } from "@/app/useQueuedPrompts";
import { useStoredToggle } from "@/app/useStoredToggle";
import { useAgentNotices } from "@/app/useAgentNotices";
import { useSessionStore } from "@/app/useSessionStore";
import { useWorktrees } from "@/app/useWorktrees";
import {
  needsYou,
  type BackgroundSession,
  type Library,
  type LoadedConfig,
  type PastSession,
  type ClaudeAccount,
  type HostStatus,
  type Preset,
  type RepoScripts,
  type Snippet,
  type Tab,
  type Worktree,
  type WorktreeState,
} from "@/types";

/** The terminal area's narrowest width (px) before a side panel gives way. */
const MIN_WORKSPACE = 320;

const isMac = navigator.platform.startsWith("Mac");
/** A lone pane fills the grid's box. */
const FULL: Rect = { x: [0, 0], y: [0, 0], w: [1, 0], h: [1, 0] };
// Monitor prompts follow the app language; custom commands run in PowerShell on Windows.
setTranslator(tr);
setPlatform(navigator.platform.startsWith("Win"));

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
  /** Where each pane of the grid sits: a split tree of tab ids. Saved with the session. */
  const [paneTree, setPaneTree] = useState<PaneNode | null>(null);
  const [view, setView] = useState<View>("terminal");
  /** What "Trang chủ" asked "Agents" to open. Dropped on leaving Agents or picking a layout, so it is not opened again. */
  const [agentsTarget, setAgentsTarget] = useState<AgentsTarget | null>(null);
  /** Goes up when the bot's panel opens a Việc: the Agents view reads what to open only as it is made. */
  const [viecAsked, setViecAsked] = useState(0);
  useEffect(() => {
    if (view !== "agents") setAgentsTarget(null);
  }, [view]);
  const { worktrees, listErrors, refreshWorktrees, worktreeStatus, worktreeDisk, repoOf } = useWorktrees(
    recent,
    rawTabs.map((t) => t.repo),
  );
  const [postCreate, setPostCreate] = useState("");
  const [maxBusy, setMaxBusy] = useState(3);
  const [settingsSection, setSettingsSection] = useState<Section>("appearance");

  /** Opens Settings on a section. It is mounted only while open, so the section is read when it opens. */
  const openSettings = (section: Section = "appearance") => {
    setSettingsSection(section);
    setSettingsOpen(true);
  };
  // "Kiểm tra" of a Việc or a Task leads to its list (V4-3, AC28)
  useEffect(() => {
    const open = () => (setSettingsSection("worktree"), setSettingsOpen(true));
    window.addEventListener(OPEN_CHECK_SETTINGS, open);
    return () => window.removeEventListener(OPEN_CHECK_SETTINGS, open);
  }, []);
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
  const [collapsed, toggleCollapsed] = useStoredToggle("iketerm.sidebarCollapsed");
  const [renaming, setRenaming] = useState<Tab | null>(null);
  const [newTaskRepo, setNewTaskRepo] = useState<string | null>(null);
  const [runTarget, setRunTarget] = useState<RunTarget | null>(null);
  const { rules: gateRules, save: saveGateRules } = useGateRules();
  /** Counts the times the host was recovered: screens that read the host read it again. */
  const [hostEpoch, setHostEpoch] = useState(0);
  const apiRequests = useApiRequests(hostEpoch);
  const hostMonitors = useHostMonitors(hostEpoch);
  const bot = useBot();
  const [botOpen, toggleBotPanel] = useStoredToggle("iketerm.botOpen");
  /** How often the user opened the Bot panel: its box takes the keys then, not when it was left open at the last launch. */
  const [botAsked, setBotAsked] = useState(0);
  const toggleBot = () => (setBotAsked((n) => n + 1), toggleBotPanel());
  const { fw: framework, ready: frameworkReady, save: saveFramework, restore: restoreFramework, broken: frameworkBroken } = useFramework();
  const { jobs, add: addJob, patch: patchJob } = useJobs();
  const { store: assigns, update: updateAssigns, peek: peekAssigns } = useAssignments();
  /** The active tab's repo workflows for the quick actions panel, left out where the repo's lead picks them. */
  const [quickWorkflows, setQuickWorkflows] = useState<{ name: string; description: string }[]>([]);

  const agents = useAgents(rawTabs);
  // The agent list drops a tab once its process exits; the tab keeps its session id so Reopen resumes it.
  useEffect(() => {
    if (rawTabs.some((t) => agents[t.id]?.sessionId && agents[t.id].sessionId !== t.sessionId))
      setTabs((prev) => prev.map((t) => (agents[t.id]?.sessionId && agents[t.id].sessionId !== t.sessionId ? { ...t, sessionId: agents[t.id].sessionId } : t)));
  }, [agents]);
  const shells = useShellInfo(rawTabs);
  const usage = useTabUsage(rawTabs);
  const memory = useMemoryWatch(usage);
  const tabs = useMemo(() => withLabels(rawTabs, agents, shells), [rawTabs, agents, shells]);
  // Tabs of the current repo, in strip order. Other repos' tabs stay mounted but hidden.
  const shown = tabs.filter((t) => t.repo === repo);
  // Agent tabs of every repo; memoized so its data is not rebuilt on every render.
  // A Shell tab attached to a background session counts as an agent tab too: it shows that session.
  const agentTabs = useMemo(() => tabs.filter((t) => t.command.length > 0 || t.attach), [tabs]);
  // Subagents and background commands per session, shared by the sidebar.
  const sessions = useMemo(
    () => Object.fromEntries(agentTabs.flatMap((t) => (agents[t.id]?.sessionId && agentPid(t) ? [[agents[t.id].sessionId!, agentPid(t)!]] : []))),
    [agentTabs, agents],
  );
  const activity = useSessionActivity(sessions);
  // ---------- Background work: commands and subagents of each agent tab, and `--bg` sessions ----------
  const [tasksOpen, setTasksOpen] = useState(false);
  const [ticketCount, setTicketCount] = useState<number | null>(null);
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const { background, runningTasks, tasksCount, stopTask, stopBackground, runningSubagents } = useBackgroundWork(
    agentTabs,
    agents,
    activity,
    setNotice,
    setError,
  );
  const busyCount = Object.values(agents).filter((a) => a.status === "busy").length;
  const needCount = Object.values(agents).filter(needsYou).length;
  useEffect(() => setUpdateBusy(busyCount), [busyCount]);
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

  // The last run's tabs come back, and the open tabs are saved after every change.
  const ready = useSessionStore({
    presets,
    rawTabs,
    activeId,
    agents,
    grid,
    paneTree,
    panes,
    nextSeq,
    addTab: (preset) => addTab(preset),
    setTabs,
    setRepo,
    setActiveId,
    setGrid,
    setPaneTree,
    setPanes,
    setError,
  });

  // Prompts waiting for a new Claude tab to start. A session file means Claude is up (after the trust prompt, if the folder is new).
  // The prompt is pasted, never submitted: the user presses Enter.
  const pendingPrompts = useRef<Record<string, string>>({});
  /** Tabs whose waiting prompt is submitted too, not only pasted (a workflow run the user chose to send at once). */
  const submitPending = useRef<Set<string>>(new Set());
  useEffect(() => {
    for (const [id, prompt] of Object.entries(pendingPrompts.current)) {
      if (!agents[id]) continue;
      delete pendingPrompts.current[id];
      if (submitPending.current.delete(id)) submitPrompt(id, prompt).catch((e) => setError(String(e)));
      else invoke("pty_write", { id, data: bracketedPaste(prompt) }).catch((e) => setError(String(e)));
    }
  }, [agents]);

  const { queued, setQueued, dropQueued, reloadApp } = useQueuedPrompts(agents, setError);

  useAgentNotices(tabs, agents, worktrees);

  // The search bar belongs to one tab's terminal, so it closes when another tab becomes active or the terminal is covered.
  useEffect(() => setSearchOpen(false), [activeId, view]);
  // Picking a tab by any route (sidebar, Cmd+J, Cmd+Shift+N, a new tab) shows its terminal, never a board that hides it.
  const viewRef = useRef(view);
  viewRef.current = view;
  useEffect(() => {
    if (viewRef.current === "terminal") return;
    setView("terminal");
    // the terminal's own focus on becoming active ran while the grid was still inert
    requestAnimationFrame(() => setTimeout(() => activeId && terminals.get(activeId)?.focus(), 0));
  }, [activeId]);

  // Dropped files become shell-quoted paths typed into the active tab, with no Enter.
  useEffect(() => {
    const unlisten = getCurrentWebview().onDragDropEvent((e) => {
      if (e.payload.type !== "drop" || !activeId || e.payload.paths.length === 0) return;
      terminals.get(activeId)?.paste(e.payload.paths.map((p) => shellQuote(p, !isMac)).join(" ") + " ");
    });
    return () => void unlisten.then((fn) => fn());
  }, [activeId]);

  // The macOS app menu's own items (Settings…, Reload) arrive as a `menu` event.
  const menuActions = useRef<Record<string, () => void>>({});
  menuActions.current = { settings: () => openSettings(), reload: () => void reloadApp() };
  useEffect(() => {
    const unlisten = listen<string>("menu", (e) => menuActions.current[e.payload]?.());
    return () => void unlisten.then((off) => off());
  }, []);

  /** The account new Claude tabs run with right now: the chosen one while multiple accounts are on, else the system one. */
  function claudeAccountNow(): string | null {
    return !IS_DEV_APP && config?.claudeAccounts && config.claudeAccount ? config.claudeAccount : null;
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

  /** Splits a pane: a new tab beside `from` (on `side`, or the other way when the pane is too small), in its worktree, with the grid on. The grid holds MAX_PANES. */
  function splitPane(preset: Preset | undefined, from: Tab, side: Side = "right") {
    if (!preset) return;
    if (tabs.filter((t) => t.repo === from.repo).length >= MAX_PANES) {
      setError(tr("Tối đa {max} pane. Đóng bớt tab rồi chia tiếp.", { max: MAX_PANES }));
      return;
    }
    const placeSide = fitSide(from.id, side);
    setGrid(true);
    const id = addTab(preset, from.repo, from.cwd);
    hintRef.current = { id, near: from.id, side: placeSide };
  }

  /**
   * Opens a background session (`claude --bg`) as a tab: a Shell tab, run with the account the session belongs to, that types
   * `claude attach <id>` once its shell is up. A session that already has a tab brings that tab forward.
   */
  function openBackground(b: BackgroundSession) {
    const have = attachTabFor(rawTabs, b);
    if (have) return selectTab(have);
    if (!attachable(b)) return setError(tr("Phiên này không có id để attach (chạy bằng --exec)."));
    const shell = presets.find((p) => p.command.length === 0);
    if (!shell) return setError(tr("Không có preset Shell để mở phiên nền."));
    const owner = repoOf(b.cwd);
    const tab: Tab = {
      account: claudeAccountNow(),
      configDir: claudeAccountNow(),
      id: crypto.randomUUID(),
      seq: nextSeq.current++,
      title: attachTitle(b),
      command: [],
      repo: owner,
      cwd: tabCwd(b.cwd, owner),
      pid: null,
      exited: false,
      run: 0,
      attach: { id: b.id!, pid: b.pid, sessionId: b.sessionId },
    };
    setTabs((prev) => [...prev, tab]);
    setRepo(owner);
    // a tab shows under its repo in the sidebar: one that was taken off comes back with its session, or the tab goes under no repo
    if (owner && !recent.includes(owner))
      void invoke<string[]>("add_recent_repo", { path: owner }).then(setRecent, (e) => {
        setError(String(e));
        setTabs((prev) => prev.map((x) => (x.id === tab.id ? { ...x, repo: null, cwd: b.cwd } : x)));
        setRepo(null);
      });
    setActiveId(tab.id);
    setView("terminal");
    if (gridRef.current) setPanes((p) => [...(p.length ? p : visibleRef.current), tab.id].slice(-MAX_PANES));
  }
  // The command is typed once per spawn of an attach tab, when its shell has a pid.
  useEffect(() => {
    for (const t of rawTabs)
      if (t.attach && t.pid !== null && !t.exited && t.attach.sentRun !== t.run) {
        const id = t.attach.id;
        if (!attachable({ id })) continue;
        setTabs((prev) => prev.map((x) => (x.id === t.id && x.attach ? { ...x, attach: { ...x.attach, sentRun: t.run } } : x)));
        invoke("pty_write", { id: t.id, data: `${attachCommand(id)}\r` }).catch((e) => setError(String(e)));
      }
  }, [rawTabs]);

  function patchTab(id: string, patch: Partial<Tab>) {
    setTabs((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  }

  /** Esc interrupts the turn that Claude Code is on and keeps the tab and the session. ponytail: background commands it started keep running. Kill the process tree if people need that. Answers whether the terminal took it. */
  function stopAgent(id: string): Promise<boolean> {
    return invoke("pty_write", { id, data: "\x1b" }).then(
      () => true,
      (e) => {
        setError(String(e));
        return false;
      },
    );
  }

  /** The host was lost and is connected again: every tab starts again, Claude tabs resuming their session, as the Reopen button does. */
  function recoverTabs() {
    setTabs((prev) =>
      prev.map((t) => ({
        ...t,
        exited: false,
        stopping: false,
        pid: null,
        host: undefined,
        command: resumeCommand({ command: t.command, sessionId: t.sessionId ?? null }),
        run: t.run + 1,
      })),
    );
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
      delete pendingPrompts.current[id];
    }
    if (ask && ids.includes(ask.tabId)) setAsk(null);
  }

  /**
   * Selects the first tab in a worktree. With none, opens a Claude tab there that picks up the worktree's latest
   * session, so a tab closed by mistake comes back as it was; a worktree with no session gets a new one.
   */
  async function openWorktree(target: string, wt: Worktree) {
    const cwd = wt.isMain ? null : wt.path;
    const existing = tabs.find((t) => t.repo === target && t.cwd === cwd);
    if (existing) return selectTab(existing);
    const preset = presets.find((p) => p.command.length > 0) ?? presets[0];
    const open = Object.values(agents).flatMap((a) => (a.sessionId ? [a.sessionId] : []));
    // until the last run's tabs are back, one of them may be about to resume that session
    const [last] =
      ready && isClaudeCommand(preset.command) ? await invoke<PastSession[]>("past_sessions_in", { cwd: wt.path, open }).catch(() => [] as PastSession[]) : [];
    addTab(last ? { ...preset, command: [...freshCommand(preset.command), "--resume", last.sessionId] } : preset, target, cwd);
  }

  function applyConfig(config: LoadedConfig) {
    setConfig(config);
    setPresets(config.presets);
    setPostCreate(config.worktreePostCreate);
    setMaxBusy(config.maxBusyAgents);
    setSnippets(config.snippets);
    setImagesOn(config.terminalImages !== false);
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
    // one of the last run's tabs may be about to resume this very session: two processes would write one transcript
    if (!ready) return setNotice(tr("ikeTerm đang mở lại các tab của lần trước. Mở phiên cũ sau khi các tab đó hiện."));
    const claude = presets.find((p) => p.command[0]?.split(/[\\/]/).pop()?.startsWith("claude")) ?? { name: "Claude", command: ["claude"] };
    addTab({ name: claude.name, command: [...freshCommand(claude.command), "--resume", s.sessionId] }, target, cwd);
  }

  function selectTab(tab: Tab) {
    setRepo(tab.repo);
    setActiveId(tab.id);
    // Also when the tab is already active, so the effect on `activeId` would not fire.
    setView("terminal");
    // The terminal takes the keyboard once it shows, also when the tab was already the active one.
    requestAnimationFrame(() => setTimeout(() => terminals.get(tab.id)?.focus(), 0));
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
    prompt: string | undefined,
    {
      auto,
      base = null,
      preset,
      setup: runSetup = true,
      submit = false,
    }: {
      /** true when nobody pressed: an automatic column or monitor */ auto: boolean;
      base?: string | null;
      preset?: Preset;
      setup?: boolean;
      submit?: boolean;
    },
  ): Promise<string> {
    const wt = await invoke<Worktree>("worktree_add", { repo: target, name, branch, base, auto });
    await refreshWorktrees(target);
    // An empty post-create command means the install command guessed from the repo, if any: only for a press. An install runs what the repo
    // brings, so an automatic column or monitor runs the owner's own command or none (IKE-402).
    const guessed = async () => (auto ? null : (await invoke<RepoScripts>("repo_scripts", { path: wt.path }).catch(() => null))?.install);
    const setup = runSetup ? postCreate.trim() || (await guessed()) : null;
    if (setup) {
      // Run the post-create command in its own tab, then leave a shell open there.
      const command = isMac ? ["/bin/sh", "-c", `${setup}; exec "\${SHELL:-/bin/zsh}" -l`] : ["powershell.exe", "-NoExit", "-Command", setup];
      addTab({ name: "Setup", command }, target, wt.path);
    }
    const id = addTab(preset ?? presets.find((p) => p.command.length > 0) ?? presets[0], target, wt.path);
    if (prompt) {
      pendingPrompts.current[id] = prompt;
      if (submit) submitPending.current.add(id);
    }
    return wt.path;
  }

  /** Runs a workflow (or a plain task for a repo's lead) in a new worktree or an open Claude tab, as the run dialog chose. */
  function runWorkflow(r: WorkflowRun, quiet = false) {
    if (!quiet) {
      setSettingsOpen(false);
      setView("terminal");
    }
    // A run of an ikeTerm workflow: its first script is written before the prompt that names it can be sent.
    const script = r.job?.script;
    const ready = script
      ? invoke("job_write_script", { job: r.job!.job.id, stage: script.stage, source: script.source }).then(() => undefined)
      : Promise.resolve();
    void ready.then(
      () => deliver(r),
      (e) => setError(String(e)),
    );
  }

  /** Every Workflow run of every session: a job finds its stages here by the run's name. */
  const jobRuns = useMemo<RunLike[]>(
    () =>
      Object.values(activity).flatMap((a) =>
        (a.workflows ?? []).map((w) => ({ id: w.id, name: w.name, status: w.status, updated: w.updated, result: w.result })),
      ),
    [activity],
  );

  /** A button of a job. Each one only types a prompt for the user to read and send, or records what the user decided. */
  /** Types text into the Claude tab of a job, unsent. */
  function typeIntoJob(job: Job, text: string) {
    const tab = claudeTabs.find((t) => jobInTab(job, { cwd: tabDir(t), seq: t.seq }));
    if (!tab) return setError(tr("Không thấy tab của job. Mở lại tab ở {path}.", { path: job.cwd ?? "?" }));
    typeIntoTab(tab, text);
  }

  /** Types text into a tab's input, unsent, and brings the tab forward. */
  function typeIntoTab(tab: Tab, text: string) {
    setSettingsOpen(false);
    selectTab(tab);
    setView("terminal");
    invoke("pty_write", { id: tab.id, data: bracketedPaste(text) }).catch((e) => setError(String(e)));
    terminals.get(tab.id)?.focus();
  }

  /** The skills of the roles of one stage, read from their files now (the list of skills per role is the job's own). */
  async function jobSkills(job: Job, stage: number) {
    const st = job.workflow.stages[stage];
    const roles = [...new Set([...st.steps.map((x) => x.role), ...(st.fixLoop ? [st.fixLoop.fixer] : [])])];
    const refsOf = (id: string) => job.roleSkills?.[id] ?? [];
    const read = await readSkills(job.repo, roles.flatMap(refsOf));
    return { skillsFor: skillsOf(read, refsOf), missing: read.missing };
  }

  async function doJob(job: Job, d: JobDo) {
    const typeInto = (text: string) => typeIntoJob(job, text);
    try {
      const stages = jobStages(job, jobRuns);
      if (d.type === "run") {
        const { skillsFor, missing } = await jobSkills(job, d.stage);
        const source = stageScript(job.workflow, d.stage, {
          job: job.id,
          task: job.task,
          ticket: job.ticket,
          prev: prevResult(job, stages, d.stage, tr),
          roles: job.roles,
          agentFor: (id) => job.agents[id] ?? null,
          skillsFor,
        });
        const path = await invoke<string>("job_write_script", { job: job.id, stage: d.stage + 1, source });
        if (missing.length)
          setNotice(tr("Không đọc được skill: {names}. Giai đoạn vẫn chạy, không có chúng.", { names: missing.map((m) => m.name).join(", ") }));
        typeInto(stagePrompt(tr, job, d.stage, path));
      } else if (d.type === "ask") {
        if (d.approve !== undefined) await patchJob(job.id, { approved: [...job.approved, job.workflow.stages[d.approve].id] });
        const { skillsFor, missing } = await jobSkills(job, d.stage);
        if (missing.length)
          setNotice(tr("Không đọc được skill: {names}. Giai đoạn vẫn chạy, không có chúng.", { names: missing.map((m) => m.name).join(", ") }));
        typeInto(manualPrompt(tr, job, d.stage, skillsFor));
      } else if (d.type === "approve") await patchJob(job.id, { approved: [...job.approved, job.workflow.stages[d.stage].id] });
      else if (d.type === "reject") {
        await patchJob(job.id, (j) => addIncident(j, "rejected", Date.now(), j.workflow.stages[d.stage].id));
        typeInto(rejectPrompt(tr, job, d.stage));
      } else if (d.type === "refresh") await jobTrace.refresh(job);
      else if (d.type === "live") {
        // A second click on the same mark takes it back. A failed mark is recorded once.
        await patchJob(job.id, (j) => {
          const same = j.marks?.liveTest === d.result;
          return {
            marks: { ...j.marks, liveTest: same ? undefined : d.result },
            ...(d.result === "fail" && !same && !(j.incidents ?? []).some((i) => i.kind === "live-failed") ? addIncident(j, "live-failed", Date.now()) : {}),
          };
        });
      } else if (d.type === "close-ticket") setClosingJob(job.id);
      else if (d.type === "link") {
        // What the user pastes is checked like what a stage reports: it ends up in a command.
        let next: Job | null = null;
        if (d.kind === "ticket" && ticketRef(d.value))
          next = { ...job, ticket: d.value, checks: job.checks && { ...job.checks, ticket: undefined }, ticketDoneAt: undefined };
        else if (d.kind === "mr" && numberOf(d.value)) next = { ...job, marks: { ...job.marks, mr: numberOf(d.value)! } };
        else if (d.kind === "branch" && validBranch(d.value)) next = { ...job, branch: d.value };
        if (!next)
          return setError(tr("Không nhận ra giá trị này. Ticket: mã như ABC-12, #12 hoặc link issue. MR: số như 482 hoặc link. Nhánh: tên nhánh git."));
        await patchJob(job.id, { ticket: next.ticket, checks: next.checks, ticketDoneAt: next.ticketDoneAt, marks: next.marks, branch: next.branch });
        await jobTrace.refresh(next);
      } else if (d.type === "ask-ticket")
        typeInto(
          tr(
            "Dùng công cụ MCP của tracker, đọc ticket {ticket}: trạng thái hiện tại và lần đổi trạng thái gần nhất. Chỉ đọc, không sửa gì. Báo lại một dòng rồi DỪNG.",
            { ticket: job.ticket },
          ),
        );
      else if (d.type === "ticket-state")
        await patchJob(job.id, (j) => ({
          checks: { ...(j.checks ?? {}), at: Date.now(), ticket: { key: j.ticket, state: d.done ? tr("đã đóng") : tr("đang mở"), done: d.done, by: "tay" } },
          ...(d.done ? { ticketDoneAt: Date.now() } : {}),
        }));
      else if (d.type === "skill") setSkillDlg({ job, tab: null });
      else if (d.type === "skill-link") await patchJob(job.id, (j) => withSkill(j, { name: d.name, place: d.place, at: Date.now() }));
      else if (d.type === "new-monitor") {
        setMonitorSeed({ repo: job.repo });
        setMonitorEdit("new");
      } else if (d.type === "reopened") await patchJob(job.id, (j) => addIncident(j, "reopened", Date.now()));
      else if (d.type === "manual-done") await patchJob(job.id, { manualDone: [...job.manualDone, job.workflow.stages[d.stage].id] });
      else await patchJob(job.id, { closed: true, closedAt: Date.now() });
    } catch (e) {
      setError(String(e));
    }
  }

  /** Copies a prompt for the user to paste later (an empty tab was asked for). */
  function copyPrompt(text: string) {
    navigator.clipboard.writeText(text).then(
      () => setNotice(tr("Đã chép prompt vào clipboard."), "success"),
      () => setError(tr("Không chép được prompt vào clipboard.")),
    );
  }

  /**
   * A ticket given to an agent also becomes a Task of the ikeTerm host, linked to the job (or the card when there is no job), made with
   * the prompt and the worktree the run really has: from `giveRecord`, which every way of giving a ticket ends in (the dialog and the
   * automatic one). Best effort: the work goes on when there is no host, or one without Tasks. The Task is made once per link.
   */
  function mirrorTask(given: Parameters<typeof taskForGiven>[0]) {
    invoke("task_create", taskForGiven(given)).catch((e) => console.warn("task_create:", e));
  }

  /** Remembers that a ticket was given, and the workflow chosen for the repo. */
  function giveRecord(r: WorkflowRun, cwd: string | null) {
    const auto = !!r.assign?.auto;
    const ticket = r.assign?.ticket;
    if (!ticket) {
      void updateAssigns((s) => ({ ...s, lastWorkflow: { ...s.lastWorkflow, [r.repo]: r.choice } })).catch((e) => setError(String(e)));
      return;
    }
    mirrorTask({ repo: r.repo, ticket, key: assignKey(r.repo, ticket), prompt: r.prompt, cwd, jobId: r.job?.job.id });
    void updateAssigns((s) =>
      recordAssign(
        s,
        {
          key: assignKey(r.repo, ticket),
          repo: r.repo,
          ticket,
          at: Date.now(),
          how: r.how,
          ...(r.job ? { jobId: r.job.job.id } : {}),
          ...(cwd ? { cwd } : {}),
          ...(auto ? { auto } : {}),
        },
        r.choice,
      ),
    ).catch((e) => setError(String(e)));
  }

  /** Links a session that runs in its own folder to a ticket: an assignment in that folder, and the ticket on a job there that has none. */
  function linkSession(session: Session, ticket: Ticket, repo: string) {
    void updateAssigns((s) => recordAssign(s, linkRecord(repo, ticket.key, session.cwd, Date.now()), null)).catch((e) => setError(String(e)));
    if (ticket.source === "linear") rememberLinear(ticket.key);
    const job = jobs.find((j) => j.cwd === session.cwd && !j.ticket);
    if (job) void patchJob(job.id, { ticket: ticket.key }).catch((e) => setError(String(e)));
  }

  /** A card dropped on a column: the tracker status first when the column sets one (after the user confirms), then the card's place and the column's handler. */
  const [statusDlg, setStatusDlg] = useState<{ card: Card; col: BoardColumn } | null>(null);
  // the host turns out to have Việc: the old ticket board is gone, so its status dialog closes without running its write
  useEffect(() => onViecCaps((c) => c === "ready" && setStatusDlg(null)), []);
  function moveCard(card: Card, col: BoardColumn) {
    if (col.setStatus.trim()) {
      if (!assigns.statusWrites) setNotice(tr("Đặt trạng thái ticket đang tắt (Cài đặt › Tích hợp): chỉ đổi cột trong ikeTerm."));
      else return setStatusDlg({ card, col });
    }
    afterMove(card, col);
  }
  function afterMove(card: Card, col: BoardColumn) {
    void updateAssigns((s) => placeCard(s, assignKey(card.repo, card.ticket.key), col.id)).catch((e) => setError(String(e)));
    const h = col.handler;
    const act = dropAction(col, { hasJob: !!card.job });
    if (h.kind === "workflow" && act === "stage" && card.job && h.stage !== null) void doJob(card.job, { type: "run", stage: h.stage });
    else if (h.kind === "workflow") {
      const choice = h.choice;
      readTicket(card.repo, config?.jira ?? null, card.ticket.source, card.ticket.key).then(
        (d) => giveTicket(card.ticket, d, card.repo, choice),
        () => giveTicket(card.ticket, null, card.repo, choice),
      );
    } else if (h.kind === "prompt") {
      const cwd = card.given?.cwd ?? card.job?.cwd ?? null;
      const tab = tabs.find((t) => cwd !== null && tabDir(t) === cwd);
      if (tab) {
        typeIntoTab(tab, h.text);
        setNotice(tr("Đã gõ sẵn chỉ dẫn của cột {name} vào tab. Bạn đọc rồi Enter.", { name: col.name }), "success");
      } else setError(tr("Không thấy tab của việc này. Mở lại tab ở {path}.", { path: cwd ?? "?" }));
    }
  }

  /** `IKE-77` looks like a Jira key: remember that it is a Linear issue, so closing it and setting its status go to Linear. */
  function rememberLinear(key: string) {
    void updateAssigns((s) => (s.ticketSource?.[key] === "linear" ? s : { ...s, ticketSource: { ...s.ticketSource, [key]: "linear" } })).catch((e) =>
      setError(String(e)),
    );
  }

  /** Gives a ticket to an agent: the run dialog opens on its repo with the ticket's text, the workflow last chosen there, and a worktree name from the ticket. */
  function giveTicket(t: Ticket, detail: TicketDetail | null, repo: string, choice?: WorkflowChoice) {
    const key = assignKey(repo, t.key);
    if (t.source === "linear") rememberLinear(t.key);
    setRunTarget({
      repo,
      ticket: t.key,
      task: taskText(t, detail?.body ?? ""),
      choice: choice ?? assigns.lastWorkflow[repo],
      branch: ticketBranch(t.key, t.title),
      assignedAt: assignedTo(assigns, key)?.at ?? null,
    });
  }

  /** The title of an issue monitor's item without the id the monitor put in front of it. */
  const issueTitle = (item: { id: string; title: string }) => (item.title.startsWith(item.id) ? item.title.slice(item.id.length).trim() : item.title);
  const issueSource = (m: Monitor): TicketSource => (m.tool === "jira" ? "jira" : m.tool === "linear" ? "linear" : m.tool === "gitlab" ? "gitlab" : "github");

  /** "Giao cho agent" on a Monitor's inbox line: the issue's text is read with its tool, then the dialog opens. */
  function giveFromMonitor(m: Monitor, item: { id: string; title: string }, url?: string) {
    const source = issueSource(m);
    const ticket: Ticket = { key: item.id, title: issueTitle(item), url: url ?? "", state: "", source, repo: source === "jira" ? null : m.repo, labels: [] };
    readTicket(m.repo, config?.jira ?? null, source, item.id).then(
      (d) => giveTicket(ticket, d, m.repo),
      () => giveTicket(ticket, null, m.repo),
    );
  }

  /**
   * An issue monitor set to give new issues to agents by itself: a fresh issue under the cap that was not given before gets
   * a worktree and a tab, with the workflow and way chosen for the monitor. Returns true when the issue is taken (given, or
   * given before); false leaves it to the inbox. The text of the issue is read first, and is only typed unless the monitor
   * was set to send it.
   */
  function claimIssue(m: Monitor, line: Line): boolean {
    const a = m.assign;
    if (!a?.on || !line.item) return false;
    const key = assignKey(m.repo, line.item.id);
    const now = peekAssigns();
    if (assignedTo(now, key)) return true;
    // until the last run's tabs are back, what already runs cannot be counted: as when no slot is free
    if (!ready) return false;
    const openCwds = new Set(tabs.map((t) => tabDir(t)).filter((d): d is string => !!d));
    if (runningAuto(now, jobs, openCwds) >= a.max) return false;
    autoGive(m.repo, issueSource(m), { id: line.item.id, title: issueTitle(line.item), url: line.url ?? "" }, a.how, a.choice);
    return true;
  }

  /**
   * Gives a ticket to an agent without a dialog: recorded at once (so the same run does not give it twice), its text read,
   * then the worktree and tab made. The prompt is typed unless `how` says to send. A failure drops the record.
   */
  function autoGive(repo: string, source: TicketSource, item: { id: string; title: string; url: string }, how: GiveHow, choice: WorkflowChoice) {
    const key = assignKey(repo, item.id);
    if (source === "linear") rememberLinear(item.id);
    void updateAssigns((s) => recordAssign(s, { key, repo, ticket: item.id, at: Date.now(), how, auto: true }, choice));
    readTicket(repo, config?.jira ?? null, source, item.id)
      .catch(() => null)
      .then(async (d) => {
        const res = await composeRun({
          framework,
          repo,
          choice,
          task: taskText({ key: item.id, title: item.title, url: item.url }, d?.body ?? ""),
          ticket: item.id,
          how,
          branch: ticketBranch(item.id, item.title),
          auto: true,
          say: tr,
        });
        if ("error" in res) throw new Error(res.error);
        runWorkflow(res.run, true);
      })
      .catch((e) => {
        void updateAssigns((s) => ({ ...s, assignments: s.assignments.filter((x) => x.key !== key) }));
        setError(tr("Không tự giao được {key}: {error}", { key: item.id, error: String(e) }));
      });
  }

  /**
   * A ticket the tracker moved into an automatic column's statuses: the card goes to the column and its handler runs, under the
   * column's cap. Nothing is ever sent: a prompt is typed for the user. Returns false when the cap holds it back.
   */
  function fireColumn(t: Ticket, repo: string, col: BoardColumn): boolean {
    const now = peekAssigns();
    const key = assignKey(repo, t.key);
    const given = assignedTo(now, key);
    const openCwds = new Set(tabs.map((x) => tabDir(x)).filter((d): d is string => !!d));
    if (runningAuto(now, jobs, openCwds) >= col.max) return false;
    void updateAssigns((s) => placeCard(s, key, col.id));
    const h = col.handler;
    if (h.kind === "workflow") {
      const job = given?.jobId ? jobs.find((j) => j.id === given.jobId) : undefined;
      if (job && h.stage !== null) void doJob(job, { type: "run", stage: h.stage });
      else if (!given) autoGive(repo, t.source, { id: t.key, title: t.title, url: t.url }, "fill", h.choice);
    } else if (h.kind === "prompt") {
      const job = jobs.find((j) => j.id === given?.jobId);
      const cwd = given?.cwd ?? job?.cwd ?? null;
      const tab = tabs.find((x) => (job ? jobInTab(job, { cwd: tabDir(x), seq: x.seq }) : cwd !== null && tabDir(x) === cwd));
      if (tab) typeIntoTab(tab, h.text);
    }
    return true;
  }

  async function deliver(r: WorkflowRun) {
    if (r.where.kind === "tab") {
      const id = r.where.tabId;
      const tab = tabs.find((t) => t.id === id);
      if (!tab) return;
      selectTab(tab);
      if (r.job) {
        const wt = (worktrees[r.repo] ?? []).find((w) => w.path === tabDir(tab));
        // The main checkout holds whatever branch is out, not the job's own.
        const branch = wt && !wt.isMain ? (wt.branch ?? undefined) : undefined;
        void addJob({ ...r.job.job, cwd: tabDir(tab), ...(tab.seq !== undefined ? { tabSeq: tab.seq } : {}), ...(branch ? { branch } : {}) }).catch((e) =>
          setError(String(e)),
        );
      }
      giveRecord(r, tabDir(tab));
      if (r.how === "empty") copyPrompt(r.prompt);
      else if (r.how === "send") sendMonitorPrompt(id, r.prompt);
      else {
        invoke("pty_write", { id, data: bracketedPaste(r.prompt) }).catch((e) => setError(String(e)));
        terminals.get(id)?.focus();
      }
      return;
    }
    // asked now: what is held is only of the repos watched, and a monitor gives to one that was taken off too
    const there = await invoke<Worktree[]>("worktree_list", { repo: r.repo }).catch(() => worktrees[r.repo] ?? []);
    const used = there.flatMap((w) => [basename(w.path), w.branch ?? ""]);
    // A ticket names its own worktree and branch; ikeTerm must not rename it after the session's title later.
    const name = r.assign?.branch ? uniqueName(r.assign.branch, used) : autoName(used);
    setNotice(tr("Đang tạo workspace {name}…", { name }));
    createTask(r.repo, name, name, r.how === "empty" ? "" : r.prompt, { submit: r.how === "send", auto: !!r.assign?.auto }).then(
      async (path) => {
        setNotice(null);
        if (!r.assign?.branch) setAutoBranches((b) => ({ ...b, [path]: { repo: r.repo, branch: name } }));
        giveRecord(r, path);
        if (r.how === "empty") copyPrompt(r.prompt);
        if (r.job) void addJob({ ...r.job.job, cwd: path, branch: name }).catch((e) => setError(String(e)));
        // A workflow can be missing in a new worktree: git does not carry files it ignores. Say so instead of failing quietly.
        if (r.workflow) {
          const lib = await invoke<{ items: { kind: string; name: string }[] }>("library_list", { scope: "repo", repo: path }).catch(() => null);
          if (lib && !lib.items.some((i) => i.kind === "workflow" && i.name === r.workflow)) {
            setError(
              tr(
                'Quy trình "{name}" không có trong worktree mới {path}: git không mang theo file bị bỏ qua. Thêm lệnh tạo lại nó vào "lệnh sau khi tạo worktree" trong Cài đặt.',
                {
                  name: r.workflow,
                  path: basename(path),
                },
              ),
            );
          }
        }
      },
      (e) => {
        setNotice(null);
        setError(tr("Không tạo được workspace {name}: {error}", { name, error: String(e) }));
      },
    );
  }

  // Branches ikeTerm named itself take the session's title once a Claude tab there has one.
  const setAutoBranches = useAutoBranches(rawTabs, refreshWorktrees);

  /** "New workspace" closes at once; the worktree is made in the background, with a notice while it runs. */
  function createWorkspace(w: NewWorkspace) {
    setNotice(tr("Đang tạo workspace {name}…", { name: w.name }));
    setView("terminal");
    createTask(w.repo, w.name, w.branch, w.prompt, { base: w.base, preset: w.preset, setup: w.setup, auto: false }).then(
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
      const { warning, force } = removal(state, tr);
      const ok = await confirmDialog(
        wt.prunable
          ? tr("Thư mục worktree {path} đã mất. Bỏ bản ghi của nó trong git?", { path: wt.path }) + kept
          : tr("Xóa thư mục worktree {path}?\n{warning}", { path: wt.path, warning }) + kept.trimStart(),
        { title: tr("Xóa worktree"), kind: "warning", okLabel: tr("Xóa"), cancelLabel: tr("Hủy") },
      );
      if (!ok) return;
      // Kill the tabs' processes first: Windows will not delete a directory that is some process's cwd.
      await Promise.all(tabs.filter((t) => t.cwd === wt.path).map((t) => invoke("pty_kill", { id: t.id })));
      await invoke("worktree_remove", { repo: target, path: wt.path, force });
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
  const [monitorOpen, toggleMonitor] = useStoredToggle("iketerm.monitorOpen");
  // a link opened in ikeTerm's browser from a terminal opens the panel, and a file shown in ikePreview its own
  const [browserOpen, toggleBrowser] = useStoredToggle("iketerm.browserOpen", "iketerm:browse");
  const [phoneSimOpen, togglePhoneSim] = useStoredToggle("iketerm.phoneSimOpen");
  const [quickOpen, toggleQuick] = useStoredToggle("iketerm.quickOpen");
  const [quickRecent, setQuickRecent] = useState<QuickRun[]>([]);
  const [previewOpen, togglePreview] = useStoredToggle("iketerm.previewOpen", "iketerm:preview");
  // ---------- Side panels: in a narrow window the one opened first closes, so the terminal keeps room ----------
  const sidePanels = [
    { key: "changes", name: tr("Thay đổi"), open: changesOpen, close: () => setChangesOpen(false) },
    { key: "tasks", name: tr("Tác vụ nền"), open: tasksOpen, close: () => setTasksOpen(false) },
    { key: "monitor", name: "Monitor", open: monitorOpen, close: toggleMonitor },
    { key: "bot", name: "Bot", open: botOpen, close: toggleBot },
    { key: "browser", name: tr("Trình duyệt"), open: browserOpen && !settingsOpen, close: toggleBrowser },
    { key: "phonesim", name: tr("Mô phỏng điện thoại"), open: phoneSimOpen && !settingsOpen, close: togglePhoneSim },
    { key: "preview", name: "ikePreview", open: previewOpen && !settingsOpen, close: togglePreview },
    { key: "quick", name: tr("Thao tác nhanh"), open: quickOpen && !settingsOpen, close: toggleQuick },
  ];
  const panelOrder = useRef<string[]>([]);
  const openPanels = sidePanels.filter((p) => p.open).map((p) => p.key);
  useEffect(() => {
    panelOrder.current = [...panelOrder.current.filter((k) => openPanels.includes(k)), ...openPanels.filter((k) => !panelOrder.current.includes(k))];
    const fit = () => {
      const room = document.querySelector("[data-workspace]")?.getBoundingClientRect().width;
      if (room === undefined || room >= MIN_WORKSPACE || panelOrder.current.length < 2) return;
      const first = sidePanels.find((p) => p.key === panelOrder.current[0])!;
      first.close();
      toast.info(tr("Đã đóng {name} để terminal đủ chỗ.", { name: first.name }));
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openPanels.join()]);
  const {
    monitors,
    monitorEdit,
    setMonitorEdit,
    toolsReady,
    skipsPermissions,
    sendMonitorPrompt,
    sendInbox,
    monitorTabsOf,
    monitorCounts,
    monitorBadge,
    flowLinks,
    linkAction,
  } = useMonitorBridge({
    config,
    presets,
    claudeTabs,
    agents,
    queued,
    setQueued,
    addTab,
    restored: ready,
    setError,
    noPrompt: (id) => !!rawTabs.find((t) => t.id === id)?.attach,
    claim: claimIssue,
  });

  // ---------- Job trace: look up each job's ticket and merge request with the Integrations tools ----------
  const jobTrace = useJobTrace({
    jobs,
    patch: patchJob,
    jobRuns,
    jira: config?.jira ?? null,
    worktrees,
    monitors: monitors.monitors,
    lastRun: monitors.lastRun,
    snapshots: monitors.snapshots,
  });
  const [closingJob, setClosingJob] = useState<string | null>(null);
  // Columns that act by themselves when the tracker moves a ticket into their statuses. Tickets are read only while one asks for it.
  const anyAutoColumn = Object.values(framework.boards ?? {}).some((cols) => cols.some((c) => c.auto));
  // The old timer runs only while this machine's host is up and lists no column rules (V1-8, 12.1 decision 7). A host that holds the rules starts runs
  // itself; one that is down, or was seen holding them in this session, may still hold them, so the Desktop never types by its own timer then.
  // `host_status` is read on mount, when the host is recovered (`hostEpoch`), when the Việc caps move (an old host that connects after launch answers the
  // probe) and when the window takes focus (cheap, and no probe runs while no Việc screen is open).
  const [hostRules, setHostRules] = useState<HostRulesSeen | null>(null);
  /** This machine's host has records of runs: the notice may ask whether it keeps them (IKE-388). */
  const [keepsRecords, setKeepsRecords] = useState(false);
  const sawRules = useRef(false);
  const vCaps = useViecCaps();
  const [focusTick, setFocusTick] = useState(0);
  useEffect(() => {
    const onFocus = () => setFocusTick((t) => t + 1);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);
  useEffect(() => {
    let live = true;
    invoke<HostStatus>("host_status").then(
      (s) => {
        if (!live) return;
        seeItemAssignee(s.itemAssignee);
        setKeepsRecords(s.transcripts === true);
        const seen: HostRulesSeen = { up: s.mode === "host", cap: s.columnRules ?? false };
        sawRules.current = sawCapAfter(sawRules.current, seen);
        setHostRules((was) => (was && was.up === seen.up && was.cap === seen.cap ? was : seen));
      },
      () => live && setHostRules((was) => (was && !was.up && was.cap === null ? was : { up: false, cap: null })),
    );
    return () => {
      live = false;
    };
  }, [hostEpoch, vCaps, focusTick]);
  const timerOn = timerAllowed(hostRules, sawRules.current);
  const autoRead = useTickets({
    repos: recent,
    jira: config?.jira ?? null,
    scope: "assigned",
    active: anyAutoColumn && timerOn,
    monitors: monitors.monitors,
    lastRun: monitors.lastRun,
  });
  useEffect(() => {
    if (!anyAutoColumn || !timerOn) return;
    const now = peekAssigns();
    const seen: Record<string, string> = {};
    for (const t of autoRead.tickets) {
      const repo = t.repo ?? now.jiraRepo[jiraProject(t.key) ?? ""] ?? recent[0] ?? "";
      if (!repo) continue;
      const key = assignKey(repo, t.key);
      const before = now.seenState?.[key];
      const col = autoColumn(columnsFor(framework.boards, repo), before, t.state);
      if (col && !fireColumn(t, repo, col)) continue; // held back by the cap: looked at again on the next read
      if (before !== t.state) seen[key] = t.state;
    }
    if (Object.keys(seen).length > 0) void updateAssigns((s) => ({ ...s, seenState: { ...s.seenState, ...seen } }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRead.tickets]);

  /** The "turn work into a skill" dialog: from a job, from a tab, or (both null) from the Library with a tab to choose. */
  const [skillDlg, setSkillDlg] = useState<{ job: Job | null; tab: Tab | null } | null>(null);
  const [monitorSeed, setMonitorSeed] = useState<{ repo: string } | null>(null);
  const monitoredRepos = useMemo(
    () => [...new Set(monitors.monitors.filter((m) => m.on && ["issue", "review", "ci"].includes(m.kind)).map((m) => m.repo))],
    [monitors.monitors],
  );
  // What a stage reported, and each failed stage run, are written into the job: the run records are Claude Code's and may go.
  useEffect(() => {
    const now = Date.now();
    for (const j of jobs) if (observe(j, jobStages(j, jobRuns), now)) void patchJob(j.id, (cur) => observe(cur, jobStages(cur, jobRuns), now));
  }, [jobs, jobRuns]);

  // The focused tab, whichever repo it belongs to: the grid shows panes of several repos side by side.
  const active = tabs.find((t) => t.id === activeId);
  const quickRepo = active?.repo ?? null;
  useEffect(() => {
    if (!quickOpen || !quickRepo) return setQuickWorkflows([]);
    let live = true;
    invoke<Library>("library_list", { scope: "repo", repo: quickRepo }).then(
      (lib) =>
        live &&
        setQuickWorkflows(lib.orchestration ? [] : lib.items.filter((i) => i.kind === "workflow").map((i) => ({ name: i.name, description: i.description }))),
      () => live && setQuickWorkflows([]),
    );
    return () => {
      live = false;
    };
  }, [quickOpen, quickRepo]);
  /** What ⌘D opens: the preset without a command, else the first one. */
  const shellPreset = presets.find((p) => p.command.length === 0) ?? presets[0];

  /** A quick action for the active Claude tab: sent (queued while it works) or typed into its input, with variables filled in. */
  function runQuick(s: Snippet) {
    if (!active || active.command.length === 0 || active.exited) return;
    const text = fill(s.text, { branch: branchOf(active, worktrees), repo: active.repo, tab: active.title });
    if (modeOf(s) === "send") sendMonitorPrompt(active.id, text);
    else {
      invoke("pty_write", { id: active.id, data: bracketedPaste(text) }).catch((e) => setError(String(e)));
      terminals.get(active.id)?.focus();
    }
    setQuickRecent((r) => [{ at: Date.now(), name: s.name, tab: active.title }, ...r].slice(0, 10));
  }
  async function saveSnippets(next: Snippet[]) {
    try {
      applyConfig(await invoke<LoadedConfig>("save_config", { patch: { snippets: next } }));
    } catch (e) {
      setError(String(e));
    }
  }

  // Review comments go to a Claude tab in the same worktree as the Changes panel: the active one if it fits, else the first.
  const changesPath = active ? tabDir(active) : repo;
  const reviewTarget = claudeTabs.find((t) => t.id === activeId && tabDir(t) === changesPath) ?? claudeTabs.find((t) => tabDir(t) === changesPath);
  /** Pastes a prompt into the Changes panel's worktree Claude tab; with none, opens one there and pastes it once Claude is up. */
  function askClaude(text: string) {
    if (reviewTarget) return sendReview(text);
    const owner = active ? active.repo : repo;
    if (!changesPath || !owner) return;
    const wt = worktrees[owner]?.find((w) => w.path === changesPath);
    const preset = presets.find((p) => isClaudeCommand(p.command)) ?? { name: "Claude", command: ["claude"] };
    const id = addTab(preset, owner, wt?.isMain ? null : changesPath);
    pendingPrompts.current[id] = text;
  }
  function sendReview(text: string) {
    if (!reviewTarget) return;
    invoke("pty_write", { id: reviewTarget.id, data: bracketedPaste(text) }).catch((e) => setError(String(e)));
    selectTab(reviewTarget);
    terminals.get(reviewTarget.id)?.focus();
  }

  // Branch of the active tab's worktree, for the top bar.
  const activeWorktree = active && repo ? worktrees[repo]?.find((w) => w.path === (tabDir(active) ?? "")) : undefined;
  const branch = (activeWorktree ?? (repo ? worktrees[repo]?.find((w) => w.isMain) : undefined))?.branch ?? null;
  const { visible, tree, shape, boxRef, hintRef, movePane, swapPanes, visibleRef, gridRef } = usePaneGrid(
    tabs,
    shown,
    active,
    grid,
    panes,
    setPanes,
    paneTree,
    setPaneTree,
  );
  const { drag, sideDrag, startPaneDrag, dragFromSidebar } = usePaneDrag({
    grid,
    panes,
    visibleRef,
    setPanes,
    setTabs,
    setGrid,
    setView,
    setRepo,
    setActiveId,
    setError,
    movePane,
    swapPanes,
    hintRef,
  });
  // Model, effort and context of the agent sessions on screen, for the pane headers and the status bar.
  const sessionInfo = useSessionInfo(visible.flatMap((t) => (agents[t.id]?.sessionId ? [agents[t.id].sessionId!] : [])));
  const infoOf = (t: Tab) => (agents[t.id]?.sessionId ? sessionInfo[agents[t.id].sessionId!] : undefined);
  useAppKeys({
    settingsOpen,
    presets,
    shellPreset,
    tabs,
    shown,
    activeId,
    active,
    repo,
    recent,
    agents,
    view,
    lastSent,
    setActiveId,
    selectTab,
    closeTab: (id) => void closeTab(id),
    splitPane,
    openAsk: () => openAsk(),
    toggleBot,
    openSettings,
    reloadApp: () => void reloadApp(),
    toggleCollapsed,
    togglePreview,
    setLaunchOpen,
    setSnippetsOpen,
    setChangesOpen,
    setNewTaskRepo,
    setJumpOpen,
    setNewPaneOpen,
    setSearchOpen,
    runQuick: (n) => {
      const s = actionsFor(snippets, active?.repo ?? null).all[n - 1];
      if (s) runQuick(s);
      return !!s;
    },
  });

  return (
    <>
      <div data-app-shell className="flex h-full flex-col bg-(--shell) text-foreground" inert={settingsOpen}>
        <div className="flex min-h-0 flex-1 [&:has(>[data-changes-full])>[data-workspace]]:hidden">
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
            listErrors={listErrors}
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
          <div data-workspace className="flex min-w-0 flex-1 flex-col">
            <TopBar
              collapsed={collapsed}
              onExpand={toggleCollapsed}
              view={view}
              onView={(v) => {
                // A terminal keeps keyboard focus under the board otherwise, and typing would reach it.
                if (v !== "terminal") (document.activeElement as HTMLElement | null)?.blur();
                setView(v);
              }}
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
              bot={botOpen}
              onToggleBot={toggleBot}
              browser={browserOpen}
              onToggleBrowser={toggleBrowser}
              phoneSim={phoneSimOpen}
              onTogglePhoneSim={togglePhoneSim}
              quick={quickOpen}
              onToggleQuick={toggleQuick}
              preview={previewOpen}
              onTogglePreview={togglePreview}
              monitorBadge={monitorBadge}
              onFanOut={() => setFanOpen(true)}
              needCount={needCount}
              busyCount={busyCount}
            />
            <HostLostBanner
              onRecover={() => {
                resetViecCaps();
                setHostEpoch((e) => e + 1);
                recoverTabs();
              }}
            />
            {untested && (
              <Alert className="rounded-none">
                <AlertDescription>
                  {tr("Claude Code {version} chưa được kiểm với ikeTerm. Trạng thái agent và hàng đợi prompt có thể sai.", { version: untested })}
                </AlertDescription>
              </Alert>
            )}
            {searchOpen && view === "terminal" && activeId && <SearchBar key={activeId} tabId={activeId} onClose={() => setSearchOpen(false)} />}
            <main className="relative min-h-0 flex-1">
              {/* `isolate` keeps xterm's z-indexed layers (the WebGL link canvas) under the Agents board, which would otherwise eat its clicks. */}
              <div
                data-pane-grid
                // under Home or Agents the terminals stay mounted: without this, Tab enters one and Enter answers a prompt nobody sees
                inert={view !== "terminal"}
                className={cn(
                  // Text selection stays inside a terminal (xterm draws its own): a drag or Select All never paints the panes' chrome.
                  "absolute inset-0 isolate p-3.5 select-none",
                  sideDrag?.grid && !sideDrag.over && "outline-2 -outline-offset-8 outline-primary outline-dashed",
                )}
              >
                <div ref={boxRef} className="relative size-full">
                  {shape && tree && <PaneDividers tree={tree} dividers={shape.dividers} onChange={setPaneTree} />}
                  {tabs.map((t) => {
                    const index = visible.findIndex((v) => v.id === t.id);
                    return (
                      <Pane
                        key={t.id}
                        tab={t}
                        index={index}
                        count={visible.length}
                        rect={shape?.panes.get(t.id) ?? FULL}
                        active={t.id === activeId}
                        grid={grid}
                        worktrees={t.repo ? (worktrees[t.repo] ?? []) : []}
                        showRepo={visible.some((v) => v.repo !== t.repo)}
                        agent={agents[t.id]}
                        usage={usage[t.id]}
                        info={infoOf(t)}
                        liveCwd={shells[t.id]?.cwd ?? null}
                        tasks={runningTasks(t.id)}
                        monitors={monitorCounts[t.id] ?? 0}
                        queued={t.id in queued}
                        trace={traces[t.id]}
                        dragging={!!drag}
                        dragged={drag?.from === t.id}
                        dropZone={drag?.over === t.id ? drag.zone : sideDrag?.over === t.id ? sideDrag.zone : null}
                        presets={presets}
                        shellPreset={shellPreset}
                        onActivate={() => setActiveId(t.id)}
                        onRename={() => setRenaming(t)}
                        onDragStart={(e) => startPaneDrag(e, t.id)}
                        onTasks={() => setTasksOpen(true)}
                        onStop={() => stopAgent(t.id)}
                        onAsk={(trace) => openAsk(trace, t.id)}
                        onTrace={(trace) => setTrace(t.id, trace)}
                        onPatch={(patch) => patchTab(t.id, patch)}
                        onClose={() => void closeTab(t.id)}
                        onSplit={(p, side) => splitPane(p, t, side)}
                        onToggleGrid={() => setGrid((g) => !g)}
                        onLeaveGrid={() => setPanes(visible.filter((v) => v.id !== t.id).map((v) => v.id))}
                      />
                    );
                  })}
                </div>
              </div>
              {view === "home" && (
                <HomeView
                  epoch={hostEpoch}
                  tabs={agentTabs}
                  agents={agents}
                  activity={activity}
                  jobs={jobs}
                  jobRuns={jobRuns}
                  gateRules={gateRules}
                  monitorBadge={monitorBadge}
                  requests={apiRequests.pending}
                  requestReads={apiRequests.reads}
                  repoOf={repoOf}
                  onStop={stopAgent}
                  onTab={selectTab}
                  onMonitor={() => !monitorOpen && toggleMonitor()}
                  onOpen={(target) => {
                    setAgentsTarget(target);
                    setView("agents");
                  }}
                />
              )}
              {view === "agents" && (
                <AgentsBoard
                  key={viecAsked}
                  initialLayout={agentsTarget?.layout}
                  onLayoutPicked={() => setAgentsTarget(null)}
                  ticketCount={ticketCount}
                  tasks={
                    <TasksView
                      openCard={agentsTarget?.layout === "tasks" ? agentsTarget.card : undefined}
                      active
                      onCount={setTicketCount}
                      repos={recent}
                      jira={config?.jira ?? null}
                      monitors={monitors.monitors}
                      lastRun={monitors.lastRun}
                      assigns={assigns}
                      onAssign={giveTicket}
                      jobs={jobs}
                      jobRuns={jobRuns}
                      tabs={agentTabs}
                      agents={agents}
                      background={background}
                      onOpenJob={(card) => {
                        const cwd = card.given?.cwd ?? card.job?.cwd ?? null;
                        const tab = tabs.find((t) => cwd !== null && tabDir(t) === cwd);
                        if (tab) {
                          selectTab(tab);
                          setView("terminal");
                        } else setError(tr("Không thấy tab của việc này. Mở lại tab ở {path}.", { path: cwd ?? "?" }));
                      }}
                      onLink={linkSession}
                      framework={framework}
                      onSaveColumns={(repo, cols) => saveFramework((fw) => ({ ...fw, boards: { ...fw.boards, [repo]: cols } }))}
                      onSaveFramework={saveFramework}
                      onMove={moveCard}
                    />
                  }
                  runs={
                    <WorkflowRunsView
                      fw={framework}
                      ready={frameworkReady && !frameworkBroken}
                      repos={recent}
                      epoch={hostEpoch}
                      target={agentsTarget?.layout === "runs" ? agentsTarget : undefined}
                    />
                  }
                  hostTasks={
                    <>
                      <ApiQueue
                        api={apiRequests}
                        fw={framework}
                        repos={recent}
                        reveal={
                          agentsTarget?.layout === "hosttasks" && agentsTarget.request ? { hostId: agentsTarget.hostId, id: agentsTarget.request } : undefined
                        }
                      />
                      <HostTasksView epoch={hostEpoch} repos={recent} target={agentsTarget?.layout === "hosttasks" ? agentsTarget : undefined} />
                    </>
                  }
                  timeline={<HostTimelineView epoch={hostEpoch} />}
                  evals={<EvalsView epoch={hostEpoch} />}
                  notes={<NotesView epoch={hostEpoch} repos={recent} />}
                  extensions={<ExtensionsView />}
                  tabs={agentTabs}
                  repo={repo}
                  activity={activity}
                  links={flowLinks}
                  onLink={linkAction}
                  onNewMonitor={() => setMonitorEdit("new")}
                  agents={agents}
                  worktrees={worktrees}
                  queued={queued}
                  onCancelQueued={dropQueued}
                  onOpen={selectTab}
                  onStop={stopAgent}
                  onSend={sendMonitorPrompt}
                  onError={setError}
                  tasksOf={runningTasks}
                  onTasks={() => setTasksOpen(true)}
                  background={background}
                  onStopBackground={(b) => void stopBackground(b)}
                  onOpenBackground={openBackground}
                  worktreeStatus={worktreeStatus}
                  listErrors={listErrors}
                  onRunWorkflow={(r) => setRunTarget({ repo: r ?? repo })}
                  gateRules={gateRules}
                  jobs={jobs}
                  jobRuns={jobRuns}
                  onJob={(job, d) => void doJob(job, d)}
                  monitoredRepos={monitoredRepos}
                  onFill={(tab, text) => {
                    selectTab(tab);
                    setView("terminal");
                    invoke("pty_write", { id: tab.id, data: bracketedPaste(text) }).catch((e) => setError(String(e)));
                    terminals.get(tab.id)?.focus();
                  }}
                  onChanges={(tab) => {
                    selectTab(tab);
                    setChangesOpen(true);
                  }}
                />
              )}
              {view === "terminal" && visible.length === 0 && (
                <EmptyWorkspace ready={ready} repo={repo} presets={presets} onAdd={(p) => addTab(p)} onOpenRepo={() => void openRepo()} />
              )}
            </main>
            {ask && <AskPanel key={ask.key} tabId={ask.tabId} selection={ask.selection} question={ask.question} cwd={ask.cwd} onClose={() => setAsk(null)} />}
          </div>
          {changesOpen && (
            <ChangesPanel
              path={changesPath}
              noFetch={worktreeStatus[changesPath ?? ""]?.noFetch}
              late={worktreeStatus[changesPath ?? ""]?.late}
              repo={active ? active.repo : repo}
              worktrees={worktrees[(active ? active.repo : repo) ?? ""] ?? []}
              target={reviewTarget ? { label: reviewTarget.title } : null}
              onSend={sendReview}
              onAskClaude={askClaude}
              onClose={() => setChangesOpen(false)}
            />
          )}
          {sessionsOpen && repo && (
            <SessionsDialog
              repo={repo}
              dir={active && active.repo === repo ? tabDir(active) : null}
              worktrees={worktrees}
              tabs={tabs}
              agents={agents}
              onOpen={selectTab}
              onResume={resumeSession}
              onClose={() => setSessionsOpen(false)}
            />
          )}
          {tasksOpen && (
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
              onOpenBackground={openBackground}
              onClose={() => setTasksOpen(false)}
            />
          )}
          {monitorOpen && (
            <MonitorPanel
              monitors={monitors}
              hostMonitors={hostMonitors}
              onEditHost={(row) => setMonitorEdit(fromHost(row.monitor, row.hostId))}
              onNew={() => setMonitorEdit("new")}
              onEdit={setMonitorEdit}
              onSend={sendInbox}
              onAssign={giveFromMonitor}
              tabsOf={monitorTabsOf}
              onClose={toggleMonitor}
            />
          )}
          {botOpen && (
            <BotPanel
              bot={bot}
              fw={framework}
              repos={recent}
              epoch={hostEpoch}
              focus={botAsked}
              onClose={toggleBot}
              onOpenItem={(card) => {
                // a terminal keeps keyboard focus under the board otherwise; WebKit leaves it there on a click of a button
                const held = document.activeElement as HTMLElement | null;
                if (!held?.closest('[data-testid="bot-panel"]')) held?.blur();
                setAgentsTarget({ layout: "tasks", card });
                setViecAsked((n) => n + 1);
                setView("agents");
              }}
            />
          )}
          {previewOpen && !settingsOpen && <PreviewPanel onClose={togglePreview} />}
          {quickOpen && !settingsOpen && (
            <QuickActionsPanel
              tab={active}
              agent={active ? agents[active.id] : undefined}
              branch={active ? branchOf(active, worktrees) : null}
              snippets={snippets}
              recent={quickRecent}
              onSave={saveSnippets}
              onRun={runQuick}
              onKey={(data) =>
                active && agents[active.id]?.status === "waiting" && invoke("pty_write", { id: active.id, data }).catch((e) => setError(String(e)))
              }
              onStop={() => active && stopAgent(active.id)}
              onClose={toggleQuick}
              workflows={quickWorkflows}
              onRunWorkflow={(workflow) => active && setRunTarget({ repo: active.repo, workflow, tabId: active.id })}
              onSkill={() => active && setSkillDlg({ job: null, tab: active })}
            />
          )}
          {phoneSimOpen && !settingsOpen && <PhoneSimPanel onClose={togglePhoneSim} />}
          {browserOpen && !settingsOpen && <BrowserPanel pids={shown.flatMap((t) => (t.pid ? [t.pid] : []))} onClose={toggleBrowser} />}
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
          sessions={background.map((b) => ({
            key: b.sessionId,
            label: b.name ?? b.sessionId.slice(0, 8),
            openable: attachable(b) || !!attachTabFor(rawTabs, b),
            open: () => openBackground(b),
          }))}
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
        {hostMonitors.webhookOf && <WebhookDialog hm={hostMonitors} />}
        {monitorEdit && (
          <MonitorDialog
            repos={recent}
            edit={monitorEdit === "new" ? null : monitorEdit}
            seed={monitorEdit === "new" ? monitorSeed : null}
            workflows={framework.workflows.filter((w) => workflowProblems(w, framework.roles).length === 0).map((w) => ({ id: w.id, name: w.name }))}
            cfg={{ jira: config?.jira ?? null, sentry: config?.sentry ?? null }}
            ready={{
              jira: toolsReady.jira && !!config?.jira,
              linear: toolsReady.linear,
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
            hosts={hostMonitors.hosts}
            onSave={async (m) => {
              // one owner: saved where it runs now first, then the copy where it ran before goes
              const was = monitorEdit === "new" ? null : monitorEdit;
              if (m.host) {
                const sent = toHost(m, { jira: config?.jira ?? null, sentry: config?.sentry ?? null }, m.host);
                const saved = await hostMonitors.save(m.host.hostId, sent);
                // a host without the cap drops the field without a word
                if (sent.webhook && !saved.webhook)
                  toast.error(tr("Host {host} chưa nhận webhook: dừng host rồi mở lại ikeTerm để cập nhật.", { host: hostMonitors.hostName(m.host.hostId) }));
                else if (saved.webhook && !saved.webhookSecret) hostMonitors.setWebhookOf({ hostId: m.host.hostId, id: saved.id });
              } else monitors.save(m);
              if (was && !was.host && m.host) monitors.remove(was.id);
              if (was?.host && was.host.hostId !== m.host?.hostId)
                await hostMonitors
                  .remove(was.host.hostId, was.host.id)
                  .catch((e) =>
                    toast.error(
                      tr("Đã lưu, nhưng chưa xoá được bản cũ trên {host}: {error}", { host: hostMonitors.hostName(was.host!.hostId), error: String(e) }),
                    ),
                  );
            }}
            onSettings={() => {
              setMonitorEdit(null);
              openSettings("integrations");
            }}
            onClose={() => (setMonitorEdit(null), setMonitorSeed(null))}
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
          <Floating aria-hidden className="pointer-events-none fixed z-50 px-2.5 py-1.5 text-xs" style={{ left: sideDrag.x + 12, top: sideDrag.y + 8 }}>
            {sideDrag.tab.title}
            <span className="ml-2 text-muted-foreground">
              {!sideDrag.grid ? tr("thả vào lưới pane") : sideDrag.over ? tr("thay pane này") : tr("thêm pane mới")}
            </span>
          </Floating>
        )}
        <QuitDialog tabs={tabs} />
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
        {statusDlg && (
          <TrackerStatusDialog
            repo={statusDlg.card.repo}
            ticket={statusDlg.card.ticket.key}
            status={statusDlg.col.setStatus}
            source={statusDlg.card.ticket.source}
            jira={config?.jira ?? null}
            onClose={() => setStatusDlg(null)}
            onDone={() => afterMove(statusDlg.card, statusDlg.col)}
          />
        )}
        {skillDlg && (
          <SkillDialog
            job={skillDlg.job}
            jobRuns={jobRuns}
            tab={skillDlg.tab}
            tabs={claudeTabs}
            onClose={() => setSkillDlg(null)}
            onFill={(tab, job, text) => (job ? typeIntoJob(job, text) : tab && typeIntoTab(tab, text))}
          />
        )}
        {closingJob && jobs.find((j) => j.id === closingJob) && (
          <CloseTicketDialog
            job={jobs.find((j) => j.id === closingJob)!}
            jobRuns={jobRuns}
            jira={config?.jira ?? null}
            source={assigns.ticketSource?.[jobs.find((j) => j.id === closingJob)!.ticket]}
            onClose={() => setClosingJob(null)}
            onFill={typeIntoJob}
            via={closeViaFor(framework, jobs.find((j) => j.id === closingJob)!.repo)}
            onVia={(v) =>
              void saveFramework((fw) => ({ ...fw, closeVia: { ...fw.closeVia, [jobs.find((j) => j.id === closingJob)!.repo]: v } })).catch((e) =>
                setError(String(e)),
              )
            }
            onClosed={(job, doneStatus) =>
              void patchJob(job.id, (j) => ({
                closed: true,
                closedAt: Date.now(),
                doneStatus,
                ticketDoneAt: Date.now(),
                checks: { ...(j.checks ?? { at: Date.now() }), ticket: { key: j.ticket, state: tr("đã đóng"), done: true, url: j.checks?.ticket?.url } },
              })).then(() => jobTrace.refresh({ ...job, closed: true }))
            }
          />
        )}
        <RunWorkflowDialog
          target={runTarget}
          repos={recent}
          claudeTabs={claudeTabs}
          onClose={() => setRunTarget(null)}
          onFetchTicket={(repo, input) => readTicket(repo, config?.jira ?? null, null, input)}
          onRun={runWorkflow}
          framework={framework}
        />
        <QuickLaunch open={launchOpen} onOpenChange={setLaunchOpen} presets={presets} repos={recent} onLaunch={addTab} />
        <StatusFooter repo={repo} branch={branch} memory={memory} busyCount={busyCount} maxBusy={maxBusy} tabCount={shown.length} />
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
          repos={recent}
          onRunWorkflow={(repo, workflow) => setRunTarget({ repo, workflow })}
          onRunOwnWorkflow={(id) => setRunTarget({ repo, choice: { source: "iketerm", id } })}
          gateRules={gateRules}
          onSaveGateRules={saveGateRules}
          framework={framework}
          onSaveFramework={saveFramework}
          onRestoreFramework={restoreFramework}
          frameworkBroken={frameworkBroken}
          jobs={jobs}
          onNewSkill={() => setSkillDlg({ job: null, tab: null })}
          statusWrites={!!assigns.statusWrites}
          onStatusWrites={(on) => void updateAssigns((s) => ({ ...s, statusWrites: on })).catch((e) => setError(String(e)))}
          onSignIn={(configDir) => {
            // A new account signs in in its own tab.
            setSettingsOpen(false);
            setView("terminal");
            addTab({ name: tr("Đăng nhập Claude"), command: ["claude", "auth", "login", "--claudeai"] }, null, null, configDir);
          }}
        />
      )}
      <ConfirmHost />
      <Toaster>
        <RecordsNotice ask={keepsRecords} epoch={hostEpoch} onOpen={() => openSettings("agent")} />
      </Toaster>
    </>
  );
}
