import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ServerCrash } from "lucide-react";
import { Button } from "@/components/ui/button";
import { tr } from "@/lib/i18n";

/**
 * The ikeTerm host process is gone (crashed or killed), and with it the terminals it ran. Nothing starts again by itself:
 * "Recover" connects to a host (a new one when none runs) and `onRecover` starts the tabs again (Claude tabs resume their session).
 */
export function HostLostBanner({ onRecover }: { onRecover: () => void }) {
  const [lost, setLost] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const un = listen("host-lost", () => setLost(true));
    return () => void un.then((off) => off());
  }, []);
  if (!lost) return null;
  const recover = () => {
    setBusy(true);
    setError(null);
    invoke("host_recover").then(
      () => {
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
        {tr("Host mất kết nối, các terminal đã dừng.")}
        {error && <span className="ml-2 text-destructive">{error}</span>}
      </span>
      <Button size="xs" disabled={busy} onClick={recover}>
        {tr("Khôi phục")}
      </Button>
    </div>
  );
}
