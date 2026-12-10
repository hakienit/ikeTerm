import { useEffect } from "react";
import { CircleAlert, Download, LoaderCircle, X } from "lucide-react";
import { install, later, startUpdater, useUpdater } from "@/app/updater";
import { Button } from "@/components/ui/button";
import { Floating } from "@/components/ui/floating";
import { tr } from "@/lib/i18n";
import { percent, sizeText, type UpdateState } from "@/lib/update";

/** The bar and the numbers under it while a release downloads; a bar that moves by itself while the size is unknown. */
export function UpdateProgress({ state, className }: { state: Extract<UpdateState, { phase: "downloading" }>; className?: string }) {
  const p = percent(state.done, state.total);
  return (
    <div className={className}>
      <div
        role="progressbar"
        aria-label={tr("Tiến độ tải bản cập nhật")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={p ?? undefined}
        className="h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <div
          className={p === null ? "h-full w-full animate-pulse bg-primary/50" : "h-full bg-primary transition-[width]"}
          style={p === null ? undefined : { width: `${p}%` }}
        />
      </div>
      <div className="mt-1 flex justify-between text-xs text-muted-foreground tabular-nums">
        <span>{p === null ? "" : `${p}%`}</span>
        <span>{sizeText(state.done, state.total)}</span>
      </div>
    </div>
  );
}

/** A newer release, as a card in the corner beside the toasts: one click downloads it, installs it and restarts the app. Mounted once
 * at the root. It also runs the checks (at start and every 6 hours). */
export function UpdateCard() {
  const { state: s, hidden } = useUpdater();
  useEffect(() => startUpdater(), []);
  if (s.phase === "none" || hidden) return null;
  const working = s.phase === "downloading" || s.phase === "installing";
  return (
    <Floating
      data-testid="update-card"
      // the offer waits quietly; a download, an install or a failure must stay in sight, so the native webviews of the Browser and
      // the phone simulator step aside
      data-covers-webview={s.phase === "found" ? undefined : ""}
      role={s.phase === "error" ? "alert" : "status"}
      className="pointer-events-auto grid animate-in gap-3 p-3 text-sm fade-in slide-in-from-bottom-2"
    >
      <div className="flex items-start gap-3">
        <span
          className={`grid size-8 shrink-0 place-items-center rounded-md ${s.phase === "error" ? "bg-destructive/15 text-destructive" : "bg-primary/15 text-primary"}`}
          aria-hidden
        >
          {s.phase === "installing" ? (
            <LoaderCircle className="size-4 animate-spin" />
          ) : s.phase === "error" ? (
            <CircleAlert className="size-4" />
          ) : (
            <Download className="size-4" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-medium">
            {s.phase === "found" && tr("Có bản mới {version}", { version: s.version })}
            {s.phase === "downloading" && tr("Đang tải bản {version}", { version: s.version })}
            {s.phase === "installing" && tr("Đang cài đặt")}
            {s.phase === "error" && tr("Cập nhật lỗi")}
          </p>
          <p className="text-xs break-words text-muted-foreground">
            {s.phase === "found" && tr("Đang dùng {version}", { version: s.current })}
            {s.phase === "downloading" && tr("Giữ app mở tới khi tải xong")}
            {s.phase === "installing" && tr("ikeTerm sẽ tự khởi động lại. Phiên Claude được khôi phục.")}
            {s.phase === "error" && tr("Không cập nhật được lên {version}: {error}", { version: s.version, error: s.error })}
          </p>
        </div>
        {!working && (
          <Button variant="ghost" size="icon-xs" aria-label={tr("Đóng")} onClick={later}>
            <X />
          </Button>
        )}
      </div>
      {s.phase === "downloading" && <UpdateProgress state={s} />}
      {s.phase === "found" && (
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={later}>
            {tr("Để sau")}
          </Button>
          <Button size="sm" onClick={() => void install()}>
            {tr("Cập nhật")}
          </Button>
        </div>
      )}
      {s.phase === "error" && (
        <div className="flex justify-end">
          <Button size="sm" onClick={() => void install()}>
            {tr("Thử lại")}
          </Button>
        </div>
      )}
    </Floating>
  );
}
