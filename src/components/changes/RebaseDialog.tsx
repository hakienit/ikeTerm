/** Rebase the current branch onto another. Plain, or interactive: the branch's commits oldest first, each set to pick,
 * reword (with a new message), squash or fixup into the one above, or drop, and dragged (or moved with the arrows) into a
 * new order. A rebase that stops on conflicts goes on from the branch bar's note. */
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowDown, ArrowUp, GripVertical } from "lucide-react";
import { PickSelect } from "@/components/PickSelect";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type Commit = { hash: string; subject: string };
type Action = "pick" | "reword" | "squash" | "fixup" | "drop";
type Step = { hash: string; subject: string; action: Action; message: string };

const ACTIONS: [Action, string][] = [
  ["pick", "pick"],
  ["reword", "reword"],
  ["squash", "squash"],
  ["fixup", "fixup"],
  ["drop", "drop"],
];

/** Why the plan cannot run, or null. */
export function planProblem(steps: Step[]): string | null {
  const first = steps.find((s) => s.action !== "drop");
  if (first && (first.action === "squash" || first.action === "fixup")) return tr("Commit đầu không gộp vào đâu được.");
  if (steps.some((s) => s.action === "reword" && !s.message.trim())) return tr("Reword cần message mới.");
  if (steps.length > 0 && steps.every((s) => s.action === "drop")) return tr("Bỏ hết commit thì nhánh không còn gì.");
  return null;
}

export function RebaseDialog({
  path,
  current,
  onto,
  onRun,
  onClose,
}: {
  path: string;
  current: string;
  onto: string;
  onRun: (plan: { action: Action; hash: string; message: string | null }[] | null) => void;
  onClose: () => void;
}) {
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [interactive, setInteractive] = useState(false);
  const [dragged, setDragged] = useState<number | null>(null);
  useEffect(() => {
    invoke<Commit[]>("git_rebase_commits", { path, onto }).then(
      (list) => setSteps(list.map((c) => ({ hash: c.hash, subject: c.subject, action: "pick", message: c.subject }))),
      (e) => setError(String(e)),
    );
  }, [path, onto]);
  const set = (i: number, patch: Partial<Step>) => setSteps((s) => s && s.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const move = (from: number, to: number) =>
    setSteps((s) => {
      if (!s || to < 0 || to >= s.length || from === to) return s;
      const next = [...s];
      const [it] = next.splice(from, 1);
      next.splice(to, 0, it);
      return next;
    });
  const problem = interactive && steps ? planProblem(steps) : null;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{tr("Rebase {current} lên {onto}", { current, onto })}</DialogTitle>
          <DialogDescription>
            {steps
              ? tr("{count} commit của {current} được đặt lại sau {onto}. Lịch sử của nhánh đổi: nếu đã push, cần Push --force-with-lease.", {
                  count: steps.length,
                  current,
                  onto,
                })
              : (error ?? tr("Đang tải…"))}
          </DialogDescription>
        </DialogHeader>
        {steps && steps.length === 0 && (
          <p className="text-sm text-muted-foreground">{tr("{current} đã nằm trên {onto}, không có gì để rebase.", { current, onto })}</p>
        )}
        {steps && steps.length > 0 && (
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={interactive} onCheckedChange={(v) => setInteractive(v === true)} />
            {tr("Sắp xếp lại (interactive): chọn hành động, kéo để đổi thứ tự")}
          </label>
        )}
        {steps && steps.length > 0 && interactive && (
          <ol aria-label={tr("Kế hoạch rebase")} className="flex max-h-80 flex-col gap-1 overflow-y-auto">
            {steps.map((s, i) => (
              <li
                key={s.hash}
                draggable
                onDragStart={() => setDragged(i)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  if (dragged !== null) move(dragged, i);
                  setDragged(null);
                }}
                className={cn(
                  "flex flex-col gap-1 rounded-md border px-2 py-1.5 text-xs",
                  s.action === "drop" && "opacity-50",
                  dragged === i && "ring-1 ring-primary",
                )}
              >
                <div className="flex items-center gap-2">
                  <GripVertical aria-hidden className="size-3.5 shrink-0 cursor-grab text-muted-foreground" />
                  <PickSelect
                    label={tr("Hành động cho {hash}", { hash: s.hash.slice(0, 7) })}
                    className="w-28"
                    value={s.action}
                    onChange={(v) => set(i, { action: v as Action })}
                    options={ACTIONS}
                  />
                  <span className="shrink-0 font-mono text-muted-foreground">{s.hash.slice(0, 7)}</span>
                  <span className={cn("min-w-0 flex-1 truncate", s.action === "drop" && "line-through")}>{s.subject}</span>
                  <Button variant="ghost" size="icon-xs" aria-label={tr("Lên trên")} disabled={i === 0} onClick={() => move(i, i - 1)}>
                    <ArrowUp />
                  </Button>
                  <Button variant="ghost" size="icon-xs" aria-label={tr("Xuống dưới")} disabled={i === steps.length - 1} onClick={() => move(i, i + 1)}>
                    <ArrowDown />
                  </Button>
                </div>
                {s.action === "reword" && (
                  <Input
                    aria-label={tr("Message mới cho {hash}", { hash: s.hash.slice(0, 7) })}
                    className="h-7 text-xs"
                    value={s.message}
                    onChange={(e) => set(i, { message: e.target.value })}
                  />
                )}
              </li>
            ))}
          </ol>
        )}
        {problem && <p className="text-xs text-destructive">{problem}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {tr("Hủy")}
          </Button>
          <Button
            disabled={!steps || steps.length === 0 || problem !== null}
            onClick={() =>
              onRun(
                interactive && steps ? steps.map((s) => ({ action: s.action, hash: s.hash, message: s.action === "reword" ? s.message.trim() : null })) : null,
              )
            }
          >
            Rebase
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
