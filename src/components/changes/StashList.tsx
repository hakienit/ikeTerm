/** Stashes in the Changes tab: the Stash… dialog, the "Stash (n)" group (the current branch's first, each with its files),
 * a stash file's diff, and Apply / Pop / Drop. Git keeps one stash list per repo, so every worktree sees all of them. */
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArchiveRestore, ChevronRight, Trash2 } from "lucide-react";
import { elapsed, useNow } from "@/components/AgentStatus";
import { confirmDialog } from "@/components/ConfirmHost";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { tr } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import type { ChangesState } from "@/components/changes/ChangesPanel";
import { FileIcon, diffBody } from "@/components/changes/common";
import { basename } from "@/lib/worktrees";

type Stash = { index: number; message: string; branch: string; at: number; hash: string };
type StashFile = { path: string; added: number; removed: number };

/** The dialog that stashes the worktree's changes: an optional name, untracked files along by default, or only what is staged. */
export function StashDialog({ c, onClose }: { c: ChangesState; onClose: () => void }) {
  const [name, setName] = useState("");
  const [untracked, setUntracked] = useState(true);
  const [stagedOnly, setStagedOnly] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{tr("Stash thay đổi")}</DialogTitle>
          <DialogDescription>{tr("Cất thay đổi của worktree sang một bên, worktree về như commit cuối. Lấy lại bằng Apply hoặc Pop.")}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            onClose();
            void c.act("stash", "git_stash_push", { message: name.trim() || null, untracked: untracked && !stagedOnly, stagedOnly }, () =>
              toast.success(tr("Đã stash.")),
            );
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="stash-name">{tr("Tên stash")}</Label>
            <Input id="stash-name" autoFocus placeholder={tr("Không bắt buộc")} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={untracked && !stagedOnly} disabled={stagedOnly} onCheckedChange={(v) => setUntracked(v === true)} />
            {tr("Gồm file chưa theo dõi")}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={stagedOnly} onCheckedChange={(v) => setStagedOnly(v === true)} />
            {tr("Chỉ cất phần đã stage")}
          </label>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {tr("Hủy")}
            </Button>
            <Button type="submit">Stash</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The "Stash (n)" group, hidden while there is none. Reloads with the panel's other lists after each git action. */
export function StashList({ c }: { c: ChangesState }) {
  const { act, branches, path, reload, running } = c;
  const [stashes, setStashes] = useState<Stash[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  const [files, setFiles] = useState<StashFile[] | null>(null);
  const [diff, setDiff] = useState<{ file: string; text: string } | null>(null);
  const now = useNow();
  useEffect(() => {
    if (!path) return;
    let live = true;
    invoke<Stash[]>("git_stash_list", { path }).then(
      (list) => live && setStashes(list),
      () => live && setStashes([]),
    );
    return () => {
      live = false;
    };
  }, [path, reload]);
  // Indexes shift as stashes come and go: an opened one closes with any change to the list.
  useEffect(() => setOpen(null), [stashes]);
  useEffect(() => {
    if (open === null || !path) return setFiles(null);
    let live = true;
    invoke<StashFile[]>("git_stash_files", { path, index: open }).then(
      (f) => live && setFiles(f),
      (e) => live && (setFiles([]), toast.error(String(e))),
    );
    return () => {
      live = false;
    };
  }, [open, path]);
  if (stashes.length === 0) return null;
  const mine = branches?.current;
  const sorted = [...stashes].sort((a, b) => Number(b.branch === mine) - Number(a.branch === mine) || a.index - b.index);
  async function drop(s: Stash) {
    const ok = await confirmDialog(tr("Xoá stash {name}? Thay đổi trong đó sẽ mất.", { name: s.message }), {
      title: tr("Xoá stash"),
      kind: "warning",
      okLabel: tr("Xoá stash"),
      cancelLabel: tr("Hủy"),
    });
    if (ok) await act("drop", "git_stash_drop", { index: s.index, hash: s.hash }, () => toast.success(tr("Đã xoá stash.")));
  }
  async function showDiff(index: number, file: string) {
    try {
      setDiff({ file, text: await invoke<string>("git_stash_diff", { path, index, file }) });
    } catch (e) {
      toast.error(String(e));
    }
  }
  return (
    <section aria-label="Stash" className="px-3 py-2">
      <div className="flex items-center gap-2 px-2 pb-1 text-(length:--text-2xs) font-semibold tracking-[0.07em] text-muted-foreground uppercase">
        Stash
        <span className="tabular-nums">{stashes.length}</span>
      </div>
      <ul className="flex flex-col gap-0.5">
        {sorted.map((s) => (
          <li key={s.index} className="rounded-md text-xs hover:bg-sidebar-accent/50">
            <div className="group flex items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="default"
                aria-expanded={open === s.index}
                className="flex h-auto min-w-0 flex-1 items-center justify-start gap-1.5 p-1 text-left text-xs font-normal"
                title={s.message}
                onClick={() => setOpen((o) => (o === s.index ? null : s.index))}
              >
                <ChevronRight className={cn("size-3 shrink-0 text-muted-foreground transition-transform", open === s.index && "rotate-90")} />
                <span className="min-w-0 flex-1 truncate">{s.message}</span>
                <span className={cn("shrink-0 text-muted-foreground", s.branch === mine && "text-primary")}>{s.branch}</span>
                <span className="shrink-0 text-muted-foreground tabular-nums">{elapsed(s.at, now) || tr("vừa xong")}</span>
              </Button>
              <Button
                variant="ghost"
                size="xs"
                disabled={running !== null}
                title={tr("Áp stash vào worktree, giữ stash")}
                onClick={() => void act("apply", "git_stash_apply", { index: s.index, pop: false, hash: s.hash }, () => toast.success(tr("Đã apply stash.")))}
              >
                Apply
              </Button>
              <Button
                variant="ghost"
                size="xs"
                disabled={running !== null}
                title={tr("Áp stash vào worktree rồi xoá nó")}
                onClick={() => void act("pop", "git_stash_apply", { index: s.index, pop: true, hash: s.hash }, () => toast.success(tr("Đã pop stash.")))}
              >
                <ArchiveRestore data-icon="inline-start" />
                Pop
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                disabled={running !== null}
                aria-label={tr("Xoá stash {name}", { name: s.message })}
                title={tr("Xoá stash")}
                onClick={() => void drop(s)}
              >
                <Trash2 />
              </Button>
            </div>
            {open === s.index && (
              <ul className="flex flex-col pb-1 pl-5">
                {files === null && <li className="px-1 py-0.5 text-muted-foreground">{tr("Đang tải…")}</li>}
                {files?.map((f) => (
                  <li key={f.path}>
                    <Button
                      type="button"
                      variant="ghost"
                      size="default"
                      aria-label={f.path}
                      className="flex h-auto w-full items-center justify-start gap-2 p-1 text-left text-xs font-normal"
                      onClick={() => void showDiff(s.index, f.path)}
                    >
                      <FileIcon name={basename(f.path)} />
                      <span className="min-w-0 flex-1 truncate">{f.path}</span>
                      <span className="shrink-0 text-state-busy tabular-nums">+{f.added}</span>
                      {f.removed > 0 && <span className="shrink-0 text-state-error tabular-nums">−{f.removed}</span>}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
      {diff && (
        <Dialog open onOpenChange={(o) => !o && setDiff(null)}>
          <DialogContent className="sm:max-w-3xl">
            <DialogHeader>
              <DialogTitle className="font-mono text-sm">{diff.file}</DialogTitle>
              <DialogDescription>{tr("Thay đổi của file này trong stash.")}</DialogDescription>
            </DialogHeader>
            <pre className="overflow-auto rounded-md bg-terminal p-3 font-mono text-(length:--text-caption) leading-normal">
              {diffBody(diff.text).length === 0
                ? tr("(không có diff, có thể là file nhị phân)")
                : diffBody(diff.text).map((l, i) => (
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
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}
