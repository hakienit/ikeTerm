import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { BotMessageSquare, SendHorizontal, Square, SquarePen, X } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CodeBlock } from "@/components/ui/code-block";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { InputGroup, InputGroupTextarea } from "@/components/ui/input-group";
import { StartDialog, type FixedRun } from "@/components/WorkflowRunsView";
import {
  assignArgs,
  assignChange,
  assignedWords,
  assignEnd,
  gist,
  hostNote,
  readsLine,
  replaced,
  reposLine,
  stillTrue,
  type AssignAction,
  type BotAction,
} from "@/lib/bot";
import { cardSize, cardState, cardText, settled, SETTLE_MS, type CardState } from "@/lib/botPress";
import type { Framework } from "@/lib/framework";
import { tr } from "@/lib/i18n";
import { usePanelWidth } from "@/lib/panelWidth";
import { readAssign, type BotState } from "@/lib/useBot";
import { asHostError, STATUS_WORD, type ItemCard, type ItemDetailOk, type ItemStatus } from "@/lib/viec";
import { LOCAL_HOST, runArgs, type WorkflowSummary } from "@/lib/workflows";

const isMac = navigator.platform.startsWith("Mac");

const OFF = "aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

/** What an `assign` would change, as the page read it, and the bot's reason apart. Every text is plain text. */
/** `open`: the card can still be sent, or is being sent. */
function AssignBody({ a, open }: { a: AssignAction; open: boolean }) {
  const { shown } = a;
  return (
    <>
      <span className="text-muted-foreground">
        {cardText(shown.repo ?? tr("Không gắn repo"))} · {tr(STATUS_WORD[shown.status as ItemStatus] ?? shown.status)}
      </span>
      <span data-testid="bot-assign-change">{cardText(assignChange(tr, a))}</span>
      {open && a.waits !== false && (
        <span className="text-state-waiting" data-testid="bot-assign-waits">
          {a.waits
            ? tr("Lượt giao đang chờ chỗ chạy của Việc này sẽ bị bỏ.")
            : tr("Không đọc được hàng chờ chỗ chạy. Lượt giao nào của Việc này đang chờ sẽ bị bỏ.")}
        </span>
      )}
      {a.reason && (
        <span className="grid gap-0.5 rounded-md border border-dashed p-1.5" data-testid="bot-assign-reason">
          <span className="text-muted-foreground">{tr("Lý do của bot, chỉ để tham khảo")}</span>
          <span className="whitespace-pre-wrap">{cardText(a.reason)}</span>
        </span>
      )}
    </>
  );
}

/**
 * One proposal of the bot: all it would do, and its buttons. A Task is made, not started; a run opens the Run workflow dialog. A button does
 * nothing while the card has just moved (`settling`, `may`), and a text longer than its box must be opened before "Duyệt".
 */
function ActionCard({
  id,
  a,
  name,
  state,
  done,
  old,
  busy,
  settling,
  may,
  onApprove,
  onDecline,
  onOpen,
}: {
  /** The card's key, "turn:proposal". */
  id: string;
  a: BotAction;
  name?: string;
  state: CardState;
  done?: string;
  /** Waiting, and a later card of the same Việc has taken its place. */
  old: boolean;
  busy: boolean;
  settling: boolean;
  /** A press of the user's own, on a card that has stood still long enough. */
  may: (e: MouseEvent) => boolean;
  onApprove: () => void;
  onDecline: () => void;
  /** "Mở Việc" of an `assign` that has ended. */
  onOpen: () => void;
}) {
  const words = a.type === "run" ? a.task : a.type === "task" ? a.prompt : "";
  const box = useRef<HTMLPreElement>(null);
  const [open, setOpen] = useState(false);
  /** Whether the box hides a part of the text; null until it is measured. */
  const [long, setLong] = useState<boolean | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || open) return;
    const measure = () => setLong(el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth);
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, [open, words]);
  // an `assign` shows all it says: nothing to open first
  const unread = a.type !== "assign" && !open && long !== false;
  /** Said by the size line, which describes "Duyệt" while the text keeps it off. */
  const why = long && !open;
  const sizeLine = useId();
  // a button that goes takes the focus with it: the text takes it from "Xem hết", the card from "Duyệt" and "Bỏ qua"
  const card = useRef<HTMLDivElement>(null);
  const keep = () => card.current?.focus({ preventScroll: true });
  useLayoutEffect(() => {
    if (open) box.current?.focus({ preventScroll: true });
  }, [open]);
  const off = busy || settling || state !== "waiting";
  return (
    <div
      ref={card}
      tabIndex={-1}
      className="grid min-w-0 gap-1.5 rounded-lg border bg-card p-2.5 [overflow-wrap:anywhere] outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      data-testid="bot-action"
      data-card={id}
    >
      {/* how an `assign` ended can be long: it takes a line of its own */}
      <span className={a.type === "assign" ? "flex min-w-0 flex-wrap items-center gap-2" : "flex min-w-0 items-center gap-2"}>
        <Badge variant="outline" className="shrink-0">
          {a.type === "run" ? tr("Chạy quy trình") : a.type === "task" ? tr("Task") : tr("Giao Việc")}
        </Badge>
        <span className="min-w-0 font-semibold">
          {cardText(a.type === "run" ? (name ?? a.workflow) : a.type === "task" ? a.title : `${a.key} · ${a.shown.title}`)}
        </span>
        {!old && (state === "waiting" || state === "sending") ? (
          <span className="ml-auto flex shrink-0 gap-1">
            <Button size="xs" variant="ghost" className={OFF} aria-disabled={off} onClick={(e) => may(e) && !off && (keep(), onDecline())}>
              {tr("Bỏ qua")}
            </Button>
            <Button
              size="xs"
              className={OFF}
              aria-disabled={off || unread}
              aria-describedby={why ? sizeLine : undefined}
              onClick={(e) => may(e) && !off && !unread && (keep(), onApprove())}
            >
              {tr("Duyệt")}
            </Button>
          </span>
        ) : (
          <span className="ml-auto min-w-0 text-right text-muted-foreground">
            {old ? tr("Đã cũ") : state === "done" ? cardText(done ?? "") : state === "declined" ? tr("Đã bỏ qua đề xuất") : tr("Không rõ kết quả")}
          </span>
        )}
      </span>
      {state === "unknown" && (
        <span className="text-state-waiting">
          {a.type === "run"
            ? tr("Xem danh sách lần chạy trước khi hỏi bot lại.")
            : a.type === "task"
              ? tr("Xem danh sách Task trước khi hỏi bot lại.")
              : tr("Mở Việc để xem trước khi hỏi bot lại.")}
        </span>
      )}
      {a.type === "assign" ? (
        <>
          <AssignBody a={a} open={!old && (state === "waiting" || state === "sending")} />
          {!old && state !== "waiting" && state !== "sending" && (
            <Button size="xs" variant="outline" className="w-fit" onClick={onOpen}>
              {tr("Mở Việc")}
            </Button>
          )}
        </>
      ) : (
        <>
          <span className="font-mono text-muted-foreground">
            {cardText(a.cwd)}
            {a.type === "run" && a.ticket && ` · ${cardText(a.ticket)}`}
          </span>
          <CodeBlock ref={box} tabIndex={open ? -1 : undefined} className={open ? "outline-none focus-visible:ring-3 focus-visible:ring-ring/50" : "max-h-40"}>
            {cardText(words)}
          </CodeBlock>
          <span className="flex items-center gap-2 text-muted-foreground">
            <span id={sizeLine}>
              {tr("Nội dung: {size}", { size: cardSize(words) })}
              {why && ` · ${tr("Xem hết rồi mới duyệt được")}`}
            </span>
            {why && (
              <Button size="xs" variant="outline" className="ml-auto" onClick={() => setOpen(true)}>
                {tr("Xem hết")}
              </Button>
            )}
          </span>
        </>
      )}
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
type Props = {
  bot: BotState;
  fw: Framework;
  repos: string[];
  /** Goes up when this machine's host is replaced. */ epoch: number;
  focus: number;
  /** Opens a Việc on the Agents view. */ onOpenItem: (card: ItemCard) => void;
};

/** What was read for one answer; nothing when nothing was. */
const BotReads = ({ line }: { line: string | null }) =>
  line && (
    <span className="px-0.5 text-xs [overflow-wrap:anywhere] text-muted-foreground" data-testid="bot-reads">
      {line}
    </span>
  );

function BotChat({ bot, fw, repos, epoch, focus, onOpenItem }: Props) {
  // the bot as it is now, for what a click does after its reads
  const live = useRef(bot);
  useLayoutEffect(() => {
    live.current = bot;
  });
  // a panel closed during the reads of a click is not told what changes after that: the click sends nothing
  const shut = useRef(false);
  useEffect(() => {
    shut.current = false;
    return () => {
      shut.current = true;
    };
  }, []);
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  /** The card whose dialog is being made ready: one at a time. */
  const [approving, setApproving] = useState<string | null>(null);
  const [running, setRunning] = useState<{ key: string; fixed: FixedRun; what: string; workflows: WorkflowSummary[] } | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  // opened by the user (not kept open from the last launch): the box takes the keys
  useEffect(() => {
    if (focus > 0) input.current?.focus();
  }, [focus]);
  const log = useRef<HTMLDivElement>(null);
  // the dialog of a run gives the focus to nothing as it closes: back to its card
  const dialogFor = useRef<string | null>(null);
  useEffect(() => {
    if (running) dialogFor.current = running.key;
    else if (dialogFor.current) {
      log.current?.querySelector<HTMLElement>(`[data-card="${dialogFor.current}"]`)?.focus({ preventScroll: true });
      dialogFor.current = null;
    }
  }, [running]);
  const content = useRef<HTMLDivElement>(null);
  // the cards' buttons are off for a second after anything that may have put another one under the pointer: a new turn, a scroll, a size
  const moved = useRef(Infinity);
  const [settling, setSettling] = useState(true);
  const timer = useRef(0);
  const hold = useCallback(() => {
    moved.current = performance.now();
    setSettling(true);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setSettling(false), SETTLE_MS + 20);
  }, []);
  useLayoutEffect(() => {
    const seen = new ResizeObserver(hold);
    seen.observe(log.current!);
    seen.observe(content.current!);
    return () => {
      seen.disconnect();
      clearTimeout(timer.current);
    };
  }, [hold]);
  useLayoutEffect(() => hold(), [bot.turns.length, hold]);
  const may = (e: MouseEvent) => e.nativeEvent.isTrusted && settled(moved.current, performance.now());
  const sending = bot.pressing.some((k) => cardState(k, bot) === "sending");
  useEffect(() => {
    // the chat does not move under a pointer or a focus that is on a card
    if (!log.current?.querySelector("[data-card]:hover, [data-card]:focus-within")) end.current?.scrollIntoView({ block: "end" });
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
  /** Reads the Việc again, and sends the `assign` only while the card still says what is true. Every end after the press is stored. */
  async function give(key: string, a: AssignAction) {
    const same = bot.here();
    setApproving(key);
    try {
      const read = await readAssign(a.item, a.to.kind);
      const now = live.current;
      // a new conversation, another card in its place or a decision made during the reads
      if (shut.current || !same() || replaced(now.turns, key) || cardState(key, now) !== "waiting") return;
      if ("error" in read) return setError(read.error);
      // the mark on disk first: a second copy of the app that gave the Việc has its own there, and its outcome is not written over
      if (!now.press(key)) return setError(tr("Chưa gửi được: thẻ đã được bấm, hoặc không lưu được trạng thái của nó."));
      if (!stillTrue(a, read)) return now.markDone(key, tr("Đã cũ. Hỏi bot lại."));
      try {
        await invoke("host_item_edit", { args: assignArgs(a) });
        live.current.markDone(key, assignedWords(tr, a.key));
      } catch (e) {
        const end = assignEnd(tr, e);
        if (end) live.current.markDone(key, end);
        else {
          live.current.lose(key);
          setError(asHostError(e).message);
        }
      }
    } finally {
      setApproving(null);
    }
  }
  async function openItem(a: AssignAction) {
    setError(null);
    try {
      const detail = await invoke<ItemDetailOk | null>("host_item_detail", { args: { id: a.item } });
      if (!detail) return setError(tr("Host này không có bảng Việc."));
      onOpenItem(detail.card);
    } catch (e) {
      setError(asHostError(e).message);
    }
  }
  async function approve(key: string, a: BotAction) {
    if (approving) return;
    if (a.type === "assign") {
      setError(null);
      return give(key, a);
    }
    // a card kept from an earlier launch is judged again as it is approved: the folder or the workflow may be gone
    if (!repos.includes(a.cwd)) return setError(tr("thư mục {path} không phải repo bạn đã mở", { path: a.cwd }));
    setError(null);
    if (a.type === "task") {
      if (!bot.press(key)) return setError(tr("Chưa gửi được: thẻ đã được bấm, hoặc không lưu được trạng thái của nó."));
      try {
        const t = await invoke<{ id: string }>("task_create", { title: a.title, prompt: a.prompt, cwd: a.cwd });
        bot.markDone(key, tr("Đã tạo task {id}", { id: t.id }), { kind: "task", id: t.id, what: gist(a) });
      } catch (e) {
        bot.lose(key);
        setError(String(e));
      }
      return;
    }
    // "Cuộc trò chuyện mới" during the read: its answer is for a card that is gone, and another may hold the same key
    const same = bot.here();
    setApproving(key);
    try {
      const workflows = await invoke<WorkflowSummary[]>("workflow_list");
      if (!same()) return;
      if (!workflows.some((w) => w.id === a.workflow)) return setError(tr("không có quy trình {id}", { id: a.workflow }));
      setRunning({ key, workflows, what: gist(a), fixed: { workflow: a.workflow, task: a.task, ticket: a.ticket, cwd: a.cwd, from: tr("Bot") } });
    } catch (e) {
      if (same()) setError(String(e));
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
      <div ref={log} role="log" aria-label={tr("Hội thoại")} className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto text-xs" onScroll={hold}>
        {/* the inner box has no minimum height: it changes size whenever what it holds does */}
        <div className="flex min-h-full flex-col px-4">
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
          <div ref={content} className="flex flex-col gap-3 py-4">
            {bot.turns.map((t, i) =>
              t.from === "user" ? (
                <div key={i} className="flex max-w-[92%] flex-col items-end self-end" data-testid="bot-turn-user">
                  <p className="min-w-0 rounded-2xl rounded-br-md bg-primary/15 px-3 py-2 whitespace-pre-wrap [overflow-wrap:anywhere] text-foreground">
                    {t.text}
                  </p>
                </div>
              ) : (
                <div key={i} className="flex min-w-0 flex-col gap-2 self-stretch" data-testid="bot-turn-bot">
                  <p className="px-0.5 whitespace-pre-wrap [overflow-wrap:anywhere] text-foreground">{t.text}</p>
                  <BotReads line={readsLine(tr, t.reads, t.files)} />
                  {t.actions?.map((a, j) => (
                    <ActionCard
                      key={j}
                      id={`${i}:${j}`}
                      a={a}
                      name={a.type === "run" ? bot.names[a.workflow] : undefined}
                      state={cardState(`${i}:${j}`, bot)}
                      done={bot.done[`${i}:${j}`]}
                      old={cardState(`${i}:${j}`, bot) === "waiting" && replaced(bot.turns, `${i}:${j}`)}
                      busy={approving !== null || sending}
                      settling={settling}
                      may={may}
                      onApprove={() => void approve(`${i}:${j}`, a)}
                      onDecline={() => bot.decline(`${i}:${j}`)}
                      onOpen={() => a.type === "assign" && void openItem(a)}
                    />
                  ))}
                  {t.refused?.map((r, j) => (
                    <span key={j} className="px-0.5 [overflow-wrap:anywhere] text-state-waiting">
                      {cardText(tr("Bỏ một đề xuất: {why}", { why: tr(r.text, r.params) }))}
                    </span>
                  ))}
                </div>
              ),
            )}
            {bot.busy && <Answering />}
            <div ref={end} />
          </div>
        </div>
      </div>
      <div className="grid shrink-0 gap-2 border-t px-4 py-3">
        {(error ?? bot.error) && (
          <Alert variant="destructive" className="flex items-start gap-2">
            <span className="min-w-0 flex-1 break-words">{cardText(error ?? bot.error ?? "")}</span>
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
            if (!bot.press(running.key)) return setError(tr("Chưa gửi được: thẻ đã được bấm, hoặc không lưu được trạng thái của nó."));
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
              bot.lose(running.key);
              setRunning(null);
              setError(String(e));
            }
          }}
        />
      )}
    </div>
  );
}

/** The bot as a side panel on the right (Phase 7, B2; IKE-236), over any view: the top bar's button or ⌘⇧K. */
export function BotPanel({ bot, fw, repos, epoch, focus, onOpenItem, onClose }: Props & { onClose: () => void }) {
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
          disabled={bot.turns.length === 0 || bot.busy || bot.pressing.some((k) => cardState(k, bot) === "sending")}
          onClick={bot.clear}
        >
          <SquarePen />
        </Button>
        <Button variant="ghost" size="icon-xs" aria-label={tr("Đóng panel Bot")} title={`${tr("Đóng panel Bot")} (${keys})`} onClick={onClose}>
          <X />
        </Button>
      </div>
      <BotChat bot={bot} fw={fw} repos={repos} epoch={epoch} focus={focus} onOpenItem={onOpenItem} />
    </aside>
  );
}
