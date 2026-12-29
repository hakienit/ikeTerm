// The record of a headless run (docs/v3-home-operations-spec.md 4G, IKE-388). Every word of a record is a JSX text child: no Markdown, no link, and no
// attribute made of it. What a record may not reach is scanned by transcript.check.ts.
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Ban, ChevronRight } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CodeBlock } from "@/components/ui/code-block";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PickSelect } from "@/components/PickSelect";
import { focusBack } from "@/components/viec/ViecDialogs";
import { oneLine } from "@/lib/home";
import { tr } from "@/lib/i18n";
import { sizeText } from "@/lib/preview";
import type { Execution } from "@/lib/tasks";
import { endWord, firstLine, gapWord, reasonWord, recorded, rowsOf, stateWord, visible, type Row, type TranscriptEntry } from "@/lib/transcript";
import { useRecordTask, useTranscript } from "@/lib/useTranscript";
import { cn } from "@/lib/utils";

/** What a record is opened from. No `execution`: the newest headless one of the Task (a step). `back`: the button, for the focus. */
export type RecordAt = { hostId: string; hostName: string; task: string; execution?: string; back: HTMLElement | null };

/** The button of a row; `what` names the row for a screen reader, `id` is the run's or the step's Task. */
export function RecordButton({ what, id, onOpen }: { what: string; id: string; onOpen: (el: HTMLElement) => void }) {
  return (
    <Button
      type="button"
      size="xs"
      variant="outline"
      data-testid={`run-record-${id}`}
      aria-label={`${tr("Bản ghi")}: ${oneLine(visible(what))}`}
      onClick={(e) => onOpen(e.currentTarget)}
    >
      {tr("Bản ghi")}
    </Button>
  );
}

export function RunRecord({ hostId, hostName, task, execution, back, onClose }: RecordAt & { onClose: () => void }) {
  const t = useRecordTask(hostId, task);
  const runs = recorded(t.executions);
  const [picked, setPicked] = useState(execution);
  const id = picked ?? runs[0]?.id ?? null;
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent ref={setBox} data-testid="run-record" showCloseButton={false} className="max-h-[90vh] sm:max-w-3xl" {...focusBack(back)}>
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">{tr("Bản ghi · {title}", { title: oneLine(visible(t.task?.title ?? task)) })}</DialogTitle>
          {runs.length > 1 && id && (
            <div data-testid="run-record-pick" className="w-32">
              <PickSelect value={id} onChange={setPicked} label={tr("Lần chạy")} options={runs.map((e) => [e.id, tr("Lần {n}", { n: e.attempt })] as const)} />
            </div>
          )}
        </DialogHeader>
        <Reader
          key={id ?? ""}
          hostId={hostId}
          hostName={hostName}
          execution={id}
          run={t.executions.find((e) => e.id === id)}
          picker={runs.length > 1}
          task={t}
          box={box}
        />
      </DialogContent>
    </Dialog>
  );
}

const toEnd = (el: HTMLElement) => el.scrollTo({ top: el.scrollHeight });

/** One run's record: a new one is a new reading. `box` is the dialog, the only thing that scrolls. */
function Reader({
  hostId,
  hostName,
  execution,
  run,
  picker,
  task,
  box,
}: {
  hostId: string;
  hostName: string;
  execution: string | null;
  run: Execution | undefined;
  /** The picker above says "Lần {n}" already. */
  picker: boolean;
  task: ReturnType<typeof useRecordTask>;
  box: HTMLDivElement | null;
}) {
  const read = useTranscript({ hostId, hostName, execution });
  const rows = useMemo(() => rowsOf(read.entries), [read.entries]);
  // a step has nothing to read without its Task; opened from a run, only the record's own refusal shows
  const step = execution === null;
  const error = step ? task.error : read.error;
  const loading = !error && (step ? !task.done : read.state === null);
  const gone = read.state === "not_found";
  const state = loading ? tr("Đang đọc…") : read.state && !gone ? stateWord(tr, read.state) : "";
  const none =
    read.state === "none"
      ? reasonWord(tr, read.reason)
      : gone
        ? tr("Lần chạy này không còn")
        : step
          ? task.done && !task.error && tr("Bước này chưa có lần chạy có bản ghi")
          : read.state !== null && !rows.length && tr("Chưa có gì được ghi");

  // new entries come into view only for a reader at the end; else a button goes there
  const list = useRef<HTMLOListElement>(null);
  const atEnd = useRef(false);
  const drawn = useRef({ count: 0, settled: false });
  const [newer, setNewer] = useState(false);
  useEffect(() => {
    if (!box || !list.current) return;
    const near = () => (atEnd.current = box.scrollHeight - box.scrollTop - box.clientHeight <= 48);
    const scrolled = () => near() && setNewer(false);
    box.addEventListener("scroll", scrolled);
    // a page, a fold opened, a narrower window: what "at the end" means has moved
    const size = new ResizeObserver(scrolled);
    size.observe(list.current);
    return () => {
      box.removeEventListener("scroll", scrolled);
      size.disconnect();
    };
  }, [box]);
  useLayoutEffect(() => {
    const was = drawn.current;
    drawn.current = { count: read.entries.length, settled: read.settled };
    // the first round never moves the reader
    if (!was.settled || read.entries.length <= was.count || !box) return;
    if (atEnd.current) toEnd(box);
    else setNewer(true);
  }, [read.entries, read.settled, box]);

  const [before, stars, after] = tr("`***` là chỗ bộ lọc đã xóa. Lời nhắc và suy nghĩ của agent không nằm trong bản ghi.").split("`");
  return (
    <>
      <DialogDescription className="flex flex-wrap items-center gap-2 text-xs">
        <span>
          {run && !picker && `${tr("Lần {n}", { n: run.attempt })} · `}
          {hostName}
        </span>
        {state && (
          <span data-testid="run-record-state" className={cn(read.state === "incomplete" && "text-state-waiting")}>
            {read.state === "going" ? <Badge variant="busy">{state}</Badge> : state}
          </span>
        )}
      </DialogDescription>
      <p data-testid="run-record-note" className="text-xs text-muted-foreground">
        {tr("Bản ghi là những gì host nhận từ agent, không phải bằng chứng.")} {before}
        <code>{stars}</code>
        {after}
      </p>
      {run?.fenced === false && (
        <Alert variant="warning" data-testid="run-record-unfenced">
          <AlertDescription className="text-xs">{tr("Lần chạy này không có hàng rào: nó có thể đã sửa hoặc xóa bản ghi.")}</AlertDescription>
        </Alert>
      )}
      <ol ref={list} className="grid grid-cols-[minmax(0,1fr)] gap-2.5">
        {rows.map(({ entry, result }) => (
          <EntryRow key={entry.n} entry={entry} result={result} going={entry.kind === "call" && !result && read.state === "going"} />
        ))}
      </ol>
      {none && <p data-testid="run-record-none">{none}</p>}
      {error && (
        <Alert variant="error" data-testid="run-record-error" className="flex items-center gap-3">
          <span className="min-w-0 flex-1 text-xs wrap-anywhere">{error}</span>
          <Button type="button" size="xs" variant="outline" onClick={step ? task.retry : read.retry}>
            {tr("Thử lại")}
          </Button>
        </Alert>
      )}
      <DialogFooter showCloseButton>
        {newer && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-testid="run-record-new"
            onClick={() => {
              // the reader is at the end from now: the scroll event is a frame later, and an entry can come first
              atEnd.current = true;
              if (box) toEnd(box);
              setNewer(false);
            }}
          >
            {tr("Có mục mới")}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}

/** Memoised over its two entries: a new page draws only the new rows, and the call whose result came. */
const EntryRow = memo(function EntryRow({ entry, result, going }: Row & { going: boolean }) {
  return (
    <li data-testid="run-record-row" data-kind={entry.kind} className={cn("grid grid-cols-[minmax(0,1fr)] gap-1", entry.sub && "ml-5 border-l pl-3")}>
      {entry.sub && <span className="text-xs text-muted-foreground">{tr("Tác tử phụ")}</span>}
      {body(entry, result, going)}
    </li>
  );
});

function body(entry: TranscriptEntry, result: TranscriptEntry | undefined, going: boolean): ReactNode {
  switch (entry.kind) {
    case "text":
      return (
        <p className="wrap-anywhere whitespace-pre-wrap">
          <Kept entry={entry} />
        </p>
      );
    case "call":
      return (
        <div className="grid grid-cols-[minmax(0,1fr)] divide-y rounded-lg border">
          <Fold
            summary={
              <>
                <bdi className="max-w-1/2 shrink-0 truncate font-medium">{entry.tool}</bdi>
                <First text={entry.text} />
              </>
            }
            entry={entry}
          />
          {result ? (
            <ResultFold entry={result} />
          ) : (
            <p className="px-2.5 py-1.5 text-xs text-muted-foreground">{going ? tr("Chưa có kết quả") : tr("Bản ghi không có kết quả")}</p>
          )}
        </div>
      );
    case "result":
      return (
        <div className="rounded-lg border">
          <ResultFold entry={entry} />
        </div>
      );
    case "denied": {
      // the tool stands apart, so its letters cannot move the words beside them
      const [a, b] = tr("Bị từ chối: {tool}").split("{tool}");
      // its own look: an agent can say these very words
      return (
        <p className="flex items-start gap-2 text-muted-foreground">
          <Ban aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 wrap-anywhere">
            {a}
            <bdi>{entry.tool}</bdi>
            {b}
          </span>
        </p>
      );
    }
    case "gap":
      return <p className="text-center text-xs text-muted-foreground">{gapWord(tr, entry)}</p>;
    case "end":
      return <p className="border-t pt-2.5 wrap-anywhere text-muted-foreground">{endWord(tr, entry)}</p>;
    default:
      return <p className="text-xs text-muted-foreground">{tr("Mục app này chưa đọc được")}</p>;
  }
}

/** The text that was kept: its start, what was left out, its end. The panel of a node shows a cut text this way too. */
export function Kept({ entry }: { entry: Pick<TranscriptEntry, "text" | "left" | "tail"> }) {
  return (
    <>
      {entry.text}
      {entry.left !== undefined && (
        <span className="my-1 block font-sans text-xs text-muted-foreground">{tr("Đã bỏ {size} ở giữa", { size: sizeText(entry.left) })}</span>
      )}
      {entry.tail}
    </>
  );
}

const First = ({ text }: { text?: string }) => <bdi className="min-w-0 truncate font-mono text-xs text-muted-foreground">{firstLine(text)}</bdi>;

function ResultFold({ entry }: { entry: TranscriptEntry }) {
  return (
    <Fold
      summary={
        <>
          {entry.error && <span className="shrink-0 text-xs font-medium text-state-error">{tr("Lỗi")}</span>}
          {/* a result with no text still needs a name to be pressed by */}
          {firstLine(entry.text) ? <First text={entry.text} /> : <span className="text-xs text-muted-foreground">{tr("Kết quả")}</span>}
        </>
      }
      entry={entry}
    />
  );
}

/** A closed fold is one button; its body is made when it is opened. It has no scroll of its own. */
function Fold({ summary, entry }: { summary: ReactNode; entry: TranscriptEntry }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="min-w-0">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-auto min-h-8 w-full min-w-0 justify-start gap-2 px-2.5 font-normal"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <ChevronRight aria-hidden className={cn("shrink-0", open && "rotate-90")} />
        {summary}
      </Button>
      {open && (
        <CodeBlock className="mx-2 mb-2 overflow-visible wrap-anywhere">
          <Kept entry={entry} />
        </CodeBlock>
      )}
    </div>
  );
}
