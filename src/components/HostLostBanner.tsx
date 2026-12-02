import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ServerCrash } from "lucide-react";
import { Button } from "@/components/ui/button";
import { tr } from "@/lib/i18n";
import type { HostStatus } from "@/types";

/**
 * There is no ikeTerm host: it was gone (crashed or killed) and with it the terminals it ran, or it could not start at all. Every
 * terminal runs in the host, so none can open meanwhile. Nothing starts again by itself: the button connects to a host (a new one when
 * none runs) and `onRecover` starts the tabs again (Claude tabs resume their session).
 */
export function HostLostBanner({ onRecover }: { onRecover: () => void }) {
  const [message, setMessage] = useState<string | null>(null);
  const [lost, setLost] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const down = (reason: string) => setMessage(tr("Host không chạy, terminal không mở được: {reason}", { reason }));
    const gone = listen("host-lost", () => {
      setLost(true);
      setMessage(tr("Host mất kết nối, các terminal đã dừng."));
    });
    const failed = listen<string>("host-down", (e) => down(e.payload));
    // The host may have failed to start before the page listened.
    invoke<HostStatus>("host_status").then(
      (s) => s.reason && down(s.reason),
      () => {},
    );
    return () => void Promise.all([gone, failed]).then((offs) => offs.forEach((off) => off()));
  }, []);
  if (!message) return null;
  const recover = () => {
    setBusy(true);
    setError(null);
    invoke("host_recover").then(
      () => {
        setMessage(null);
        setLost(false);
        setBusy(false);
        onRecover();
      },
      (e) => {
        setBusy(false);
        setError(String(e));
      },
    );
  };
  return (
    <div role="alert" data-testid="host-lost-banner" className="flex shrink-0 items-center gap-3 border-b bg-sidebar px-4 py-2 text-sm">
      <ServerCrash className="size-4 shrink-0 text-destructive" />
      <span className="flex-1">
        {message}
        {error && <span className="ml-2 text-destructive">{error}</span>}
      </span>
      <Button size="xs" disabled={busy} onClick={recover}>
        {lost ? tr("Khôi phục") : tr("Thử lại")}
      </Button>
    </div>
  );
}
