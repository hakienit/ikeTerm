import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { confirmDialog } from "@/components/ConfirmHost";
import { toast } from "@/lib/toast";
import { Maximize2, Minimize2, TriangleAlert, X } from "lucide-react";
import { basename } from "@/lib/worktrees";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { tr } from "@/lib/i18n";
import { usePanelWidth } from "@/lib/panelWidth";
import { parseDiff, type DiffLine, type ReviewComment } from "@/lib/review";
import { changeMarks, tokenize, treeRows } from "@/lib/sources";
import { usePoll } from "@/lib/tracking";
import { cn } from "@/lib/utils";
import { useGitRefresh } from "@/lib/useGitRefresh";
import { RefreshFolder } from "@/components/RefreshFolder";
import type { Branches, Change, Worktree } from "@/types";

/** How an open file shows: its text, its diff, or (while it conflicts) the three-column merge. */
export type View = "source" | "diff" | "merge";
/** The panel's left list: the file tree, the changed files, or the commit history. */
export type Mode = "sources" | "changes" | "history";
import { WRAP_KEY, MODE_KEY, type Source, type Props } from "@/components/changes/common";
import { BranchBar } from "@/components/changes/BranchBar";
import { SourcesTree, ChangesList } from "@/components/changes/FileList";
import { OpenFile, Pick, ReviewBar } from "@/components/changes/OpenFile";
import { CommitView, HistoryList } from "@/components/changes/History";

/** Files of one worktree, read-only: Sources (the file tree) or Changes (changed files, stage, commit, push). Files open in tabs,
 * each as Source (the whole file, change marks in the gutter) or Diff. Click a diff line to comment, then send all comments to Claude as one prompt. */
export function ChangesPanel(props: Props) {
  const c = useChangesPanel(props);
  const refresh = useGitRefresh();
  const { changes, file, full, handle, mode, onClose, path, setFull, setMode, shownCommit, width } = c;
  // Said in every mode, so a tree with no marks never reads as unchanged; only Changes has its list and diff replaced by it.
  const refused = mode === "changes" && c.readError !== null;
  // The right side holds the open file, or in History the picked commit.
  const right = !refused && (mode === "history" ? shownCommit !== null : file !== null);
  const list = useListWidth();
  return (
    <aside
      aria-label={tr("Panel thay đổi")}
      // Full screen takes the place of the terminal area and keeps the app sidebar (App hides [data-workspace]).
      data-changes-full={full || undefined}
      style={full ? undefined : { width, maxWidth: "max(300px, 100vw - 640px)" }}
      className={cn("@container relative flex min-h-0 flex-col border-l bg-sidebar text-sidebar-foreground", full ? "min-w-0 flex-1" : "shrink-0")}
    >
      <div
        hidden={full}
        role="separator"
        aria-orientation="vertical"
        aria-label={tr("Đổi độ rộng panel thay đổi")}
        title={tr("Kéo để đổi độ rộng, bấm đúp để về mặc định")}
        {...handle}
        className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none after:pointer-events-none after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:transition-colors hover:after:bg-primary active:after:bg-primary"
      />
      <div data-tauri-drag-region className="flex h-[48px] shrink-0 items-center justify-between border-b px-4">
        <span className="truncate text-sm font-medium" title={path ?? undefined}>
          {tr("Thay đổi")}
          {path ? ` · ${basename(path)}` : ""}
        </span>
        <Button
          variant="ghost"
          size="icon-xs"
          className="ml-auto"
          aria-pressed={full}
          aria-label={full ? tr("Thu panel về bên phải") : tr("Toàn màn hình")}
          title={full ? tr("Thu panel về bên phải") : tr("Toàn màn hình")}
          onClick={() => setFull((v) => !v)}
        >
          {full ? <Minimize2 /> : <Maximize2 />}
        </Button>
        <Button variant="ghost" size="icon-xs" aria-label={tr("Đóng panel thay đổi")} onClick={onClose}>
          <X />
        </Button>
      </div>
      {!path && <p className="px-4 py-3 text-xs text-muted-foreground">{tr("Chọn một tab trong repo.")}</p>}
      <BranchBar c={c} noFetch={props.noFetch} />
      {path && (
        <div className="flex min-h-0 flex-1 flex-col @[640px]:flex-row">
          <div
            style={{ "--list-w": `${list.width}px` } as React.CSSProperties}
            className={cn(
              "relative flex min-h-0 flex-col",
              !refused && "@[640px]:w-(--list-w) @[640px]:max-h-none @[640px]:max-w-[calc(100%-240px)] @[640px]:shrink-0 @[640px]:border-r",
              right ? "max-h-72 shrink-0" : "flex-1",
            )}
          >
            <div
              // Only with a file open: without one the list fills the panel.
              hidden={!right}
              role="separator"
              aria-orientation="vertical"
              aria-label={tr("Đổi độ rộng danh sách file")}
              title={tr("Kéo để đổi độ rộng, bấm đúp để về mặc định")}
              {...list.handle}
              className="absolute inset-y-0 -right-1 z-10 hidden w-2 cursor-col-resize touch-none after:pointer-events-none after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:transition-colors hover:after:bg-primary active:after:bg-primary @[640px]:block"
            />
            <div role="group" aria-label={tr("Xem theo")} className="flex shrink-0 gap-1 border-b p-2">
              {(["sources", "changes", "history"] as const).map((m) => (
                <Button key={m} variant="ghost" size="xs" className="flex-1" aria-pressed={mode === m} onClick={() => setMode(m)}>
                  {m === "sources" ? "Sources" : m === "changes" ? "Changes" : "History"}
                  {m === "changes" && changes && changes.length > 0 && <span className="text-state-waiting tabular-nums">{changes.length}</span>}
                </Button>
              ))}
            </div>
            {c.readError && (
              <Alert
                variant="warning"
                tabIndex={0}
                className="m-2 max-h-32 w-auto shrink-0 overflow-y-auto outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                data-testid="changes-refused"
              >
                <TriangleAlert />
                <AlertDescription className="[overflow-wrap:anywhere]">{(props.late && refresh.folders[c.path!]?.error) || c.readError}</AlertDescription>
                {(props.late || refresh.folders[c.path!]?.running) && (
                  <AlertAction>
                    <RefreshFolder path={c.path!} />
                  </AlertAction>
                )}
              </Alert>
            )}
            {mode === "sources" ? <SourcesTree c={c} /> : mode === "history" ? <HistoryList c={c} /> : !refused && <ChangesList c={c} />}
          </div>
          {mode === "history" ? (
            shownCommit !== null ? (
              <CommitView key={shownCommit} c={c} />
            ) : (
              <Pick text={tr("Chọn một commit để xem file và diff của nó.")} />
            )
          ) : (
            // hidden, not unmounted: the picks of a merge outlive a read that failed once
            <div className={refused ? "hidden" : "contents"}>
              <OpenFile c={c} />
            </div>
          )}
        </div>
      )}
      <ReviewBar c={c} />
    </aside>
  );
}

const LIST_KEY = "iketerm.changesListWidth";
const LIST_DEFAULT = 288;
/** The file list's width inside the panel: dragged from its right edge (relative to where the drag began), kept, double-click resets. */
function useListWidth() {
  const [width, setWidth] = useState(() => {
    const n = Number(localStorage.getItem(LIST_KEY));
    return n >= 200 && n <= 1200 ? n : LIST_DEFAULT;
  });
  const [start, setStart] = useState<{ x: number; w: number } | null>(null);
  const clamp = (w: number) => Math.min(1200, Math.max(200, Math.round(w)));
  const keep = (w: number) => {
    setWidth(w);
    try {
      localStorage.setItem(LIST_KEY, String(w));
    } catch {}
  };
  const handle = {
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      setStart({ x: e.clientX, w: width });
    },
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
      if (start && e.currentTarget.hasPointerCapture(e.pointerId)) setWidth(clamp(start.w + e.clientX - start.x));
    },
    onLostPointerCapture: () => {
      if (start) keep(width);
      setStart(null);
    },
    onDoubleClick: () => keep(LIST_DEFAULT),
  };
  return { width, handle };
}

/** The Changes panel's state: the worktree's changed files and branches polled every 3 s, the open files and how each shows, the review comments, and the git actions. */
export function useChangesPanel({ path, repo, worktrees, target, onSend, onAskClaude, onClose }: Props) {
  const [changes, setChanges] = useState<Change[] | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const [mode, setModeState] = useState<Mode>(() => {
    const m = localStorage.getItem(MODE_KEY);
    return m === "sources" || m === "history" ? m : "changes";
  });
  const setMode = (m: Mode) => {
    localStorage.setItem(MODE_KEY, m);
    setModeState(m);
  };
  /** Open files in tab order, and how each one shows. */
  const [opened, setOpened] = useState<string[]>([]);
  const [views, setViews] = useState<Record<string, View>>({});
  const viewOf = (f: string | null) => (f ? (views[f] ?? "source") : "source");
  const [files, setFiles] = useState<string[] | null>(null);
  const [filter, setFilter] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [source, setSource] = useState<Source | null>(null);
  const [full, setFull] = useState(false);
  // Which diff of the file is open: what is staged (index against HEAD) or what is not yet (working tree against index).
  const [side, setSide] = useState<"staged" | "unstaged">("unstaged");
  const [split, setSplit] = useState(false);
  // Long lines wrap by default, so a Markdown paragraph reads without scrolling sideways. Kept across restarts.
  const [wrap, setWrap] = useState(() => {
    try {
      return localStorage.getItem(WRAP_KEY) !== "off";
    } catch {
      return true;
    }
  });
  const toggleWrap = () =>
    setWrap((w) => {
      try {
        localStorage.setItem(WRAP_KEY, w ? "off" : "on");
      } catch {}
      return !w;
    });
  const [branches, setBranches] = useState<Branches | null>(null);
  /** History shows only this file's commits, when set. */
  const [historyFile, setHistoryFile] = useState<string | null>(null);
  /** The commit picked in History, by hash. */
  const [shownCommit, setShownCommit] = useState<string | null>(null);
  /** The Create branch dialog is open, from this base ("" for the current branch); null while closed. */
  const [createFrom, setCreateFrom] = useState<string | null>(null);
  const [diff, setDiff] = useState<string | null>(null);
  // kept with what it is of, so the sentence for one diff never stands over another while that one is read
  const [diffRefused, setDiffRefused] = useState<{ of: string; said: string } | null>(null);
  const diffOf = `${path}/${side}/${file}`;
  const diffError = diffRefused?.of === diffOf ? diffRefused.said : null;
  /** Why git would not list the changes, as Rust said it, and of which worktree; a read that works clears it. */
  const [failed, setFailed] = useState<{ path: string; text: string } | null>(null);
  const readError = failed && failed.path === path ? failed.text : null;
  const [ignoreWs, setIgnoreWs] = useState(false);
  const [message, setMessage] = useState("");
  const [running, setRunning] = useState<string | null>(null);
  // Bumped after a git action, so the list reloads at once instead of on the next 3 s tick.
  const [reload, setReload] = useState(0);
  // a refresh by hand of this folder worked, here or in the sidebar: list, branches, open file and tree are read again
  const { done } = useGitRefresh();
  useEffect(() => {
    if (done?.path === path) setReload((n) => n + 1);
  }, [done]); // eslint-disable-line react-hooks/exhaustive-deps
  const { width, handle } = usePanelWidth("iketerm.changesWidth", "right", 720, 300, 1800);
  // ponytail: comments key on file + line number of the diff as it was when written. They are not re-anchored if the file changes under them.
  const [comments, setComments] = useState<ReviewComment[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const keyOf = (l: DiffLine) => `${l.kind}${l.no}`;
  const save = (line: DiffLine) => {
    const text = draft.trim();
    if (text && file) setComments((c) => [...c.filter((x) => x.file !== file || keyOf(x.line) !== keyOf(line)), { file, line, text }]);
    setEditing(null);
    setDraft("");
  };

  function openFile(f: string, view: View, diffSide?: "staged" | "unstaged") {
    setOpened((o) => (o.includes(f) ? o : [...o, f]));
    setViews((v) => ({ ...v, [f]: view }));
    if (diffSide) setSide(diffSide);
    setFile(f);
  }
  function closeFile(f: string) {
    const rest = opened.filter((x) => x !== f);
    setOpened(rest);
    if (file === f) setFile(rest.at(-1) ?? null);
  }

  const current = changes?.find((c) => c.path === file && (side === "staged" ? c.staged : c.unstaged));
  // A rename is not offered: its patch would add the new name and leave the old file behind.
  const targets = path && repo && current && current.status !== "R" && current.status !== "U" ? worktrees.filter((w) => w.path !== path && !w.prunable) : [];
  async function applyTo(w: Worktree) {
    if (!path || !repo || !current) return;
    const name = w.branch ?? basename(w.path);
    if (
      !(await confirmDialog(tr("Áp thay đổi của {file} vào worktree {name}?\nKhông commit. Worktree này giữ nguyên.", { file: current.path, name }), {
        title: tr("Áp sang worktree khác"),
        kind: "warning",
      }))
    )
      return;
    try {
      await invoke("worktree_apply", { repo, from: path, to: w.path, file: current.path, untracked: current.status === "?" });
      toast.success(tr("Đã áp {file} vào {name}. Chưa commit.", { file: current.path, name }));
    } catch (e) {
      toast.error(String(e));
    }
  }
  /** Runs one git action. While it runs every action button is off; its error shows as a toast. True when it worked. */
  /** Runs a git command; its error is a toast, unless `fail` takes it. */
  async function act(
    label: string,
    cmd: string,
    args: Record<string, unknown>,
    done?: (out: unknown) => void,
    fail?: (error: string) => void,
  ): Promise<boolean> {
    if (!path || running) return false;
    setRunning(label);
    try {
      // Not `done?.(await invoke(…))`: an optional call skips its argument, so the command would never run without `done`.
      const out = await invoke(cmd, { path, ...args });
      done?.(out);
      return true;
    } catch (e) {
      if (fail) fail(String(e));
      else toast.error(String(e));
      return false;
    } finally {
      setRunning(null);
      setReload((n) => n + 1);
    }
  }
  async function discardFile(c: Change) {
    const what =
      c.status === "?" ? tr("Xóa file chưa theo dõi {file}?", { file: c.path }) : tr("Bỏ mọi thay đổi của {file} và trả về bản ở HEAD?", { file: c.path });
    if (
      !(await confirmDialog(`${what}\n${tr("Không hoàn tác được.")}`, {
        title: tr("Bỏ thay đổi"),
        kind: "warning",
        okLabel: tr("Bỏ thay đổi"),
        cancelLabel: tr("Hủy"),
      }))
    )
      return;
    await act("discard", "git_discard", { file: c.path, untracked: c.status === "?" });
  }
  const staged = changes?.filter((c) => c.staged) ?? [];
  // Conflicted files have their own group, with its own actions.
  const unstaged = changes?.filter((c) => c.unstaged && c.status !== "U") ?? [];
  const conflicted = changes?.filter((c) => c.status === "U") ?? [];
  async function abortMerge() {
    if (
      !(await confirmDialog(tr("Hủy merge và trả worktree về trước khi merge? Thay đổi đã sửa trong lúc merge sẽ mất."), {
        title: tr("Hủy merge"),
        kind: "warning",
        okLabel: tr("Hủy merge"),
        cancelLabel: tr("Không"),
      }))
    )
      return;
    await act("abort", "git_merge_abort", {}, () => toast.success(tr("Đã hủy merge.")));
  }
  // A hunk can be staged or unstaged only from the diff git would split the same way: no `-w`, a tracked file, no conflict.
  const hunks = !ignoreWs && current !== undefined && current.status !== "?" && current.status !== "U";
  const commit = () =>
    act("commit", "git_commit", { message }, (hash) => {
      setMessage("");
      // "": the commit was made and its hash could not be read
      toast.success(hash ? tr("Đã commit {hash}.", { hash: String(hash) }) : tr("Đã commit."));
    });

  // Reload the list every 3 s while the panel is open. The open diff reloads with it.
  usePoll(
    async () => {
      if (!path) return null;
      // asked on their own: a folder whose changes are not read may still name its branches
      const [read, heads] = await Promise.allSettled([invoke<Change[]>("worktree_changes", { path }), invoke<Branches>("git_branches", { path })]);
      const list = read.status === "fulfilled" ? read.value : [];
      const error = read.status === "rejected" ? String(read.reason) : null;
      const open = viewOf(file) === "diff" ? list.find((c) => c.path === file && (side === "staged" ? c.staged : c.unstaged)) : undefined;
      // a diff git refuses is said in its own place: the list and the branch numbers go on
      let diffError: string | null = null;
      const text = open
        ? await invoke<string>("file_diff", { path, file: open.path, untracked: open.status === "?", ignoreWs, staged: side === "staged" }).catch((e) => {
            diffError = String(e);
            return null;
          })
        : null;
      let src: Source | null = null;
      if (file && viewOf(file) === "source") {
        const changed = list.find((c) => c.path === file);
        // Marks compare the working tree with HEAD, staged or not.
        let refused: string | null = null;
        const head =
          changed && changed.status !== "?"
            ? await invoke<string>("file_diff", { path, file, untracked: false, ignoreWs: false, staged: null }).catch((e) => {
                refused = String(e);
                return "";
              })
            : "";
        src = await invoke<string>("file_read", { path, file }).then(
          (t): Source => ({ file, text: t, error: null, marks: changeMarks(parseDiff(head)), allNew: changed?.status === "?", refused }),
          (e): Source => ({ file, text: null, error: String(e), marks: new Map(), allNew: false, refused }),
        );
      }
      return { path, list: error === null ? list : null, error, text, diffError, src, branches: heads.status === "fulfilled" ? heads.value : null };
    },
    ({ path, list, error, text, diffError, src, branches }) => {
      setFailed(error === null ? null : { path, text: error });
      setChanges(list);
      setDiff(text);
      setDiffRefused(diffError === null ? null : { of: diffOf, said: diffError });
      setSource(src);
      setBranches(branches);
    },
    [path, file, side, ignoreWs, reload, viewOf(file)],
  );
  // A diff whose file left this side of the list shows the other side, or the file itself once nothing is left to diff.
  if (file && viewOf(file) === "diff" && changes && !current) {
    const other = changes.find((c) => c.path === file);
    if (other) setSide(other.staged ? "staged" : "unstaged");
    else setViews((v) => ({ ...v, [file]: "source" }));
  }
  // With the list refused nothing loads a diff: Sources and History show the file itself.
  if (file && readError && mode !== "changes" && viewOf(file) === "diff") setViews((v) => ({ ...v, [file]: "source" }));
  // A merge view whose file is no longer conflicted (settled here or elsewhere) shows the file itself.
  if (file && viewOf(file) === "merge" && changes && !changes.some((c) => c.path === file && c.status === "U")) setViews((v) => ({ ...v, [file]: "source" }));
  // The tree is listed when Sources opens and after a reload, not on every poll: a big repo has many files.
  useEffect(() => {
    if (!path || mode !== "sources") return;
    let live = true;
    invoke<string[]>("worktree_files", { path }).then(
      (list) => live && setFiles(list),
      (e) => live && toast.error(String(e)),
    );
    return () => {
      live = false;
    };
  }, [path, mode, reload]);
  const rows = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!files) return [];
    // ponytail: a filter lists the first 300 matches flat; a fuzzy finder can come when people ask.
    if (q)
      return files
        .filter((f) => f.toLowerCase().includes(q))
        .slice(0, 300)
        .map((f) => ({ kind: "file" as const, path: f, name: f, depth: 0 }));
    return treeRows(files, expanded);
  }, [files, filter, expanded]);
  const status = (f: string) => changes?.find((c) => c.path === f)?.status;
  const dirty = (dir: string) => changes?.some((c) => c.path.startsWith(dir + "/")) ?? false;
  const lines = useMemo(() => (source?.text != null ? tokenize(source.text, source.file.split(".").pop() ?? "") : null), [source]);
  const shown = viewOf(file);
  return {
    abortMerge,
    act,
    applyTo,
    branches,
    changes,
    closeFile,
    comments,
    commit,
    conflicted,
    createFrom,
    current,
    diff,
    diffError,
    dirty,
    discardFile,
    draft,
    editing,
    expanded,
    file,
    files,
    filter,
    full,
    handle,
    hunks,
    ignoreWs,
    keyOf,
    lines,
    message,
    mode,
    onClose,
    onSend,
    onAskClaude,
    openFile,
    opened,
    path,
    readError,
    reload,
    repo,
    rows,
    running,
    save,
    setBranches,
    setCreateFrom,
    historyFile,
    setHistoryFile,
    setShownCommit,
    shownCommit,
    setChanges,
    setComments,
    setDiff,
    setDraft,
    setEditing,
    setExpanded,
    setFile,
    setFiles,
    setFilter,
    setFull,
    setIgnoreWs,
    setMessage,
    setMode,
    setModeState,
    setOpened,
    setReload,
    setRunning,
    setSide,
    setSource,
    setSplit,
    setViews,
    setWrap,
    shown,
    side,
    source,
    split,
    staged,
    status,
    target,
    targets,
    toggleWrap,
    unstaged,
    viewOf,
    views,
    width,
    worktrees,
    wrap,
  };
}

export type ChangesState = ReturnType<typeof useChangesPanel>;
