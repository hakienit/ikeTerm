import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { confirmDialog } from "@/components/ConfirmHost";
import { toast } from "@/lib/toast";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  CopyPlus,
  GitBranch,
  GitMerge,
  Maximize2,
  FileCode,
  FileCog,
  FileImage,
  FileJson,
  FileText,
  FileTerminal,
  Folder,
  FolderOpen,
  Globe,
  Palette,
  WrapText,
  MessageSquarePlus,
  Minimize2,
  Minus,
  Plus,
  RefreshCw,
  Send,
  Undo2,
  X,
} from "lucide-react";
import { basename } from "@/components/Sidebar";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Textarea } from "@/components/ui/textarea";
import { tr } from "@/lib/i18n";
import { usePanelWidth } from "@/lib/panelWidth";
import { parseDiff, reviewPrompt, sideBySide, type DiffLine, type ReviewComment } from "@/lib/review";
import { changeMarks, fileType, tokenize, treeRows, type FileType, type Mark } from "@/lib/sources";
import { usePoll } from "@/lib/tracking";
import { cn } from "@/lib/utils";
import type { Branches, Change, Worktree } from "@/types";

const COLOR: Record<string, string> = {
  M: "text-amber-500",
  A: "text-green-500",
  D: "text-red-500",
  R: "text-blue-400",
  U: "text-red-500",
  "?": "text-muted-foreground",
};

const MARK: Record<Mark, string> = {
  add: "shadow-[inset_3px_0_0_var(--color-green-500)]",
  mod: "shadow-[inset_3px_0_0_var(--color-blue-400)]",
  del: "shadow-[inset_6px_2px_0_-1px_var(--color-red-500)]",
};
// One Dark colours, the usual IDE dark palette.
const TOKEN: Record<string, string> = {
  com: "text-[#7f848e] italic",
  str: "text-[#98c379]",
  kw: "text-[#c678dd]",
  num: "text-[#d19a66]",
  fn: "text-[#61afef]",
  type: "text-[#e5c07b]",
  head: "font-semibold text-[#e06c75]",
};
const ICON: Record<FileType["icon"], typeof FileCode> = {
  code: FileCode,
  json: FileJson,
  text: FileText,
  image: FileImage,
  config: FileCog,
  shell: FileTerminal,
  style: Palette,
  web: Globe,
};
/** Icon of a file in its language colour. */
function FileIcon({ name, className }: { name: string; className?: string }) {
  const type = fileType(name);
  const Icon = ICON[type.icon];
  return <Icon aria-hidden className={cn("size-3.5 shrink-0", className)} style={{ color: type.color }} />;
}
const WRAP_KEY = "iketerm.sourceWrap";
const MODE_KEY = "iketerm.changesMode";

/** Text of the open file with what changed at each line, or why it cannot be shown. */
type Source = { file: string; text: string | null; error: string | null; marks: Map<number, Mark>; allNew: boolean };

type Props = {
  path: string | null;
  /** Repo that owns `path`, and its worktrees. A changed file can be applied to any other live one. */
  repo: string | null;
  worktrees: Worktree[];
  /** The Claude tab that runs in this worktree, if any. Review comments go there. */
  target: { label: string } | null;
  /** Pastes the text into the target tab. Never presses Enter. */
  onSend: (text: string) => void;
  onClose: () => void;
};

/** The diff from its first hunk. The header lines before it (`diff --git`, `index`, `---`, `+++`) say nothing the file list does not. */
export function diffBody(diff: string): DiffLine[] {
  const lines = parseDiff(diff);
  const start = lines.findIndex((l) => l.text.startsWith("@@"));
  return start < 0 ? lines.filter((l) => l.text.startsWith("Binary files")) : lines.slice(start);
}

/** Files of one worktree, read-only: Sources (the file tree) or Changes (changed files, stage, commit, push). Files open in tabs,
 * each as Source (the whole file, change marks in the gutter) or Diff. Click a diff line to comment, then send all comments to Claude as one prompt. */
export function ChangesPanel({ path, repo, worktrees, target, onSend, onClose }: Props) {
  const [changes, setChanges] = useState<Change[] | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const [mode, setModeState] = useState<"sources" | "changes">(() => (localStorage.getItem(MODE_KEY) === "sources" ? "sources" : "changes"));
  const setMode = (m: "sources" | "changes") => {
    localStorage.setItem(MODE_KEY, m);
    setModeState(m);
  };
  /** Open files in tab order, and how each one shows. */
  const [opened, setOpened] = useState<string[]>([]);
  const [views, setViews] = useState<Record<string, "source" | "diff">>({});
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
  const [diff, setDiff] = useState<string | null>(null);
  const [ignoreWs, setIgnoreWs] = useState(false);
  const [message, setMessage] = useState("");
  const [running, setRunning] = useState<string | null>(null);
  // Bumped after a git action, so the list reloads at once instead of on the next 3 s tick.
  const [reload, setReload] = useState(0);
  const { width, handle } = usePanelWidth("iketerm.changesWidth", "right", 720, 320, 1800);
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

  function openFile(f: string, view: "source" | "diff", diffSide?: "staged" | "unstaged") {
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
  /** Runs one git action. While it runs every action button is off; its error shows as a toast. */
  async function act(label: string, cmd: string, args: Record<string, unknown>, done?: (out: unknown) => void) {
    if (!path || running) return;
    setRunning(label);
    try {
      // Not `done?.(await invoke(…))`: an optional call skips its argument, so the command would never run without `done`.
      const out = await invoke(cmd, { path, ...args });
      done?.(out);
    } catch (e) {
      toast.error(String(e));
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
  const unstaged = changes?.filter((c) => c.unstaged) ?? [];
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
      toast.success(tr("Đã commit {hash}.", { hash: String(hash) }));
    });

  // Reload the list every 3 s while the panel is open. The open diff reloads with it.
  usePoll(
    async () => {
      if (!path) return null;
      const list = await invoke<Change[]>("worktree_changes", { path });
      const open = viewOf(file) === "diff" ? list.find((c) => c.path === file && (side === "staged" ? c.staged : c.unstaged)) : undefined;
      const text = open
        ? await invoke<string>("file_diff", { path, file: open.path, untracked: open.status === "?", ignoreWs, staged: side === "staged" })
        : null;
      let src: Source | null = null;
      if (file && viewOf(file) === "source") {
        const changed = list.find((c) => c.path === file);
        // Marks compare the working tree with HEAD, staged or not.
        const head =
          changed && changed.status !== "?" ? await invoke<string>("file_diff", { path, file, untracked: false, ignoreWs: false, staged: null }) : "";
        src = await invoke<string>("file_read", { path, file }).then(
          (t): Source => ({ file, text: t, error: null, marks: changeMarks(parseDiff(head)), allNew: changed?.status === "?" }),
          (e): Source => ({ file, text: null, error: String(e), marks: new Map(), allNew: false }),
        );
      }
      return { list, text, src, branches: await invoke<Branches>("git_branches", { path }) };
    },
    ({ list, text, src, branches }) => {
      setChanges(list);
      setDiff(text);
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

  return (
    <aside
      aria-label={tr("Panel thay đổi")}
      // Full screen takes the place of the terminal area and keeps the app sidebar (App hides [data-workspace]).
      data-changes-full={full || undefined}
      style={full ? undefined : { width, maxWidth: "max(320px, 100vw - 640px)" }}
      className={cn("@container relative flex min-h-0 flex-col border-l bg-sidebar text-sidebar-foreground", full ? "min-w-0 flex-1" : "shrink-0")}
    >
      <div
        hidden={full}
        role="separator"
        aria-orientation="vertical"
        aria-label={tr("Đổi độ rộng panel thay đổi")}
        title={tr("Kéo để đổi độ rộng, bấm đúp để về mặc định")}
        {...handle}
        className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none transition-colors hover:bg-primary/40 active:bg-primary/60"
      />
      <div data-tauri-drag-region className="flex h-12 shrink-0 items-center justify-between border-b px-4">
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
      {path && branches && (
        <div className="flex shrink-0 items-center gap-1 border-b px-3 py-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="xs"
                className="min-w-0"
                aria-label={tr("Branch hiện tại: {branch}", { branch: branches.current ?? "detached" })}
                title={tr("Đổi branch")}
                disabled={running !== null}
              >
                <GitBranch data-icon="inline-start" />
                <span className="truncate">{branches.current ?? "(detached)"}</span>
                <ChevronDown data-icon="inline-end" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-h-80 w-max overflow-y-auto">
              <DropdownMenuLabel>{tr("Đổi sang branch")}</DropdownMenuLabel>
              {branches.local
                .filter((b) => b !== branches.current)
                .map((b) => (
                  <DropdownMenuItem
                    key={b}
                    onSelect={() => void act("switch", "git_switch", { branch: b }, () => toast.success(tr("Đã đổi sang {branch}.", { branch: b })))}
                  >
                    {b}
                  </DropdownMenuItem>
                ))}
            </DropdownMenuContent>
          </DropdownMenu>
          {branches.current && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="xs"
                  aria-label={tr("Merge vào {branch}", { branch: branches.current })}
                  title={tr("Merge một branch vào branch hiện tại")}
                  disabled={running !== null || branches.merging}
                >
                  <GitMerge data-icon="inline-start" />
                  Merge
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="max-h-80 w-max overflow-y-auto">
                <DropdownMenuLabel>{tr("Merge vào {branch}", { branch: branches.current })}</DropdownMenuLabel>
                {branches.local
                  .filter((b) => b !== branches.current)
                  .map((b) => (
                    <DropdownMenuItem
                      key={b}
                      onSelect={() => void act("merge", "git_merge", { branch: b }, () => toast.success(tr("Đã merge {branch}.", { branch: b })))}
                    >
                      {b}
                    </DropdownMenuItem>
                  ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <Button
            variant="ghost"
            size="icon-xs"
            className="ml-auto"
            aria-label="Fetch"
            title={tr("Lấy branch mới từ remote, không đổi file")}
            disabled={running !== null}
            onClick={() => void act("fetch", "git_fetch", {}, () => toast.success(tr("Đã fetch.")))}
          >
            <RefreshCw className={cn(running === "fetch" && "animate-spin")} />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Pull"
            title={tr("Pull khi chỉ cần fast-forward, không tự merge")}
            disabled={running !== null}
            onClick={() => void act("pull", "git_pull", {}, () => toast.success(tr("Đã pull.")))}
          >
            <ArrowDown />
          </Button>
        </div>
      )}
      {branches?.merging && (
        <div role="status" aria-label={tr("Đang merge")} className="flex shrink-0 items-center gap-2 border-b bg-amber-500/10 px-4 py-2 text-xs text-amber-500">
          <span className="min-w-0 flex-1">{tr("Đang merge. Sửa file xung đột, stage rồi commit.")}</span>
          <Button variant="outline" size="xs" disabled={running !== null} onClick={() => void abortMerge()}>
            {tr("Hủy merge")}
          </Button>
        </div>
      )}
      {path && (
        <div className="flex min-h-0 flex-1 flex-col @[640px]:flex-row">
          <div
            className={cn("flex min-h-0 flex-col @[640px]:w-72 @[640px]:max-h-none @[640px]:shrink-0 @[640px]:border-r", file ? "max-h-72 shrink-0" : "flex-1")}
          >
            <div role="group" aria-label={tr("Xem theo")} className="flex shrink-0 gap-1 border-b p-2">
              {(["sources", "changes"] as const).map((m) => (
                <Button key={m} variant={mode === m ? "secondary" : "ghost"} size="xs" className="flex-1" aria-pressed={mode === m} onClick={() => setMode(m)}>
                  {m === "sources" ? "Sources" : "Changes"}
                  {m === "changes" && changes && changes.length > 0 && <span className="text-amber-500 tabular-nums">{changes.length}</span>}
                </Button>
              ))}
            </div>
            {mode === "sources" ? (
              <>
                <div className="shrink-0 p-2 pb-1">
                  <Input
                    aria-label={tr("Tìm file")}
                    placeholder={tr("Tìm file…")}
                    value={filter}
                    className="h-7 text-xs"
                    onChange={(e) => setFilter(e.target.value)}
                  />
                </div>
                <ScrollArea className="min-h-0 flex-1">
                  <ul aria-label={tr("Cây file")} className="flex flex-col p-1 pb-3 text-xs">
                    {files === null && <li className="px-2 py-1 text-muted-foreground">{tr("Đang tải…")}</li>}
                    {files && rows.length === 0 && <li className="px-2 py-1 text-muted-foreground">{tr("Không thấy file")}</li>}
                    {rows.map((r) => (
                      <li key={r.kind + r.path}>
                        <button
                          type="button"
                          title={r.path}
                          aria-expanded={r.kind === "dir" ? expanded.has(r.path) : undefined}
                          aria-current={r.kind === "file" && r.path === file ? "true" : undefined}
                          style={{ paddingLeft: 8 + r.depth * 12 }}
                          className={cn(
                            "flex w-full items-center gap-1.5 rounded-md py-0.5 pr-2 text-left hover:bg-sidebar-accent",
                            r.path === file && "bg-sidebar-accent",
                          )}
                          onClick={() =>
                            r.kind === "dir"
                              ? setExpanded((x) => {
                                  const next = new Set(x);
                                  if (!next.delete(r.path)) next.add(r.path);
                                  return next;
                                })
                              : openFile(r.path, "source")
                          }
                        >
                          {r.kind === "dir" ? (
                            <>
                              <ChevronRight className={cn("size-3 shrink-0 text-muted-foreground transition-transform", expanded.has(r.path) && "rotate-90")} />
                              {expanded.has(r.path) ? (
                                <FolderOpen aria-hidden className="size-3.5 shrink-0 text-sky-400/80" />
                              ) : (
                                <Folder aria-hidden className="size-3.5 shrink-0 text-sky-400/80" />
                              )}
                            </>
                          ) : (
                            <>
                              <span className="w-3 shrink-0" />
                              <FileIcon name={r.name} />
                            </>
                          )}
                          <span className={cn("min-w-0 flex-1 truncate", r.kind === "file" && COLOR[status(r.path) ?? ""])}>{r.name}</span>
                          {r.kind === "dir" && dirty(r.path) && (
                            <span className="size-1.5 shrink-0 rounded-full bg-amber-500" aria-label={tr("có file đã đổi")} />
                          )}
                          {r.kind === "file" && status(r.path) && <span className={cn("font-mono", COLOR[status(r.path)!])}>{status(r.path)}</span>}
                        </button>
                      </li>
                    ))}
                  </ul>
                </ScrollArea>
              </>
            ) : (
              <>
                <div className="flex shrink-0 flex-col gap-2 border-b px-3 py-3">
                  <Textarea
                    aria-label={tr("Nội dung commit")}
                    rows={2}
                    value={message}
                    placeholder={`${tr("Nội dung commit")} · ${navigator.platform.startsWith("Mac") ? "⌘Enter" : "Ctrl+Enter"}`}
                    className="min-h-0 resize-none text-xs"
                    onChange={(e) => setMessage(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && staged.length > 0 && message.trim()) void commit();
                    }}
                  />
                  <div className="flex gap-2">
                    <Button
                      size="xs"
                      className="flex-1"
                      disabled={running !== null || staged.length === 0 || !message.trim()}
                      title={staged.length === 0 ? tr("Chưa stage file nào") : undefined}
                      onClick={() => void commit()}
                    >
                      <Check data-icon="inline-start" />
                      {tr("Commit {count} file", { count: staged.length })}
                    </Button>
                    <Button
                      variant="outline"
                      size="xs"
                      disabled={running !== null}
                      title={tr("Push branch hiện tại lên remote. Branch chưa có upstream được push lên origin.")}
                      onClick={() => void act("push", "git_push", {}, () => toast.success(tr("Đã push.")))}
                    >
                      <ArrowUp data-icon="inline-start" />
                      {running === "push" ? tr("Đang push…") : "Push"}
                    </Button>
                  </div>
                </div>
                {changes?.length === 0 && <p className="px-4 py-3 text-xs text-muted-foreground">{tr("Không có thay đổi.")}</p>}
                <ScrollArea className="min-h-0 flex-1">
                  {[
                    {
                      key: "staged",
                      title: tr("Đã stage"),
                      list: staged,
                      all: tr("Bỏ stage hết"),
                      allIcon: Minus,
                      onAll: () => void act("unstage", "git_unstage", { files: [] }),
                    },
                    {
                      key: "unstaged",
                      title: tr("Thay đổi"),
                      list: unstaged,
                      all: tr("Stage hết"),
                      allIcon: Plus,
                      onAll: () => void act("stage", "git_stage", { files: [] }),
                    },
                  ]
                    .filter((g) => g.list.length > 0)
                    .map((g) => (
                      <section key={g.key} aria-label={g.title} className="px-3 py-2">
                        <div className="flex items-center gap-2 px-2 pb-1 text-[10.5px] font-semibold tracking-[0.07em] text-muted-foreground uppercase">
                          {g.title}
                          <span className="tabular-nums">{g.list.length}</span>
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            className="ml-auto"
                            aria-label={g.all}
                            title={g.all}
                            disabled={running !== null}
                            onClick={g.onAll}
                          >
                            <g.allIcon />
                          </Button>
                        </div>
                        <ul className="flex flex-col gap-0.5">
                          {g.list.map((c) => (
                            <li
                              key={c.path}
                              className={cn(
                                "group flex items-center rounded-md pr-1 hover:bg-sidebar-accent",
                                c.path === file && side === g.key && shown === "diff" && "bg-sidebar-accent",
                              )}
                            >
                              <button
                                type="button"
                                title={c.path}
                                aria-label={c.path}
                                aria-pressed={c.path === file && side === g.key && shown === "diff"}
                                onClick={() =>
                                  c.path === file && side === g.key && shown === "diff"
                                    ? closeFile(c.path)
                                    : openFile(c.path, "diff", g.key === "staged" ? "staged" : "unstaged")
                                }
                                className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1 text-left text-xs"
                              >
                                <span className={cn("w-3 shrink-0 font-mono", COLOR[c.status])}>{c.status}</span>
                                <span className="min-w-0 flex-1 truncate">
                                  {basename(c.path)}
                                  <span className="ml-2 text-muted-foreground">{c.path.slice(0, c.path.length - basename(c.path).length)}</span>
                                </span>
                              </button>
                              {g.key === "unstaged" && c.status !== "U" && (
                                <Button
                                  variant="ghost"
                                  size="icon-xs"
                                  aria-label={tr("Bỏ thay đổi {file}", { file: c.path })}
                                  title={tr("Bỏ thay đổi")}
                                  disabled={running !== null}
                                  className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                                  onClick={() => void discardFile(c)}
                                >
                                  <Undo2 />
                                </Button>
                              )}
                              {g.key === "unstaged" ? (
                                <Button
                                  variant="ghost"
                                  size="icon-xs"
                                  aria-label={tr("Stage {file}", { file: c.path })}
                                  title="Stage"
                                  disabled={running !== null}
                                  className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                                  onClick={() => void act("stage", "git_stage", { files: [c.path] })}
                                >
                                  <Plus />
                                </Button>
                              ) : (
                                <Button
                                  variant="ghost"
                                  size="icon-xs"
                                  aria-label={tr("Bỏ stage {file}", { file: c.path })}
                                  title={tr("Bỏ stage")}
                                  disabled={running !== null}
                                  className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                                  onClick={() => void act("unstage", "git_unstage", { files: [c.path] })}
                                >
                                  <Minus />
                                </Button>
                              )}
                            </li>
                          ))}
                        </ul>
                      </section>
                    ))}
                </ScrollArea>
                {targets.length > 0 && (
                  <div className="flex shrink-0 items-center justify-end border-t px-3 py-2">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="xs"
                          aria-label={tr("Áp sang worktree khác")}
                          title={tr("Chép thay đổi của file này sang worktree khác, không commit")}
                        >
                          <CopyPlus data-icon="inline-start" />
                          {tr("Áp sang…")}
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {targets.map((w) => (
                          <DropdownMenuItem key={w.path} title={w.path} onSelect={() => void applyTo(w)}>
                            {w.branch ?? basename(w.path)}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                )}
              </>
            )}
          </div>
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
                    <button
                      type="button"
                      role="tab"
                      aria-selected={f === file}
                      title={f}
                      className="flex items-center gap-1.5 py-1.5 pr-1 pl-3"
                      onClick={() => setFile(f)}
                    >
                      <FileIcon name={basename(f)} />
                      <span className={cn(status(f) && COLOR[status(f)!])}>{basename(f)}</span>
                      {status(f) && <span className={cn("font-mono", COLOR[status(f)!])}>{status(f)}</span>}
                    </button>
                    <button
                      type="button"
                      aria-label={tr("Đóng {file}", { file: f })}
                      className="mr-1 rounded px-1 hover:bg-sidebar-accent"
                      onClick={() => closeFile(f)}
                    >
                      <X className="size-3" />
                    </button>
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
                  <span className="shrink-0 rounded bg-muted px-1.5 font-sans text-[11px]">{fileType(basename(file)).name}</span>
                </span>
                {shown === "source" && (
                  <Button variant="ghost" size="icon-xs" aria-pressed={wrap} aria-label={tr("Ngắt dòng")} title={tr("Ngắt dòng dài")} onClick={toggleWrap}>
                    <WrapText />
                  </Button>
                )}
                <div role="group" aria-label={tr("Cách xem file")} className="flex gap-0.5">
                  <Button
                    variant={shown === "source" ? "secondary" : "ghost"}
                    size="xs"
                    aria-pressed={shown === "source"}
                    onClick={() => setViews((v) => ({ ...v, [file]: "source" }))}
                  >
                    Source
                  </Button>
                  <Button
                    variant={shown === "diff" ? "secondary" : "ghost"}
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
              {shown === "source" &&
                (source?.file !== file ? (
                  <p className="p-3 text-xs text-muted-foreground">{tr("Đang tải…")}</p>
                ) : source.error ? (
                  <p role="alert" className="p-3 text-xs text-muted-foreground">
                    {source.error}
                  </p>
                ) : (
                  // ponytail: every line is a DOM node; a 1 MB file is about 30k of them. Virtualize if big files feel slow.
                  <pre aria-label={`Source ${file}`} className="min-h-0 flex-1 overflow-auto py-2 font-mono text-[12px] leading-[1.6]">
                    {lines!.map((tokens, i) => (
                      <div key={i} className="flex hover:bg-white/[0.03]">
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
              {shown === "diff" && diff === null && <p className="p-3 text-xs text-muted-foreground">{tr("Đang tải…")}</p>}
              {shown === "diff" && diff !== null && (
                <pre aria-label={`Diff ${file}`} className="min-h-0 flex-1 overflow-auto p-3 font-mono text-[11px] leading-normal">
                  {diffBody(diff).length === 0 ? (
                    tr("(không có diff, có thể là file nhị phân)")
                  ) : split ? (
                    // ponytail: comments are made in the one-column view only.
                    <div className="grid grid-cols-2 gap-x-2">
                      {sideBySide(diffBody(diff)).map((row, i) =>
                        row.left?.kind === "meta" ? (
                          <div key={i} className="col-span-2 whitespace-pre-wrap break-all text-blue-400">
                            {row.left.text}
                          </div>
                        ) : (
                          [row.left, row.right].map((l, j) => (
                            <div
                              key={`${i}${j}`}
                              data-testid={j === 0 ? "diff-left" : "diff-right"}
                              className={cn(
                                "min-w-0 whitespace-pre-wrap break-all",
                                l?.kind === "add" && "bg-green-500/15 text-green-400",
                                l?.kind === "del" && "bg-red-500/15 text-red-400",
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
                              line.kind === "add" && "bg-green-500/15 text-green-400",
                              line.kind === "del" && "bg-red-500/15 text-red-400",
                              line.text.startsWith("@@") && "text-blue-400",
                            )}
                          >
                            {hunk >= 0 && hunks && current && (
                              <Button
                                variant="outline"
                                size="xs"
                                className="float-right ml-2 h-5 px-1.5 font-sans text-[10.5px]"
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
                            <div className="my-0.5 flex items-start gap-1.5 rounded bg-amber-500/15 px-2 py-1 font-sans text-xs whitespace-normal text-amber-300">
                              <MessageSquarePlus className="mt-0.5 size-3 shrink-0" />
                              <span className="min-w-0 flex-1">{mine.text}</span>
                              <button
                                type="button"
                                aria-label={tr("Xóa nhận xét")}
                                className="shrink-0 opacity-70 hover:opacity-100"
                                onClick={() => setComments((c) => c.filter((x) => x !== mine))}
                              >
                                <X className="size-3" />
                              </button>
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
        </div>
      )}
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
    </aside>
  );
}
