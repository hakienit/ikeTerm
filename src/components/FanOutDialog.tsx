import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { bracketedPaste } from "@/lib/paste";

export type FanTarget = { id: string; label: string; status: string | null };

type Props = { open: boolean; onOpenChange: (open: boolean) => void; targets: FanTarget[] };

/** Sends one prompt to several Claude tabs at once, as Orca's parallel worktrees do. Only an explicit Send writes anything. */
export function FanOutDialog({ open, onOpenChange, targets }: Props) {
  const [prompt, setPrompt] = useState("");
  // Tabs the user changed. Everything else follows the default: pick agents that are not busy.
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const picked = (t: FanTarget) => overrides[t.id] ?? t.status !== "busy";
  const chosen = targets.filter(picked);

  async function send() {
    setError(null);
    try {
      // Paste first, then Enter in its own write, so Claude Code takes the paste as one block and then submits it.
      await Promise.all(chosen.map((t) => invoke("pty_write", { id: t.id, data: bracketedPaste(prompt.trim()) })));
      await new Promise((r) => setTimeout(r, 200));
      await Promise.all(chosen.map((t) => invoke("pty_write", { id: t.id, data: "\r" })));
      setPrompt("");
      onOpenChange(false);
    } catch (e) {
      setError(String(e));
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Gửi prompt tới nhiều agent</DialogTitle>
          <DialogDescription>Prompt được gõ vào từng tab Claude đã chọn rồi nhấn Enter. Agent đang chạy mặc định không được chọn.</DialogDescription>
        </DialogHeader>
        <Textarea aria-label="Prompt" autoFocus rows={5} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Việc cần làm…" />
        {targets.length === 0 && <p className="text-sm text-muted-foreground">Chưa có tab Claude nào đang mở.</p>}
        <ul className="flex flex-col gap-1">
          {targets.map((t) => (
            <li key={t.id}>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={picked(t)} onChange={(e) => setOverrides((o) => ({ ...o, [t.id]: e.target.checked }))} />
                <span className="min-w-0 flex-1 truncate">{t.label}</span>
                {t.status && <span className="text-xs text-muted-foreground">{t.status}</span>}
              </label>
            </li>
          ))}
        </ul>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Hủy
          </Button>
          <Button disabled={prompt.trim() === "" || chosen.length === 0} onClick={() => void send()}>
            <Send data-icon="inline-start" />
            Gửi tới {chosen.length} agent
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
