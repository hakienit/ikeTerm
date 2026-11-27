import { useState } from "react";
import { Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { tr } from "@/lib/i18n";
import { submitPrompt } from "@/lib/paste";

export type FanTarget = { id: string; label: string; status: string | null };

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  targets: FanTarget[];
  onQueue: (id: string, prompt: string) => void;
  onSent: (ids: string[]) => void;
};

/** Only an idle agent takes a prompt at once: a paste while Claude Code is still finishing a turn (Stop hooks, background command) can be lost, and Enter then takes its faded suggestion. Waiting, shell and unknown queue. A busy agent queues too, unless the user steers: Claude Code takes a message sent mid-turn and reads it at the next tool boundary. */
const sendsNow = (t: FanTarget, steer: boolean) => (t.status === "busy" ? steer : t.status === "idle");

/** Sends one prompt to several Claude tabs at once, as Orca's parallel worktrees do. Only an explicit Send writes or queues anything. */
export function FanOutDialog({ open, onOpenChange, targets, onQueue, onSent }: Props) {
  const [prompt, setPrompt] = useState("");
  // Tabs the user changed. Everything else follows the default: pick agents that are not busy.
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const [steer, setSteer] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const picked = (t: FanTarget) => overrides[t.id] ?? (t.status !== "busy" || steer);
  const chosen = targets.filter(picked);
  const queuedCount = chosen.filter((t) => !sendsNow(t, steer)).length;

  async function send() {
    setError(null);
    try {
      for (const t of chosen) if (!sendsNow(t, steer)) onQueue(t.id, prompt.trim());
      await Promise.all(chosen.filter((t) => sendsNow(t, steer)).map((t) => submitPrompt(t.id, prompt.trim())));
      onSent(chosen.map((t) => t.id));
      setPrompt("");
      onOpenChange(false);
    } catch (e) {
      setError(String(e));
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{tr("Gửi prompt tới nhiều agent")}</DialogTitle>
          <DialogDescription>
            {tr(
              "Prompt được gõ vào từng tab Claude đã chọn rồi nhấn Enter. Chỉ agent rảnh nhận prompt ngay. Agent đang chạy mặc định không được chọn. Agent khác (đang chờ bạn, chạy lệnh nền) nếu được chọn thì prompt xếp hàng và tự gửi khi agent rảnh.",
            )}
          </DialogDescription>
        </DialogHeader>
        <Textarea
          aria-label="Prompt"
          autoFocus
          rows={6}
          className="min-h-32"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder={tr("Việc cần làm…")}
        />
        {targets.length === 0 && <p className="text-sm text-muted-foreground">{tr("Chưa có tab Claude nào đang mở.")}</p>}
        <ul className="flex max-h-64 flex-col divide-y overflow-y-auto rounded-lg border empty:hidden">
          {targets.map((t) => (
            <li key={t.id}>
              <label className="flex cursor-pointer items-center gap-3 px-3 py-2.5 text-sm hover:bg-muted/50">
                <Checkbox checked={picked(t)} onCheckedChange={(v) => setOverrides((o) => ({ ...o, [t.id]: v === true }))} />
                <span className="min-w-0 flex-1 truncate">{t.label}</span>
                {t.status && (
                  <Badge variant="secondary" className="shrink-0">
                    {t.status}
                  </Badge>
                )}
              </label>
            </li>
          ))}
        </ul>
        <label className="flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2.5 text-sm hover:bg-muted/50">
          <Checkbox checked={steer} onCheckedChange={(v) => setSteer(v === true)} />
          {tr("Nhắn ngay cho agent đang chạy (steer), không chờ rảnh")}
        </label>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {tr("Hủy")}
          </Button>
          <Button disabled={prompt.trim() === "" || chosen.length === 0} onClick={() => void send()}>
            <Send data-icon="inline-start" />
            {tr("Gửi tới {count} agent", { count: chosen.length })}
            {queuedCount > 0 && tr(" ({count} xếp hàng)", { count: queuedCount })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
