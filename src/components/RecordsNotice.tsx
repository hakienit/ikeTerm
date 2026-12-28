// The one-time notice that this machine now keeps records of runs (docs/v3-home-operations-spec.md 4G.9, IKE-388). A card beside the update card,
// not a toast and not a question: it has two buttons, stays until one is pressed and takes no focus.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useOverlayOpen } from "@/components/BrowserPanel";
import { Button } from "@/components/ui/button";
import { Floating } from "@/components/ui/floating";
import { tr } from "@/lib/i18n";
import { readKeep } from "@/lib/useTranscript";
import { LOCAL_HOST } from "@/lib/workflows";

const TOLD = "iketerm.recordsTold";
const subs = new Set<() => void>();
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));
/** Kept in memory too: a full storage must not bring the card back in this run of the app. */
let toldNow = false;
function told(): boolean {
  try {
    return toldNow || !!localStorage.getItem(TOLD);
  } catch {
    return toldNow;
  }
}

/** The owner knows: by a button of the notice, or by turning records on themselves. */
export function markRecordsTold(): void {
  toldNow = true;
  try {
    localStorage.setItem(TOLD, "1");
  } catch {
    // shown again at the next start
  }
  subs.forEach((f) => f());
}

/** Settings would open behind a dialog, so under one there is no button: the card names the path. Watches the page only while the card shows. */
function OpenSettings({ onOpen }: { onOpen: () => void }) {
  if (useOverlayOpen('[role="dialog"], [role="alertdialog"]')) return null;
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={() => {
        markRecordsTold();
        onOpen();
      }}
    >
      {tr("Mở Cài đặt")}
    </Button>
  );
}

export function RecordsNotice({ ask, epoch, onOpen }: { ask: boolean; epoch: number; onOpen: () => void }) {
  const known = useSyncExternalStore(subscribe, told);
  const [keeps, setKeeps] = useState(false);
  /** The epoch already asked: one read for each, not one for each effect. */
  const asked = useRef<number | null>(null);
  useEffect(() => {
    if (!ask || told() || asked.current === epoch) return;
    asked.current = epoch;
    readKeep(LOCAL_HOST).then(
      // told in the meantime: no card
      (k) => setKeeps(k.keep && !told()),
      () => setKeeps(false),
    );
  }, [ask, epoch]);

  if (!ask || !keeps || known) return null;
  return (
    <Floating data-testid="records-notice" role="status" className="pointer-events-auto grid animate-in gap-2 p-3 text-sm fade-in slide-in-from-bottom-2">
      <p>{tr("ikeTerm giờ lưu bản ghi các lần chạy không có terminal trên máy này.")}</p>
      <p className="text-xs text-muted-foreground">{tr("Cài đặt › Agent › Lưu bản ghi lần chạy")}</p>
      <div className="flex justify-end gap-2">
        <OpenSettings onOpen={onOpen} />
        <Button type="button" size="sm" onClick={markRecordsTold}>
          {tr("Đã hiểu")}
        </Button>
      </div>
    </Floating>
  );
}
