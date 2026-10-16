import { useState } from "react";
import { GitBranchPlus, LoaderCircle } from "lucide-react";
import { basename } from "@/components/Sidebar";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

type Props = {
  /** Repo that gets the new worktree. Null closes the dialog. */
  repo: string | null;
  onClose: () => void;
  onCreate: (repo: string, name: string, branch: string) => Promise<unknown>;
};

export function NewTaskDialog({ repo, onClose, onCreate }: Props) {
  const [name, setName] = useState("");
  const [branch, setBranch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!repo || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onCreate(repo, name.trim(), branch.trim() || name.trim());
      setName("");
      setBranch("");
      onClose();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={repo !== null} onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Task mới</DialogTitle>
          <DialogDescription>
            Tạo worktree và branch mới trong {repo ? basename(repo) : "repo"}, rồi mở tab Claude trong đó.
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
              <FieldLabel htmlFor="task-name">Tên task</FieldLabel>
              <Input id="task-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="fix-login" />
              <FieldDescription>Tên thư mục worktree. Chỉ gồm chữ, số, - _ .</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="task-branch">Branch</FieldLabel>
              <Input id="task-branch" value={branch} onChange={(e) => setBranch(e.target.value)} placeholder={name || "giống tên task"} />
              <FieldDescription>Để trống thì dùng tên task. Branch phải chưa tồn tại.</FieldDescription>
            </Field>
            {error && (
              <Alert variant="destructive">
                <AlertDescription className="whitespace-pre-wrap">{error}</AlertDescription>
              </Alert>
            )}
          </FieldGroup>
          <DialogFooter className="mt-4">
            <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
              Hủy
            </Button>
            <Button type="submit" disabled={busy || name.trim() === ""}>
              {busy ? <LoaderCircle data-icon="inline-start" className="animate-spin" /> : <GitBranchPlus data-icon="inline-start" />}
              Tạo task
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
