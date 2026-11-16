import { useState } from "react";
import { GitFork, LoaderCircle } from "lucide-react";
import { basename } from "@/components/Sidebar";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { tr } from "@/lib/i18n";

export const MAX_PARALLEL = 5;

type Props = {
  /** Repo that gets the worktrees. Null closes the dialog. */
  repo: string | null;
  onClose: () => void;
  /** Makes one worktree named `name` with a Claude tab that gets `prompt`. Returns the worktree path. */
  onCreate: (repo: string, name: string, prompt: string) => Promise<string>;
  /** The worktrees made, also when only some of them were. */
  onBatch: (repo: string, paths: string[]) => void;
};

/** One prompt, N worktrees, N Claude tabs, as in Orca. Worktrees are named `<base>-1` to `<base>-N`. */
export function ParallelDialog({ repo, onClose, onCreate, onBatch }: Props) {
  const [prompt, setPrompt] = useState("");
  const [base, setBase] = useState("");
  const [count, setCount] = useState(3);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!repo || busy) return;
    setBusy(true);
    setError(null);
    const paths: string[] = [];
    try {
      // One at a time: git takes a lock on the repo for each worktree.
      for (let i = 1; i <= count; i++) {
        paths.push(await onCreate(repo, `${base.trim()}-${i}`, prompt.trim()));
      }
      setPrompt("");
      setBase("");
      onClose();
    } catch (e) {
      setError(`${paths.length > 0 ? tr("Đã tạo {done}/{count} worktree. ", { done: paths.length, count }) : ""}${String(e)}`);
    } finally {
      if (paths.length > 0) onBatch(repo, paths);
      setBusy(false);
    }
  }

  return (
    <Dialog open={repo !== null} onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{tr("Gửi tới worktree mới")}</DialogTitle>
          <DialogDescription>
            {tr("Tạo {count} worktree trong {repo}, mở một tab Claude ở mỗi nơi và dán prompt vào. Bạn tự nhấn Enter ở từng tab.", {
              count,
              repo: repo ? basename(repo) : "repo",
            })}
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="par-prompt">Prompt</FieldLabel>
              <Textarea id="par-prompt" autoFocus rows={5} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder={tr("Việc cần làm…")} />
            </Field>
            <Field>
              <FieldLabel htmlFor="par-base">{tr("Tên chung")}</FieldLabel>
              <Input id="par-base" value={base} onChange={(e) => setBase(e.target.value)} placeholder="fix-login" />
              <FieldDescription>
                {tr("Worktree và branch đặt tên {name}-1, {name}-2, … Branch phải chưa tồn tại.", { name: base.trim() || tr("tên") })}
              </FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="par-count">{tr("Số agent")}</FieldLabel>
              <Input
                id="par-count"
                type="number"
                min={1}
                max={MAX_PARALLEL}
                value={count}
                onChange={(e) => setCount(Math.min(MAX_PARALLEL, Math.max(1, Number(e.target.value) || 1)))}
              />
              <FieldDescription>{tr("Tối đa {max}. Nhiều agent chạy cùng lúc dùng quota nhanh hơn.", { max: MAX_PARALLEL })}</FieldDescription>
            </Field>
            {error && (
              <Alert variant="destructive">
                <AlertDescription className="whitespace-pre-wrap">{error}</AlertDescription>
              </Alert>
            )}
          </FieldGroup>
          <DialogFooter className="mt-4">
            <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
              {tr("Hủy")}
            </Button>
            <Button type="submit" disabled={busy || prompt.trim() === "" || base.trim() === ""}>
              {busy ? <LoaderCircle data-icon="inline-start" className="animate-spin" /> : <GitFork data-icon="inline-start" />}
              {tr("Tạo {count} worktree", { count })}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
