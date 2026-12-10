import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { X } from "lucide-react";
import { useOverlayOpen } from "@/components/BrowserPanel";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { tr } from "@/lib/i18n";
import { usePanelWidth } from "@/lib/panelWidth";
import { DEVICES, fitZoom, type Platform } from "@/lib/phoneSim";

/**
 * The black bezel around the screen (CSS pixels). The screen is square: a native webview is drawn above the app's HTML and cannot be
 * rounded by CSS, so the bezel's corners are small enough that a square screen sits inside them.
 */
const BEZEL = 12;
/** What the frame leaves in the body besides the screen: the bezel on both sides and the caption. */
const ROOM = 2 * BEZEL + 56;

type PhoneWebState = { enabled: boolean; running: boolean; port?: number | null };

/**
 * The phone page of this machine's host in a phone frame, beside the terminals like the Browser panel (IKE-291). The page is a native
 * webview laid over the screen box, as there, because the page refuses to sit in a frame. Closing the panel removes what the simulators
 * held, a pairing.
 */
export function PhoneSimPanel({ onClose }: { onClose: () => void }) {
  const { width, handle } = usePanelWidth("iketerm.phoneSimWidth", "right", 460, 340, 900);
  const [platform, setPlatform] = useState<Platform>("ios");
  const [port, setPort] = useState<number | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const body = useRef<HTMLDivElement>(null);
  const screen = useRef<HTMLDivElement>(null);
  const covered = useOverlayOpen();
  const device = DEVICES[platform];

  // the page may be turned on or off while the panel is open
  useEffect(() => {
    let live = true;
    const read = () =>
      invoke<PhoneWebState>("phone_web_status").then(
        (s) => live && setPort(s.running && s.port ? s.port : null),
        () => live && setPort(null),
      );
    void read();
    const t = setInterval(read, 3000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);

  // the zoom that fits the device in the body
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const fit = () => setZoom(fitZoom(device, el.clientWidth - ROOM, el.clientHeight - ROOM));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [device, port]);

  const shown = !!port && !covered;
  useEffect(() => {
    const el = screen.current;
    if (!shown || !el || !port) return;
    const show = () => {
      const r = el.getBoundingClientRect();
      invoke("phone_sim_show", { platform, port, x: r.left, y: r.top, width: r.width, height: r.height, zoom }).then(
        () => setError(null),
        (e) => setError(String(e)),
      );
    };
    show();
    const ro = new ResizeObserver(show);
    ro.observe(el);
    window.addEventListener("resize", show);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", show);
      void invoke("phone_sim_hide");
    };
  }, [platform, port, zoom, shown]);

  // what the simulators held, a pairing, goes when the panel does
  useEffect(() => () => void invoke("phone_sim_close"), []);

  return (
    <aside
      style={{ width, maxWidth: "max(280px, 100vw - 640px)" }}
      aria-label={tr("Mô phỏng điện thoại")}
      className="relative flex min-h-0 shrink-0 flex-col border-l bg-sidebar text-sidebar-foreground"
      data-testid="phone-sim-panel"
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={tr("Đổi độ rộng panel mô phỏng")}
        {...handle}
        className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none after:pointer-events-none after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:bg-transparent hover:after:bg-primary/40"
      />
      <div data-tauri-drag-region className="flex h-[48px] shrink-0 items-center gap-2 border-b px-3">
        <span className="min-w-0 flex-1 truncate text-sm font-semibold">{tr("Mô phỏng điện thoại")}</span>
        <Segmented
          label={tr("Thiết bị")}
          value={platform}
          onChange={setPlatform}
          options={[
            ["ios", tr("iPhone")],
            ["android", tr("Android")],
          ]}
        />
        <Button variant="ghost" size="icon-xs" aria-label={tr("Đóng mô phỏng điện thoại")} onClick={onClose}>
          <X />
        </Button>
      </div>
      {error && (
        <div role="alert" className="flex shrink-0 items-center gap-2 border-b py-1 pr-2 pl-3 text-xs text-destructive">
          <span className="min-w-0 flex-1">{error}</span>
          <Button variant="ghost" size="icon-xs" aria-label={tr("Ẩn lỗi")} onClick={() => setError(null)}>
            <X />
          </Button>
        </div>
      )}
      <div ref={body} className="grid min-h-0 flex-1 place-items-center overflow-hidden p-3">
        {port === undefined ? (
          <p className="text-xs text-muted-foreground">{tr("Đang đọc trạng thái trang điện thoại…")}</p>
        ) : port === null ? (
          <p className="max-w-64 text-center text-xs text-muted-foreground" data-testid="phone-sim-off">
            {tr("Trang điện thoại chưa chạy. Bật nó ở Cài đặt › Tích hợp › Phone, rồi mở lại mô phỏng.")}
          </p>
        ) : (
          <div className="grid justify-items-center gap-2">
            <div className="rounded-[1.25rem] bg-black" style={{ padding: BEZEL }}>
              <div
                ref={screen}
                className="overflow-hidden bg-background"
                style={{ width: device.width * zoom, height: device.height * zoom }}
                data-testid={`phone-sim-screen-${platform}`}
              />
            </div>
            <span className="text-xs text-muted-foreground">{device.name}</span>
          </div>
        )}
      </div>
      <p className="shrink-0 border-t px-3 py-2 text-xs text-muted-foreground">
        {tr(
          "Nhập mã ghép cặp app đang hiện (Cài đặt › Tích hợp › Phone). Đóng mô phỏng là thiết bị này mất; thu hồi nó ở đó nếu cần. Duyệt ở đây tính như duyệt từ điện thoại. Mô phỏng chỉ thử logic và giao diện, không thay cho máy thật hay mạng thật.",
        )}
      </p>
    </aside>
  );
}
