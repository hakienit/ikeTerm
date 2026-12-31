import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { BotMessageSquare, SendHorizontal, Square, SquarePen, X } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CodeBlock } from "@/components/ui/code-block";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupTextarea } from "@/components/ui/input-group";
import { StartDialog, type FixedRun } from "@/components/WorkflowRunsView";
import { gist, hostNote, reposLine, type BotAction } from "@/lib/bot";
import type { Framework } from "@/lib/framework";
import { tr } from "@/lib/i18n";
import { usePanelWidth } from "@/lib/panelWidth";
import type { BotState } from "@/lib/useBot";
import { LOCAL_HOST, runArgs, type WorkflowSummary } from "@/lib/workflows";

const isMac = navigator.platform.startsWith("Mac");

/** One proposal of the bot: all it would do, and its button. A Task is made, not started; a run opens the Run workflow dialog. */
function ActionCard({ a, name, done, busy, onApprove }: { a: BotAction; name?: string; done?: string; busy: boolean; onApprove: () => void }) {
  return (
    <div className="grid min-w-0 gap-1.5 rounded-lg border bg-card p-2.5" data-testid="bot-action">
      <span className="flex min-w-0 items-center gap-2">
        <Badge variant="outline" className="shrink-0">
          {a.type === "run" ? tr("Chạy quy trình") : tr("Task")}
        </Badge>
        <span className="min-w-0 truncate font-semibold">{a.type === "run" ? (name ?? a.workflow) : a.title}</span>
        {done ? (
          <span className="ml-auto shrink-0 text-muted-foreground">{done}</span>
        ) : (
          <Button size="xs" className="ml-auto shrink-0" disabled={busy} onClick={onApprove}>
            {tr("Duyệt")}
          </Button>
        )}
      </span>
      <span className="truncate font-mono text-muted-foreground" title={a.cwd}>
        {a.cwd}
        {a.type === "run" && a.ticket && ` · ${a.ticket}`}
      </span>
      <CodeBlock className="max-h-40">{a.type === "run" ? a.task : a.prompt}</CodeBlock>
    </div>
  );
}

/** The bot is answering: the same dots as an agent's chat. */
function Answering() {
  return (
    <div
      role="status"
      aria-label={tr("Bot đang trả lời")}
      className="flex items-center gap-1.5 self-start rounded-full bg-muted px-3 py-2 text-(length:--text-caption) text-muted-foreground"
    >
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="size-1.5 animate-bounce rounded-full bg-muted-foreground motion-reduce:animate-none"
          style={{ animationDelay: `${i * 120}ms` }}
        />
      ))}
    </div>
  );
}

/** The bot (Phase 7, B1): ask in plain words; what it proposes waits for the user's approval here. Its words are plain text. */
type Props = { bot: BotState; fw: Framework; repos: string[]; /** Goes up when this machine's host is replaced. */ epoch: number; focus: number };

function BotChat({ bot, fw, repos, epoch, focus }: Props) {
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  /** The card whose approval is being made: it is not approved twice. */
  const [approving, setApproving] = useState<string | null>(null);
  const [running, setRunning] = useState<{ key: string; fixed: FixedRun; what: string; workflows: WorkflowSummary[] } | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  // opened by the user (not kept open from the last launch): the box takes the keys
  useEffect(() => {
    if (focus > 0) input.current?.focus();
  }, [focus]);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [bot.turns.length, bot.busy]);
  // each time the panel opens, and when the host is replaced; no timer
  useEffect(() => bot.look(epoch), [epoch]); // eslint-disable-line react-hooks/exhaustive-deps
  /** A host that was not ready may be by now: asked again as the user turns to the box, or sends. */
  const again = () => {
    if (bot.host === "no_host" || bot.host === "unread") bot.look(epoch);
  };
  const note = hostNote(tr, bot.host, error ?? bot.error);
  const seen = reposLine(tr, repos);
  const send = () => {
    if (bot.busy || !message.trim()) return;
    again();
    void bot.ask(message, repos);
    setMessage("");
  };
  async function approve(key: string, a: BotAction) {
    if (approving) return;
    // a card kept from an earlier launch is judged again as it is approved: the folder or the workflow may be gone
    if (!repos.includes(a.cwd)) return setError(tr("thư mục {path} không phải repo bạn đã mở", { path: a.cwd }));
    setApproving(key);
    setError(null);
    try {
      if (a.type === "task") {
        const t = await invoke<{ id: string }>("task_create", { title: a.title, prompt: a.prompt, cwd: a.cwd });
        bot.markDone(key, tr("Đã tạo task {id}", { id: t.id }), { kind: "task", id: t.id, what: gist(a) });
      } else {
        const workflows = await invoke<WorkflowSummary[]>("workflow_list");
        if (!workflows.some((w) => w.id === a.workflow)) return setError(tr("không có quy trình {id}", { id: a.workflow }));
        setRunning({ key, workflows, what: gist(a), fixed: { workflow: a.workflow, task: a.task, ticket: a.ticket, cwd: a.cwd, from: tr("Bot") } });
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setApproving(null);
    }
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="bot-chat">
      <div className="grid shrink-0 gap-1.5 border-b px-4 py-2 text-xs [overflow-wrap:anywhere] text-muted-foreground">
        {bot.host === "loading" && <span role="status">{tr("Đang kiểm tra host…")}</span>}
        {note && (
          <Alert variant="warning" className="text-xs text-foreground" data-testid="bot-host-note">
            {note}
          </Alert>
        )}
        {/* 64 long names stay in a few lines */}
        {/* the keyboard reaches it to scroll it: WebKit gives a box that scrolls no focus of its own */}
        <span
          role="group"
          aria-label={seen}
          tabIndex={0}
          className="max-h-16 overflow-y-auto rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          data-testid="bot-repos"
        >
          {seen}
        </span>
        <span data-testid="bot-provider-note">{tr("Tiêu đề, tên và các tệp bot mở được gửi tới nhà cung cấp model bằng đăng nhập Claude của bạn.")}</span>
      </div>
      <div role="log" aria-label={tr("Hội thoại")} className="flex min-h-0 flex-1 flex-col gap-3 overflow-x-hidden overflow-y-auto px-4 py-4 text-xs">
        {bot.turns.length === 0 && !bot.busy && (
          <Empty className="m-auto flex-none p-0">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <BotMessageSquare />
              </EmptyMedia>
              <EmptyTitle>{tr("Hỏi bot về máy này")}</EmptyTitle>
              <EmptyDescription className="text-xs">
                {tr("Hỏi về quy trình, lần chạy và task của máy này, hoặc nhờ tạo task, chạy quy trình. Bot đề xuất; bạn duyệt.")}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
        {bot.turns.map((t, i) =>
          t.from === "user" ? (
            <div key={i} className="flex max-w-[92%] flex-col items-end self-end" data-testid="bot-turn-user">
              <p className="min-w-0 rounded-2xl rounded-br-md bg-primary/15 px-3 py-2 whitespace-pre-wrap [overflow-wrap:anywhere] text-foreground">{t.text}</p>
            </div>
          ) : (
            <div key={i} className="flex min-w-0 flex-col gap-2 self-stretch" data-testid="bot-turn-bot">
              <p className="px-0.5 whitespace-pre-wrap [overflow-wrap:anywhere] text-foreground">{t.text}</p>
              {t.actions?.map((a, j) => (
                <ActionCard
                  key={j}
                  a={a}
                  name={a.type === "run" ? bot.names[a.workflow] : undefined}
                  done={bot.done[`${i}:${j}`]}
                  busy={approving !== null}
                  onApprove={() => void approve(`${i}:${j}`, a)}
                />
              ))}
              {t.refused?.map((r, j) => (
                <span key={j} className="px-0.5 [overflow-wrap:anywhere] text-state-waiting">
                  {tr("Bỏ một đề xuất: {why}", { why: tr(r.text, r.params) })}
                </span>
              ))}
            </div>
          ),
        )}
        {bot.busy && <Answering />}
        <div ref={end} />
      </div>
      <div className="grid shrink-0 gap-2 border-t px-4 py-3">
        {(error ?? bot.error) && (
          <Alert variant="destructive" className="flex items-start gap-2">
            <span className="min-w-0 flex-1 break-words">{error ?? bot.error}</span>
            {bot.error && !error && bot.turns[bot.turns.length - 1]?.from === "user" && (
              <Button size="xs" variant="outline" disabled={bot.busy} onClick={() => (again(), bot.retry(repos))}>
                {tr("Thử lại")}
              </Button>
            )}
          </Alert>
        )}
        <InputGroup className="h-auto items-end gap-1.5 rounded-xl bg-background p-1.5">
          <InputGroupTextarea
            ref={input}
            rows={1}
            value={message}
            onFocus={again}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
            placeholder={tr("Hỏi bot…")}
            title={tr("Enter gửi, Shift+Enter xuống dòng")}
            aria-label={tr("Tin nhắn cho bot")}
            className="max-h-40 min-h-8 px-1 py-1.5 text-xs"
          />
          {bot.busy ? (
            <Button size="icon-sm" variant="outline" aria-label={tr("Dừng")} title={tr("Dừng")} onClick={bot.cancel}>
              <Square />
            </Button>
          ) : (
            <Button size="icon-sm" disabled={!message.trim()} aria-label={tr("Gửi")} onClick={send}>
              <SendHorizontal />
            </Button>
          )}
        </InputGroup>
      </div>
      {running && (
        <StartDialog
          fixed={running.fixed}
          fw={fw}
          repos={repos}
          hosts={[{ id: LOCAL_HOST, name: tr("Máy này"), state: { state: "connected" } }]}
          workflowsOf={() => running.workflows}
          needsFramework={[]}
          onImport={async () => {}}
          error={error}
          onClose={() => setRunning(null)}
          onStart={async (_host, workflow, task, cwd, o) => {
            const w = fw.workflows.find((x) => x.id === workflow) ?? { id: workflow, stages: [] };
            try {
              const run = await invoke<{ id: string }>("wfrun_start", {
                ...runArgs(w, task, cwd, fw, cwd, { ...o, ticket: running.fixed.ticket || undefined }),
              });
              bot.markDone(running.key, tr("Đã chạy {id}", { id: run.id }), {
                kind: "run",
                id: run.id,
                what: running.what,
              });
              setRunning(null);
            } catch (e) {
              setError(String(e));
            }
          }}
        />
      )}
    </div>
  );
}

/** The bot as a side panel on the right (Phase 7, B2; IKE-236), over any view: the top bar's button or ⌘⇧K. */
export function BotPanel({ bot, fw, repos, epoch, focus, onClose }: Props & { onClose: () => void }) {
  const { width, handle } = usePanelWidth("iketerm.botWidth", "right", 400, 320, 720);
  const keys = isMac ? "⌘⇧K" : "Ctrl⇧K";
  return (
    <aside
      style={{ width, maxWidth: "max(280px, 100vw - 640px)" }}
      aria-label={tr("Bot")}
      data-testid="bot-panel"
      className="relative flex min-h-0 shrink-0 flex-col border-l bg-sidebar text-sidebar-foreground"
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={tr("Đổi độ rộng panel Bot")}
        title={tr("Kéo để đổi độ rộng, bấm đúp để về mặc định")}
        {...handle}
        className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none after:pointer-events-none after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:transition-colors hover:after:bg-primary active:after:bg-primary"
      />
      <div data-tauri-drag-region className="flex h-[48px] shrink-0 items-center gap-2 border-b px-4">
        <BotMessageSquare className="size-4 text-muted-foreground" />
        <span className="flex-1 text-sm font-semibold">{tr("Bot")}</span>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={tr("Cuộc trò chuyện mới")}
          title={tr("Cuộc trò chuyện mới")}
          disabled={bot.turns.length === 0 || bot.busy}
          onClick={bot.clear}
        >
          <SquarePen />
        </Button>
        <Button variant="ghost" size="icon-xs" aria-label={tr("Đóng panel Bot")} title={`${tr("Đóng panel Bot")} (${keys})`} onClick={onClose}>
          <X />
        </Button>
      </div>
      <BotChat bot={bot} fw={fw} repos={repos} epoch={epoch} focus={focus} />
    </aside>
  );
}
