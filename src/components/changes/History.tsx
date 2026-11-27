/** The Changes panel's History tab: the commits of the branch (or of all branches) with their graph, 200 a page, searched by
 * message, author or hash; only the rows in view are drawn. The picked commit shows on the right with its files and diffs.
 * A row's right-click menu copies the hash, makes a branch from it, asks Claude to explain it, or reverts it. */
import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ChevronRight, Copy, Ellipsis, GitBranchPlus, MessageSquareText, Tag as TagIcon, Undo2 } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { elapsed, useNow } from "@/components/AgentStatus";
import { confirmDialog } from "@/components/ConfirmHost";
import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/context-menu";
import { Input } from "@/components/ui/input";
import { graphRows, type GraphRow } from "@/lib/commitGraph";
import { tr } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { basename } from "@/lib/worktrees";
import type { ChangesState } from "@/components/changes/ChangesPanel";
import { FileIcon, diffBody } from "@/components/changes/common";

type Commit = { hash: string; parents: string[]; author: string; at: number; subject: string; refs: string[] };
type Tag = { name: string; hash: string; subject: string };
type CommitDetail = {
  hash: string;
  parents: string[];
  author: string;
  email: string;
  at: number;
  message: string;
  files: { path: string; added: number; removed: number }[];
};

const PAGE = 200;
const ROW = 30;
const LANE = 12;
/** Extra rows drawn above and below the ones in view, so a fast scroll shows no gap. */
const OVERSCAN = 12;
const COLORS = ["var(--color-state-busy)", "var(--primary)", "var(--color-state-waiting)", "var(--color-state-shell)", "#f472b6", "#60a5fa", "#a78bfa"];
const color = (lane: number) => COLORS[lane % COLORS.length];
const x = (lane: number) => LANE / 2 + 4 + lane * LANE;

function Graph({ row, width }: { row: GraphRow; width: number }) {
  const mid = ROW / 2;
  return (
    <svg aria-hidden width={width} height={ROW} className="shrink-0" fill="none" strokeWidth={1.6}>
      {row.up.map((e, i) => (
        <path key={`u${i}`} d={`M${x(e.from)} 0 C ${x(e.from)} ${mid / 2}, ${x(e.to)} ${mid / 2}, ${x(e.to)} ${mid}`} stroke={color(e.to)} />
      ))}
      {row.down.map((e, i) => (
        <path key={`d${i}`} d={`M${x(e.from)} ${mid} C ${x(e.from)} ${mid * 1.5}, ${x(e.to)} ${mid * 1.5}, ${x(e.to)} ${ROW}`} stroke={color(e.to)} />
      ))}
      <circle cx={x(row.lane)} cy={mid} r={3.6} fill={color(row.color)} stroke="var(--sidebar)" strokeWidth={1.5} />
    </svg>
  );
}

/** "HEAD -> main", "origin/main", "tag: v1" as short chips; HEAD alone is left out. */
function Refs({ refs }: { refs: string[] }) {
  const names = refs.map((r) => r.replace(/^HEAD -> /, "")).filter((r) => r !== "HEAD");
  return (
    <>
      {names.map((r) => (
        <span
          key={r}
          className={cn(
            "shrink-0 rounded-[5px] px-1 text-(length:--text-2xs)",
            r.startsWith("tag: ")
              ? "bg-state-waiting/15 text-state-waiting"
              : r.includes("/")
                ? "bg-muted text-muted-foreground"
                : "bg-primary/15 text-primary",
          )}
        >
          {r.replace(/^tag: /, "")}
        </span>
      ))}
    </>
  );
}

export function HistoryList({ c }: { c: ChangesState }) {
  const { act, historyFile, onAskClaude, path, reload, running, setCreateFrom, setHistoryFile, setShownCommit, shownCommit } = c;
  const [all, setAll] = useState(false);
  const [query, setQuery] = useState("");
  const [q, setQ] = useState("");
  const [list, setList] = useState<Commit[]>([]);
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);
  const [top, setTop] = useState(0);
  const [height, setHeight] = useState(600);
  const box = useRef<HTMLDivElement>(null);
  const now = useNow();
  const [tags, setTags] = useState<Tag[]>([]);
  const [tagsOpen, setTagsOpen] = useState(false);
  /** The commit a new tag goes on, while the tag dialog is open. */
  const [tagging, setTagging] = useState<Commit | null>(null);
  useEffect(() => {
    if (!path) return;
    invoke<Tag[]>("git_tags", { path }).then(setTags, () => setTags([]));
  }, [path, reload]);
  async function deleteTag(t: Tag, remote: boolean) {
    const ok = await confirmDialog(
      remote
        ? tr("Xoá tag {name} ở máy này và trên origin?", { name: t.name })
        : tr("Xoá tag {name} ở máy này? Tag trên origin (nếu có) giữ nguyên.", { name: t.name }),
      { title: tr("Xoá tag"), kind: "warning", okLabel: tr("Xoá tag"), cancelLabel: tr("Hủy") },
    );
    if (ok) await act("tag-delete", "git_tag_delete", { name: t.name, remote }, () => toast.success(tr("Đã xoá tag {name}.", { name: t.name })));
  }
  // The search runs a moment after typing stops.
  useEffect(() => {
    const t = setTimeout(() => setQ(query.trim()), 250);
    return () => clearTimeout(t);
  }, [query]);
  async function load(skip: number) {
    if (!path) return;
    setLoading(true);
    try {
      const page = await invoke<Commit[]>("git_log", { path, all, query: q || null, skip, limit: PAGE, file: historyFile });
      setList((l) => (skip === 0 ? page : [...l, ...page]));
      setDone(page.length < PAGE);
    } catch (e) {
      toast.error(String(e));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, all, q, reload, historyFile]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHeight(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const rows = useMemo(() => graphRows(list), [list]);
  const width = x(Math.max(0, ...rows.map((r) => r.lanes - 1))) + LANE / 2 + 2;
  const first = Math.max(0, Math.floor(top / ROW) - OVERSCAN);
  const last = Math.min(list.length, Math.ceil((top + height) / ROW) + OVERSCAN);
  function onScroll(e: React.UIEvent<HTMLDivElement>) {
    const el = e.currentTarget;
    setTop(el.scrollTop);
    if (!done && !loading && el.scrollTop + el.clientHeight > el.scrollHeight - ROW * 20) void load(list.length);
  }
  async function revert(cm: Commit) {
    const ok = await confirmDialog(tr('Tạo commit mới đảo ngược {hash} "{subject}"?', { hash: cm.hash.slice(0, 8), subject: cm.subject }), {
      title: tr("Revert commit"),
      kind: "warning",
      okLabel: "Revert",
      cancelLabel: tr("Hủy"),
    });
    if (ok) await act("revert", "git_revert", { hash: cm.hash }, () => toast.success(tr("Đã revert {hash}.", { hash: cm.hash.slice(0, 8) })));
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {historyFile && (
        <div className="flex shrink-0 items-center gap-2 border-b px-2 py-1.5 text-xs">
          <span className="flex min-w-0 items-center gap-1.5 rounded-md bg-primary/15 px-2 py-0.5 text-primary">
            <FileIcon name={basename(historyFile)} />
            <span className="truncate">{tr("File: {file}", { file: historyFile })}</span>
            <button type="button" aria-label={tr("Bỏ lọc theo file")} className="ml-1 shrink-0 hover:text-foreground" onClick={() => setHistoryFile(null)}>
              ✕
            </button>
          </span>
        </div>
      )}
      {tags.length > 0 && (
        <section aria-label="Tag" className="shrink-0 border-b px-2 py-1 text-xs">
          <button
            type="button"
            aria-expanded={tagsOpen}
            className="flex w-full items-center gap-1.5 py-0.5 text-(length:--text-2xs) font-semibold tracking-[0.07em] text-muted-foreground uppercase"
            onClick={() => setTagsOpen((v) => !v)}
          >
            <ChevronRight className={cn("size-3 transition-transform", tagsOpen && "rotate-90")} />
            Tag
            <span className="tabular-nums">{tags.length}</span>
          </button>
          {tagsOpen && (
            <ul className="flex max-h-40 flex-col overflow-y-auto pb-1">
              {tags.map((t) => (
                <li key={t.name} className="flex items-center gap-2 rounded-md px-1 hover:bg-sidebar-accent/50">
                  <button type="button" className="flex min-w-0 flex-1 items-center gap-2 py-0.5 text-left" onClick={() => setShownCommit(t.hash)}>
                    <TagIcon className="size-3 shrink-0 text-state-waiting" />
                    <span className="shrink-0 font-medium">{t.name}</span>
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">{t.subject}</span>
                    <span className="shrink-0 font-mono text-(length:--text-2xs) text-muted-foreground">{t.hash.slice(0, 7)}</span>
                  </button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon-xs" aria-label={tr("Thao tác cho tag {name}", { name: t.name })} disabled={running !== null}>
                        <Ellipsis />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        onSelect={() =>
                          void act("tag-push", "git_tag_push", { name: t.name }, () => toast.success(tr("Đã push tag {name}.", { name: t.name })))
                        }
                      >
                        {tr("Push lên origin")}
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => void deleteTag(t, false)}>{tr("Xoá ở máy này")}</DropdownMenuItem>
                      <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => void deleteTag(t, true)}>
                        {tr("Xoá cả trên origin")}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      <div className="flex shrink-0 items-center gap-2 border-b p-2">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={tr("Tìm message, tác giả, hash…")}
          aria-label={tr("Tìm commit")}
          className="h-7 text-xs"
        />
        <Button variant="ghost" size="xs" aria-pressed={all} title={tr("Vẽ cả branch local và remote")} onClick={() => setAll((v) => !v)}>
          {tr("Mọi nhánh")}
        </Button>
      </div>
      <div ref={box} onScroll={onScroll} className="relative min-h-0 flex-1 overflow-y-auto select-none" role="list" aria-label={tr("Lịch sử commit")}>
        {list.length === 0 && !loading && (
          <p className="px-4 py-3 text-xs text-muted-foreground">{q ? tr("Không có commit nào khớp.") : tr("Chưa có commit.")}</p>
        )}
        <div style={{ height: list.length * ROW }} className="relative">
          {list.slice(first, last).map((cm, k) => {
            const i = first + k;
            return (
              <ContextMenu key={cm.hash}>
                <ContextMenuTrigger asChild>
                  <div
                    role="listitem"
                    aria-label={cm.subject}
                    aria-current={shownCommit === cm.hash ? "true" : undefined}
                    data-hash={cm.hash}
                    style={{ top: i * ROW, height: ROW }}
                    className={cn(
                      "absolute inset-x-0 flex cursor-pointer items-center gap-2 pr-2 text-xs hover:bg-sidebar-accent/60",
                      shownCommit === cm.hash && "bg-sidebar-accent",
                    )}
                    onClick={() => setShownCommit(cm.hash)}
                  >
                    <Graph row={rows[i]} width={width} />
                    <span className="min-w-0 flex-1 truncate">{cm.subject}</span>
                    <Refs refs={cm.refs} />
                    <span className="hidden shrink-0 text-muted-foreground @[480px]:inline">{cm.author}</span>
                    <span className="shrink-0 text-muted-foreground tabular-nums">{elapsed(cm.at, now) || tr("vừa xong")}</span>
                    <span className="shrink-0 font-mono text-(length:--text-2xs) text-muted-foreground">{cm.hash.slice(0, 7)}</span>
                  </div>
                </ContextMenuTrigger>
                <ContextMenuContent aria-label={cm.subject} className="w-max min-w-52 whitespace-nowrap">
                  <ContextMenuItem
                    onSelect={() =>
                      void navigator.clipboard.writeText(cm.hash).then(
                        () => toast.success(tr("Đã chép hash.")),
                        () => toast.error(tr("Không chép được.")),
                      )
                    }
                  >
                    <Copy />
                    {tr("Chép hash")}
                  </ContextMenuItem>
                  <ContextMenuItem onSelect={() => setCreateFrom(cm.hash)}>
                    <GitBranchPlus />
                    {tr("Tạo branch từ commit này…")}
                  </ContextMenuItem>
                  <ContextMenuItem onSelect={() => setTagging(cm)}>
                    <TagIcon />
                    {tr("Tạo tag…")}
                  </ContextMenuItem>
                  <ContextMenuItem
                    onSelect={() => onAskClaude(`Explain commit ${cm.hash} ("${cm.subject}"): what it changes and why. Read it with git show ${cm.hash}.`)}
                  >
                    <MessageSquareText />
                    {tr("Nhờ Claude giải thích")}
                  </ContextMenuItem>
                  <ContextMenuSeparator />
                  <ContextMenuItem disabled={running !== null} onSelect={() => void revert(cm)}>
                    <Undo2 />
                    {tr("Revert commit…")}
                  </ContextMenuItem>
                </ContextMenuContent>
              </ContextMenu>
            );
          })}
        </div>
        {loading && <p className="px-4 py-2 text-xs text-muted-foreground">{tr("Đang tải…")}</p>}
      </div>
      {tagging && (
        <TagDialog
          commit={tagging}
          taken={tags.map((t) => t.name)}
          onClose={() => setTagging(null)}
          onCreate={(name, message) => {
            const hash = tagging.hash;
            setTagging(null);
            void act("tag", "git_tag_create", { name, hash, message }, () => toast.success(tr("Đã tạo tag {name}.", { name })));
          }}
        />
      )}
    </div>
  );
}

/** A tag on one commit: lightweight, or annotated when a note is given. */
function TagDialog({
  commit,
  taken,
  onCreate,
  onClose,
}: {
  commit: Commit;
  taken: string[];
  onCreate: (name: string, message: string | null) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [annotated, setAnnotated] = useState(false);
  const clash = taken.includes(name.trim());
  const ok = name.trim() !== "" && !clash && (!annotated || note.trim() !== "");
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{tr("Tạo tag")}</DialogTitle>
        </DialogHeader>
        <p className="truncate text-xs text-muted-foreground">
          <span className="font-mono">{commit.hash.slice(0, 8)}</span> {commit.subject}
        </p>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (ok) onCreate(name.trim(), annotated ? note.trim() : null);
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="tag-name">{tr("Tên tag")}</Label>
            <Input id="tag-name" autoFocus placeholder="v1.2.0" value={name} onChange={(e) => setName(e.target.value)} />
            {clash && <p className="text-xs text-destructive">{tr("Đã có tag {name}", { name: name.trim() })}</p>}
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={annotated} onCheckedChange={(v) => setAnnotated(v === true)} />
            {tr("Kèm ghi chú (annotated tag)")}
          </label>
          {annotated && <Input aria-label={tr("Ghi chú tag")} value={note} onChange={(e) => setNote(e.target.value)} />}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {tr("Hủy")}
            </Button>
            <Button type="submit" disabled={!ok}>
              {tr("Tạo tag")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The picked commit: whole message, author, date, hash, its files; a file shows its diff in the commit. */
export function CommitView({ c }: { c: ChangesState }) {
  const { path, shownCommit } = c;
  const [d, setD] = useState<CommitDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const [diff, setDiff] = useState<string | null>(null);
  useEffect(() => {
    if (!path || !shownCommit) return;
    let live = true;
    invoke<CommitDetail>("git_commit_detail", { path, hash: shownCommit }).then(
      (x) => live && setD(x),
      (e) => live && setError(String(e)),
    );
    return () => {
      live = false;
    };
  }, [path, shownCommit]);
  useEffect(() => {
    if (!path || !shownCommit || !file) return setDiff(null);
    let live = true;
    invoke<string>("git_commit_diff", { path, hash: shownCommit, file }).then(
      (t) => live && setDiff(t),
      (e) => live && setError(String(e)),
    );
    return () => {
      live = false;
    };
  }, [path, shownCommit, file]);
  if (error)
    return (
      <p role="alert" className="flex-1 p-3 text-xs text-muted-foreground">
        {error}
      </p>
    );
  if (!d) return <p className="flex-1 p-3 text-xs text-muted-foreground">{tr("Đang tải…")}</p>;
  const [subject, ...body] = d.message.trim().split("\n");
  return (
    <section
      aria-label={tr("Commit {hash}", { hash: d.hash.slice(0, 8) })}
      className="flex min-h-0 min-w-0 flex-1 flex-col border-t bg-terminal @[640px]:border-t-0"
    >
      <div className="flex shrink-0 flex-col gap-1 border-b bg-sidebar px-3 py-2 text-xs">
        <b className="text-sm">{subject}</b>
        {body.join("\n").trim() && <p className="whitespace-pre-wrap text-muted-foreground">{body.join("\n").trim()}</p>}
        <span className="text-muted-foreground">
          {d.author} &lt;{d.email}&gt; · {new Date(d.at).toLocaleString()} ·{" "}
          <span className="font-mono" title={d.hash}>
            {d.hash.slice(0, 12)}
          </span>
          {d.parents.length > 1 && ` · ${tr("merge, so với cha đầu")}`}
        </span>
      </div>
      <ul aria-label={tr("File của commit")} className="flex max-h-48 shrink-0 flex-col overflow-y-auto border-b p-1 text-xs">
        {d.files.map((f) => (
          <li key={f.path}>
            <Button
              type="button"
              variant="ghost"
              size="default"
              aria-label={f.path}
              aria-pressed={file === f.path}
              className="flex h-auto w-full items-center justify-start gap-2 p-1 text-left text-xs font-normal"
              onClick={() => setFile((x) => (x === f.path ? null : f.path))}
            >
              <FileIcon name={basename(f.path)} />
              <span className="min-w-0 flex-1 truncate">{f.path}</span>
              <span className="shrink-0 text-state-busy tabular-nums">+{f.added}</span>
              <span className="shrink-0 text-state-error tabular-nums">−{f.removed}</span>
            </Button>
          </li>
        ))}
      </ul>
      {file && (
        <pre aria-label={`Diff ${file}`} className="min-h-0 flex-1 overflow-auto p-3 font-mono text-(length:--text-caption) leading-normal">
          {diff === null
            ? tr("Đang tải…")
            : diffBody(diff).length === 0
              ? tr("(không có diff, có thể là file nhị phân)")
              : diffBody(diff).map((l, i) => (
                  <div
                    key={i}
                    className={cn(
                      "whitespace-pre-wrap break-all",
                      l.kind === "add" && "bg-state-busy/15 text-state-busy",
                      l.kind === "del" && "bg-state-error/15 text-state-error",
                      l.text.startsWith("@@") && "text-state-shell",
                    )}
                  >
                    {l.text || " "}
                  </div>
                ))}
        </pre>
      )}
    </section>
  );
}
