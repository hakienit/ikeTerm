import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { SendHorizontal, Square } from "lucide-react";
import { StatusPill, elapsed, queueNote, useNow } from "@/components/AgentStatus";
import { branchOf } from "@/lib/worktrees";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { tr } from "@/lib/i18n";
import { tail } from "@/lib/terminals";
import { usePoll } from "@/lib/tracking";
import { cn } from "@/lib/utils";
import { needsYou, type AgentInfo, type Tab, type Worktree } from "@/types";

type Props = {
  /** Claude tabs of the selected repo. */
  tabs: Tab[];
  agents: Record<string, AgentInfo>;
  worktrees: Record<string, Worktree[]>;
  queued: Record<string, string>;
  onOpen: (tab: Tab) => void;
  onStop: (id: string) => void;
  /** Sends a prompt to a tab now when it is idle, else queues it. */
  onSend: (id: string, prompt: string) => void;
  onError: (message: string) => void;
  /** Running background commands and subagents of a tab. */
  tasksOf?: (id: string) => number;
  onTasks?: () => void;
};

const TAIL_LINES = 6;
const TAIL_MS = 2000;
/** Messages of the conversation a card shows: the last turns are enough to follow the agent. */
const CONVO_MESSAGES = 12;

type Message = { role: string; text: string };

/** The end of a session's conversation: prompts on the right, answers on the left, tool calls as short lines. */
function Conversation({ messages }: { messages: Message[] }) {
  const log = useRef<HTMLDivElement>(null);
  const last = messages.at(-1)?.text;
  // Follows the newest message inside the card only; scrollIntoView would scroll the board too.
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages.length, last]);
  return (
    <div
      ref={log}
      role="log"
      aria-label={tr("Hội thoại")}
      className="flex max-h-72 min-h-10 flex-col gap-1.5 overflow-y-auto rounded-md bg-terminal px-3 py-2.5 text-xs leading-relaxed"
    >
      {messages.map((m, i) =>
        m.role === "tool" ? (
          <div key={i} className="truncate font-mono text-[11px] text-muted-foreground" title={m.text}>
            ⏺ {m.text}
          </div>
        ) : (
          <div
            key={i}
            className={cn(
              "max-w-[92%] rounded-lg px-2.5 py-1.5 break-words whitespace-pre-wrap",
              m.role === "user" ? "self-end bg-primary/15 text-foreground" : "self-start bg-muted text-foreground",
            )}
          >
            {m.text}
          </div>
        ),
      )}
    </div>
  );
}

/** A message box on the card: Enter sends to the agent, Shift+Enter adds a line. */
function Composer({ title, disabled, onSend }: { title: string; disabled: boolean; onSend: (text: string) => void }) {
  const [text, setText] = useState("");
  const send = () => {
    if (!text.trim()) return;
    onSend(text.trim());
    setText("");
  };
  return (
    <div className="flex items-end gap-2">
      <textarea
        rows={1}
        value={text}
        disabled={disabled}
        aria-label={tr("Nhắn cho {title}", { title })}
        placeholder={tr("Nhắn cho agent… (Enter gửi, Shift+Enter xuống dòng)")}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            send();
          }
        }}
        className="field-sizing-content max-h-32 min-h-8 min-w-0 flex-1 resize-none rounded-md border bg-transparent px-2.5 py-1.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50"
      />
      <Button size="icon-sm" disabled={disabled || !text.trim()} aria-label={tr("Gửi")} onClick={send}>
        <SendHorizontal />
      </Button>
    </div>
  );
}

/** Waiting is column 0. Busy, shell and any status Claude Code adds later are column 1. Idle, and a tab with no session yet, are column 2. */
const columnOf = (a: AgentInfo | undefined) => (needsYou(a) ? 0 : a && a.status !== "idle" ? 1 : 2);

/** Every Claude tab of the repo as a card, grouped by what the agent is doing. Opening a card returns to the terminal view. */
export function AgentsBoard({ tabs, agents, worktrees, queued, onOpen, onStop, onSend, onError, tasksOf, onTasks }: Props) {
  const now = useNow();
  const columns = [
    { title: tr("Cần bạn"), dot: "bg-state-waiting" },
    { title: tr("Đang chạy"), dot: "bg-state-busy" },
    { title: tr("Rảnh"), dot: "bg-muted-foreground" },
  ];
  const [tails, setTails] = useState<Record<string, string[]>>({});
  // The terminals stay mounted while this board is up, so their buffers are readable for every tab.
  usePoll(
    () => Promise.resolve(Object.fromEntries(tabs.map((t) => [t.id, tail(t.id, TAIL_LINES)]))),
    (next) => setTails((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next)),
    [tabs.map((t) => t.id).join()],
    TAIL_MS,
  );
  // The conversation from each session's transcript; a tab with no session yet shows the end of its terminal instead.
  const [convos, setConvos] = useState<Record<string, Message[]>>({});
  const sessions = tabs.flatMap((t) => (agents[t.id]?.sessionId ? [[t.id, agents[t.id].sessionId!] as const] : []));
  usePoll(
    () =>
      Promise.all(
        sessions.map(([id, sessionId]) =>
          invoke<{ messages: Message[] } | null>("session_digest", { sessionId })
            .then((d) => [id, d?.messages.slice(-CONVO_MESSAGES) ?? []] as const)
            .catch(() => [id, []] as const),
        ),
      ).then(Object.fromEntries),
    (next) => setConvos((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next)),
    [sessions.join()],
    TAIL_MS,
  );
  // Claude Code's permission prompt takes 1, 2 or Esc. Status is polled, so only while still waiting: else the key lands in the input.
  const answer = (id: string, key: string) => {
    if (agents[id]?.status === "waiting") invoke("pty_write", { id, data: key }).catch((e) => onError(String(e)));
  };

  if (tabs.length === 0) {
    return (
      <Empty className="absolute inset-0 bg-background">
        <EmptyHeader>
          <EmptyTitle>{tr("Chưa có agent nào")}</EmptyTitle>
          <EmptyDescription>{tr("Repo này chưa có tab Claude. Mở một tab Claude để thấy nó ở đây.")}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  const sorted = [...tabs].sort((a, b) => (agents[a.id]?.since ?? Infinity) - (agents[b.id]?.since ?? Infinity));
  return (
    <div className="absolute inset-0 grid grid-cols-3 gap-4 overflow-auto bg-background p-4">
      {columns.map((col, i) => {
        const cards = sorted.filter((t) => columnOf(agents[t.id]) === i);
        return (
          <section key={col.title} aria-label={col.title} className="flex min-h-0 min-w-0 flex-col gap-3 rounded-xl bg-card/60 p-3.5">
            <h2 className="flex items-center gap-2 px-1 text-xs font-medium text-muted-foreground">
              <span className={cn("size-2 rounded-full", col.dot)} />
              {col.title} · {cards.length}
            </h2>
            {cards.map((t) => {
              const agent = agents[t.id];
              const lines = tails[t.id] ?? [];
              return (
                <article
                  key={t.id}
                  data-testid="agent-card"
                  className={cn("flex flex-col gap-3 rounded-lg border bg-card p-4", i === 0 && "border-state-waiting/50")}
                >
                  <div className="flex items-baseline gap-3">
                    <h3 className="min-w-0 flex-1 truncate text-sm font-medium">{t.title}</h3>
                    <span className="shrink-0 text-xs text-muted-foreground">{elapsed(agent?.since, now)}</span>
                  </div>
                  <p className="truncate text-xs text-muted-foreground">{[branchOf(t, worktrees), t.topic ?? agent?.name].filter(Boolean).join(" · ")}</p>
                  {i === 0 && agent?.waitingFor && <p className="truncate text-xs text-state-waiting">{agent.waitingFor}</p>}
                  {i === 0 && agent?.status === "waiting" && /permission/i.test(agent.waitingFor ?? "") && (
                    <div className="flex flex-wrap gap-2">
                      <Button size="xs" onClick={() => answer(t.id, "1")}>
                        {tr("Cho phép")}
                      </Button>
                      <Button variant="outline" size="xs" onClick={() => answer(t.id, "2")}>
                        {tr("Luôn cho phép")}
                      </Button>
                      <Button variant="ghost" size="xs" onClick={() => answer(t.id, "\x1b")}>
                        {tr("Từ chối")}
                      </Button>
                    </div>
                  )}
                  {convos[t.id]?.length ? (
                    <Conversation messages={convos[t.id]} />
                  ) : (
                    <pre className="max-h-32 min-h-10 overflow-hidden rounded-md bg-terminal px-3 py-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground">
                      {lines.length > 0 ? lines.join("\n") : tr("Chưa có output")}
                    </pre>
                  )}
                  <Composer title={t.title} disabled={t.exited} onSend={(text) => onSend(t.id, text)} />
                  <div className="flex flex-wrap items-center gap-2.5">
                    {t.exited ? (
                      <span className="rounded-full bg-state-error/15 px-2 py-0.5 text-xs text-state-error">{tr("Đã thoát")}</span>
                    ) : (
                      agent && <StatusPill agent={agent} className="text-xs" />
                    )}
                    {t.id in queued && (
                      <span title={agent ? queueNote(agent.status) : undefined} className="rounded-full bg-state-shell/15 px-2 py-0.5 text-xs text-state-shell">
                        {tr("1 prompt chờ")}
                      </span>
                    )}
                    {(tasksOf?.(t.id) ?? 0) > 0 && (
                      <button
                        type="button"
                        className="rounded-full bg-state-busy/15 px-2 py-0.5 text-xs text-state-busy hover:bg-state-busy/25"
                        title={tr("Lệnh nền và subagent đang chạy. Bấm để xem và dừng.")}
                        onClick={onTasks}
                      >
                        {tr("{count} tác vụ nền", { count: tasksOf!(t.id) })}
                      </button>
                    )}
                    <span className="ml-auto flex gap-2">
                      {agent && !t.exited && (agent.status === "busy" || agent.status === "shell" || needsYou(agent)) && (
                        <Button variant="ghost" size="sm" aria-label={tr("Dừng {title} trên bảng", { title: t.title })} onClick={() => onStop(t.id)}>
                          <Square data-icon="inline-start" />
                          {tr("Dừng")}
                        </Button>
                      )}
                      <Button variant="outline" size="sm" aria-label={tr("Mở {title}", { title: t.title })} onClick={() => onOpen(t)}>
                        {tr("Mở")}
                      </Button>
                    </span>
                  </div>
                </article>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}
