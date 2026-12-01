import { useEffect, useState } from "react";
import { confirmDialog } from "@/components/ConfirmHost";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { IS_DEV_APP } from "@/lib/dev";
import { tr } from "@/lib/i18n";

const RECHECK_MS = 6 * 60 * 60 * 1000;
/** Settings › About asks the banner to look for a release now, and the banner answers with the second event. */
export const CHECK_UPDATE_EVENT = "iketerm-check-update";
export const UPDATE_RESULT_EVENT = "iketerm-update-result";
export type UpdateResult = { state: "found"; version: string } | { state: "current" } | { state: "error"; error: string };

/** Offers a newer release: one click downloads it with progress, installs it, and restarts the app. */
export function UpdateBanner({ busyCount }: { busyCount: number }) {
  const [update, setUpdate] = useState<Update | null>(null);
  /** Null before the download starts; `percent` stays null while the size is unknown. */
  const [progress, setProgress] = useState<{ percent: number | null } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (IS_DEV_APP) return; // the Dev app never replaces itself with a release
    // A failed check (offline, no release yet) stays silent; the next one retries. A check the user asked for says how it went.
    const answer = (r: UpdateResult) => window.dispatchEvent(new CustomEvent(UPDATE_RESULT_EVENT, { detail: r }));
    const run = (asked: boolean) =>
      void check()
        .then((u) => {
          if (u) setUpdate(u);
          if (asked) answer(u ? { state: "found", version: u.version } : { state: "current" });
        })
        .catch((e) => asked && answer({ state: "error", error: String(e) }));
    run(false);
    const timer = setInterval(() => run(false), RECHECK_MS);
    const ask = () => run(true);
    window.addEventListener(CHECK_UPDATE_EVENT, ask);
    return () => {
      clearInterval(timer);
      window.removeEventListener(CHECK_UPDATE_EVENT, ask);
    };
  }, []);

  if (!update) return null;

  async function install(u: Update) {
    if (busyCount > 0) {
      const ok = await confirmDialog(
        tr("{count} agent đang chạy. Cập nhật sẽ khởi động lại app và dừng agent. Phiên Claude được khôi phục khi mở lại.", { count: busyCount }),
        {
          title: tr("Cập nhật ikeTerm"),
          kind: "warning",
        },
      );
      if (!ok) return;
    }
    setError(null);
    setProgress({ percent: null });
    let total = 0;
    let done = 0;
    try {
      await u.downloadAndInstall((e) => {
        if (e.event === "Started") total = e.data.contentLength ?? 0;
        if (e.event === "Progress") {
          done += e.data.chunkLength;
          setProgress({ percent: total > 0 ? Math.min(100, Math.round((done / total) * 100)) : null });
        }
        if (e.event === "Finished") setProgress({ percent: 100 });
      });
      await relaunch();
    } catch (e) {
      setProgress(null);
      setError(String(e));
    }
  }

  const percent = progress?.percent ?? null;
  return (
    <div data-testid="update-banner" className="flex shrink-0 items-center gap-3 border-b bg-sidebar px-4 py-2 text-sm">
      <Download className="size-4 shrink-0 text-muted-foreground" />
      {progress ? (
        <>
          <span className="shrink-0">{percent === 100 ? tr("Đang cài và khởi động lại…") : tr("Đang tải bản {version}", { version: update.version })}</span>
          <div
            role="progressbar"
            aria-label={tr("Tiến độ tải bản cập nhật")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent ?? undefined}
            className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
          >
            <div
              className="h-full bg-primary transition-[width]"
              style={{ width: percent === null ? "100%" : `${percent}%`, opacity: percent === null ? 0.4 : 1 }}
            />
          </div>
          <span className="w-10 shrink-0 text-right tabular-nums text-muted-foreground">{percent === null ? "" : `${percent}%`}</span>
        </>
      ) : (
        <>
          <span className="min-w-0 flex-1 truncate">
            {tr("Có bản mới")} <span className="font-medium">{update.version}</span> {tr("(đang dùng {version}).", { version: update.currentVersion })}
            {error && <span className="ml-2 text-destructive">{tr("Cập nhật lỗi: {error}", { error })}</span>}
          </span>
          <Button size="sm" onClick={() => void install(update)}>
            {error ? tr("Thử lại") : tr("Cập nhật")}
          </Button>
        </>
      )}
    </div>
  );
}
