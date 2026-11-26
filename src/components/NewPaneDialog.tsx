import { useState } from "react";
import { GitBranchPlus } from "lucide-react";
import { basename, worktreeColor } from "@/lib/worktrees";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { tr } from "@/lib/i18n";
import { isClaudeCommand } from "@/lib/session";
import { cn } from "@/lib/utils";
import type { Preset, Worktree } from "@/types";

type Props = {
  open: boolean;
  repos: string[];
  worktrees: Record<string, Worktree[]>;
  presets: Preset[];
  /** Where the dialog starts: the active pane's repo and worktree path. */
  initial: { repo: string | null; worktree: string | null };
  /** Opens `preset` as a new pane in `repo`, in worktree `cwd` (null: the main one), and pastes `prompt` once Claude is up. */
  onOpen: (preset: Preset, repo: string, cwd: string | null, prompt: string) => void;
  /** "New worktree…": the app's new task dialog takes over. */
  onNewWorktree: (repo: string) => void;
  onClose: () => void;
};

function Choice({ checked, onClick, children }: { checked: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <Button
      variant="row"
      size="row"
      type="button"
      role="radio"
      aria-checked={checked}
      onClick={onClick}
      className={cn(
        "h-auto flex-col items-start flex min-w-0 flex-col items-start gap-0.5 rounded-xl border bg-card px-3 py-2.5 text-left text-(length:--text-compact) transition-colors outline-none hover:border-foreground/25 focus-visible:ring-3 focus-visible:ring-ring/50",
        checked && "border-primary bg-primary/10 ring-1 ring-primary hover:border-primary",
      )}
    >
      {children}
    </Button>
  );
}

/** "New pane": pick the repo, the worktree (or a new one), what to open and an optional first prompt. */
export function NewPaneDialog({ open, repos, worktrees, presets, initial, onOpen, onNewWorktree, onClose }: Props) {
  const [repo, setRepo] = useState(initial.repo ?? repos[0] ?? "");
  const list = worktrees[repo] ?? [];
  const mainPath = list.find((w) => w.isMain)?.path ?? repo;
  const [wt, setWt] = useState(initial.worktree ?? mainPath);
  const [preset, setPreset] = useState(
    Math.max(
      0,
      presets.findIndex((p) => isClaudeCommand(p.command)),
    ),
  );
  const [prompt, setPrompt] = useState("");
  const chosen = presets[preset];
  const claude = chosen ? isClaudeCommand(chosen.command) : false;
  const go = () => {
    if (!chosen || !repo) return;
    onOpen(chosen, repo, wt === mainPath ? null : wt, claude ? prompt.trim() : "");
    onClose();
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{tr("Pane mới")}</DialogTitle>
          <DialogDescription>{tr("Mở một tab trong worktree bạn chọn, thành một pane của lưới.")}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <fieldset className="grid gap-1.5">
            <legend className="mb-1.5 text-(length:--text-compact) font-medium">Repo</legend>
            <div role="radiogroup" aria-label="Repo" className="grid grid-cols-3 gap-2 max-sm:grid-cols-2">
              {repos.map((r) => (
                <Choice
                  key={r}
                  checked={repo === r}
                  onClick={() => {
                    setRepo(r);
                    setWt((worktrees[r] ?? []).find((w) => w.isMain)?.path ?? r);
                  }}
                >
                  <b className="w-full truncate font-semibold">{basename(r)}</b>
                  <span className="text-xs text-muted-foreground">{tr("{count} worktree", { count: (worktrees[r] ?? []).length || 1 })}</span>
                </Choice>
              ))}
            </div>
          </fieldset>
          <fieldset className="grid gap-1.5">
            <legend className="mb-1.5 text-(length:--text-compact) font-medium">Worktree</legend>
            <div role="radiogroup" aria-label="Worktree" className="grid max-h-48 grid-cols-3 gap-2 overflow-y-auto max-sm:grid-cols-2">
              {(list.length ? list : [{ path: repo, branch: null, isMain: true } as Worktree]).map((w) => (
                <Choice key={w.path} checked={wt === w.path} onClick={() => setWt(w.path)}>
                  <b className="flex w-full min-w-0 items-center gap-1.5 font-semibold">
                    <span aria-hidden className="size-2 shrink-0 rounded-[3px]" style={{ background: worktreeColor(w.path, w.isMain) }} />
                    <span className="truncate">{w.branch ?? basename(w.path)}</span>
                  </b>
                  <span className="text-xs text-muted-foreground">{w.isMain ? "primary" : basename(w.path)}</span>
                </Choice>
              ))}
              <Choice checked={false} onClick={() => (onClose(), onNewWorktree(repo))}>
                <b className="flex items-center gap-1.5 font-semibold">
                  <GitBranchPlus className="size-3.5" />
                  {tr("Worktree mới…")}
                </b>
                <span className="text-xs text-muted-foreground">{tr("nhánh mới cho một task")}</span>
              </Choice>
            </div>
          </fieldset>
          <fieldset className="grid gap-1.5">
            <legend className="mb-1.5 text-(length:--text-compact) font-medium">{tr("Mở")}</legend>
            <div role="radiogroup" aria-label={tr("Mở")} className="grid grid-cols-3 gap-2 max-sm:grid-cols-2">
              {presets.map((p, i) => (
                <Choice key={p.name} checked={preset === i} onClick={() => setPreset(i)}>
                  <b className="font-semibold">{p.name}</b>
                  <span className="w-full truncate font-mono text-xs text-muted-foreground">{p.command.join(" ") || tr("shell mặc định")}</span>
                </Choice>
              ))}
            </div>
          </fieldset>
          {claude && (
            <label className="grid gap-1.5">
              <span className="text-(length:--text-compact) font-medium">{tr("Prompt đầu (tuỳ chọn)")}</span>
              <Textarea
                rows={2}
                value={prompt}
                placeholder={tr("Ví dụ: repro HBA-412 trên nhánh này")}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && go()}
              />
              <span className="text-xs text-muted-foreground">{tr("Dán vào tab khi Claude sẵn sàng; bạn bấm Enter để gửi.")}</span>
            </label>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tr("Huỷ")}
          </Button>
          <Button onClick={go} disabled={!chosen || !repo}>
            {tr("Mở pane")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
