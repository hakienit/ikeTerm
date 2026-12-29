// "Kiểm tra" on a Việc and on a Task (V4-3, AC25 to AC29). Every text from the host is a JSX text child: a command and an output are never markup
// or a link. A button that is off keeps its focus (`aria-disabled`), and one button per row turns from "Chạy lại" into "Dừng".
import { useCallback, useEffect, useRef, useState, type ReactNode, type Ref, useId } from "react";
import {
  Ban,
  ChevronRight,
  CircleCheck,
  CircleDashed,
  CircleStop,
  CircleX,
  Clock,
  History,
  LoaderCircle,
  Play,
  RefreshCw,
  Settings,
  ShieldOff,
  Timer,
  TriangleAlert,
  Unplug,
  WifiOff,
} from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  anyOpen,
  changedWords,
  headline,
  isOpen,
  keptOutput,
  metaLine,
  noNetwork,
  noRunWords,
  notes,
  OPEN_CHECK_SETTINGS,
  PREPARE_MINUTES,
  rowState,
  runLocked,
  STATE_WORD,
  took,
  visibleCommand,
  voidWhy,
  type RowState,
} from "@/lib/checks";
import { tr, useLang } from "@/lib/i18n";
import { visible } from "@/lib/transcript";
import { type ChecksSource, useCanFence, useChecks } from "@/lib/useChecks";
import { cn } from "@/lib/utils";
import { basename } from "@/lib/worktrees";
import type { CheckResults, CheckRun } from "@/types";

export const LOOK: Record<RowState, { tone: "busy" | "error" | "waiting" | "outline"; icon: typeof Ban }> = {
  never: { tone: "outline", icon: CircleDashed },
  waiting: { tone: "waiting", icon: Clock },
  running: { tone: "busy", icon: LoaderCircle },
  passed: { tone: "busy", icon: CircleCheck },
  failed: { tone: "error", icon: CircleX },
  timeout: { tone: "error", icon: Timer },
  stopped: { tone: "outline", icon: CircleStop },
  lost: { tone: "waiting", icon: Unplug },
  refused: { tone: "outline", icon: Ban },
  stale: { tone: "waiting", icon: History },
};

/** Off without `disabled`, which would throw the focus away. */
const OFF = "aria-disabled:cursor-not-allowed aria-disabled:opacity-50";

const muted = "text-xs break-words text-muted-foreground";

/** The clock of "how long ago" and of a run that goes. It asks the host nothing. */
function useNow(fast: boolean, readAt: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), fast ? 1000 : 30_000);
    return () => clearInterval(timer);
  }, [fast]);
  return Math.max(now, readAt);
}

/** Said by a button that runs checks on a host that cannot fence them: before the press, not only on the result. */
export function NoFence({ id, className }: { id: string; className?: string }) {
  return (
    <Alert variant="warning" className={className}>
      <ShieldOff aria-hidden="true" />
      <AlertDescription id={id} className="text-xs">
        {tr("Máy này không rào được lệnh kiểm tra: mã trong thư mục sẽ chạy với toàn quyền của bạn.")}
      </AlertDescription>
    </Alert>
  );
}

export function ChecksPart({
  hostId,
  source,
  off = false,
  item,
  onSettings,
}: {
  hostId: string;
  source: ChecksSource;
  /** The host is not ready: the last read stays and nothing is sent. */
  off?: boolean;
  item?: string;
  /** Before Settings opens: what covers the page closes. */
  onSettings?: () => void;
}) {
  useLang();
  const c = useChecks(hostId, source, off, item);
  const r = c.results;
  const open = !!r && anyOpen(r);
  const now = useNow(!!r && [r.prepare, ...r.checks.map((x) => x.run)].some((run) => run?.state === "running"), c.readAt);
  const before = useRef<CheckResults | null>(null);
  const [said, setSaid] = useState("");
  const refresh = useRef<HTMLButtonElement>(null);
  // a list approved while the host fenced stays approved when the fence is gone: its checks then run unfenced
  const canFence = useCanFence(hostId, r?.list?.repo ?? null, c.readAt);
  const warning = useId();
  // not under a list that cannot be run at all
  const unfenced = canFence === false && !!r && !runLocked(r) ? warning : undefined;
  // m3: a row that leaves with the focus in it (the preparing command once it passed) hands it to "Làm mới". Read before the row is removed.
  const leaving = useCallback((row: HTMLLIElement) => {
    return () => {
      if (row.contains(document.activeElement)) refresh.current?.focus();
    };
  }, []);
  useEffect(() => {
    const words = changedWords(tr, before.current, r);
    before.current = r;
    if (words) setSaid(words);
  }, [r]);

  if (!c.gate) return null;

  const down = c.gate === "down";
  const locked = !r || down || runLocked(r) || c.sending;
  const rows = c.gate !== "old" && !!r?.list && r.checks.length > 0;
  const head = rows ? headline(r) : null;
  // a list saved in Settings sends no push, so what was read has its own way to be read again, with rows or without
  const reread = c.gate !== "old" && !!r;

  const settings = (
    <Button
      size="xs"
      variant="outline"
      className="w-fit"
      onClick={() => {
        onSettings?.();
        // ponytail: Settings opens on the current repo's list, not this folder's; a repo in the event when that is missed
        window.dispatchEvent(new Event(OPEN_CHECK_SETTINGS));
      }}
    >
      <Settings data-icon="inline-start" />
      {tr("Mở Cài đặt")}
    </Button>
  );
  const retry = (
    <Button size="xs" variant="outline" className="ml-2" onClick={c.refresh}>
      {tr("Thử lại")}
    </Button>
  );
  const alert = (variant: "warning" | "error", body: ReactNode) => (
    <Alert variant={variant} role={variant === "error" ? "alert" : undefined}>
      <AlertDescription className="text-xs break-words">{body}</AlertDescription>
    </Alert>
  );

  const row = (key: string, name: string, run: CheckRun | null, required: boolean, minutes: number | undefined, names: string[]) => {
    const state = rowState(run);
    const look = LOOK[state];
    const going = isOpen(run);
    const word = going ? tr("Dừng") : run ? tr("Chạy lại") : tr("Chạy");
    const dim = going ? down || c.sending : locked;
    const meta = metaLine(tr, run, minutes, now);
    return (
      <li key={key} ref={leaving} data-testid={`check-row-${key}`} className="grid min-w-0 gap-1 border-t pt-2 first:border-t-0 first:pt-0">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Badge variant={look.tone}>
            <look.icon aria-hidden="true" className={state === "running" ? "animate-spin" : undefined} />
            {tr(STATE_WORD[state])}
          </Badge>
          <b className="min-w-0 text-xs break-all">{name}</b>
          {!required && <span className={muted}>{tr("không bắt buộc")}</span>}
          {run?.fenced === false && (
            <Badge variant="waiting">
              <ShieldOff aria-hidden="true" />
              {tr("Không rào")}
            </Badge>
          )}
          {run && noNetwork(run) && (
            <Badge variant="waiting">
              <WifiOff aria-hidden="true" />
              {tr("Không có mạng")}
            </Badge>
          )}
          <Button
            size="xs"
            variant="outline"
            className={cn("ml-auto", OFF)}
            aria-label={`${word} ${name}`}
            aria-describedby={going ? undefined : unfenced}
            aria-disabled={dim}
            onClick={() => {
              if (dim) return;
              if (going) c.stop(run!.id);
              else c.run(names);
            }}
          >
            {going ? <CircleStop data-icon="inline-start" /> : <Play data-icon="inline-start" />}
            {word}
          </Button>
        </div>
        {meta && <p className={muted}>{meta}</p>}
        {notes(tr, run, r!).map((n, i) => (
          <p key={i} className={cn("flex gap-1.5 text-xs", n.tone === "error" ? "text-state-error" : "text-state-waiting")}>
            <TriangleAlert aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
            <span className="min-w-0 break-words whitespace-pre-wrap">{n.text}</span>
          </p>
        ))}
        {run?.startedAt && !going && <Result run={run} folder={c.folder ?? ""} now={now} />}
      </li>
    );
  };

  const body = () => {
    if (c.gate === "old") return alert("warning", c.old.said ? visible(c.old.said) : tr(noRunWords(c.old.os)));
    if (!source) return <p className={muted}>{tr("Việc này chưa có Lượt giao nên chưa có thư mục để kiểm tra. “Xong” không bị chặn.")}</p>;
    const failed = c.error && alert("error", [tr("Không đọc được kết quả kiểm tra: {why}", { why: visible(c.error) }), <span key="r">{retry}</span>]);
    if (!r) {
      if (failed) return failed;
      if (down) return alert("warning", [tr("Host chưa sẵn sàng."), <span key="r">{retry}</span>]);
      return (
        <p role="status" className={muted}>
          {tr("Đang đọc…")}
        </p>
      );
    }
    return (
      <>
        {down && alert("warning", [tr("Host chưa sẵn sàng. Đây là lần đọc cuối, chưa chạy được gì."), <span key="r">{retry}</span>])}
        {failed}
        {c.problem &&
          alert("error", tr(c.problem.stop ? "Không dừng được kiểm tra: {why}" : "Không xếp được kiểm tra: {why}", { why: visible(c.problem.why) }))}
        {r.folderGone ? (
          <p className={muted}>{rows ? tr("Thư mục đã bị xóa. Đây là kết quả cuối cùng.") : tr("Thư mục đã bị xóa.")}</p>
        ) : r.repo === null ? (
          <p className={muted}>{tr("Thư mục này không nằm trong repo git, nên chưa đặt được kiểm tra.")}</p>
        ) : !r.list ? (
          <>
            <p className={muted}>{tr("Repo này chưa có lệnh kiểm tra.")}</p>
            {settings}
          </>
        ) : (
          <>
            {r.list.state === "void" &&
              alert("warning", [
                <b key="w">{tr("Cần duyệt lại")}. </b>,
                voidWhy(r.list.void) && tr(voidWhy(r.list.void)!),
                <div key="s" className="mt-1.5">
                  {settings}
                </div>,
              ])}
            {"task" in source && c.folder && (
              <p className={muted}>{tr("Theo Lượt giao mới nhất, thư mục {folder}", { folder: visible(basename(c.folder)) })}</p>
            )}
          </>
        )}
        {rows && unfenced && <NoFence id={unfenced} />}
        {rows && (
          <ul className="grid gap-2">
            {r.prepare && r.prepare.state !== "passed" && row("prepare", tr("Lệnh chuẩn bị"), r.prepare, true, PREPARE_MINUTES, [""])}
            {r.checks.map((x) => row(`c-${x.name}`, visible(x.name), x.run, x.required, r.list!.checks.find((d) => d.name === x.name)?.minutes, [x.name]))}
          </ul>
        )}
      </>
    );
  };

  return (
    <section aria-label={tr("Kiểm tra")} data-testid="checks-part" className="grid min-w-0 gap-1.5 rounded-lg border p-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-xs font-semibold">{tr("Kiểm tra")}</h4>
        {head?.kind === "open" && (
          <Badge variant="waiting">
            <LoaderCircle aria-hidden="true" className="animate-spin" />
            {tr("Đang kiểm tra")}
          </Badge>
        )}
        {head?.kind === "unmet" && (
          <Badge variant="error">
            <CircleX aria-hidden="true" />
            {tr("{count} bắt buộc chưa đạt", { count: head.count })}
          </Badge>
        )}
        {head?.kind === "met" && (
          <Badge variant="busy">
            <CircleCheck aria-hidden="true" />
            {tr("Bắt buộc đã đạt")}
          </Badge>
        )}
        {r && c.reading && <span className={muted}>{tr("Đang đo lại…")}</span>}
        {reread && (
          <span className="ml-auto flex flex-wrap gap-1.5">
            {rows && (
              <Button
                size="xs"
                variant="outline"
                className={OFF}
                aria-describedby={unfenced}
                aria-disabled={locked || open}
                onClick={() => !(locked || open) && c.run()}
              >
                <Play data-icon="inline-start" />
                {tr("Chạy kiểm tra")}
              </Button>
            )}
            <Button ref={refresh} size="xs" variant="ghost" onClick={c.refresh}>
              <RefreshCw data-icon="inline-start" />
              {tr("Làm mới")}
            </Button>
          </span>
        )}
      </div>
      {body()}
      {rows && (
        <p role="status" className="sr-only">
          {said}
        </p>
      )}
    </section>
  );
}

/** The box of a kept output: it takes the focus, so the arrow keys scroll it. */
export function Output({ text, ref }: { text: string; ref?: Ref<HTMLDivElement> }) {
  return (
    <div
      ref={ref}
      role="group"
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a long output is scrolled with the arrow keys
      tabIndex={0}
      aria-label={tr("Đầu ra")}
      className="max-h-64 overflow-auto rounded-lg bg-muted p-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <pre className="font-mono text-xs break-all whitespace-pre-wrap">{text}</pre>
    </div>
  );
}

/** The command, how it ended and what it said, closed until asked for (AC26). */
function Result({ run, folder, now }: { run: CheckRun; folder: string; now: number }) {
  const output = useRef<HTMLDivElement>(null);
  const { note, text } = keptOutput(tr, run);
  const field = (name: string, value: ReactNode) => (
    <>
      <dt className="text-muted-foreground">{name}</dt>
      <dd className="min-w-0 break-all">{value}</dd>
    </>
  );
  return (
    <details
      className="group min-w-0"
      onToggle={(e) => {
        // the end of a run is what says why
        if (e.currentTarget.open && output.current) output.current.scrollTop = output.current.scrollHeight;
      }}
    >
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1 rounded-md text-xs text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden="true" className="size-3 group-open:rotate-90" />
        {tr("Lệnh và đầu ra")}
      </summary>
      <div className="mt-1 grid min-w-0 gap-1.5">
        <dl className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-xs">
          {field(tr("Lệnh"), <code className="font-mono">{visibleCommand(run.command)}</code>)}
          {field(tr("Thư mục"), <code className="font-mono">{visible(folder)}</code>)}
          {field(tr("Mã thoát"), run.exitCode ?? "—")}
          {field(tr("Thời gian"), took(tr, run, now) ?? "—")}
        </dl>
        {note && <p className={muted}>{note}</p>}
        {text !== null && <Output ref={output} text={text} />}
      </div>
    </details>
  );
}
