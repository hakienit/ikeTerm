import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ask } from "@tauri-apps/plugin-dialog";
import { CopyPlus, MessageSquarePlus, Send, X } from "lucide-react";
import { basename } from "@/components/Sidebar";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { tr } from "@/lib/i18n";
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

/** Changed files of one worktree and the diff of the selected file. Click a line to comment, then send all comments to Claude as one prompt. */
export function ChangesPanel({ path, repo, worktrees, target, onSend, onClose }: Props) {
  const [changes, setChanges] = useState<Change[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const [diff, setDiff] = useState<string | null>(null);
  const [ignoreWs, setIgnoreWs] = useState(false);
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
    [path, file, ignoreWs],
  );
  // A file that left the list (committed or reverted) closes its diff.
  if (file && changes && !current) setFile(null);

  return (
    <aside className="flex min-h-0 w-96 shrink-0 flex-col border-l bg-sidebar text-sidebar-foreground">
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
      {error && <p className="px-4 py-3 text-xs text-destructive">{error}</p>}
      {notice && <p role="status" className="px-4 py-3 text-xs text-muted-foreground">{notice}</p>}
      {!path && <p className="px-4 py-3 text-xs text-muted-foreground">{tr("Chọn một tab trong repo.")}</p>}
      {path && changes?.length === 0 && <p className="px-4 py-3 text-xs text-muted-foreground">{tr("Không có thay đổi.")}</p>}
      <ScrollArea className={cn("min-h-0", diff === null ? "flex-1" : "max-h-48 shrink-0")}>
        <ul className="flex flex-col gap-0.5 px-3 py-2">
          {changes?.map((c) => (
            <li key={c.path}>
              <button
                type="button"
                title={c.path}
                aria-label={c.path}
                aria-pressed={c.path === file}
                onClick={() => (setNotice(null), setFile(c.path === file ? null : c.path))}
                className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs hover:bg-sidebar-accent", c.path === file && "bg-sidebar-accent")}
              >
                <span className={cn("w-3 shrink-0 font-mono", COLOR[c.status])}>{c.status}</span>
                <span className="min-w-0 flex-1 truncate">
                  {basename(c.path)}
                  <span className="ml-2 text-muted-foreground">{c.path.slice(0, c.path.length - basename(c.path).length)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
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
          {diff === "" ? tr("(không có diff, có thể là file nhị phân)") : parseDiff(diff).map((line, i) => {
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
                    "whitespace-pre",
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
