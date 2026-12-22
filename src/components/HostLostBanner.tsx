import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ServerCrash } from "lucide-react";
import { Button } from "@/components/ui/button";
import { tr } from "@/lib/i18n";
import type { HostDown, HostStatus } from "@/types";

/**
 * There is no ikeTerm host: it was gone (crashed or killed) and with it the terminals it ran, or it could not start at all. Every
 * terminal runs in the host, so none can open meanwhile. A lost host is recovered by itself, after 1 s, then 2, 4… up to 30 s while
 * recovering fails: a host is connected (a new one when none runs) and `onRecover` starts the tabs again (Claude tabs resume their session).
 * A host lost again within a minute of such a recovery is left to the user, so a host that keeps dying does not start forever; so is one
 * that said it was stopping (`host-stopping`) before it went. A host that could not start at all is tried three times, then waits for
 * the button. A refusal (`retry: false`) is never tried again by itself. While the start is still running, a quiet line says so.
 */
const AGAIN_WITHIN = 60_000;
/** Tries by itself after a start that failed. */
const START_TRIES = 3;
/** A start that takes longer than this is said out loud; a normal one is shorter. */
const STARTING_AFTER = 3000;
const startFailed = (reason: string) => tr("Host không chạy, terminal không mở được: {reason}", { reason });
const retryDelay = (attempt: number) => Math.min(2 ** attempt, 30);

export function HostLostBanner({ onRecover }: { onRecover: () => void }) {
  const [message, setMessage] = useState<string | null>(null);
  const [lost, setLost] = useState(false);
  /** `lost` for the retry timer, which was made by an earlier render. */
  const lostRef = useRef(lost);
  lostRef.current = lost;
  const [starting, setStarting] = useState(false);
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
        if (attempt !== null && lostRef.current) lastAuto.current = Date.now();
        stopping.current = false;
        setMessage(null);
        setLost(false);
        setBusy(false);
        onRecoverRef.current();
      },
      (e: HostDown | string) => {
        // a plain text is not the command's own answer: it is shown, and not tried again by itself
        const { reason, retry } = typeof e === "string" ? { reason: e, retry: false } : e;
        setBusy(false);
        // a failed start says its newest reason in place of the old one; a loss keeps saying the terminals stopped
        if (lostRef.current) setError(reason);
        else setMessage(startFailed(reason));
        if (attempt !== null && retry && (lostRef.current || attempt + 1 < START_TRIES)) schedule(attempt + 1);
      },
    );
  };
  const schedule = (attempt: number) => {
    clearTimeout(timer.current);
    const s = retryDelay(attempt);
    setAuto(s);
    timer.current = setTimeout(() => recover(attempt), s * 1000);
  };
  const scheduleRef = useRef(schedule);
  scheduleRef.current = schedule;

  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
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
    const stops = listen("host-stopping", () => void (stopping.current = true));
    // `host_status` answers when the start has ended, so it says how it went.
    let live = true; // React's dev check runs this effect twice: only one answer may start tries
    const slow = setTimeout(() => setStarting(true), STARTING_AFTER);
    const answered = () => {
      clearTimeout(slow);
      setStarting(false);
    };
    invoke<HostStatus>("host_status").then(
      (s) => {
        if (!live) return;
        answered();
        if (!s.reason) return;
        setMessage(startFailed(s.reason));
        if (s.retry) scheduleRef.current(0);
      },
      () => live && answered(),
    );
    return () => {
      live = false;
      clearTimeout(slow);
      void Promise.all([gone, stops]).then((offs) => offs.forEach((off) => off()));
    };
  }, []);
  if (!message)
    return starting ? (
      <div role="status" data-testid="host-starting" className="shrink-0 border-b bg-sidebar px-4 py-2 text-sm text-muted-foreground">
        {tr("Host đang khởi động, terminal sẽ mở khi host sẵn sàng.")}
      </div>
    ) : null;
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
