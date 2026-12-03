import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { tr } from "@/lib/i18n";
import type { Tab } from "@/types";

/**
 * Quitting while the ikeTerm host runs terminals: keep them running in the background, stop them all, or stay. The app sends
 * `quit-requested` with the running sessions (ids of tabs) only when the setting "Khi thoát app" asks; ticking "remember" writes it.
 */
export function QuitDialog({ tabs }: { tabs: Tab[] }) {
  const [running, setRunning] = useState<string[] | null>(null);
  const [remember, setRemember] = useState(false);
  useEffect(() => {
    const un = listen<string[]>("quit-requested", (e) => {
      setRemember(false);
      setRunning(e.payload);
    });
    return () => void un.then((off) => off());
  }, []);

  const choose = async (keep: boolean) => {
    if (remember) await invoke("save_config", { patch: { quitAction: keep ? "keep" : "stop" } }).catch(() => {});
    await invoke("quit_app", { keep });
  };
  const names = (running ?? []).map((id) => tabs.find((t) => t.id === id)?.name ?? tabs.find((t) => t.id === id)?.title ?? id);
  return (
    <Dialog open={running !== null} onOpenChange={(open) => !open && setRunning(null)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{tr("Còn {count} terminal đang chạy", { count: String(names.length) })}</DialogTitle>
          <DialogDescription>{tr("Giữ chạy nền thì host vẫn chạy chúng sau khi thoát; mở lại app sẽ gắn vào tiếp.")}</DialogDescription>
        </DialogHeader>
        <ul className="my-2 max-h-40 list-disc overflow-auto pl-5 text-sm">
          {names.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={remember} onCheckedChange={(v) => setRemember(v === true)} />
          {tr("Nhớ lựa chọn này")}
        </label>
        {/* Three buttons: in English their labels are longer than the width of the dialog, so the row wraps instead of running out of its left edge. */}
        <DialogFooter className="sm:flex-wrap">
          <Button variant="ghost" onClick={() => setRunning(null)}>
            {tr("Hủy")}
          </Button>
          <Button variant="outline" onClick={() => void choose(false)}>
            {tr("Dừng tất cả")}
          </Button>
          <Button onClick={() => void choose(true)}>{tr("Giữ chạy nền")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
