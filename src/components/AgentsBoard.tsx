import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { CodeBlock } from "@/components/ui/code-block";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowLeft, ChevronRight, ListX, MessageSquare, Play, Plus, Square, SquareTerminal, X as XIcon } from "lucide-react";
import { StatusPill, elapsed, queueNote, statusLabel, useNow } from "@/components/AgentStatus";
import { AgentBoard, boardTabOffered } from "@/components/agents/AgentBoard";
import { LINE_COLORS, LinkGraph, WorkflowLines } from "@/components/agents/FlowLines";
import { basename, branchOf, tabDir } from "@/lib/worktrees";
import { tail } from "@/lib/terminals";
import { promptChoices, type PromptChoices } from "@/lib/promptChoices";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import {
  eventsSince,
  linkTone,
  liveRun,
  defaultRun,
  jobRunOf,
  listGroups,
  messageLinks,
  promptSource,
  sessionColumns,
  workflowColumns,
  workflowGraph,
  type FlowCard,
  type FlowColumn,
} from "@/lib/agentFlow";
import { tr } from "@/lib/i18n";
import { useAgentList } from "@/lib/useAgentBoard";
import { toast } from "@/lib/toast";
import { QualityPanel } from "@/components/QualityPanel";
import { ConversationPane } from "@/components/Chat";
import { Segmented } from "@/components/ui/segmented";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { usePanelWidth } from "@/lib/panelWidth";
import { attachable } from "@/lib/attach";
import { JobBar, JobButtons, JobStrip, jobLabel, jobQuote, jobView, manualWaiting, needsYouJob, type JobView } from "@/components/JobPanel";
import { activeGate, type GateRule, type GateView } from "@/lib/gates";
import { jobInTab, type Job, type JobDo, type RunLike } from "@/lib/jobs";
import { usePoll } from "@/lib/tracking";
import { quality } from "@/lib/trace";
import { cn } from "@/lib/utils";
import {
  needsYou,
  type Activity,
  type AgentInfo,
  type BackgroundSession,
  type FlowLink,
  type FlowState,
  type SessionDigest,
  type Tab,
  type Worktree,
  type WorktreeStatus,
} from "@/types";

type Props = {
  /** Claude tabs of every repo. */
  tabs: Tab[];
  /** The repo picked in the sidebar: the "this repo" scope. */
  repo: string | null;
  agents: Record<string, AgentInfo>;
  worktrees: Record<string, Worktree[]>;
  queued: Record<string, string>;
  /** Subagents, background commands and Workflow runs per session id. */
  activity: Record<string, Activity>;
  /** Monitor links (outside source → session, agent → agent). SendMessage links are read here from the transcripts. */
  links?: FlowLink[];
  /** Sends a monitor's held events, turns it on or off, or opens it in the editor. */
  onLink?: (monitorId: string, action: "send" | "toggle" | "edit") => void;
  onNewMonitor?: () => void;
  onOpen: (tab: Tab) => void;
  onStop: (id: string) => void;
  /** Sends a prompt to a tab now when it is idle, else queues it. */
  onSend: (id: string, prompt: string) => void;
  onError: (message: string) => void;
  /** Running background commands and subagents of a tab. */
  tasksOf?: (id: string) => number;
  onTasks?: () => void;
  /** `--bg` sessions no tab runs: cards on the board. */
  background?: BackgroundSession[];
  onStopBackground?: (session: BackgroundSession) => void;
  /** Opens the session as a tab (`claude attach <id>`). */
  onOpenBackground?: (session: BackgroundSession) => void;
  /** Changed files and ahead count by worktree path: an idle tab with either waits for review. */
  worktreeStatus?: Record<string, WorktreeStatus>;
  /** Drops a tab's queued prompt, so it is never sent. */
  onCancelQueued?: (id: string) => void;
  /** Opens the Changes panel of a tab's worktree. */
  onChanges?: (tab: Tab) => void;
  /** Opens the run-workflow dialog, on the repo of the "this repo" scope when there is one. */
  onRunWorkflow?: (repo: string | null) => void;
  /** The user's gate rules: a session whose newest workflow run returned a gate waits for them. */
  gateRules?: GateRule[];
  /** Opens a tab and types the text into its input, without sending it: an approval must be the user's own words. */
  onFill?: (tab: Tab, text: string) => void;
  /** Jobs of ikeTerm's own workflows, and every Workflow run they read their stages from. */
  jobs?: Job[];
  jobRuns?: RunLike[];
  onJob?: (job: Job, d: JobDo) => void;
  /** The Tasks pane (tickets to give to agents), shown as one of the board's ways of looking. */
  tasks?: ReactNode;
  /** The workflow runs pane (runs the host holds), shown as one of the board's ways of looking. */
  runs?: ReactNode;
  /** The Tasks pane of a host (this machine's or a remote one), shown as one of the board's ways of looking. */
  hostTasks?: ReactNode;
  /** The host's event log with the cost of its runs (IKE-197). */
  timeline?: ReactNode;
  /** Figures of the runs a host keeps (IKE-241). */
  evals?: ReactNode;
  /** The notes a host keeps for each repo (IKE-242). */
  notes?: ReactNode;
  /** Agents › Extensions: the panels extensions show as cards of their own (G4). */
  extensions?: ReactNode;
  /** Tickets the Tasks pane has read, for the count on its button; null until the user has opened it once. */
  ticketCount?: number | null;
  /** Repos that have a running Monitor of kind issue, review or ci: the others get the button that makes one. */
  monitoredRepos?: string[];
};

/** When the session's latest prompt was sent, from its transcript (ms), or null. */
const lastPromptAt = (d: SessionDigest | undefined) => {
  const times = (d?.runs ?? []).map((r) => Date.parse(r.started)).filter((t) => !Number.isNaN(t));
  return times.length ? Math.max(...times) : null;
};

type Column = "you" | "run" | "review" | "done";
const COLUMNS: { key: Column; title: string; dot: string; empty: string }[] = [
  { key: "you", title: "Cần bạn", dot: "bg-state-waiting", empty: "Không ai chờ bạn" },
  { key: "run", title: "Đang chạy", dot: "bg-state-busy", empty: "Không agent nào đang chạy" },
  { key: "review", title: "Chờ review", dot: "bg-state-shell", empty: "Không có thay đổi chờ xem" },
  { key: "done", title: "Xong", dot: "bg-muted-foreground", empty: "Chưa có" },
];
/** The badge look of each board column, for the column name on a list row. */
const COLUMN_BADGE: Record<Column, "waiting" | "busy" | "shell" | "outline"> = { you: "waiting", run: "busy", review: "shell", done: "outline" };
const LAYOUT_KEY = "iketerm.agentsLayout";
const SCOPE_KEY = "iketerm.agentsScope";
const HIDE_IDLE_KEY = "iketerm.agentsHideIdle";

const POLL_MS = 2000;
/** Prompts the overview bar shows for a session without a Workflow run. */
const BAR_TURNS = 14;
/** "Hide idle" hides a session idle for longer than this. */
const IDLE_HIDE_MS = 60 * 60_000;

const STATE_BAR: Record<FlowState, string> = {
  running: "bg-state-busy motion-safe:animate-pulse",
  done: "bg-state-busy/45",
  failed: "bg-state-error",
  stopped: "bg-muted-foreground/45",
  queued: "bg-border",
};
const stateLabel = (s: FlowState) => ({ running: tr("Đang chạy"), done: tr("Xong"), failed: tr("Lỗi"), stopped: tr("Đã dừng"), queued: tr("Chưa chạy") })[s];
const kilo = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
const duration = (ms: number) => (ms >= 60_000 ? tr("{n} phút", { n: Math.round(ms / 60_000) }) : `${Math.max(1, Math.round(ms / 1000))}s`);
/** Waiting first, then working, then idle: the order a session needs attention in. */
const rank = (a: AgentInfo | undefined) => (needsYou(a) ? 0 : a && a.status !== "idle" ? 1 : 2);

/** How long the tab has been in its state, and which: "chờ 12 phút", "chạy 3 phút", "rảnh 1 giờ". Nothing when exited. */
const timeLabel = (t: Tab, a: AgentInfo | undefined, now: number) => {
  const e = elapsed(a?.since, now);
  if (!e || t.exited) return "";
  return needsYou(a) ? tr("chờ {time}", { time: e }) : rank(a) === 1 ? tr("chạy {time}", { time: e }) : tr("rảnh {time}", { time: e });
};

/** The worktree folder's name, when the tab runs in a worktree that is not the repo's main one and the name is not the branch. */
const worktreeName = (t: Tab, worktrees: Record<string, Worktree[]>) => {
  const dir = tabDir(t);
  if (!dir || !t.repo || dir === t.repo) return null;
  const name = basename(dir);
  return name && name !== branchOf(t, worktrees) ? name : null;
};

/** The status dot of a tab: exited red, waiting amber, background command blue, busy green, else grey. */
const dotOf = (t: Tab, a: AgentInfo | undefined) =>
  t.exited
    ? "bg-state-error"
    : needsYou(a)
      ? "bg-state-waiting"
      : a?.status === "shell"
        ? "bg-state-shell"
        : rank(a) === 1
          ? "bg-state-busy"
          : "bg-muted-foreground";

/** The flow of one session as small blocks: a Workflow run's phases, else its prompts, coloured by who sent each. */
/** The last lines of a tab's terminal. Re-read every 2s, since terminal output does not re-render the board. */
function TailLines({ id, n = 3, className }: { id: string; n?: number; className?: string }) {
  const [lines, setLines] = useState(() => tail(id, n));
  useEffect(() => {
    const timer = setInterval(
      () =>
        setLines((old) => {
          const next = tail(id, n);
          return next.join("\n") === old.join("\n") ? old : next;
        }),
      2000,
    );
    return () => clearInterval(timer);
  }, [id, n]);
  if (lines.length === 0) return null;
  return (
    <span
      data-testid="agent-tail"
      className={cn(
        "mt-1.5 block overflow-hidden rounded-md bg-muted/40 px-2 py-1 font-mono text-(length:--text-caption) leading-snug whitespace-pre text-muted-foreground",
        className,
      )}
    >
      {lines.map((l, i) => (
        <span key={i} className="block truncate">
          {l}
        </span>
      ))}
    </span>
  );
}

/** A run's name for people: an ikeTerm job's stage run reads "Job: <workflow> · chặng N" instead of `ike-<job>-<n>`. */
function runName(r: { id: string; name: string }, job?: Job | null) {
  const j = jobRunOf(r.name, job);
  if (!j) return r.name || r.id;
  if (!j.workflow) return tr("Job ikeTerm · chặng {n}", { n: j.n });
  return tr("Job: {workflow} · chặng {n}", { workflow: j.workflow, n: j.n }) + (j.stage ? ` (${j.stage})` : "");
}

/** In a job's own flow, a stage run's button names only the stage: the job strip above names the workflow. */
function stageName(r: { name: string }, job?: Job | null) {
  const j = jobRunOf(r.name, job);
  return j?.workflow ? tr("Chặng {n}", { n: j.n }) + (j.stage ? ` · ${j.stage}` : "") : null;
}

function Bar({ states }: { states: string[] }) {
  return (
    <span className="flex min-w-0 gap-[3px]" aria-hidden>
      {states.map((s, i) => (
        <i
          key={i}
          className={cn(
            "h-2 min-w-1.5 flex-1 rounded-[2px]",
            states.length > 8 && "max-w-2",
            s === "ext" ? "bg-(--flow-ext)" : s === "a2a" ? "bg-transparent ring-[1.5px] ring-state-busy ring-inset" : STATE_BAR[s as FlowState],
          )}
        />
      ))}
    </span>
  );
}

const TONE_CHIP: Record<string, string> = {
  ext: "bg-(--flow-ext)/12 text-(--flow-ext)",
  a2a: "bg-state-busy/12 text-state-busy",
  msg: "bg-(--flow-msg)/14 text-(--flow-msg)",
  held: "bg-state-waiting/14 text-state-waiting",
  error: "bg-state-error/14 text-state-error",
};
const DAY = 86_400_000;

/** One link under a session row: who sends to it (←) or whom it sends to (→), coloured by the link's worst event. */
function LinkChip({ link, dir, now, onClick }: { link: FlowLink; dir: "in" | "out"; now: number; onClick: () => void }) {
  const other = dir === "in" ? link.from.label : link.to.label;
  const held = link.events.filter((e) => e.status === "held").length;
  const tone = linkTone(link);
  const label =
    link.kind === "ext"
      ? tr("← {name} · {count} event", { name: other, count: eventsSince(link, now - DAY) })
      : `${dir === "in" ? "←" : "→"} ${other}${link.when ? ` · ${link.when}` : ""}`;
  return (
    <Button
      variant="ghost"
      size="xs"
      type="button"
      title={link.name}
      onClick={onClick}
      className={cn(
        "h-auto font-normal rounded-full px-2 py-0.5 text-(length:--text-caption) whitespace-nowrap hover:brightness-110",
        TONE_CHIP[tone],
        !link.on && "opacity-50",
      )}
    >
      {link.kind === "msg" && "✉ "}
      {label}
      {held > 0 && ` · ${tr("{count} giữ", { count: held })}`}
      {tone === "error" && ` · ${tr("lỗi")}`}
      {!link.on && ` · ${tr("tắt")}`}
    </Button>
  );
}

/** Every Claude session of every repo, one row each, grouped by repo. A row opens that session's flow: the phases its
 * repo's Workflow script declares, or its prompts when the repo has no script, plus what links it to monitors and other
 * sessions. */
export function AgentsBoard(props: Props) {
  const { tabs, repo, agents, worktrees, queued, activity, onOpen, onStop, onSend, onError, tasksOf, onTasks } = props;
  const now = useNow();
  // One scope for the whole app, kept. "Repo này" without a repo picked in the sidebar means everything.
  const [saved, setSaved] = useState<"all" | "repo">(() => {
    try {
      return localStorage.getItem(SCOPE_KEY) === "repo" ? "repo" : "all";
    } catch {
      return "all";
    }
  });
  const scope: "all" | "repo" = saved === "repo" && repo !== null ? "repo" : "all";
  const setScope = (next: "all" | "repo") => {
    setSaved(next);
    try {
      localStorage.setItem(SCOPE_KEY, next);
    } catch {
      // not kept
    }
  };
  // the Agent Board tab is offered once the first read of the agent list answered a list, `forbidden` or another error; never while it is going and never for an old host (AC263)
  const agentList = useAgentList(true, { names: false });
  const offered = boardTabOffered(agentList.phase);
  const [savedLayout, setLayout] = useState<
    "list" | "board" | "quality" | "tasks" | "runs" | "hosttasks" | "timeline" | "evals" | "notes" | "extensions" | "agents"
  >(() => {
    try {
      const saved = localStorage.getItem(LAYOUT_KEY);
      return saved === "list" ||
        saved === "agents" ||
        saved === "quality" ||
        saved === "tasks" ||
        saved === "runs" ||
        saved === "hosttasks" ||
        saved === "timeline" ||
        saved === "evals" ||
        saved === "notes" ||
        saved === "extensions"
        ? saved
        : "board";
    } catch {
      return "board";
    }
  });
  // a saved "agents" that is not offered shows the board for now and keeps what is saved
  const layout = savedLayout === "agents" && !offered ? "board" : savedLayout;
  const pickLayout = (next: "list" | "board" | "quality" | "tasks" | "runs" | "hosttasks" | "timeline" | "evals" | "notes" | "extensions" | "agents") => {
    setLayout(next);
    try {
      localStorage.setItem(LAYOUT_KEY, next);
    } catch {
      // the choice is only a convenience
    }
  };
  const [hideIdle, setHideIdleState] = useState(() => {
    try {
      return localStorage.getItem(HIDE_IDLE_KEY) === "on";
    } catch {
      return false;
    }
  });
  const setHideIdle = (on: boolean) => {
    setHideIdleState(on);
    try {
      localStorage.setItem(HIDE_IDLE_KEY, on ? "on" : "off");
    } catch {
      // not kept
    }
  };
  const [selected, setSelected] = useState<{ tab: string; link: string | null; gate?: boolean } | null>(null);
  /** The waiting tab whose question pane is open beside the board. */
  const [asking, setAsking] = useState<string | null>(null);
  /** Tabs answered from the app, by the `since` of the wait they answered: their buttons rest until the agent moves on. */
  const [sent, setSent] = useState<Record<string, Sent | undefined>>({});
  // While an answer is locked the screen is re-read every second: a new prompt does not re-render the board by itself.
  const [, setTick] = useState(0);
  const locked = Object.values(sent).some(Boolean);
  useEffect(() => {
    if (!locked) return;
    const timer = setInterval(() => {
      setTick((n) => n + 1);
      // an answer older than the lock is forgotten, so the timer stops
      setSent((s) =>
        Object.values(s).some((x) => x && Date.now() - x.at >= SENT_MS)
          ? Object.fromEntries(Object.entries(s).filter(([, x]) => x && Date.now() - x.at < SENT_MS))
          : s,
      );
    }, 1000);
    return () => clearInterval(timer);
  }, [locked]);
  const [digests, setDigests] = useState<Record<string, SessionDigest>>({});
  const sessions = tabs.flatMap((t) => (agents[t.id]?.sessionId ? [[t.id, agents[t.id].sessionId!] as const] : []));
  usePoll(
    () =>
      Promise.all(
        sessions.map(([id, sessionId]) =>
          invoke<SessionDigest | null>("session_digest", { sessionId })
            .then((d) => [id, { model: d?.model ?? null, messages: d?.messages ?? [], runs: d?.runs ?? [] }] as const)
            .catch(() => [id, { model: null, messages: [], runs: [] }] as const),
        ),
      ).then(Object.fromEntries),
    (next) => setDigests((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next)),
    [sessions.join()],
    POLL_MS,
  );
  const links = useMemo(
    () => [...(props.links ?? []), ...messageLinks(tabs, agents, Object.fromEntries(Object.entries(digests).map(([id, d]) => [id, d.runs])))],
    [props.links, tabs, agents, digests],
  );
  const actOf = (t: Tab) => activity[agents[t.id]?.sessionId ?? ""];
  /** The job of ikeTerm's own workflow running in a tab: the newest one not closed, found by the tab's folder. */
  const jobOf = (t: Tab): JobView | null => {
    const at = { cwd: tabDir(t), seq: t.seq };
    const job = (props.jobs ?? []).filter((j) => !j.closed && jobInTab(j, at)).sort((a, b) => b.createdAt - a.createdAt)[0];
    return job ? jobView(job, props.jobRuns ?? []) : null;
  };
  /** The gate a tab's newest workflow run holds, by the user's rules. */
  const gateOf = (t: Tab): GateView | null =>
    t.exited || !props.gateRules?.length ? null : activeGate(props.gateRules, t.repo, actOf(t)?.workflows ?? [], lastPromptAt(digests[t.id]));
  // Claude Code's permission prompt takes 1, 2 or Esc. Status is polled, so only while still waiting: else the key lands in the input.
  // Locked while the same prompt is on screen, for a while at most: a new prompt (even with no status change between two
  // polls) or a key that did nothing gives the buttons back.
  const isSent = (id: string) => {
    const s = sent[id];
    return !!s && agents[id]?.status === "waiting" && agents[id]?.since === s.since && screenOf(id) === s.screen && Date.now() - s.at < SENT_MS;
  };
  /** Writes each piece to the waiting tab's terminal in turn: an option's number, or a pasted text and Enter. */
  const answer = async (id: string, ...data: string[]) => {
    if (agents[id]?.status !== "waiting" || isSent(id)) return;
    setSent((s) => ({ ...s, [id]: { since: agents[id]?.since, screen: screenOf(id), at: Date.now() } }));
    try {
      for (const [i, d] of data.entries()) {
        // Claude Code opens its text box after the option is picked
        if (i > 0) await new Promise((r) => setTimeout(r, 150));
        await invoke("pty_write", { id, data: d });
      }
    } catch (e) {
      setSent((s) => ({ ...s, [id]: undefined }));
      onError(String(e));
    }
  };
  const choicesOf = (id: string) => promptChoices(tail(id, 30));
  /** Allow, always or deny, as the prompt on screen numbers them when the button is clicked. */
  const answerAs = (id: string, role: PermissionRole) => {
    const key = permissionKey(choicesOf(id), role);
    if (key) void answer(id, key);
  };
  const permission = (t: Tab) => {
    if (agents[t.id]?.status !== "waiting") return null;
    const c = choicesOf(t.id);
    if (!/permission/i.test(agents[t.id]?.waitingFor ?? "") && !(c?.allow && c.deny)) return null;
    return <PermissionButtons choices={c} sent={isSent(t.id)} onAnswer={(role) => answerAs(t.id, role)} />;
  };
  const stop = (t: Tab) => {
    const a = agents[t.id];
    return (
      a &&
      !t.exited &&
      (a.status === "busy" || a.status === "shell" || needsYou(a)) && (
        <Button
          variant="ghost"
          size="icon-sm"
          className="text-muted-foreground hover:text-state-error"
          aria-label={tr("Dừng {title} trên bảng", { title: t.title })}
          title={tr("Dừng agent")}
          onClick={() => stopNow(t)}
        >
          <Square />
        </Button>
      )
    );
  };
  /** Stops at once; a toast offers to send "continue" for a few seconds, for a stop clicked by mistake. */
  const stopNow = (t: Tab) => {
    onStop(t.id);
    toast.info(tr("Đã dừng {title}", { title: t.title }), { life: 5000, action: { label: tr("Tiếp tục"), run: () => onSend(t.id, tr("tiếp tục")) } });
  };
  /** Stop while the agent works; once it is idle (done, or stopped), the same spot sends "continue": Claude Code has no resume. */
  const control = (t: Tab) => {
    const a = agents[t.id];
    if (!a || t.exited || a.status !== "idle") return stop(t);
    return (
      <Button
        variant="ghost"
        size="icon-sm"
        className="text-muted-foreground hover:text-state-busy"
        aria-label={tr("Tiếp tục {title}", { title: t.title })}
        title={t.attach ? tr("Tab attach: app không gửi prompt vào tab này") : tr("Tiếp tục")}
        disabled={!!t.attach}
        onClick={() => onSend(t.id, tr("tiếp tục"))}
      >
        <Play />
      </Button>
    );
  };

  /** "1 prompt chờ" with its cancel button, as on the tab's sidebar row. */
  const queuedChip = (t: Tab) => (
    <Badge variant="shell" title={agents[t.id] ? queueNote(agents[t.id].status) : undefined} className="gap-0.5 pr-0.5 text-xs">
      {tr("1 prompt chờ")}
      {props.onCancelQueued && (
        <Button
          variant="ghost"
          size="icon-xs"
          className="size-4 hover:bg-state-shell/25"
          aria-label={tr("Hủy prompt xếp hàng của {title}", { title: t.title })}
          title={tr("Hủy prompt xếp hàng")}
          onClick={() => props.onCancelQueued?.(t.id)}
        >
          <ListX className="size-3" />
        </Button>
      )}
    </Badge>
  );
  const background = (props.background ?? []).filter((b) => scope === "all" || (repo !== null && (b.cwd === repo || b.cwd.startsWith(repo + "/"))));
  // Tasks and quality do not need a session: only the session views show the empty state.
  if (tabs.length === 0 && background.length === 0 && (layout === "list" || layout === "board")) {
    return (
      <Empty className="absolute inset-0 bg-background">
        <EmptyHeader>
          <EmptyTitle>{tr("Chưa có agent nào")}</EmptyTitle>
          <EmptyDescription>{tr("Repo này chưa có tab Claude. Mở một tab Claude để thấy nó ở đây.")}</EmptyDescription>
        </EmptyHeader>
        {props.onRunWorkflow && (
          <Button size="sm" onClick={() => props.onRunWorkflow?.(repo)}>
            <Play />
            {tr("Chạy workflow")}
          </Button>
        )}
        <div role="group" aria-label={tr("Cách xem")} className="flex gap-2">
          {offered && (
            <Button type="button" size="sm" variant="outline" onClick={() => pickLayout("agents")}>
              {tr("Bảng agent")}
            </Button>
          )}
          {props.tasks && (
            <Button size="sm" variant="outline" onClick={() => pickLayout("tasks")}>
              {tr("Việc")}
            </Button>
          )}
          {props.runs && (
            <Button size="sm" variant="outline" onClick={() => pickLayout("runs")}>
              {tr("Quy trình")}
            </Button>
          )}
          {props.hostTasks && (
            <Button size="sm" variant="outline" onClick={() => pickLayout("hosttasks")}>
              <span data-testid="view-hosttasks">{tr("Task")}</span>
            </Button>
          )}
          {props.timeline && (
            <Button size="sm" variant="outline" onClick={() => pickLayout("timeline")}>
              {tr("Dòng thời gian")}
            </Button>
          )}
          {props.evals && (
            <Button size="sm" variant="outline" onClick={() => pickLayout("evals")}>
              {tr("Đánh giá")}
            </Button>
          )}
          {props.notes && (
            <Button size="sm" variant="outline" onClick={() => pickLayout("notes")}>
              {tr("Ghi chú")}
            </Button>
          )}
          {props.extensions && (
            <Button size="sm" variant="outline" onClick={() => pickLayout("extensions")}>
              {tr("Phần mở rộng")}
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={() => pickLayout("quality")}>
            {tr("Chất lượng")}
          </Button>
        </div>
      </Empty>
    );
  }

  const tab = tabs.find((t) => t.id === selected?.tab);
  if (tab) {
    return (
      <SessionFlow
        key={tab.id}
        tab={tab}
        agent={agents[tab.id]}
        act={actOf(tab)}
        digest={digests[tab.id]}
        links={links}
        initialLink={selected?.link ?? null}
        initialGate={!!selected?.gate}
        gate={jobOf(tab) ? null : gateOf(tab)}
        job={jobOf(tab)}
        hasMonitor={props.monitoredRepos ? props.monitoredRepos.includes(tab.repo ?? "") : true}
        onJob={(job, d) => props.onJob?.(job, d)}
        onFill={(text) => props.onFill?.(tab, text)}
        now={now}
        branch={[worktreeName(tab, worktrees), branchOf(tab, worktrees)].filter(Boolean).join(" · ")}
        queued={tab.id in queued && queuedChip(tab)}
        tasks={tasksOf?.(tab.id) ?? 0}
        onTasks={onTasks}
        onBack={() => setSelected(null)}
        onFlow={(id, link) => setSelected({ tab: id, link })}
        onSend={(text) => onSend(tab.id, text)}
        onLink={props.onLink}
        onNewMonitor={props.onNewMonitor}
        permission={permission(tab)}
        stop={control(tab)}
        open={
          <Button variant="ghost" size="icon-sm" aria-label={tr("Mở {title}", { title: tab.title })} title={tr("Mở terminal")} onClick={() => onOpen(tab)}>
            <SquareTerminal />
          </Button>
        }
      />
    );
  }

  /** The column of a tab: waiting on you, working, idle with changes to review (uncommitted or unpushed), or done. */
  const columnOf = (t: Tab): Column => {
    const a = agents[t.id];
    if (t.exited) return "done";
    if (needsYou(a) || gateOf(t) || needsYouJob(jobOf(t)) || manualWaiting(jobOf(t))) return "you";
    if (rank(a) === 1) return "run";
    const git = props.worktreeStatus?.[tabDir(t) ?? ""];
    return git && (git.changed > 0 || (git.ahead ?? 0) > 0) ? "review" : "done";
  };
  /** A tab whose agent itself waits for an answer (not a gate or a job): its card opens the question pane. */
  const asksYou = (t: Tab) => needsYou(agents[t.id]) && !gateOf(t) && !jobOf(t);
  /** The changes chip of a tab waiting for review: opens the Changes panel of its worktree. */
  const listGit = (t: Tab) => {
    const git = columnOf(t) === "review" ? props.worktreeStatus?.[tabDir(t) ?? ""] : undefined;
    return git ? (
      <Badge asChild variant="shell" className="cursor-pointer text-xs hover:bg-state-shell/25">
        <button type="button" onClick={() => props.onChanges?.(t)} title={tr("Mở panel Thay đổi")}>
          {gitNote(git)}
        </button>
      </Badge>
    ) : null;
  };
  const gitNote = (git: WorktreeStatus) =>
    [
      git.changed > 0 ? tr("{count} file chưa commit", { count: git.changed }) : "",
      (git.ahead ?? 0) > 0 ? tr("{count} commit chưa push", { count: git.ahead ?? 0 }) : "",
    ]
      .filter(Boolean)
      .join(" · ");
  const tabCard = (t: Tab) => {
    const agent = agents[t.id];
    const run = liveRun(actOf(t)?.workflows);
    const phase = run && workflowColumns(run).find((c) => c.state === "running");
    const hasTail = tail(t.id, 1).length > 0;
    const note = t.exited
      ? tr("Đã thoát")
      : needsYou(agent)
        ? (agent?.waitingFor ?? tr("Cần bạn"))
        : agent?.status === "shell"
          ? tr("Đang chờ lệnh nền")
          : phase
            ? tr("{phase} · {count} agent đang chạy", { phase: phase.title, count: phase.cards.filter((c) => c.state === "running").length })
            : hasTail
              ? ""
              : (digests[t.id]?.runs.at(-1)?.prompt ?? "");
    const git = columnOf(t) === "review" ? props.worktreeStatus?.[tabDir(t) ?? ""] : undefined;
    const jv = jobOf(t);
    const gate = jv ? null : gateOf(t);
    const ins = links.filter((l) => l.to.tabId === t.id),
      outs = links.filter((l) => l.from.tabId === t.id);
    const openFlow = (link: string | null = null, showGate = false) => setSelected({ tab: t.id, link, gate: showGate });
    const openCard = () => (asksYou(t) ? setAsking(t.id) : openFlow());
    return (
      <Card
        as="article"
        key={t.id}
        data-testid="agent-card"
        aria-label={t.title}
        className="group relative mb-1.5 flex flex-col gap-1 rounded-lg px-2.5 py-2"
        tone={needsYou(agent) || gate || needsYouJob(jv) || manualWaiting(jv) ? "warning" : "default"}
      >
        <Button
          variant="row"
          size="row"
          type="button"
          onClick={openCard}
          aria-label={tr("Xem flow của {title}", { title: t.title })}
          className="p-0 font-normal hover:bg-transparent aria-pressed:bg-transparent flex min-w-0 cursor-pointer flex-col items-stretch gap-1 text-left outline-none after:absolute after:inset-0 after:rounded-lg after:content-[''] focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <span className="flex min-w-0 items-center gap-2">
            {agent ? <StatusPill agent={agent} className="sr-only p-0" /> : null}
            <span aria-hidden className={cn("size-2 shrink-0 rounded-full", dotOf(t, agent))} />
            <span className="truncate text-(length:--text-compact) font-semibold">{t.title}</span>
            <span className="mr-14 ml-auto shrink-0 text-(length:--text-caption) text-muted-foreground tabular-nums">{timeLabel(t, agent, now)}</span>
          </span>
          <span className="flex min-w-0 gap-1.5 text-(length:--text-caption) text-muted-foreground">
            {t.repo && <span className="truncate">{basename(t.repo)}</span>}
            {worktreeName(t, worktrees) && <span className="truncate">{worktreeName(t, worktrees)}</span>}
            <span className="truncate font-mono">{(run && runName(run, jobOf(t)?.job)) || branchOf(t, worktrees) || ""}</span>
          </span>
          {gate ? (
            <>
              <span className="flex min-w-0 items-center gap-1.5 text-(length:--text-caption)">
                <Badge variant="waiting" className="border border-state-waiting/40">
                  ⛨ {gate.rule.label}
                </Badge>
                <span className="truncate font-mono text-muted-foreground">{gate.workflow}</span>
              </span>
              {gate.shown && <span className="line-clamp-3 border-l-2 border-state-waiting pl-2 text-xs text-foreground/85">{gate.shown}</span>}
            </>
          ) : (
            note && (
              <span className={cn("line-clamp-2 text-xs [overflow-wrap:anywhere]", needsYou(agent) ? "text-state-waiting" : "text-foreground/85")}>{note}</span>
            )
          )}
          <TailLines id={t.id} n={5} />
        </Button>
        {jv && (
          <span className="relative z-10 grid gap-1.5 pt-1">
            <span className="flex min-w-0 items-center gap-1.5 text-(length:--text-caption)">
              <span
                className={cn(
                  "max-w-full truncate rounded-full border px-2 py-0.5",
                  needsYouJob(jv) ? "border-state-waiting/40 bg-state-waiting/14 text-state-waiting" : "text-muted-foreground",
                )}
              >
                {jobLabel(jv)}
              </span>
              {jv.job.ticket && (
                <Badge variant="outline" className="shrink-0 border px-1.5 text-(length:--text-2xs) whitespace-nowrap text-muted-foreground">
                  {jv.job.ticket}
                </Badge>
              )}
            </span>
            <JobBar v={jv} />
            <span className="truncate text-(length:--text-2xs) text-muted-foreground">{jv.job.workflow.name}</span>
            {needsYouJob(jv) && jobQuote(jv) && (
              <span className="line-clamp-3 border-l-2 border-state-waiting pl-2 text-xs whitespace-pre-line text-foreground/85">{jobQuote(jv)}</span>
            )}
            <span className="flex flex-wrap items-center gap-1.5">
              <JobButtons v={jv} onDo={(job, d) => props.onJob?.(job, d)} />
              <Button size="xs" variant="ghost" onClick={() => openFlow()}>
                {tr("Xem job")}
              </Button>
            </span>
          </span>
        )}
        {gate && (
          <span className="relative z-10 flex flex-wrap items-center gap-1.5 pt-1">
            {gate.actions.map((a, i) => (
              <Button key={a.label} size="xs" variant={i === 0 ? "default" : "outline"} onClick={() => props.onFill?.(t, a.prompt)}>
                {a.label}…
              </Button>
            ))}
            <Button size="xs" variant="ghost" onClick={() => openFlow(null, true)}>
              {tr("Xem kết quả")}
            </Button>
          </span>
        )}
        {(permission(t) || git || ins.length + outs.length > 0 || t.id in queued) && (
          <span className="relative z-10 flex flex-wrap items-center gap-1.5 pt-1">
            {permission(t)}
            {t.id in queued && queuedChip(t)}
            {git && (
              <Badge
                asChild
                variant="shell"
                className="h-auto max-w-full cursor-pointer justify-start rounded-md text-left whitespace-normal hover:bg-state-shell/25"
              >
                <button type="button" onClick={() => props.onChanges?.(t)} title={tr("Mở panel Thay đổi")}>
                  {gitNote(git)}
                </button>
              </Badge>
            )}
            {ins.map((l) => (
              <LinkChip key={`in-${l.id}`} link={l} dir="in" now={now} onClick={() => openFlow(l.id)} />
            ))}
            {outs.map((l) => (
              <LinkChip key={`out-${l.id}`} link={l} dir="out" now={now} onClick={() => openFlow(l.id)} />
            ))}
          </span>
        )}
        {/* open-terminal and stop or continue are always in sight */}
        <span className="absolute top-1 right-1 z-10 flex items-center rounded-md bg-card">
          <Button variant="ghost" size="icon-sm" aria-label={tr("Mở {title}", { title: t.title })} title={tr("Mở terminal")} onClick={() => onOpen(t)}>
            <SquareTerminal />
          </Button>
          {control(t)}
        </span>
      </Card>
    );
  };
  const backgroundCard = (b: BackgroundSession) => {
    const name = b.name ?? b.sessionId.slice(0, 8);
    return (
      <Card
        as="article"
        key={b.sessionId}
        data-testid="agent-card"
        aria-label={name}
        className="group relative mb-1.5 flex flex-col gap-1 rounded-lg px-2.5 py-2"
      >
        <span className="flex min-w-0 items-center gap-2 pr-7">
          <span aria-hidden className={cn("size-2 shrink-0 rounded-full", b.status === "waiting" ? "bg-state-waiting" : "bg-state-busy")} />
          <span className="truncate text-(length:--text-compact) font-semibold">{name}</span>
        </span>
        <span className="flex min-w-0 items-center gap-1.5 text-(length:--text-caption) text-muted-foreground">
          <span className="truncate">{basename(b.cwd)}</span>
          <span className="rounded-chip border px-1 font-mono text-(length:--text-2xs)">--bg</span>
        </span>
        <span className="text-xs text-foreground/85">{tr("Phiên nền, không có tab")}</span>
        {props.onOpenBackground && (
          <Button
            size="xs"
            variant="outline"
            className="w-fit"
            disabled={!attachable(b)}
            title={attachable(b) ? undefined : tr("Phiên này không có id để attach.")}
            onClick={() => props.onOpenBackground?.(b)}
          >
            {tr("Mở trong tab")}
          </Button>
        )}
        {props.onStopBackground && (
          <span className="absolute top-1 right-1 flex rounded-md bg-card">
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground hover:text-state-error"
              aria-label={tr("Dừng phiên {name}", { name })}
              title={tr("Dừng phiên")}
              onClick={() => props.onStopBackground?.(b)}
            >
              <Square />
            </Button>
          </span>
        )}
      </Card>
    );
  };
  /** Four columns by state, never dragged: the state is Claude Code's and git's. The longest in its state comes first. */
  const board = () => {
    const cards = shown.map((t) => ({ column: columnOf(t), since: agents[t.id]?.since ?? Infinity, node: tabCard(t) }));
    for (const b of background) cards.push({ column: b.status === "waiting" ? "you" : "run", since: Infinity, node: backgroundCard(b) });
    return (
      <div className="grid grid-cols-4 items-start gap-3 max-lg:grid-cols-2 max-sm:grid-cols-1">
        {COLUMNS.map((c) => {
          const list = cards.filter((x) => x.column === c.key).sort((a, b) => a.since - b.since);
          return (
            <section key={c.key} aria-label={tr(c.title)} className="min-w-0 rounded-xl bg-card/60 p-1.5">
              <h2 className="flex items-center gap-2 px-2 pt-1.5 pb-2.5 text-sm font-semibold">
                <span aria-hidden className={cn("size-2 rounded-full", c.dot)} />
                {tr(c.title)}
                <span className="ml-auto text-xs font-normal text-muted-foreground">{list.length}</span>
              </h2>
              {list.length > 0 ? (
                list.map((x) => x.node)
              ) : (
                <Card tone="dashed" className="rounded-lg px-2 py-3.5 text-center text-xs text-muted-foreground">
                  {tr(c.empty)}
                </Card>
              )}
            </section>
          );
        })}
      </div>
    );
  };

  // Idle over an hour with nothing left to review (a clean worktree) and still running: hidden on request. An exited tab
  // or one with changes to review stays, so it is not forgotten.
  const idleLong = (t: Tab) => !t.exited && rank(agents[t.id]) === 2 && columnOf(t) === "done" && Date.now() - (agents[t.id]?.since ?? 0) > IDLE_HIDE_MS;
  const inScope = tabs.filter((t) => scope === "all" || t.repo === repo);
  const hiddenIdle = hideIdle ? inScope.filter(idleLong).length : 0;
  const shown = inScope.filter((t) => !(hideIdle && idleLong(t)));
  /** A count on a view's button: what waits for the user. Views with nothing waiting show none. */
  const badge = (view: string, n: number | null | undefined, tone: "waiting" | "plain" = "plain") =>
    n ? (
      <span
        data-testid={`view-count-${view}`}
        className={cn(
          "ml-1.5 rounded-full px-1.5 text-(length:--text-2xs) tabular-nums",
          tone === "waiting" ? "bg-state-waiting/20 text-state-waiting" : "bg-muted text-muted-foreground",
        )}
      >
        {n}
      </span>
    ) : null;
  const failedOpen = quality(props.jobs ?? [], now, 30, scope === "repo" ? (repo ?? undefined) : undefined).openFailed;
  const askTab = asking ? tabs.find((t) => t.id === asking && needsYou(agents[t.id])) : undefined;
  const groups = listGroups(
    shown,
    (t) => t.repo,
    columnOf,
    (t) => agents[t.id]?.since ?? 0,
  ).map((g) => ({ repo: g.repo, tabs: g.items }));
  return (
    <div className="absolute inset-0 flex bg-background">
      <div className="min-w-0 flex-1 overflow-auto p-4">
        <div className="flex flex-col gap-4">
          {/* the way of looking and its actions stay in sight while the content scrolls */}
          <div className="sticky -top-4 z-20 -mx-4 -mt-4 flex flex-wrap items-center gap-3 border-b border-transparent bg-background/95 px-4 pt-4 pb-3 backdrop-blur">
            <Segmented
              label={tr("Cách xem")}
              size="sm"
              value={layout}
              onChange={pickLayout}
              options={[
                [
                  "list",
                  <>
                    {tr("Danh sách")}
                    {badge("list", shown.length)}
                  </>,
                ],
                [
                  "board",
                  <>
                    {tr("Board")}
                    {badge("board", shown.filter((t) => columnOf(t) === "you").length, "waiting")}
                  </>,
                ],
                ...(offered ? [["agents", tr("Bảng agent")] as const] : []),
                [
                  "tasks",
                  <>
                    {tr("Việc")}
                    {badge("tasks", props.ticketCount)}
                  </>,
                ],
                ...(props.runs ? [["runs", tr("Quy trình")] as const] : []),
                ...(props.hostTasks ? [["hosttasks", <span data-testid="view-hosttasks">{tr("Task")}</span>] as const] : []),
                ...(props.timeline ? [["timeline", tr("Dòng thời gian")] as const] : []),
                ...(props.evals ? [["evals", tr("Đánh giá")] as const] : []),
                ...(props.notes ? [["notes", tr("Ghi chú")] as const] : []),
                ...(props.extensions ? [["extensions", tr("Phần mở rộng")] as const] : []),
                [
                  "quality",
                  <>
                    {tr("Chất lượng")}
                    {failedOpen > 0 && (
                      <span
                        data-testid="view-count-quality"
                        role="img"
                        aria-label={tr("{count} job lỗi chưa đóng", { count: failedOpen })}
                        className="ml-1.5 inline-block size-1.5 rounded-full bg-state-error"
                      />
                    )}
                  </>,
                ],
              ]}
            />
            {layout !== "tasks" &&
              layout !== "agents" &&
              layout !== "runs" &&
              layout !== "hosttasks" &&
              layout !== "timeline" &&
              layout !== "evals" &&
              layout !== "notes" &&
              layout !== "extensions" && (
                <>
                  <Segmented
                    label={tr("Phạm vi")}
                    size="sm"
                    value={scope}
                    onChange={setScope}
                    options={[
                      { value: "all", label: tr("Tất cả repo") },
                      { value: "repo", label: tr("Repo này"), disabled: repo === null, title: repo === null ? tr("Chọn một repo ở sidebar") : undefined },
                    ]}
                  />
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Checkbox checked={hideIdle} onCheckedChange={(v) => setHideIdle(v === true)} />
                    {tr("Ẩn session rảnh quá 1 giờ")}
                    {hiddenIdle > 0 && ` (${hiddenIdle})`}
                  </label>
                  <span className="ml-auto text-xs text-muted-foreground">{tr("{shown}/{total} session", { shown: shown.length, total: tabs.length })}</span>
                </>
              )}
            {props.onRunWorkflow && (
              <Button size="sm" onClick={() => props.onRunWorkflow?.(scope === "repo" ? repo : null)}>
                <Play data-icon="inline-start" />
                {tr("Chạy workflow")}
              </Button>
            )}
          </div>
          {layout === "list" && groups.length === 0 && <p className="text-sm text-muted-foreground">{tr("Không có session nào khớp bộ lọc.")}</p>}
          {(layout === "list" || layout === "board") && (
            <p className="text-xs text-muted-foreground">{tr("Quy trình riêng của repo hiện đúng như repo định nghĩa; ikeTerm không ép trình tự.")}</p>
          )}
          {layout === "board" && board()}
          {layout === "agents" && <AgentBoard />}
          {layout === "tasks" && props.tasks}
          {layout === "runs" && props.runs}
          {layout === "hosttasks" && props.hostTasks}
          {layout === "timeline" && props.timeline}
          {layout === "evals" && props.evals}
          {layout === "notes" && props.notes}
          {layout === "extensions" && props.extensions}
          {layout === "quality" && (
            <QualityPanel
              repo={scope === "repo" ? repo : null}
              jobs={props.jobs ?? []}
              jobRuns={props.jobRuns ?? []}
              monitoredRepos={props.monitoredRepos}
              onDo={(job, d) => props.onJob?.(job, d)}
            />
          )}
          {layout === "list" &&
            groups.map((g) => {
              const name = g.repo ? basename(g.repo) : tr("Không thuộc repo");
              const waiting = g.tabs.filter((t) => rank(agents[t.id]) === 0).length;
              const working = g.tabs.filter((t) => rank(agents[t.id]) === 1).length;
              return (
                <section key={g.repo ?? ""} aria-label={name} className="flex flex-col gap-1 rounded-xl bg-card/60 p-1.5">
                  <h2 className="flex flex-wrap items-center gap-2 px-2.5 py-2 text-sm font-semibold">
                    {name}
                    {g.repo && <span className="truncate text-xs font-normal text-muted-foreground">{g.repo}</span>}
                    <span className="ml-auto flex gap-1.5 text-xs font-normal">
                      {waiting > 0 && <Badge variant="waiting">{tr("{count} cần bạn", { count: waiting })}</Badge>}
                      {working > 0 && <Badge variant="busy">{tr("{count} đang chạy", { count: working })}</Badge>}
                    </span>
                  </h2>
                  {g.tabs.map((t) => {
                    const agent = agents[t.id];
                    const run = liveRun(actOf(t)?.workflows);
                    const turns = digests[t.id]?.runs ?? [];
                    const live = rank(agent) < 2 && !t.exited;
                    const states: string[] = run
                      ? workflowColumns(run).map((c) => c.state)
                      : turns.slice(-BAR_TURNS).map((r, i, all) => {
                          const src = promptSource(r, t.id, links).kind;
                          return i === all.length - 1 && live ? "running" : src === "you" ? "done" : src;
                        });
                    const phase = run && workflowColumns(run).find((c) => c.state === "running");
                    const gate = gateOf(t);
                    const hasTail = tail(t.id, 1).length > 0;
                    const note = t.exited
                      ? tr("Đã thoát")
                      : gate
                        ? `⛨ ${gate.rule.label}`
                        : needsYou(agent)
                          ? (agent?.waitingFor ?? tr("Cần bạn"))
                          : agent?.status === "shell"
                            ? tr("Đang chờ lệnh nền")
                            : phase
                              ? tr("{phase} · {count} agent đang chạy", { phase: phase.title, count: phase.cards.filter((c) => c.state === "running").length })
                              : hasTail
                                ? ""
                                : (turns.at(-1)?.prompt ?? "");
                    const ins = links.filter((l) => l.to.tabId === t.id),
                      outs = links.filter((l) => l.from.tabId === t.id);
                    const openFlow = (link: string | null = null) => setSelected({ tab: t.id, link });
                    const openCard = () => (asksYou(t) ? setAsking(t.id) : openFlow());
                    return (
                      <article
                        key={t.id}
                        data-testid="agent-row"
                        className={cn(
                          "relative flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg px-2.5 py-2 hover:bg-card",
                          needsYou(agent) && "bg-state-waiting/8",
                        )}
                      >
                        <Button
                          variant="row"
                          size="row"
                          type="button"
                          onClick={openCard}
                          aria-label={tr("Xem flow của {title}", { title: t.title })}
                          className="p-0 font-normal hover:bg-transparent grid min-w-0 flex-1 basis-96 cursor-pointer after:absolute after:inset-0 after:rounded-lg after:content-[''] grid-cols-[minmax(6rem,9rem)_minmax(5rem,8rem)_minmax(4rem,12rem)_1fr_auto] items-center gap-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50 max-md:grid-cols-[1fr_auto]"
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            {agent ? <StatusPill agent={agent} className="sr-only p-0" /> : null}
                            <span aria-hidden className={cn("size-2 shrink-0 rounded-full", dotOf(t, agent))} />
                            <span className="truncate text-sm font-medium">{t.title}</span>
                          </span>
                          <span className="truncate text-xs text-muted-foreground max-md:hidden">
                            {worktreeName(t, worktrees) && <span className="mr-1.5">{worktreeName(t, worktrees)}</span>}
                            <span className="font-mono">{(run && runName(run, jobOf(t)?.job)) || branchOf(t, worktrees) || ""}</span>
                          </span>
                          <span className="max-md:hidden">
                            <Bar states={states} />
                          </span>
                          <span
                            className={cn(
                              "truncate text-xs max-md:col-span-2 max-md:row-start-2",
                              needsYou(agent) ? "text-state-waiting" : "text-foreground/85",
                            )}
                          >
                            {note}
                          </span>
                          <span className="text-right text-xs whitespace-nowrap text-muted-foreground tabular-nums max-md:col-start-2 max-md:row-start-1">
                            {timeLabel(t, agent, now)}
                          </span>
                        </Button>
                        <span className="relative z-10 flex items-center gap-2">
                          <Badge data-testid="row-column" variant={COLUMN_BADGE[columnOf(t)]} className="text-xs">
                            {tr(COLUMNS.find((c) => c.key === columnOf(t))!.title)}
                          </Badge>
                          {listGit(t)}
                          {permission(t)}
                          {t.id in queued && queuedChip(t)}
                          {control(t)}
                        </span>
                        {ins.length + outs.length > 0 && (
                          <span className="relative z-10 flex basis-full flex-wrap gap-1.5 pl-4">
                            {ins.map((l) => (
                              <LinkChip key={`in-${l.id}`} link={l} dir="in" now={now} onClick={() => openFlow(l.id)} />
                            ))}
                            {outs.map((l) => (
                              <LinkChip key={`out-${l.id}`} link={l} dir="out" now={now} onClick={() => openFlow(l.id)} />
                            ))}
                          </span>
                        )}
                        <TailLines id={t.id} n={5} className="mt-0 ml-4 basis-full" />
                      </article>
                    );
                  })}
                </section>
              );
            })}
        </div>
      </div>
      {askTab && (
        <QuestionPane
          tab={askTab}
          agent={agents[askTab.id]}
          sent={isSent(askTab.id)}
          onAnswer={(...data) => void answer(askTab.id, ...data)}
          onClose={() => setAsking(null)}
          onOpen={() => onOpen(askTab)}
          onFlow={() => (setAsking(null), setSelected({ tab: askTab.id, link: null }))}
        />
      )}
    </div>
  );
}

/** Allow, always allow and deny, mapped to the prompt's own option numbers. Always is off when the prompt has no such option. */
type PermissionRole = "allow" | "always" | "deny";
/** The key for a role on this prompt: allow falls back to 1 and deny to Esc; always has no fallback, a blind 2 can be No. */
const permissionKey = (c: PromptChoices | null, role: PermissionRole) =>
  role === "allow" ? (c?.allow ?? "1") : role === "deny" ? (c?.deny ?? "\x1b") : (c?.always ?? null);
type Sent = { since: number | undefined; screen: string; at: number };
const SENT_MS = 15_000;
const screenOf = (id: string) => tail(id, 30).join("\n");

function PermissionButtons({ choices, sent, onAnswer }: { choices: PromptChoices | null; sent: boolean; onAnswer: (role: PermissionRole) => void }) {
  if (sent) {
    return (
      <span className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">{tr("Đã gửi…")}</span>
        <Button size="xs" disabled>
          {tr("Cho phép")}
        </Button>
        <Button variant="outline" size="xs" disabled>
          {tr("Luôn cho phép")}
        </Button>
        <Button variant="ghost" size="xs" disabled>
          {tr("Từ chối")}
        </Button>
      </span>
    );
  }
  const always = choices?.always ?? null;
  return (
    <span className="flex flex-wrap gap-2">
      <Button size="xs" onClick={() => onAnswer("allow")}>
        {tr("Cho phép")}
      </Button>
      <Button
        variant="outline"
        size="xs"
        disabled={!always}
        title={always ? undefined : choices ? tr("Lời nhắc này không có lựa chọn luôn cho phép") : tr("Không đọc được lựa chọn trên terminal")}
        onClick={() => always && onAnswer("always")}
      >
        {tr("Luôn cho phép")}
      </Button>
      <Button variant="ghost" size="xs" onClick={() => onAnswer("deny")}>
        {tr("Từ chối")}
      </Button>
    </span>
  );
}

/**
 * Beside the board: what a waiting agent asks, read from its terminal, with its options as buttons and a box for a typed
 * answer. A typed answer picks the prompt's "Type something" option first when it has one. Esc closes it.
 */
function QuestionPane(p: {
  tab: Tab;
  agent: AgentInfo | undefined;
  sent: boolean;
  onAnswer: (...data: string[]) => void;
  onClose: () => void;
  onOpen: () => void;
  onFlow: () => void;
}) {
  const [choices, setChoices] = useState(() => promptChoices(tail(p.tab.id, 30)));
  const [text, setText] = useState("");
  useEffect(() => {
    const timer = setInterval(() => setChoices(promptChoices(tail(p.tab.id, 30))), 1000);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && p.onClose();
    window.addEventListener("keydown", esc);
    return () => (clearInterval(timer), window.removeEventListener("keydown", esc));
  }, [p.tab.id, p.onClose]);
  const typeKey = choices?.options.find((o) => /type something|^other\b|khác/i.test(o.label))?.key;
  const send = () => {
    const t = text.trim();
    if (!t) return;
    const paste = `\x1b[200~${t}\x1b[201~`;
    p.onAnswer(...(typeKey ? [typeKey, paste, "\r"] : [paste, "\r"]));
    setText("");
  };
  const isPermission = !!(choices?.allow && choices.deny) || /permission/i.test(p.agent?.waitingFor ?? "");
  return (
    <aside
      aria-label={tr("Câu hỏi của {title}", { title: p.tab.title })}
      className="absolute top-3 right-3 bottom-3 z-30 flex w-96 flex-col gap-3 overflow-y-auto rounded-xl border bg-card p-4 shadow-2xl max-sm:inset-0 max-sm:w-full max-sm:rounded-none"
    >
      <div className="flex items-start gap-2">
        <div className="grid min-w-0 gap-0.5">
          <b className="truncate text-sm">{p.tab.title}</b>
          <span className="text-xs text-state-waiting">{p.agent?.waitingFor ?? tr("Cần bạn")}</span>
        </div>
        <Button variant="ghost" size="icon-sm" className="ml-auto" aria-label={tr("Đóng")} onClick={p.onClose}>
          <XIcon />
        </Button>
      </div>
      {choices && choices.context.length > 0 && (
        <pre className="overflow-x-auto rounded-md bg-muted/40 px-2.5 py-2 font-mono text-(length:--text-caption) whitespace-pre-wrap text-muted-foreground">
          {choices.context.join("\n")}
        </pre>
      )}
      {choices ? (
        <p className="text-sm font-semibold">{choices.question}</p>
      ) : (
        <p className="text-sm text-muted-foreground">{tr("Không đọc được lựa chọn trên terminal. Gõ câu trả lời, hoặc mở terminal.")}</p>
      )}
      {p.sent && <span className="text-xs text-muted-foreground">{tr("Đã gửi…")}</span>}
      {isPermission && (
        <PermissionButtons
          choices={choices}
          sent={p.sent}
          onAnswer={(role) => {
            const key = permissionKey(promptChoices(tail(p.tab.id, 30)), role);
            if (key) p.onAnswer(key);
          }}
        />
      )}
      {choices && (
        <div role="group" aria-label={tr("Lựa chọn")} className="grid gap-1.5">
          {choices.options.map((o) => (
            <Button
              key={o.key}
              variant="outline"
              size="sm"
              disabled={p.sent}
              className="h-auto justify-start py-1.5 text-left whitespace-normal"
              onClick={() => p.onAnswer(o.key)}
            >
              {o.key}. {o.label}
            </Button>
          ))}
        </div>
      )}
      <form
        className="grid gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <textarea
          aria-label={tr("Câu trả lời")}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
          disabled={p.sent}
          rows={3}
          placeholder={tr("Gõ câu trả lời… (Enter gửi)")}
          className="rounded-md border bg-background px-2.5 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        />
        <Button type="submit" size="sm" disabled={p.sent || !text.trim()} aria-label={tr("Gửi câu trả lời")}>
          {tr("Gửi")}
        </Button>
      </form>
      <div className="mt-auto flex gap-2">
        <Button variant="outline" size="sm" onClick={p.onOpen}>
          {tr("Mở terminal")}
        </Button>
        <Button variant="ghost" size="sm" onClick={p.onFlow}>
          {tr("Xem flow")}
        </Button>
      </div>
    </aside>
  );
}

type FlowProps = {
  tab: Tab;
  agent: AgentInfo | undefined;
  act: Activity | undefined;
  digest: SessionDigest | undefined;
  links: FlowLink[];
  initialLink: string | null;
  /** Opens on the gate's result. */
  initialGate: boolean;
  /** The gate the session's newest workflow run holds, or null. */
  gate: GateView | null;
  /** Types a prompt into the session's input for the user to read and send. */
  onFill: (text: string) => void;
  /** The job of ikeTerm's own workflow running in this tab, and its buttons. */
  job: JobView | null;
  hasMonitor?: boolean;
  onJob: (job: Job, d: JobDo) => void;
  now: number;
  branch: string | null;
  /** The queued-prompt chip with its cancel button, or nothing. */
  queued: ReactNode;
  tasks: number;
  onTasks?: () => void;
  onBack: () => void;
  /** Opens another session's flow, with one of its links picked. */
  onFlow: (tabId: string, link: string | null) => void;
  onSend: (text: string) => void;
  onLink?: Props["onLink"];
  onNewMonitor?: () => void;
  permission: ReactNode;
  stop: ReactNode;
  open: ReactNode;
};

/**
 * One session's flow. The Links strip shows what feeds it and what it feeds. The board is a column per phase of the picked
 * Workflow run, with lines between the agents, or a column per prompt with who sent it. The side drawer opens on a picked
 * card or link, or the Conversation button, and shuts on a click outside or Esc.
 */
function SessionFlow(p: FlowProps) {
  const { tab, agent, act, digest, links, now } = p;
  const runs = act?.workflows ?? [];
  const [picked, setPicked] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(p.initialLink ? `link:${p.initialLink}` : p.initialGate ? "gate" : null);
  const [chat, setChat] = useState(false);
  const [hover, setHover] = useState<string | null>(null);
  const run = runs.find((r) => r.id === (picked ?? defaultRun(runs)?.id));
  const live = !!agent && agent.status !== "idle" && !tab.exited;
  const columns: FlowColumn[] = run
    ? workflowColumns(run)
    : sessionColumns(digest?.runs ?? [], act?.subagents ?? [], act?.tasks ?? [], live, { tabId: tab.id, links });
  const edges = run ? workflowGraph(run).edges : [];
  const cards = columns.flatMap((c) => c.cards);
  const chosenCard = sel?.startsWith("card:") ? cards.find((c) => c.key === sel.slice(5)) : undefined;
  const chosenLink = sel?.startsWith("link:") ? links.find((l) => l.id === sel.slice(5)) : undefined;
  const ins = links.filter((l) => l.to.tabId === tab.id),
    outs = links.filter((l) => l.from.tabId === tab.id);
  const held = ins.reduce((n, l) => n + l.events.filter((e) => e.status === "held").length, 0);
  const showGate = sel === "gate" && !!p.gate;
  const open = !!(chosenCard || chosenLink || chat || showGate);
  const close = () => {
    setSel(null);
    setChat(false);
  };
  const drawer = useRef<HTMLElement>(null);
  // The drawer runs the whole height under the header, whatever the strips above the board take.
  const head = useRef<HTMLDivElement>(null);
  const [headH, setHeadH] = useState(48);
  useEffect(() => {
    const el = head.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHeadH(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  /** The side drawer's width: dragged from its left edge, reset by a double click, kept across restarts. */
  const { width: drawerWidth, handle: drawerHandle } = usePanelWidth("iketerm.drawerWidth", "right", 420, 300, 760);
  const board = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      // a picture opened from the conversation is a dialog in a portal, outside the drawer
      if (t.closest("[data-slot=dialog-content], [data-slot=dialog-overlay]")) return;
      if (!drawer.current?.contains(t) && !t.closest("[data-flow-card], [data-link-node], [data-drawer-toggle], svg g")) close();
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  // Brings the running column, else the newest, into view: older prompts and finished phases scroll off to the left.
  const focus = columns.findIndex((c) => c.state === "running");
  useEffect(() => {
    const el = board.current;
    const cols = el?.querySelectorAll<HTMLElement>("[data-flow-col]");
    const target = cols?.[focus < 0 ? cols.length - 1 : focus];
    if (el && target) el.scrollLeft = Math.max(0, target.offsetLeft + target.offsetWidth - el.clientWidth + 16);
  }, [focus, columns.length, run?.id]);
  const pickRun = (id: string | null) => {
    setPicked(id ?? "");
    setSel(null);
  };
  const pickCard = (key: string) => setSel((s) => (s === `card:${key}` ? null : `card:${key}`));
  const pickLink = (id: string) => setSel((s) => (s === `link:${id}` ? null : `link:${id}`));
  const runLabel = (s: string) => (s === "running" ? tr("Đang chạy") : s === "completed" ? tr("Xong") : s === "stopped" ? tr("Đã dừng") : tr("Lỗi"));
  return (
    <div className="absolute inset-0 flex flex-col bg-background">
      <div ref={head} className="flex flex-wrap items-center gap-2.5 border-b px-4 py-2.5">
        <Button variant="ghost" size="sm" onClick={p.onBack}>
          <ArrowLeft data-icon="inline-start" />
          {tr("Tổng quan")}
        </Button>
        <h2 className="truncate text-sm font-medium">{tab.title}</h2>
        <span className="truncate text-xs text-muted-foreground">{[tab.repo && basename(tab.repo), p.branch].filter(Boolean).join(" · ")}</span>
        {tab.exited ? (
          <Badge variant="error" className="text-xs">
            {tr("Đã thoát")}
          </Badge>
        ) : (
          agent && <StatusPill agent={agent} className="text-xs" />
        )}
        {p.queued}
        {p.tasks > 0 && (
          <Badge asChild variant="busy" className="cursor-pointer hover:bg-state-busy/25">
            <button type="button" title={tr("Lệnh nền và subagent đang chạy. Bấm để xem và dừng.")} onClick={p.onTasks}>
              {tr("{count} tác vụ nền", { count: p.tasks })}
            </button>
          </Badge>
        )}
        <span className="ml-auto flex flex-wrap items-center gap-2">
          {needsYou(agent) && agent?.waitingFor && <span className="max-w-64 truncate text-xs text-state-waiting">{agent.waitingFor}</span>}
          {p.permission}
          <Button
            variant={chat ? "secondary" : "outline"}
            size="sm"
            data-drawer-toggle
            aria-pressed={chat}
            onClick={() => {
              setChat((c) => !c);
              setSel(null);
            }}
          >
            <MessageSquare data-icon="inline-start" />
            {tr("Hội thoại")}
          </Button>
          {p.stop}
          {p.open}
        </span>
      </div>
      {p.job && <JobStrip v={p.job} onDo={p.onJob} hasMonitor={p.hasMonitor} />}
      {p.gate && (
        <div role="group" aria-label={tr("Gate")} className="flex flex-wrap items-center gap-2 px-4 pt-2.5 text-xs">
          <span className="text-muted-foreground">Gate</span>
          <Badge variant="waiting" className="border border-state-waiting/40">
            ⛨ {p.gate.rule.label}
          </Badge>
          {p.gate.actions.map((a, i) => (
            <Button key={a.label} size="xs" variant={i === 0 ? "default" : "outline"} onClick={() => p.onFill(a.prompt)}>
              {a.label}…
            </Button>
          ))}
          <Button size="xs" variant="ghost" data-drawer-toggle aria-pressed={showGate} onClick={() => setSel((s) => (s === "gate" ? null : "gate"))}>
            {tr("Xem kết quả")}
          </Button>
        </div>
      )}
      <div role="group" aria-label={tr("Luồng")} className="flex flex-wrap items-center gap-2 px-4 pt-2.5 text-xs">
        <Button size="xs" variant={run ? "outline" : "default"} aria-pressed={!run} onClick={() => pickRun(null)}>
          {tr("Agent con")}
        </Button>
        {runs.map((r) => (
          <Button
            key={r.id}
            size="xs"
            variant={r === run ? "default" : "outline"}
            aria-pressed={r === run}
            title={r.summary || undefined}
            onClick={() => pickRun(r.id)}
          >
            {stageName(r, p.job?.job) ?? runName(r, p.job?.job)} · {runLabel(r.status)}
          </Button>
        ))}
        <span className="ml-auto text-muted-foreground">
          {run
            ? jobRunOf(run.name, p.job?.job)
              ? tr("Bước của {name}, do ikeTerm sinh từ workflow của job", { name: stageName(run, p.job?.job) ?? runName(run, p.job?.job) })
              : tr("Phase do workflow {name} của repo khai báo", { name: run.name || run.id })
            : tr("Không có workflow: mỗi cột là một prompt đã mở agent con")}
        </span>
      </div>
      <Collapsible asChild defaultOpen={ins.length + outs.length > 0}>
        <Card className="group mx-4 mt-2.5 bg-card/40">
          <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-xs">
            <CollapsibleTrigger className="flex cursor-pointer flex-wrap items-center gap-2 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
              <ChevronRight className="size-3.5 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />
              <b className="font-medium">{tr("Liên kết")}</b>
              <span className="text-muted-foreground">
                {tr("{ins} vào · {outs} ra · {count} event 24 giờ", {
                  ins: ins.length,
                  outs: outs.length,
                  count: [...ins, ...outs].reduce((n, l) => n + eventsSince(l, now - DAY), 0),
                })}
              </span>
              {held > 0 && <Badge variant="waiting">{tr("{count} event giữ chờ bạn", { count: held })}</Badge>}
            </CollapsibleTrigger>
            {p.onNewMonitor && (
              <Button size="xs" variant="outline" className="ml-auto" onClick={() => p.onNewMonitor?.()}>
                <Plus data-icon="inline-start" />
                {tr("Monitor cho session này")}
              </Button>
            )}
          </div>
          <CollapsibleContent className="px-2 pb-2">
            <LinkGraph
              me={{
                title: tab.title,
                sub: agent?.waitingFor ?? (agent ? statusLabel(agent.status) : ""),
                dot: needsYou(agent) ? "var(--color-state-waiting)" : live ? "var(--color-state-busy)" : "var(--color-muted-foreground)",
              }}
              ins={ins}
              outs={outs}
              picked={chosenLink?.id ?? null}
              now={now}
              onPick={pickLink}
            />
          </CollapsibleContent>
        </Card>
      </Collapsible>
      <div className="min-h-0 flex-1 overflow-hidden">
        <div ref={board} className={cn("relative flex h-full min-w-0 items-start overflow-auto px-4 pt-2.5 pb-16", run ? "gap-12" : "gap-3")}>
          {columns.length === 0 && (
            <p className="text-sm text-muted-foreground">
              {tr("Chưa có agent con, workflow hay liên kết nào. Lời bạn nhắn trong terminal nằm ở dải Hội thoại.")}
            </p>
          )}
          {columns.map((c, i) => (
            <section
              key={`${i}-${c.title}`}
              data-flow-col
              aria-label={c.title || tr("Đang chạy")}
              className="flex w-60 shrink-0 flex-col gap-2 rounded-xl bg-card/60 p-2.5"
            >
              <h3 className="flex items-start gap-2 px-1 text-xs font-medium text-muted-foreground">
                <span aria-hidden className={cn("mt-1 size-2 shrink-0 rounded-full", STATE_BAR[c.state])} />
                <span className="line-clamp-2 wrap-anywhere" title={c.title}>
                  {run || !c.title ? c.title : `#${i + 1} ${c.title}`}
                </span>
                <span className="ml-auto shrink-0">{c.cards.length}</span>
              </h3>
              {c.source &&
                (c.source.kind === "you" ? (
                  <span className="rounded-md bg-card px-2 py-1 text-(length:--text-caption) text-muted-foreground">{tr("Bạn gõ")}</span>
                ) : (
                  <Button
                    variant="ghost"
                    size="xs"
                    type="button"
                    data-link-node={c.source.linkId}
                    onClick={() => c.source?.linkId && pickLink(c.source.linkId)}
                    className={cn(
                      "h-auto justify-start font-normal truncate rounded-md px-2 py-1 text-left text-(length:--text-caption)",
                      c.source.kind === "a2a" ? TONE_CHIP.a2a : TONE_CHIP.ext,
                    )}
                    title={c.source.text}
                  >
                    ← {c.source.text}
                  </Button>
                ))}
              {c.cards.map((k) => (
                <FlowCardView key={k.key} card={k} selected={sel === `card:${k.key}`} onClick={() => pickCard(k.key)} onHover={run ? setHover : undefined} />
              ))}
            </section>
          ))}
          {p.gate && run?.id === p.gate.runId && (
            <Card
              as="section"
              tone="warning"
              size="sm"
              data-flow-col
              aria-label={tr("Gate")}
              className="flex w-60 shrink-0 flex-col gap-1 border-dashed text-xs"
            >
              <b className="text-state-waiting">⛨ {p.gate.rule.label}</b>
              <span className="text-muted-foreground">{tr("chờ bạn · run {id}", { id: p.gate.runId })}</span>
              {p.gate.shown && <span className="line-clamp-4 border-l-2 border-state-waiting pl-2">{p.gate.shown}</span>}
            </Card>
          )}
          {run && (
            <WorkflowLines
              edges={edges}
              focus={hover ?? (chosenCard?.key || null)}
              layout={columns.map((c) => c.cards.map((k) => `${k.key}:${k.state}`).join(",")).join("|")}
            />
          )}
        </div>
        {run && (
          <div className="pointer-events-none absolute right-4 bottom-2 left-4 flex flex-wrap gap-4 text-(length:--text-caption) text-muted-foreground">
            {(
              [
                ["next", tr("chuyển kết quả")],
                ["retry", tr("thử lại sau lỗi")],
                ["loop", tr("vòng lặp quay lại")],
                ["live", tr("đang chạy")],
              ] as const
            ).map(([k, label]) => (
              <span key={k} className="inline-flex items-center gap-1.5">
                <i className="inline-block h-[3px] w-5 rounded" style={{ background: `linear-gradient(90deg, ${LINE_COLORS[k][0]}, ${LINE_COLORS[k][1]})` }} />
                {label}
              </span>
            ))}
          </div>
        )}
        <aside
          ref={drawer}
          aria-label={tr("Chi tiết")}
          aria-hidden={!open}
          style={{ width: drawerWidth, top: headH }}
          className={cn(
            "absolute right-0 bottom-0 z-30 flex max-w-full flex-col gap-3 border-l bg-sidebar p-4 shadow-2xl transition-transform duration-200",
            // the conversation keeps its own scroll; the other details scroll as a whole
            showGate || chosenLink || chosenCard ? "overflow-auto" : "overflow-hidden",
            open ? "translate-x-0" : "invisible translate-x-full",
          )}
        >
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label={tr("Đổi độ rộng ngăn chi tiết")}
            {...drawerHandle}
            className="absolute inset-y-0 left-0 z-10 w-1.5 cursor-col-resize touch-none after:pointer-events-none after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 hover:after:bg-ring active:after:bg-ring"
          />
          {showGate && p.gate ? (
            <GateDetail gate={p.gate} onClose={close} onFill={p.onFill} />
          ) : chosenLink ? (
            <LinkDetail link={chosenLink} tabId={tab.id} now={now} onClose={close} onLink={p.onLink} onFlow={p.onFlow} />
          ) : chosenCard ? (
            <CardDetail
              card={chosenCard}
              edges={edges}
              cards={cards}
              link={links.find((l) => l.id === chosenCard.linkId)}
              onClose={close}
              onPickCard={(key) => setSel(`card:${key}`)}
              onPickLink={(id) => setSel(`link:${id}`)}
            />
          ) : (
            open && (
              <ConversationPane
                tabId={tab.id}
                sessionId={agent?.sessionId ?? tab.sessionId ?? null}
                title={tab.title}
                messages={digest?.messages ?? []}
                busy={agent?.status === "busy" && !tab.exited}
                state={
                  tab.exited ? (
                    <Badge variant="error">{tr("Đã thoát")}</Badge>
                  ) : agent ? (
                    <>
                      <StatusPill agent={agent} className="text-xs" />
                      {agent.waitingFor && <span className="truncate text-muted-foreground">{agent.waitingFor}</span>}
                    </>
                  ) : null
                }
                permission={p.permission}
                stop={p.stop}
                canSend={!tab.exited && !tab.attach}
                onSend={p.onSend}
                onClose={close}
              />
            )
          )}
        </aside>
      </div>
    </div>
  );
}

function FlowCardView({
  card,
  selected,
  onClick,
  onHover,
}: {
  card: FlowCard;
  selected: boolean;
  onClick: () => void;
  onHover?: (key: string | null) => void;
}) {
  const stats = [card.tokens ? `${kilo(card.tokens)} tok` : "", card.durationMs ? duration(card.durationMs) : ""].filter(Boolean).join(" · ");
  const kind = card.kind === "main" ? tr("Agent chính") : card.kind === "send" ? "SendMessage" : card.kind === "handoff" ? tr("→ chuyển tiếp") : card.type;
  return (
    <Button
      variant="card"
      size="row"
      type="button"
      data-testid="flow-card"
      data-flow-card={card.key}
      aria-pressed={selected}
      onClick={onClick}
      onMouseEnter={onHover && (() => onHover(card.key))}
      onMouseLeave={onHover && (() => onHover(null))}
      className={cn(
        "relative z-30 rounded-lg p-2.5 transition-[border-color,box-shadow,transform] hover:-translate-y-px hover:shadow-lg focus-visible:ring-2 focus-visible:ring-ring/50 aria-pressed:bg-card",
        card.kind === "main" && "border-l-[3px] border-l-primary/70",
        card.kind === "send" && "border-(--flow-msg)/55",
        card.kind === "handoff" && "border-dashed border-state-busy/55",
        card.state === "failed" && "border-state-error/50",
        card.state === "running" && "border-state-busy/55 shadow-[0_0_0_3px] shadow-state-busy/12",
      )}
    >
      <span className="max-w-full truncate font-mono text-(length:--text-caption) text-muted-foreground">
        {kind}
        {card.round ? ` · ${tr("vòng {n}", { n: card.round })}` : ""}
        {card.attempt && card.attempt > 1 ? ` · ${tr("lần {n}", { n: card.attempt })}` : ""}
      </span>
      <span className="line-clamp-2 text-sm wrap-anywhere">{card.title}</span>
      {card.last && <span className="max-w-full truncate text-(length:--text-caption) text-muted-foreground">⏺ {card.last}</span>}
      <span className="flex items-center gap-2 text-(length:--text-caption) text-muted-foreground">
        <span
          className={cn(
            "rounded-full px-1.5",
            card.state === "running" && "bg-state-busy/15 text-state-busy",
            card.state === "failed" && "bg-state-error/15 text-state-error",
          )}
        >
          {stateLabel(card.state)}
        </span>
        <span className="ml-auto tabular-nums">{stats || card.model}</span>
      </span>
    </Button>
  );
}

const Block = ({ label, text }: { label: string; text: string | null | undefined }) =>
  text ? (
    <div className="flex flex-col gap-1">
      <span className="text-(length:--text-caption) tracking-wide text-muted-foreground uppercase">{label}</span>
      <p className="rounded-md bg-terminal px-2.5 py-2 text-xs break-words whitespace-pre-wrap">{text}</p>
    </div>
  ) : null;

function Head({ title, onClose }: { title: string; onClose: () => void }) {
  return (
    <div className="flex items-start gap-2">
      <h3 className="min-w-0 flex-1 text-sm font-medium break-words">{title}</h3>
      <Button variant="ghost" size="xs" onClick={onClose}>
        {tr("Đóng")}
      </Button>
    </div>
  );
}

function CardDetail(props: {
  card: FlowCard;
  edges: ReturnType<typeof workflowGraph>["edges"];
  cards: FlowCard[];
  link: FlowLink | undefined;
  onClose: () => void;
  onPickCard: (key: string) => void;
  onPickLink: (id: string) => void;
}) {
  const { card } = props;
  const facts = [
    card.kind === "main" ? tr("Agent chính") : card.type,
    card.model,
    stateLabel(card.state),
    card.round ? tr("vòng {n}", { n: card.round }) : "",
    card.attempt && card.attempt > 1 ? tr("lần {n}", { n: card.attempt }) : "",
    card.tools ? tr("{count} tool", { count: card.tools }) : "",
    card.tokens ? `${kilo(card.tokens)} tok` : "",
    card.durationMs ? duration(card.durationMs) : "",
  ].filter(Boolean);
  const name = (key: string) => props.cards.find((c) => c.key === key)?.title ?? key;
  const from = props.edges.filter((e) => e.to === card.key),
    to = props.edges.filter((e) => e.from === card.key);
  return (
    <>
      <Head title={card.title} onClose={props.onClose} />
      <p className="text-xs text-muted-foreground">{facts.join(" · ")}</p>
      {card.kind !== "main" && <Block label={tr("Prompt")} text={card.prompt} />}
      <Block label={tr("Tool cuối")} text={card.last} />
      <Block label={tr("Kết quả")} text={card.result} />
      {from.length + to.length > 0 && (
        <div className="flex flex-col gap-1">
          <span className="text-(length:--text-caption) tracking-wide text-muted-foreground uppercase">{tr("Liên kết")}</span>
          {from.map((e) => (
            <Button key={`f-${e.from}`} variant="ghost" size="xs" className="justify-start" onClick={() => props.onPickCard(e.from)}>
              ← {tr("nhận từ {name}", { name: name(e.from) })}
            </Button>
          ))}
          {to.map((e) => (
            <Button key={`t-${e.to}`} variant="ghost" size="xs" className="justify-start" onClick={() => props.onPickCard(e.to)}>
              → {tr("chuyển cho {name}", { name: name(e.to) })}
            </Button>
          ))}
        </div>
      )}
      {props.link && (
        <Button variant="outline" size="xs" className="self-start" onClick={() => props.onPickLink(props.link!.id)}>
          {props.link.name}
        </Button>
      )}
    </>
  );
}

const STATUS_PILL: Record<string, string> = {
  sent: "bg-state-busy/14 text-state-busy",
  queued: "bg-state-shell/14 text-state-shell",
  held: "bg-state-waiting/14 text-state-waiting",
  error: "bg-state-error/14 text-state-error",
};
const statusWord = (s: string) => ({ sent: tr("đã gửi"), queued: tr("xếp hàng"), held: tr("giữ"), error: tr("lỗi") })[s] ?? s;

/** What a gate's run returned, trimmed, with the rule that matched and the buttons to prefill the next prompt. */
function GateDetail({ gate, onClose, onFill }: { gate: GateView; onClose: () => void; onFill: (text: string) => void }) {
  return (
    <>
      <div className="flex items-center gap-2">
        <h3 className="flex-1 text-sm font-medium">{tr("Kết quả của run {id}", { id: gate.runId })}</h3>
        <Button variant="ghost" size="xs" onClick={onClose}>
          {tr("Đóng")}
        </Button>
      </div>
      <dl className="grid grid-cols-[6rem_1fr] gap-x-3 gap-y-1.5 text-xs">
        <dt className="text-muted-foreground">{tr("Luật khớp")}</dt>
        <dd>
          {gate.rule.label}{" "}
          <span className="font-mono text-(length:--text-caption) text-muted-foreground">
            ({gate.rule.field} = {gate.rule.equals})
          </span>
        </dd>
        {gate.shown && (
          <>
            <dt className="text-muted-foreground">{tr("Hiện")}</dt>
            <dd className="border-l-2 border-state-waiting pl-2">{gate.shown}</dd>
          </>
        )}
      </dl>
      <CodeBlock aria-label={tr("Kết quả")} className="max-h-80 rounded-md text-(length:--text-caption) break-words">
        {JSON.stringify(gate.result, null, 2)}
      </CodeBlock>
      <p className="text-(length:--text-caption) text-muted-foreground">{tr("Kết quả dài được cắt. Chỉ để đọc trước khi duyệt.")}</p>
      <div className="flex flex-wrap gap-2">
        {gate.actions.map((a, i) => (
          <Button key={a.label} size="xs" variant={i === 0 ? "default" : "outline"} onClick={() => onFill(a.prompt)}>
            {a.label}…
          </Button>
        ))}
      </div>
    </>
  );
}

function LinkDetail(props: { link: FlowLink; tabId: string; now: number; onClose: () => void; onLink?: Props["onLink"]; onFlow: FlowProps["onFlow"] }) {
  const { link: l, now } = props;
  const kind = { ext: tr("monitor nguồn ngoài"), a2a: tr("monitor agent → agent"), msg: tr("SendMessage trong transcript") }[l.kind];
  const other = l.to.tabId === props.tabId ? l.from : l.to;
  const held = l.events.some((e) => e.status === "held");
  return (
    <>
      <Head title={l.name} onClose={props.onClose} />
      <p className="text-xs text-muted-foreground">
        {l.from.label} → {l.to.label} · {kind}
        {!l.on && ` · ${tr("đang tắt")}`}
      </p>
      <span className="text-(length:--text-caption) tracking-wide text-muted-foreground uppercase">
        {tr("{count} event trong 24 giờ", { count: eventsSince(l, now - DAY) })}
      </span>
      <ul className="flex flex-col gap-2">
        {l.events.slice(0, 30).map((e, i) => (
          <li key={i} className="grid grid-cols-[3rem_1fr_auto] items-baseline gap-2 text-xs">
            <time className="text-muted-foreground tabular-nums">{elapsed(e.at, now) || tr("vừa xong")}</time>
            <span className="break-words">{e.text}</span>
            <span className={cn("rounded-full px-1.5 text-(length:--text-caption)", STATUS_PILL[e.status])}>{statusWord(e.status)}</span>
          </li>
        ))}
        {l.events.length === 0 && <li className="text-xs text-muted-foreground">{tr("Chưa có event.")}</li>}
      </ul>
      <div className="flex flex-wrap gap-2">
        {l.monitorId && held && (
          <Button size="xs" onClick={() => props.onLink?.(l.monitorId!, "send")}>
            {tr("Gửi event giữ")}
          </Button>
        )}
        {l.monitorId && (
          <>
            <Button size="xs" variant="outline" onClick={() => props.onLink?.(l.monitorId!, "toggle")}>
              {l.on ? tr("Tắt monitor") : tr("Bật monitor")}
            </Button>
            <Button size="xs" variant="outline" onClick={() => props.onLink?.(l.monitorId!, "edit")}>
              {tr("Sửa")}
            </Button>
          </>
        )}
        {other.tabId && other.tabId !== props.tabId && (
          <Button size="xs" variant="outline" onClick={() => props.onFlow(other.tabId!, l.id)}>
            {tr("Mở flow {name}", { name: other.label })}
          </Button>
        )}
      </div>
    </>
  );
}
