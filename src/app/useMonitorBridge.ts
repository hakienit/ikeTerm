import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { stuckNote } from "@/components/AgentStatus";
import { KIND_META, clock, everyText, monitorSummary } from "@/components/MonitorPanel";
import { basename } from "@/lib/worktrees";
import { tr } from "@/lib/i18n";
import { jiraSecret, sentrySecret, TOOL_NAME, type Line, type Monitor } from "@/lib/monitor";
import { notifyDone, notifyOn } from "@/lib/notify";
import { submitPrompt } from "@/lib/paste";
import { isClaudeCommand } from "@/lib/session";
import { useMonitors, type InboxItem } from "@/lib/useMonitors";
import type { AgentInfo, FlowLink, LoadedConfig, Preset, Tab } from "@/types";

type Deps = {
  config: LoadedConfig | null;
  presets: Preset[];
  /** Open Claude tabs of every repo. */
  claudeTabs: Tab[];
  agents: Record<string, AgentInfo>;
  queued: Record<string, string>;
  setQueued: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  addTab: (preset: Preset, target: string | null, cwd: string | null) => string;
  setError: (message: string | null) => void;
  /** A tab that must never be sent a prompt by the app: a Shell tab attached to a background session may be a plain shell. */
  noPrompt?: (tabId: string) => boolean;
  /** Gives a new issue to an agent for a monitor set to: true when it took the issue (it is then not sent as a prompt). */
  claim?: (m: Monitor, line: Line) => boolean;
};

/**
 * Monitors wired to the tabs: they fetch on a schedule and send what changed to a Claude tab (now when it is idle,
 * else queued), hold it in the inbox, or open a tab; an agent tab reaching a state fires the agent monitors. Also what
 * the sidebar, the Monitor dialog and the Office show of them.
 */
export function useMonitorBridge({ config, presets, claudeTabs, agents, queued, setQueued, addTab, setError, noPrompt, claim }: Deps) {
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
  function sendMonitorPrompt(id: string, prompt: string): "sent" | "queued" | "held" {
    // Text sent to a shell would run as a command: it is held back instead.
    if (noPrompt?.(id)) return "held";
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
      // Auto-send is the user's choice, even for a tab that skips permissions; the wizard defaults such a tab to the inbox and warns.
      if (tab) return sendMonitorPrompt(tab.id, prompt);
      const claude = presets.find((p) => isClaudeCommand(p.command));
      if (m.whenClosed !== "open" || !claude) return "held";
      const id = addTab(claude, m.repo, null);
      setQueued((q) => ({ ...q, [id]: prompt }));
      return "queued";
    },
    (m, count) => {
      if (!document.hasFocus() && notifyOn("done")) notifyDone(tr("Monitor {name}: {count} sự kiện", { name: m.name, count })).catch(console.error);
    },
    claim,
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
  const monitorTabsOf = (r: string) =>
    claudeTabs.filter((t) => t.repo === r).map((t) => ({ id: t.id, title: t.title, sessionId: agents[t.id]?.sessionId ?? null }));
  const monitorCounts: Record<string, number> = {};
  for (const m of monitors.monitors) {
    const t = m.on ? monitorTab(m) : undefined;
    if (t) monitorCounts[t.id] = (monitorCounts[t.id] ?? 0) + 1;
  }
  const monitorBadge = monitors.inbox.filter((i) => !i.read).length + Object.keys(monitors.errors).length;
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
  // Links for the Agents view: what each monitor sends from where to which session, with its events.
  const sourceTab = (m: Monitor) =>
    claudeTabs.find(
      (t) => t.repo === m.repo && (m.params.source === agents[t.id]?.sessionId || m.params.source === t.title || m.params.sourceName === t.title),
    );
  const WHEN: Record<string, string> = { idle: tr("đã xong lượt"), waiting: tr("đang cần bạn"), stuck: tr("có thể đang kẹt") };
  const flowLinks: FlowLink[] = monitors.monitors.map((m) => {
    const target = monitorTab(m);
    const src = m.kind === "agent" ? sourceTab(m) : undefined;
    return {
      id: m.id,
      monitorId: m.id,
      kind: m.kind === "agent" ? "a2a" : "ext",
      name: m.name,
      on: m.on,
      when: m.kind === "agent" ? WHEN[m.params.when ?? "idle"] : undefined,
      from:
        m.kind === "agent"
          ? { tabId: src?.id ?? null, label: src?.title ?? m.params.sourceName ?? m.params.source ?? "?", sub: tr("agent → agent") }
          : { tabId: null, label: m.name, sub: TOOL_NAME[m.tool] },
      to: { tabId: target?.id ?? null, label: target?.title ?? m.target?.name ?? "—", sub: m.deliver === "inbox" ? tr("vào hộp thư") : tr("gửi thẳng") },
      events: monitors.events
        .filter((e) => e.monitorId === m.id && e.status !== "baseline")
        .map((e) => ({ at: e.at, text: e.text, status: e.status as FlowLink["events"][number]["status"] })),
    };
  });
  /** What the Agents view asks of a monitor link. */
  function linkAction(monitorId: string, action: "send" | "toggle" | "edit") {
    const m = monitors.monitors.find((x) => x.id === monitorId);
    if (!m) return;
    if (action === "toggle") monitors.toggle(m.id);
    else if (action === "edit") setMonitorEdit(m);
    else for (const item of monitors.inbox.filter((i) => i.monitorId === m.id)) sendInbox(item);
  }
  const officeMonitorEvents = monitors.events
    .filter((e) => e.status !== "baseline")
    .slice(0, 50)
    .map((e) => {
      const m = monitors.monitors.find((x) => x.id === e.monitorId);
      return { id: e.id, monitorId: e.monitorId, text: e.text, targetId: m ? (monitorTab(m)?.id ?? null) : null, time: clock(e.at) };
    });
  return {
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
    officeMonitors,
    officeMonitorEvents,
    flowLinks,
    linkAction,
  };
}
