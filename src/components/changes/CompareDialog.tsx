/** Compares the current branch with another, the way a pull request reads: commits only on each side, and the files the
 * current branch changed since it split from the other; a file shows its diff. */
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { basename } from "@/lib/worktrees";
import { FileIcon, diffBody } from "@/components/changes/common";

type Compare = { ahead: number; behind: number; files: { path: string; added: number; removed: number }[] };

export function CompareDialog({ path, current, other, onClose }: { path: string; current: string; other: string; onClose: () => void }) {
  const [cmp, setCmp] = useState<Compare | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const [diff, setDiff] = useState<string | null>(null);
  useEffect(() => {
    invoke<Compare>("git_compare", { path, other }).then(setCmp, (e) => setError(String(e)));
  }, [path, other]);
  useEffect(() => {
    if (!file) return setDiff(null);
    let live = true;
    invoke<string>("git_compare_diff", { path, other, file }).then(
      (t) => live && setDiff(t),
      (e) => live && setError(String(e)),
    );
    return () => {
      live = false;
    };
  }, [path, other, file]);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{tr("So sánh {current} với {other}", { current, other })}</DialogTitle>
          <DialogDescription>
            {cmp
              ? tr(
                  "{current} có {ahead} commit mà {other} chưa có; {other} có {behind} commit mà {current} chưa có. File dưới đây là thay đổi của {current} từ điểm rẽ nhánh.",
                  {
                    current,
                    other,
                    ahead: cmp.ahead,
                    behind: cmp.behind,
                  },
                )
              : (error ?? tr("Đang tải…"))}
          </DialogDescription>
        </DialogHeader>
        {cmp && cmp.files.length === 0 && <p className="text-sm text-muted-foreground">{tr("Không có file nào khác.")}</p>}
        {cmp && cmp.files.length > 0 && (
          <ul aria-label={tr("File khác nhau")} className="flex max-h-56 flex-col overflow-y-auto rounded-md border p-1 text-xs">
            {cmp.files.map((f) => (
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
        )}
        {file && (
          <pre aria-label={`Diff ${file}`} className="max-h-80 overflow-auto rounded-md bg-terminal p-3 font-mono text-(length:--text-caption) leading-normal">
            {diff === null
              ? tr("Đang tải…")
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
      </DialogContent>
    </Dialog>
  );
}
