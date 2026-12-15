// The columns of one repo's Việc board: the six statuses, each with a name, a shown flag and its place (docs/v1-8-column-rules-spec.md 3.10, AC31).
// It writes only the Desktop's own file (`onSave`); it calls no host command, and no Việc changes status. One confirm before the save.
import { useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { focusBack } from "@/components/viec/ViecDialogs";
import { tr } from "@/lib/i18n";
import { STATUS_WORD, type ItemStatus } from "@/lib/viec";
import { NAME_MAX, columnName, moveDown, moveUp, newlyHidden, rename, sampleSet, setProblems, setShown, trimSet, type ViecColumn } from "@/lib/viecColumns";
import { basename } from "@/lib/worktrees";

type Props = {
  /** The Việc repo string the board is narrowed to (never a Desktop folder). */
  repo: string;
  set: ViecColumn[];
  /** The statuses that have a rule, so the confirm can name those a hide would leave without a column. `[]` until the rules screens pass them. */
  ruleStatuses: ItemStatus[];
  onSave: (set: ViecColumn[]) => Promise<void>;
  onClose: () => void;
  /** Where focus goes when the dialog closes. */
  returnTo?: HTMLElement | null;
};

export function ViecColumnsDialog({ repo, set, ruleStatuses, onSave, onClose, returnTo }: Props) {
  const [draft, setDraft] = useState<ViecColumn[]>(set);
  const [step, setStep] = useState<"edit" | "confirm">("edit");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const problems = setProblems(draft, tr);
  const hiding = newlyHidden(set, draft).filter((s) => ruleStatuses.includes(s));
  const change = (next: ViecColumn[]) => {
    setDraft(next);
    setStep("edit");
  };
  const status = (s: ItemStatus) => tr(STATUS_WORD[s]);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await onSave(trimSet(draft));
    } catch (e) {
      setError(tr("Không lưu được: {error}", { error: e instanceof Error ? e.message : String(e) }));
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl" data-testid="viec-columns-dialog" {...focusBack(returnTo)}>
        <DialogHeader>
          <DialogTitle>{tr("Cột của repo {name}", { name: basename(repo) })}</DialogTitle>
          <DialogDescription>
            {tr(
              "Bộ cột lưu ở thư mục dữ liệu của ikeTerm trên máy Desktop này. Máy Desktop khác của cùng host có bộ cột riêng. Đổi tên, thứ tự hay ẩn cột không đổi Việc nào.",
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          {draft.map((c, i) => (
            <Card
              key={c.status}
              as="section"
              size="default"
              aria-label={columnName(draft, c.status, tr)}
              data-status={c.status}
              className="flex flex-wrap items-center gap-2 text-xs"
            >
              <Input
                aria-label={tr("Tên cột {status}", { status: status(c.status) })}
                data-testid={`viec-column-name-${c.status}`}
                className="h-8 w-44"
                maxLength={NAME_MAX * 4}
                value={c.name}
                onChange={(e) => change(rename(draft, c.status, e.target.value))}
              />
              <span className="text-(length:--text-caption) text-muted-foreground">{status(c.status)}</span>
              <span className="flex-1" />
              {c.status === "backlog" || c.status === "cancelled" ? (
                <span className="text-(length:--text-caption) text-muted-foreground">
                  {c.status === "backlog" ? tr("Hiện theo nút Cột Chờ xếp") : tr("Hiện theo nút Đã hủy")}
                </span>
              ) : (
                <label className="flex items-center gap-1.5">
                  <Switch
                    size="sm"
                    checked={c.shown}
                    onCheckedChange={(v) => change(setShown(draft, c.status, v))}
                    aria-label={tr("Hiện cột {status}", { status: status(c.status) })}
                    data-testid={`viec-column-shown-${c.status}`}
                  />
                  <span aria-hidden>{tr("Hiện")}</span>
                </label>
              )}
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={tr("Đưa cột {status} lên", { status: status(c.status) })}
                data-testid={`viec-column-up-${c.status}`}
                disabled={i === 0}
                onClick={() => change(moveUp(draft, c.status))}
              >
                <ArrowUp />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={tr("Đưa cột {status} xuống", { status: status(c.status) })}
                data-testid={`viec-column-down-${c.status}`}
                disabled={i === draft.length - 1}
                onClick={() => change(moveDown(draft, c.status))}
              >
                <ArrowDown />
              </Button>
            </Card>
          ))}
          {problems.length > 0 && (
            <ul role="alert" data-testid="viec-columns-problems" className="grid gap-0.5 text-xs text-state-error">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
          {step === "confirm" && (
            <Alert variant="warning" data-testid="viec-columns-confirm-note">
              <AlertDescription className="grid gap-1">
                <b>{tr("Lưu bộ cột cho repo {name}?", { name: basename(repo) })}</b>
                <span>{tr("Không Việc nào đổi trạng thái. Bộ cột chỉ lưu trên máy Desktop này.")}</span>
                {hiding.length > 0 && <span>{tr("Quy tắc ở cột {statuses} vẫn chạy dù cột bị ẩn.", { statuses: hiding.map(status).join(", ") })}</span>}
              </AlertDescription>
            </Alert>
          )}
          {error && (
            <p role="alert" data-testid="viec-columns-error" className="text-xs break-words text-state-error">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" className="mr-auto" data-testid="viec-columns-restore" disabled={saving} onClick={() => change(sampleSet())}>
            {tr("Khôi phục bộ mẫu")}
          </Button>
          {step === "edit" ? (
            <>
              <Button variant="ghost" onClick={onClose}>
                {tr("Hủy")}
              </Button>
              <Button data-testid="viec-columns-save" disabled={problems.length > 0} onClick={() => setStep("confirm")}>
                {tr("Lưu")}
              </Button>
            </>
          ) : (
            <>
              <Button variant="ghost" data-testid="viec-columns-back" disabled={saving} onClick={() => setStep("edit")}>
                {tr("Quay lại")}
              </Button>
              <Button autoFocus data-testid="viec-columns-confirm" disabled={saving} onClick={() => void save()}>
                {tr("Xác nhận lưu")}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
