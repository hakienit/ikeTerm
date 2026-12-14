import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { CirclePause, OctagonX } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { confirmDialog } from "@/components/ConfirmHost";
import { acceptedBy, bannerLine, bannerShown, localTime, stopShown, SWEEP_POLL_MS, sweepExpired, words, type AutomaticView } from "@/lib/automaticStop";
import { unaccepted, type DesktopStatus } from "@/lib/desktopStatus";
import { automaticGet, automaticRearm, automaticStop, hostArgs } from "@/lib/hostMonitors";
import { tr } from "@/lib/i18n";
import { toast } from "@/lib/toast";

/** A read of the host's own, or the one its list already made (`shared`: the Monitor panel's poll owns the read and the banner never asks again). */
export type SharedAutomatic = { view: AutomaticView; reload: () => void };

/**
 * The kill switch of one host: reads it on mount, on a new `hostId`, when `refresh` changes (the view's own refresh), on window focus and
 * after its own action, and once a second while the host still sweeps. `accepted` is its own state: true only after a read of
 * `desktop_status` that says accepted.
 */
function useAutomaticStop(hostId: string, refresh: string | number | undefined, shared: SharedAutomatic | undefined) {
  const [own, setOwn] = useState<AutomaticView>({ phase: "loading" });
  const [desk, setDesk] = useState<DesktopStatus | null>(null);
  const [busy, setBusy] = useState(false);
  /** The host still said "sweeping" after the bound: the read stops, and the banner says so until a new read (focus, refresh) starts it again. */
  const [gaveUp, setGaveUp] = useState(false);
  const live = useRef(hostId);
  /** Counts the answers applied: a read that started before a newer one, or before an action's answer, is ignored when it comes back. */
  const seq = useRef(0);
  const sharedReload = useRef(shared?.reload);
  // first among the effects, so that every read below sees the host and the list's reader of this render
  useEffect(() => {
    live.current = hostId;
    sharedReload.current = shared?.reload;
  });
  const external = !!shared;
  const view = shared ? shared.view : own;

  const read = useCallback(() => {
    if (sharedReload.current) return sharedReload.current();
    const id = hostId;
    const n = ++seq.current;
    const fresh = () => live.current === id && seq.current === n;
    automaticGet(id).then(
      (state) => fresh() && setOwn({ phase: "ready", state }),
      (e) => fresh() && setOwn({ phase: "error", error: String(e) }),
    );
  }, [hostId]);
  const readDesk = useCallback(() => {
    const id = hostId;
    invoke<DesktopStatus>("desktop_status", hostArgs(id)).then(
      (d) => live.current === id && setDesk(d),
      () => live.current === id && setDesk(null),
    );
  }, [hostId]);

  useEffect(() => {
    setOwn({ phase: "loading" });
    setDesk(null);
  }, [hostId]);
  // a host with no switch draws nothing, so it is not asked who this Desktop is
  const has = view.phase === "ready" && !!view.state;
  useEffect(() => {
    if (has) readDesk();
  }, [has, readDesk]);
  useEffect(() => {
    if (!external) read();
  }, [external, read, refresh]);
  useEffect(() => {
    const onFocus = () => {
      setGaveUp(false);
      read();
      if (has) readDesk();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [has, read, readDesk]);
  const sweeping = view.phase === "ready" && view.state?.sweeping === true;
  useEffect(() => {
    if (!sweeping || gaveUp) return;
    const since = Date.now();
    const t = setInterval(() => (sweepExpired(since, Date.now()) ? setGaveUp(true) : read()), SWEEP_POLL_MS);
    return () => clearInterval(t);
  }, [sweeping, gaveUp, read]);
  useEffect(() => setGaveUp(false), [refresh, hostId]);

  /** Runs one action: its answer is shown at once, then the host is read again. A refusal is the host's own words, in a toast. */
  async function act<T>(call: () => Promise<T>, apply: (r: T) => AutomaticView) {
    const id = hostId;
    setBusy(true);
    try {
      const r = await call();
      // the host in view may have changed while the call went on: its answer is not this host's
      if (live.current !== id) return false;
      seq.current++;
      setOwn(apply(r));
      read();
      return true;
    } catch (e) {
      toast.error(String(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return {
    view,
    desk,
    gaveUp,
    accepted: acceptedBy(desk?.state),
    busy,
    stop: () =>
      act(
        () => automaticStop(hostId),
        (r) => ({ phase: "ready", state: r.state }),
      ),
    rearm: () =>
      act(
        () => automaticRearm(hostId),
        (state) => ({ phase: "ready", state }),
      ),
  };
}

/**
 * The kill switch of a host, at the top of the view that shows it (V1-7, docs/v1-7-kill-switch-spec.md 3.10): while the host runs, one small
 * button to stop automatic work; while it is stopped, the banner with what is blocked, since when, the counts, and the button to turn it back on.
 * A host with no switch, and a read that has not answered yet, draw nothing; a read that failed draws one line and never a button.
 */
export function AutomaticStopBanner({
  hostId,
  refresh,
  label,
  shared,
}: {
  hostId: string;
  refresh?: string | number;
  /** The host's name, when the view shows several. */
  label?: string;
  shared?: SharedAutomatic;
}) {
  const a = useAutomaticStop(hostId, refresh, shared);
  const w = words(tr);
  const stopRef = useRef<HTMLButtonElement>(null);
  const rearmRef = useRef<HTMLButtonElement>(null);
  // after a confirm, the button that was pressed is gone: focus goes to the one that took its place
  const next = useRef<"stop" | "rearm" | null>(null);
  const state = a.view.phase === "ready" ? a.view.state : null;
  const stopped = bannerShown(state);
  useEffect(() => {
    if (!next.current) return;
    (next.current === "stop" ? stopRef : rearmRef).current?.focus();
    next.current = null;
  }, [stopped]);
  if (a.view.phase === "error") {
    return (
      <p role="note" className="text-xs text-state-error" data-testid="automatic-stop-error">
        {label ? `${label}: ` : ""}
        {w.unreadable(a.view.error)}
      </p>
    );
  }
  if (!state) return null;
  const why = a.desk ? unaccepted(a.desk) : null;
  const off = !a.accepted || a.busy;

  async function onRearm() {
    const ok = await confirmDialog(w.rearmText(state?.pausedLinked ?? 0), { title: w.rearm, kind: "info", okLabel: w.rearmOk, cancelLabel: w.cancel }).catch(
      () => false,
    );
    if (!ok) return rearmRef.current?.focus();
    next.current = "stop";
    if (!(await a.rearm())) next.current = null;
  }
  async function onStop() {
    const ok = await confirmDialog(w.stopText, { title: w.stop, kind: "warning", okLabel: w.stopOk, cancelLabel: w.cancel }).catch(() => false);
    if (!ok) return stopRef.current?.focus();
    next.current = "rearm";
    if (!(await a.stop())) next.current = null;
  }

  if (stopped) {
    return (
      <Alert variant="warning" data-testid="automatic-stop-banner">
        <AlertTitle className="flex items-center gap-1.5">
          <CirclePause className="size-4" />
          {w.title}
          {label && (
            <Badge variant="outline" className="font-normal">
              {label}
            </Badge>
          )}
        </AlertTitle>
        <AlertDescription className="flex flex-col gap-2 text-xs">
          <span>{w.body}</span>
          {a.gaveUp && state.sweeping ? (
            // the host is still stopped: only the counts are late, so the banner and its button stay
            <span data-testid="automatic-stop-late">{w.sweepLate}</span>
          ) : (
            <span data-testid="automatic-stop-line">{bannerLine(state, localTime, tr)}</span>
          )}
          <span className="flex flex-wrap items-center gap-2">
            <Button ref={rearmRef} type="button" size="sm" data-testid="automatic-stop-rearm" disabled={off} onClick={() => void onRearm()}>
              {w.rearm}
            </Button>
            {why && <span data-testid="automatic-stop-unaccepted">{why}</span>}
          </span>
        </AlertDescription>
      </Alert>
    );
  }
  if (!stopShown(state)) return null;
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {label && <span className="mr-auto text-xs text-muted-foreground">{label}</span>}
      {why && (
        <span className="text-xs text-muted-foreground" data-testid="automatic-stop-unaccepted">
          {why}
        </span>
      )}
      <Button ref={stopRef} type="button" size="xs" variant="outline" data-testid="automatic-stop" disabled={off} onClick={() => void onStop()}>
        <OctagonX />
        {w.stop}
      </Button>
    </div>
  );
}
