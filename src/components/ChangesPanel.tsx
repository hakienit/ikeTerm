import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ask } from "@tauri-apps/plugin-dialog";
import { ArrowUp, Check, CopyPlus, MessageSquarePlus, Minus, Plus, Send, Undo2, X } from "lucide-react";
import { basename } from "@/components/Sidebar";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Textarea } from "@/components/ui/textarea";
import { tr } from "@/lib/i18n";
import { usePanelWidth } from "@/lib/panelWidth";
import { parseDiff, reviewPrompt, type DiffLine, type ReviewComment } from "@/lib/review";
import { usePoll } from "@/lib/tracking";
import { cn } from "@/lib/utils";
import type { Change, Worktree } from "@/types";

const COLOR: Record<string, string> = { M: "text-amber-500", A: "text-green-500", D: "text-red-500", R: "text-blue-400", U: "text-red-500", "?": "text-muted-foreground" };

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

/** Changed files of one worktree and the diff of the selected file. Click a line to comment, then send all comments to Claude as one prompt. */
export function ChangesPanel({ path, repo, worktrees, target, onSend, onClose }: Props) {
  const [changes, setChanges] = useState<Change[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const [diff, setDiff] = useState<string | null>(null);
  const [ignoreWs, setIgnoreWs] = useState(false);
  const [message, setMessage] = useState("");
  const [running, setRunning] = useState<string | null>(null);
  // Kept apart from `error`, which every reload clears: a failed push stays on screen until the next action.
  const [failed, setFailed] = useState<string | null>(null);
  // Bumped after a git action, so the list reloads at once instead of on the next 3 s tick.
  const [reload, setReload] = useState(0);
  const { width, handle } = usePanelWidth("iketerm.changesWidth", "right", 384, 320, 960);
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

  const current = changes?.find((c) => c.path === file);
  // A rename is not offered: its patch would add the new name and leave the old file behind.
  const targets = path && repo && current && current.status !== "R" && current.status !== "U" ? worktrees.filter((w) => w.path !== path && !w.prunable) : [];
  async function applyTo(w: Worktree) {
    if (!path || !repo || !current) return;
    const name = w.branch ?? basename(w.path);
    if (!(await ask(tr("Áp thay đổi của {file} vào worktree {name}?\nKhông commit. Worktree này giữ nguyên.", { file: current.path, name }), { title: tr("Áp sang worktree khác"), kind: "warning" }))) return;
    try {
      await invoke("worktree_apply", { repo, from: path, to: w.path, file: current.path, untracked: current.status === "?" });
      setError(null);
      setNotice(tr("Đã áp {file} vào {name}. Chưa commit.", { file: current.path, name }));
    } catch (e) {
      setNotice(null);
      setError(String(e));
    }
  }
  /** Runs one git action. While it runs every action button is off, and its error shows above the list. */
  async function act(label: string, cmd: string, args: Record<string, unknown>, done?: (out: unknown) => void) {
    if (!path || running) return;
    setRunning(label);
    setFailed(null);
    try {
      // Not `done?.(await invoke(…))`: an optional call skips its argument, so the command would never run without `done`.
      const out = await invoke(cmd, { path, ...args });
      done?.(out);
    } catch (e) {
      setNotice(null);
      setFailed(String(e));
    } finally {
      setRunning(null);
      setReload((n) => n + 1);
    }
  }
  async function discardFile(c: Change) {
    const what = c.status === "?" ? tr("Xóa file chưa theo dõi {file}?", { file: c.path }) : tr("Bỏ mọi thay đổi của {file} và trả về bản ở HEAD?", { file: c.path });
    if (!(await ask(`${what}\n${tr("Không hoàn tác được.")}`, { title: tr("Bỏ thay đổi"), kind: "warning", okLabel: tr("Bỏ thay đổi"), cancelLabel: tr("Hủy") }))) return;
    await act("discard", "git_discard", { file: c.path, untracked: c.status === "?" });
  }
  const staged = changes?.filter((c) => c.staged) ?? [];
  const unstaged = changes?.filter((c) => c.unstaged) ?? [];
  const commit = () =>
    act("commit", "git_commit", { message }, (hash) => {
      setMessage("");
      setNotice(tr("Đã commit {hash}.", { hash: String(hash) }));
    });

  // Reload the list every 3 s while the panel is open. The open diff reloads with it.
  usePoll(
    async () => {
      if (!path) return null;
      const list = await invoke<Change[]>("worktree_changes", { path });
      const open = list.find((c) => c.path === file);
      const text = open ? await invoke<string>("file_diff", { path, file: open.path, untracked: open.status === "?", ignoreWs }) : null;
      return { list, text };
    },
    ({ list, text }) => {
      setChanges(list);
      setDiff(text);
      setError(null);
    },
    [path, file, ignoreWs, reload],
  );
  // A file that left the list (committed or reverted) closes its diff.
  if (file && changes && !current) setFile(null);

  return (
    <aside style={{ width }} className="relative flex min-h-0 shrink-0 flex-col border-l bg-sidebar text-sidebar-foreground">
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={tr("Đổi độ rộng panel thay đổi")}
        title={tr("Kéo để đổi độ rộng, bấm đúp để về mặc định")}
        {...handle}
        className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none transition-colors hover:bg-primary/40 active:bg-primary/60"
      />
      <div data-tauri-drag-region className="flex h-12 shrink-0 items-center justify-between border-b px-4">
        <span className="truncate text-sm font-medium" title={path ?? undefined}>
          {tr("Thay đổi")}{path ? ` · ${basename(path)}` : ""}
        </span>
        {diff !== null && (
          <Button variant="ghost" size="xs" className="ml-auto" aria-pressed={ignoreWs} title={tr("Ẩn dòng chỉ khác khoảng trắng (git diff -w)")} onClick={() => setIgnoreWs((v) => !v)}>
            {tr("Bỏ khoảng trắng")}
          </Button>
        )}
        <Button variant="ghost" size="icon-xs" aria-label={tr("Đóng panel thay đổi")} onClick={onClose}>
          <X />
        </Button>
      </div>
      {(failed ?? error) && <p role="alert" className="px-4 py-3 text-xs whitespace-pre-wrap text-destructive">{failed ?? error}</p>}
      {notice && <p role="status" className="px-4 py-3 text-xs text-muted-foreground">{notice}</p>}
      {!path && <p className="px-4 py-3 text-xs text-muted-foreground">{tr("Chọn một tab trong repo.")}</p>}
      {path && (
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
            <Button size="xs" className="flex-1" disabled={running !== null || staged.length === 0 || !message.trim()} title={staged.length === 0 ? tr("Chưa stage file nào") : undefined} onClick={() => void commit()}>
              <Check data-icon="inline-start" />
              {tr("Commit {count} file", { count: staged.length })}
            </Button>
            <Button variant="outline" size="xs" disabled={running !== null} title={tr("Push branch hiện tại lên remote. Branch chưa có upstream được push lên origin.")} onClick={() => void act("push", "git_push", {}, () => setNotice(tr("Đã push.")))}>
              <ArrowUp data-icon="inline-start" />
              {running === "push" ? tr("Đang push…") : "Push"}
            </Button>
          </div>
        </div>
      )}
      {path && changes?.length === 0 && <p className="px-4 py-3 text-xs text-muted-foreground">{tr("Không có thay đổi.")}</p>}
      <ScrollArea className={cn("min-h-0", diff === null ? "flex-1" : "max-h-64 shrink-0")}>
        {[
          { key: "staged", title: tr("Đã stage"), list: staged, all: tr("Bỏ stage hết"), allIcon: Minus, onAll: () => void act("unstage", "git_unstage", { files: [] }) },
          { key: "unstaged", title: tr("Thay đổi"), list: unstaged, all: tr("Stage hết"), allIcon: Plus, onAll: () => void act("stage", "git_stage", { files: [] }) },
        ]
          .filter((g) => g.list.length > 0)
          .map((g) => (
            <section key={g.key} aria-label={g.title} className="px-3 py-2">
              <div className="flex items-center gap-2 px-2 pb-1 text-[10.5px] font-semibold tracking-[0.07em] text-muted-foreground uppercase">
                {g.title}
                <span className="tabular-nums">{g.list.length}</span>
                <Button variant="ghost" size="icon-xs" className="ml-auto" aria-label={g.all} title={g.all} disabled={running !== null} onClick={g.onAll}>
                  <g.allIcon />
                </Button>
              </div>
              <ul className="flex flex-col gap-0.5">
                {g.list.map((c) => (
                  <li key={c.path} className={cn("group flex items-center rounded-md pr-1 hover:bg-sidebar-accent", c.path === file && "bg-sidebar-accent")}>
                    <button
                      type="button"
                      title={c.path}
                      aria-label={c.path}
                      aria-pressed={c.path === file}
                      onClick={() => (setNotice(null), setFile(c.path === file ? null : c.path))}
                      className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1 text-left text-xs"
                    >
                      <span className={cn("w-3 shrink-0 font-mono", COLOR[c.status])}>{c.status}</span>
                      <span className="min-w-0 flex-1 truncate">
                        {basename(c.path)}
                        <span className="ml-2 text-muted-foreground">{c.path.slice(0, c.path.length - basename(c.path).length)}</span>
                      </span>
                    </button>
                    {g.key === "unstaged" && c.status !== "U" && (
                      <Button variant="ghost" size="icon-xs" aria-label={tr("Bỏ thay đổi {file}", { file: c.path })} title={tr("Bỏ thay đổi")} disabled={running !== null} className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100" onClick={() => void discardFile(c)}>
                        <Undo2 />
                      </Button>
                    )}
                    {g.key === "unstaged" ? (
                      <Button variant="ghost" size="icon-xs" aria-label={tr("Stage {file}", { file: c.path })} title="Stage" disabled={running !== null} className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100" onClick={() => void act("stage", "git_stage", { files: [c.path] })}>
                        <Plus />
                      </Button>
                    ) : (
                      <Button variant="ghost" size="icon-xs" aria-label={tr("Bỏ stage {file}", { file: c.path })} title={tr("Bỏ stage")} disabled={running !== null} className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100" onClick={() => void act("unstage", "git_unstage", { files: [c.path] })}>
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
              <Button variant="ghost" size="xs" aria-label={tr("Áp sang worktree khác")} title={tr("Chép thay đổi của file này sang worktree khác, không commit")}>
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
      {diff !== null && (
        <pre aria-label={`Diff ${file}`} className="min-h-0 flex-1 overflow-auto border-t p-3 font-mono text-[11px] leading-normal">
          {diffBody(diff).length === 0 ? tr("(không có diff, có thể là file nhị phân)") : diffBody(diff).map((line, i) => {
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
                    <button type="button" aria-label={tr("Xóa nhận xét")} className="shrink-0 opacity-70 hover:opacity-100" onClick={() => setComments((c) => c.filter((x) => x !== mine))}>
                      <X className="size-3" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </pre>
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
