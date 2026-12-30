/** The open files: their tabs, the file as source with change marks or as a diff with comments, and sending the comments. */
import { History, ScanText, WrapText, MessageSquarePlus, Send, TriangleAlert, X } from "lucide-react";
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { elapsed, useNow } from "@/components/AgentStatus";
import { basename } from "@/lib/worktrees";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { tr } from "@/lib/i18n";
import { reviewPrompt, sideBySide } from "@/lib/review";
import { fileType, refusals } from "@/lib/sources";
import { cn } from "@/lib/utils";

import type { ChangesState } from "@/components/changes/ChangesPanel";
import { COLOR, MARK, TOKEN, FileIcon, diffBody } from "@/components/changes/common";
import { MergeView } from "@/components/changes/MergeView";

/** The open files' tabs and the current one: source with change marks, or the diff, where a click on a line adds a comment. */
/** The empty right side of a wide panel: what to pick to fill it. Hidden when the panel is one column. */
export function Pick({ text }: { text: string }) {
  return <div className="hidden min-w-0 flex-1 place-items-center p-6 text-center text-xs text-muted-foreground @[640px]:grid">{text}</div>;
}

export function OpenFile({ c }: { c: ChangesState }) {
  const {
    act,
    changes,
    closeFile,
    comments,
    current,
    diff,
    diffError,
    draft,
    editing,
    file,
    hunks,
    readError,
    ignoreWs,
    keyOf,
    lines,
    openFile,
    opened,
    running,
    save,
    setComments,
    setDraft,
    setEditing,
    setFile,
    setIgnoreWs,
    setSplit,
    setViews,
    shown,
    side,
    source,
    split,
    status,
    toggleWrap,
    wrap,
  } = c;
  // Blame: who last changed each line, shown beside the line numbers while on.
  const [blameOn, setBlameOn] = useState(false);
  const [blame, setBlame] = useState<Blame | null>(null);
  // kept with the file it is of, so the sentence for one file never stands over another
  const [blameError, setBlameError] = useState<{ of: string; said: string } | null>(null);
  const now = useNow();
  // the marks are polled and the blame is not: what they are refused with can change (it may name a size), and the blame is asked again
  const marksRefused = source?.file === file ? source?.refused : null;
  useEffect(() => {
    if (!blameOn || !file || !c.path || shown !== "source") return setBlame(null);
    let live = true;
    const of = `${c.path}/${file}`;
    invoke<Blame>("git_blame", { path: c.path, file }).then(
      (b) => live && (setBlame(b), setBlameError(null)),
      (e) => live && (setBlame({ lines: [], commits: {} }), setBlameError({ of, said: String(e) })),
    );
    return () => {
      live = false;
    };
  }, [blameOn, file, c.path, shown, c.reload, marksRefused]);
  const blameRefused = blameOn && blameError?.of === `${c.path}/${file}` ? blameError.said : null;
  // what the panel already says of the whole folder is not said a second time over the file
  const notes = file && source?.file === file ? refusals(source.refused, blameRefused, status(file)).filter((said) => said !== c.readError) : [];
  // no empty column stands beside the lines of a file whose blame was refused
  const blameColumn = blameOn && !refusals(null, blameRefused, status(file ?? "")).length;
  const blameAt = (i: number) => {
    const h = blame?.lines[i];
    if (!blame || h === undefined || (i > 0 && blame.lines[i - 1] === h)) return null;
    if (h === null) return { hash: null, text: tr("Chưa commit") };
    const cm = blame.commits[h];
    return { hash: h, text: `${cm.author} · ${elapsed(cm.at, now) || tr("vừa xong")} · ${cm.subject}` };
  };
  return (
    <>
      {!file && <Pick text={tr("Chọn một file để xem diff hoặc nội dung.")} />}
      {file && (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col border-t bg-terminal @[640px]:border-t-0">
          <div role="tablist" aria-label={tr("File đang mở")} className="flex shrink-0 overflow-x-auto border-b bg-sidebar [scrollbar-width:none]">
            {opened.map((f) => (
              <div
                key={f}
                className={cn(
                  "flex shrink-0 items-center border-r text-xs",
                  f === file ? "bg-terminal text-foreground shadow-[inset_0_2px_0_var(--primary)]" : "text-muted-foreground",
                )}
              >
                <Button
                  type="button"
                  variant="ghost"
                  size="default"
                  role="tab"
                  aria-selected={f === file}
                  title={f}
                  className="flex items-center gap-1.5 h-auto px-3 py-1.5"
                  onClick={() => setFile(f)}
                >
                  <FileIcon name={basename(f)} />
                  <span className={cn(status(f) && COLOR[status(f)!])}>{basename(f)}</span>
                  {status(f) && <span className={cn("font-mono", COLOR[status(f)!])}>{status(f)}</span>}
                </Button>
                <Button type="button" variant="ghost" size="icon-xs" aria-label={tr("Đóng {file}", { file: f })} className="mr-1" onClick={() => closeFile(f)}>
                  <X className="size-3" />
                </Button>
              </div>
            ))}
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1 border-b bg-sidebar px-3 py-1.5">
            <span className="mr-auto flex min-w-0 items-center gap-1.5 font-mono text-xs text-muted-foreground" title={file}>
              <FileIcon name={basename(file)} />
              <span className="truncate">
                {file.slice(0, file.length - basename(file).length)}
                <span className="text-foreground">{basename(file)}</span>
              </span>
              <span className="shrink-0 rounded-chip bg-muted px-1.5 font-sans text-(length:--text-caption)">{fileType(basename(file)).name}</span>
            </span>
            {shown === "source" && (
              <Button variant="ghost" size="icon-xs" aria-pressed={wrap} aria-label={tr("Ngắt dòng")} title={tr("Ngắt dòng dài")} onClick={toggleWrap}>
                <WrapText />
              </Button>
            )}
            {shown === "source" && (
              <Button
                variant="ghost"
                size="xs"
                aria-pressed={blameOn}
                title={tr("Ai sửa từng dòng lần cuối, trong commit nào")}
                onClick={() => setBlameOn((v) => !v)}
              >
                <ScanText data-icon="inline-start" />
                Blame
              </Button>
            )}
            <Button
              variant="ghost"
              size="xs"
              title={tr("Các commit đã đổi file này, kể cả trước khi đổi tên")}
              onClick={() => {
                c.setHistoryFile(file);
                c.setShownCommit(null);
                c.setMode("history");
              }}
            >
              <History data-icon="inline-start" />
              {tr("Lịch sử file")}
            </Button>
            <div role="group" aria-label={tr("Cách xem file")} className="flex gap-0.5">
              <Button variant="ghost" size="xs" aria-pressed={shown === "source"} onClick={() => setViews((v) => ({ ...v, [file]: "source" }))}>
                Source
              </Button>
              <Button
                variant="ghost"
                size="xs"
                aria-pressed={shown === "diff"}
                disabled={!status(file)}
                title={status(file) ? undefined : tr("File chưa đổi")}
                onClick={() => {
                  const c = changes?.find((x) => x.path === file);
                  if (c) openFile(file, "diff", c.unstaged ? "unstaged" : "staged");
                }}
              >
                Diff
              </Button>
              {status(file) === "U" && (
                <Button variant="ghost" size="xs" aria-pressed={shown === "merge"} onClick={() => setViews((v) => ({ ...v, [file]: "merge" }))}>
                  Merge
                </Button>
              )}
            </div>
            {shown === "diff" && (
              <>
                <Button variant="ghost" size="xs" aria-pressed={split} title={tr("Bản cũ bên trái, bản mới bên phải")} onClick={() => setSplit((v) => !v)}>
                  {tr("Diff cạnh nhau")}
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  aria-pressed={ignoreWs}
                  title={tr("Ẩn dòng chỉ khác khoảng trắng (git diff -w)")}
                  onClick={() => setIgnoreWs((v) => !v)}
                >
                  {tr("Bỏ khoảng trắng")}
                </Button>
              </>
            )}
          </div>
          {shown === "source" && notes.length > 0 && (
            <Alert
              variant="warning"
              tabIndex={0}
              className="m-2 max-h-32 w-auto shrink-0 overflow-y-auto outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <TriangleAlert />
              {notes.map((said) => (
                <AlertDescription key={said} className="[overflow-wrap:anywhere]">
                  {said}
                </AlertDescription>
              ))}
            </Alert>
          )}
          {shown === "source" &&
            (source?.file !== file ? (
              <p className="p-3 text-xs text-muted-foreground">{tr("Đang tải…")}</p>
            ) : source.error ? (
              <p role="alert" className="p-3 text-xs text-muted-foreground">
                {source.error}
              </p>
            ) : (
              // ponytail: every line is a DOM node; a 1 MB file is about 30k of them. Virtualize if big files feel slow.
              <pre aria-label={`Source ${file}`} className="min-h-0 flex-1 overflow-auto py-2 font-mono text-xs leading-[1.6]">
                {lines!.map((tokens, i) => (
                  <div key={i} className="flex hover:bg-white/[0.03]">
                    {blameColumn && (
                      <BlameCell
                        at={blameAt(i)}
                        onOpen={(hash) => {
                          c.setHistoryFile(null);
                          c.setShownCommit(hash);
                          c.setMode("history");
                        }}
                      />
                    )}
                    <span
                      data-mark={source.allNew ? "add" : (source.marks.get(i + 1) ?? undefined)}
                      className={cn(
                        "sticky left-0 w-12 shrink-0 bg-terminal pr-3 text-right text-muted-foreground/60 select-none",
                        source.allNew ? MARK.add : source.marks.has(i + 1) && MARK[source.marks.get(i + 1)!],
                      )}
                    >
                      {i + 1}
                    </span>
                    <span className={cn("pr-4", wrap ? "min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere]" : "whitespace-pre")}>
                      {tokens.length === 0
                        ? " "
                        : tokens.map((t, j) => (
                            <span key={j} className={t.kind ? TOKEN[t.kind] : undefined}>
                              {t.text}
                            </span>
                          ))}
                    </span>
                  </div>
                ))}
              </pre>
            ))}
          {shown === "merge" && (
            // hidden while the list is not read, kept for its picks
            <div className={readError ? "hidden" : "contents"}>
              <MergeView key={file} c={c} />
            </div>
          )}
          {shown === "diff" && diff === null && (
            <p role={diffError ? "alert" : undefined} className="p-3 text-xs text-muted-foreground [overflow-wrap:anywhere]">
              {diffError ?? tr("Đang tải…")}
            </p>
          )}
          {shown === "diff" && diff !== null && (
            <pre aria-label={`Diff ${file}`} className="min-h-0 flex-1 overflow-auto p-3 font-mono text-(length:--text-caption) leading-normal">
              {diffBody(diff).length === 0 ? (
                tr("(không có diff, có thể là file nhị phân)")
              ) : split ? (
                // ponytail: comments are made in the one-column view only.
                <div className="grid grid-cols-2 gap-x-2">
                  {sideBySide(diffBody(diff)).map((row, i) =>
                    row.left?.kind === "meta" ? (
                      <div key={i} className="col-span-2 whitespace-pre-wrap break-all text-state-shell">
                        {row.left.text}
                      </div>
                    ) : (
                      [row.left, row.right].map((l, j) => (
                        <div
                          key={`${i}${j}`}
                          data-testid={j === 0 ? "diff-left" : "diff-right"}
                          className={cn(
                            "min-w-0 whitespace-pre-wrap break-all",
                            l?.kind === "add" && "bg-state-busy/15 text-state-busy",
                            l?.kind === "del" && "bg-state-error/15 text-state-error",
                          )}
                        >
                          {l ? l.text.slice(1) || " " : " "}
                        </div>
                      ))
                    ),
                  )}
                </div>
              ) : (
                diffBody(diff).map((line, i, all) => {
                  // Hunk n is the n-th `@@` line, as git splits the same diff.
                  const hunk = line.text.startsWith("@@") ? all.slice(0, i).filter((l) => l.text.startsWith("@@")).length : -1;
                  const k = keyOf(line);
                  const mine = comments.find((c) => c.file === file && keyOf(c.line) === k);
                  const commentable = line.no !== null;
                  return (
                    <div key={i}>
                      <div
                        role={commentable ? "button" : undefined}
                        tabIndex={commentable ? 0 : undefined}
                        title={commentable ? tr("Bấm để nhận xét dòng này") : undefined}
                        onClick={() => commentable && (setEditing(k), setDraft(mine?.text ?? ""))}
                        onKeyDown={(e) => commentable && e.key === "Enter" && (setEditing(k), setDraft(mine?.text ?? ""))}
                        className={cn(
                          // Long lines wrap at the panel edge, so nothing hides off to the right.
                          "whitespace-pre-wrap break-all",
                          commentable && "cursor-pointer hover:bg-sidebar-accent",
                          line.kind === "add" && "bg-state-busy/15 text-state-busy",
                          line.kind === "del" && "bg-state-error/15 text-state-error",
                          line.text.startsWith("@@") && "text-state-shell",
                        )}
                      >
                        {hunk >= 0 && hunks && current && (
                          <Button
                            variant="outline"
                            size="xs"
                            className="float-right ml-2 h-5 px-1.5 font-sans text-(length:--text-2xs)"
                            disabled={running !== null}
                            onClick={(e) => {
                              e.stopPropagation();
                              void act("hunk", "git_stage_hunk", { file: current.path, index: hunk, unstage: side === "staged" });
                            }}
                          >
                            {side === "staged" ? tr("Bỏ stage hunk") : tr("Stage hunk")}
                          </Button>
                        )}
                        {line.text || " "}
                      </div>
                      {editing === k && (
                        <Input
                          autoFocus
                          aria-label={tr("Nhận xét")}
                          value={draft}
                          placeholder={tr("Nhận xét, Enter để lưu, Esc để hủy")}
                          className="my-1 h-7 font-sans text-xs"
                          onChange={(e) => setDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") save(line);
                            if (e.key === "Escape") setEditing(null);
                          }}
                        />
                      )}
                      {mine && editing !== k && (
                        <div className="my-0.5 flex items-start gap-1.5 rounded bg-state-waiting/15 px-2 py-1 font-sans text-xs whitespace-normal text-state-waiting">
                          <MessageSquarePlus className="mt-0.5 size-3 shrink-0" />
                          <span className="min-w-0 flex-1">{mine.text}</span>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            aria-label={tr("Xóa nhận xét")}
                            className="shrink-0 opacity-70 hover:opacity-100"
                            onClick={() => setComments((c) => c.filter((x) => x !== mine))}
                          >
                            <X className="size-3" />
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </pre>
          )}
        </div>
      )}
    </>
  );
}

/** Sends every comment to the worktree's Claude tab as one prompt, or clears them. */
export function ReviewBar({ c }: { c: ChangesState }) {
  const { comments, onSend, setComments, target } = c;
  return (
    <>
      {comments.length > 0 && (
        <div className="flex shrink-0 items-center gap-2 border-t px-4 py-3">
          <Button
            size="sm"
            className="flex-1"
            disabled={!target}
            title={target ? tr("Dán vào {label}, không tự nhấn Enter", { label: target.label }) : tr("Worktree này chưa có tab Claude")}
            onClick={() => {
              onSend(reviewPrompt(comments));
              setComments([]);
            }}
          >
            <Send data-icon="inline-start" />
            {tr("Gửi {count} nhận xét cho Claude", { count: comments.length })}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setComments([])}>
            {tr("Xóa hết")}
          </Button>
        </div>
      )}
    </>
  );
}

type Blame = { lines: (string | null)[]; commits: Record<string, { author: string; at: number; subject: string }> };

/** The blame column: the commit at the first line of each run of lines it last changed; a click opens it in History. */
function BlameCell({ at, onOpen }: { at: { hash: string | null; text: string } | null; onOpen: (hash: string) => void }) {
  return (
    <span data-blame className="w-56 shrink-0 truncate border-r pr-2 pl-3 font-sans text-(length:--text-2xs) text-muted-foreground select-none">
      {at &&
        (at.hash ? (
          <button type="button" className="max-w-full truncate hover:text-foreground hover:underline" title={at.text} onClick={() => onOpen(at.hash!)}>
            {at.text}
          </button>
        ) : (
          <span className="italic">{at.text}</span>
        ))}
    </span>
  );
}
