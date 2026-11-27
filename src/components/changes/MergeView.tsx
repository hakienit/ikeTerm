/** The three-column merge of one conflicted file: mine on the left, the result in the middle, theirs on the right.
 * Each conflict is settled with mine, theirs, both, or by editing the result; "Lưu và stage" writes the file and marks it
 * resolved. Lines both sides share are shown once per column, long runs folded. */
import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ChevronDown, ChevronUp, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { conflictCount, parseConflicts, resolvedText, type Pick, type Segment } from "@/lib/conflicts";
import { tr } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import type { ChangesState } from "@/components/changes/ChangesPanel";

/** Shared runs longer than this fold to their first and last lines. */
const FOLD = 8;
const KEEP = 3;

function Same({ text }: { text: string }) {
  const lines = text.replace(/\n$/, "").split("\n");
  const shown = lines.length > FOLD ? [...lines.slice(0, KEEP), null, ...lines.slice(-KEEP)] : lines;
  return (
    <div className="px-2 text-muted-foreground">
      {shown.map((l, i) =>
        l === null ? (
          <div key={i} className="py-0.5 text-center text-(length:--text-2xs) italic">
            {tr("… {count} dòng giống nhau", { count: lines.length - 2 * KEEP })}
          </div>
        ) : (
          <div key={i} className="whitespace-pre-wrap [overflow-wrap:anywhere]">
            {l || " "}
          </div>
        ),
      )}
    </div>
  );
}

const pickText = (s: Extract<Segment, { kind: "conflict" }>, p: Pick) =>
  p === "ours" ? s.ours : p === "theirs" ? s.theirs : p === "both" ? s.ours + s.theirs : p ? p.text : "";

export function MergeView({ c }: { c: ChangesState }) {
  const { act, branches, file, path, running, setViews } = c;
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picks, setPicks] = useState<Pick[]>([]);
  const [at, setAt] = useState(0);
  const rows = useRef<(HTMLDivElement | null)[]>([]);
  useEffect(() => {
    if (!path || !file) return;
    let live = true;
    invoke<string>("file_read", { path, file }).then(
      (t) => live && (setText(t), setPicks([])),
      (e) => live && setError(String(e)),
    );
    return () => {
      live = false;
    };
  }, [path, file]);
  const segs = useMemo(() => (text === null ? [] : parseConflicts(text)), [text]);
  const conflicts = segs.flatMap((s, i) => (s.kind === "conflict" ? [i] : []));
  const result = resolvedText(segs, picks);
  const left = conflicts.filter((i) => !picks[i]).length;
  const setPick = (i: number, p: Pick) => setPicks((ps) => Object.assign([...ps], { [i]: p }));
  const go = (n: number) => {
    const next = (n + conflicts.length) % conflicts.length;
    setAt(next);
    rows.current[conflicts[next]]?.scrollIntoView({ block: "center", behavior: "smooth" });
  };
  if (!file) return null;
  if (error)
    return (
      <p role="alert" className="p-3 text-xs text-muted-foreground">
        {error}
      </p>
    );
  if (text === null) return <p className="p-3 text-xs text-muted-foreground">{tr("Đang tải…")}</p>;
  const first = segs.find((s) => s.kind === "conflict") as Extract<Segment, { kind: "conflict" }> | undefined;
  if (conflictCount(segs) === 0) return <p className="p-3 text-xs text-muted-foreground">{tr("File không còn dấu conflict. Stage nó để đánh dấu đã gỡ.")}</p>;
  return (
    <section aria-label={`Merge ${file}`} className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b bg-sidebar px-3 py-1.5 text-xs">
        <span className="tabular-nums text-muted-foreground">{tr("Đoạn {n}/{count}", { n: at + 1, count: conflicts.length })}</span>
        <Button variant="ghost" size="icon-xs" aria-label={tr("Đoạn trước")} onClick={() => go(at - 1)}>
          <ChevronUp />
        </Button>
        <Button variant="ghost" size="icon-xs" aria-label={tr("Đoạn sau")} onClick={() => go(at + 1)}>
          <ChevronDown />
        </Button>
        <span className={cn("ml-2", left > 0 ? "text-state-waiting" : "text-state-busy")}>
          {left > 0 ? tr("Còn {count} đoạn chưa chọn", { count: left }) : tr("Đã chọn hết")}
        </span>
        <Button
          size="xs"
          className="ml-auto"
          disabled={result === null || running !== null}
          onClick={() =>
            void act("write", "git_write_resolved", { file, text: result }, () => {
              toast.success(tr("Đã gỡ conflict {file}.", { file }));
              setViews((v) => ({ ...v, [file]: "source" }));
            })
          }
        >
          {tr("Lưu và stage")}
        </Button>
      </div>
      <div className="grid shrink-0 grid-cols-3 border-b bg-sidebar text-(length:--text-2xs) font-semibold tracking-wide text-muted-foreground uppercase">
        <span className="truncate px-3 py-1">
          {tr("Của mình")} ({branches?.current ?? first?.oursLabel})
        </span>
        <span className="border-x px-3 py-1">{tr("Kết quả")}</span>
        <span className="truncate px-3 py-1">
          {tr("Của họ")} ({first?.theirsLabel})
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto font-mono text-(length:--text-caption) leading-normal">
        {segs.map((s, i) =>
          s.kind === "same" ? (
            <div key={i} className="grid grid-cols-3 py-1">
              <Same text={s.text} />
              <div className="border-x">
                <Same text={s.text} />
              </div>
              <Same text={s.text} />
            </div>
          ) : (
            <div
              key={i}
              ref={(el) => {
                rows.current[i] = el;
              }}
              role="group"
              aria-label={tr("Đoạn conflict {n}", { n: conflicts.indexOf(i) + 1 })}
              className="grid grid-cols-3 border-y border-state-error/30"
            >
              <div
                className={cn("flex flex-col gap-1 bg-state-busy/10 p-2", (picks[i] === "ours" || picks[i] === "both") && "ring-1 ring-inset ring-state-busy")}
              >
                <div className="whitespace-pre-wrap [overflow-wrap:anywhere]">{s.ours || " "}</div>
                <Button variant="outline" size="xs" className="self-start font-sans" onClick={() => setPick(i, "ours")}>
                  {tr("Lấy của mình")}
                </Button>
              </div>
              <div className="flex flex-col gap-1 border-x p-2">
                {picks[i] ? (
                  <>
                    <Textarea
                      aria-label={tr("Kết quả đoạn {n}", { n: conflicts.indexOf(i) + 1 })}
                      className="min-h-16 font-mono text-(length:--text-caption)"
                      value={pickText(s, picks[i])}
                      onChange={(e) => setPick(i, { text: e.target.value })}
                    />
                    <Button variant="ghost" size="xs" className="self-start font-sans" onClick={() => setPick(i, null)}>
                      <Undo2 data-icon="inline-start" />
                      {tr("Bỏ chọn")}
                    </Button>
                  </>
                ) : (
                  <>
                    <span className="font-sans text-muted-foreground italic">{tr("Chưa chọn")}</span>
                    <Button variant="outline" size="xs" className="self-start font-sans" onClick={() => setPick(i, "both")}>
                      {tr("Lấy cả hai")}
                    </Button>
                  </>
                )}
              </div>
              <div
                className={cn(
                  "flex flex-col gap-1 bg-state-shell/10 p-2",
                  (picks[i] === "theirs" || picks[i] === "both") && "ring-1 ring-inset ring-state-shell",
                )}
              >
                <div className="whitespace-pre-wrap [overflow-wrap:anywhere]">{s.theirs || " "}</div>
                <Button variant="outline" size="xs" className="self-start font-sans" onClick={() => setPick(i, "theirs")}>
                  {tr("Lấy của họ")}
                </Button>
              </div>
            </div>
          ),
        )}
      </div>
    </section>
  );
}
