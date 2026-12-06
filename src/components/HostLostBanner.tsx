import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ServerCrash } from "lucide-react";
import { Button } from "@/components/ui/button";
import { tr } from "@/lib/i18n";
import type { HostStatus } from "@/types";

/**
 * There is no ikeTerm host: it was gone (crashed or killed) and with it the terminals it ran, or it could not start at all. Every
 * terminal runs in the host, so none can open meanwhile. A lost host is recovered by itself, after 1 s, then 2, 4… up to 30 s while
 * recovering fails: a host is connected (a new one when none runs) and `onRecover` starts the tabs again (Claude tabs resume their session).
 * A host lost again within a minute of such a recovery is left to the user, so a host that keeps dying does not start forever. A host
 * that could not start at all, or that said it was stopping (`host-stopping`) before it went, also waits for the button.
 */
const AGAIN_WITHIN = 60_000;
const retryDelay = (attempt: number) => Math.min(2 ** attempt, 30);

export function HostLostBanner({ onRecover }: { onRecover: () => void }) {
  const [message, setMessage] = useState<string | null>(null);
  const [lost, setLost] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Seconds until the next try by itself; null when it waits for the button. */
  const [auto, setAuto] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const lastAuto = useRef(0);
  /** The host said it is stopping (asked to, or updated): its loss is no crash, and is not recovered by itself. */
  const stopping = useRef(false);
  const onRecoverRef = useRef(onRecover);
  onRecoverRef.current = onRecover;

  const recover = (attempt: number | null) => {
    clearTimeout(timer.current);
    setAuto(null);
    setBusy(true);
    setError(null);
    invoke("host_recover").then(
      () => {
        if (attempt !== null) lastAuto.current = Date.now();
        stopping.current = false;
        setMessage(null);
        setLost(false);
        setBusy(false);
        onRecoverRef.current();
      },
      (e) => {
        setBusy(false);
        setError(String(e));
        if (attempt !== null) schedule(attempt + 1);
      },
    );
  };
  const schedule = (attempt: number) => {
    const s = retryDelay(attempt);
    setAuto(s);
    timer.current = setTimeout(() => recover(attempt), s * 1000);
  };
  const scheduleRef = useRef(schedule);
  scheduleRef.current = schedule;

  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    const down = (reason: string) => setMessage(tr("Host không chạy, terminal không mở được: {reason}", { reason }));
    const gone = listen("host-lost", () => {
      setLost(true);
      clearTimeout(timer.current);
      if (stopping.current) {
        setAuto(null);
        setMessage(tr("Host mất kết nối, các terminal đã dừng."));
      } else if (lastAuto.current && Date.now() - lastAuto.current < AGAIN_WITHIN) {
        setAuto(null);
        setMessage(tr("Host lại mất kết nối ngay sau khi tự khôi phục, các terminal đã dừng. ikeTerm không tự khôi phục nữa."));
      } else {
        setMessage(tr("Host mất kết nối, các terminal đã dừng."));
        scheduleRef.current(0);
      }
    });
    const failed = listen<string>("host-down", (e) => down(e.payload));
    const stops = listen("host-stopping", () => void (stopping.current = true));
    // The host may have failed to start before the page listened.
    invoke<HostStatus>("host_status").then(
      (s) => s.reason && down(s.reason),
      () => {},
    );
    return () => void Promise.all([gone, failed, stops]).then((offs) => offs.forEach((off) => off()));
  }, []);
  if (!message) return null;
  return (
    <div role="alert" data-testid="host-lost-banner" className="flex shrink-0 items-center gap-3 border-b bg-sidebar px-4 py-2 text-sm">
      <ServerCrash className="size-4 shrink-0 text-destructive" />
      <span className="flex-1">
        {message}
        {error && <span className="ml-2 text-destructive">{error}</span>}
        {auto !== null && <span className="ml-2 text-muted-foreground">{tr("Tự khôi phục sau {n} giây.", { n: auto })}</span>}
      </span>
      <Button size="xs" disabled={busy} onClick={() => recover(null)}>
        {lost ? tr("Khôi phục") : tr("Thử lại")}
      </Button>
    </div>
  );
}
