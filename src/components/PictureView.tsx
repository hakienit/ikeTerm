import { useEffect, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ChevronLeft, ChevronRight, Copy, Download, EyeOff, ImageOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { tr } from "@/lib/i18n";
import type { ViewItem } from "./terminalPictures";

/**
 * The larger view of a picture, shared by the terminal and the conversation: a dialog named "Ảnh" (Esc, the backdrop
 * and the X close it, focus goes back to where it was opened) with the picture as `children`.
 */
export function PictureView({
  onClose,
  onCloseAutoFocus,
  onKeyDown,
  children,
}: {
  onClose: () => void;
  onCloseAutoFocus?: (e: Event) => void;
  onKeyDown?: (e: React.KeyboardEvent) => void;
  children: ReactNode;
}) {
  // Radix hands the focus back to a trigger only; there is none here, so the element that had it is kept.
  const [opener] = useState(() => document.activeElement);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        overlayClassName="bg-black/70"
        className="sm:max-w-3xl"
        aria-describedby={undefined}
        // Esc closes the view only: the conversation panel under it listens for Esc too.
        onEscapeKeyDown={(e) => e.stopPropagation()}
        onCloseAutoFocus={(e) => {
          if (onCloseAutoFocus) return onCloseAutoFocus(e);
          e.preventDefault();
          if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
        }}
        onKeyDown={onKeyDown}
      >
        <DialogTitle className="sr-only">{tr("Ảnh")}</DialogTitle>
        {children}
      </DialogContent>
    </Dialog>
  );
}

type Status = { text: string; error: boolean } | null;

/** The terminal's view: the picture on a canvas, a bar to move between pictures, copy and save. */
export function TerminalPictureView({
  items,
  start,
  canHide,
  onHide,
  onClose,
  onCloseAutoFocus,
}: {
  items: ViewItem[];
  start: number;
  /** The tab holds pasted pictures. */
  canHide: boolean;
  onHide: () => void;
  onClose: () => void;
  onCloseAutoFocus: (e: Event) => void;
}) {
  const [index, setIndex] = useState(Math.min(Math.max(start, 0), items.length - 1));
  const [status, setStatus] = useState<Status>(null);
  // The dialog's content is mounted by Radix's portal after this component's first effect, so a ref object read there
  // found nothing and the effect never ran again. A state set by the ref reruns it when the canvas exists.
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  // The picture is no longer held (evicted, or scrolled out): nothing is drawn, and nothing may be copied or saved.
  const [gone, setGone] = useState(false);
  const item = items[index];
  const many = items.length > 1;
  const go = (by: number) => {
    if (!many) return;
    setStatus(null);
    setIndex((i) => (i + by + items.length) % items.length);
  };

  useEffect(() => {
    if (!canvas || !item) return;
    setGone(!item.draw(canvas));
  }, [item, canvas]);

  // Draws again just before an export, so a picture that went since the view opened is never handed out blank.
  const fresh = () => {
    if (!canvas || !item) return null;
    if (item.draw(canvas)) return canvas;
    setGone(true);
    return null;
  };

  // The clipboard write is started inside the click with the PNG still being made: WebKit refuses a write that awaited first.
  const copy = () => {
    const c = fresh();
    if (!c) return;
    try {
      const png = new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error(tr("Không tạo được ảnh PNG")))), "image/png"));
      navigator.clipboard.write([new ClipboardItem({ "image/png": png })]).then(
        () => setStatus({ text: tr("Đã chép ảnh."), error: false }),
        (e) => setStatus({ text: tr("Không chép được ảnh: {error}", { error: String(e) }), error: true }),
      );
    } catch (e) {
      setStatus({ text: tr("Không chép được ảnh: {error}", { error: String(e) }), error: true });
    }
  };
  // Always a PNG made again from the drawn picture: no EXIF, no location and no tail of the original file leaves.
  const save = async () => {
    const c = fresh();
    if (!c) return;
    try {
      const png = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/png"));
      if (!png) throw new Error(tr("Không tạo được ảnh PNG"));
      const saved = await invoke<boolean>("save_picture", new Uint8Array(await png.arrayBuffer()));
      setStatus(saved ? { text: tr("Đã lưu ảnh."), error: false } : null); // Cancel in the dialog says nothing
    } catch (e) {
      setStatus({ text: tr("Không lưu được ảnh: {error}", { error: String(e) }), error: true });
    }
  };

  return (
    <PictureView
      onClose={onClose}
      onCloseAutoFocus={onCloseAutoFocus}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        go(e.key === "ArrowLeft" ? -1 : 1);
      }}
    >
      <div className="grid min-h-30 place-items-center overflow-hidden rounded-md bg-terminal">
        <canvas ref={setCanvas} role="img" aria-label={tr("Ảnh")} className={gone ? "hidden" : "block max-h-[52vh] max-w-full"} />
        {gone && (
          <p className="flex items-center gap-2 p-6 text-(length:--text-compact) text-muted-foreground">
            <ImageOff className="size-4" />
            {tr("Ảnh đã bỏ để giữ bộ nhớ")}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Button variant="outline" size="icon-sm" aria-label={tr("Ảnh trước")} disabled={!many} onClick={() => go(-1)}>
            <ChevronLeft />
          </Button>
          <span aria-live="polite" className="min-w-10 text-center text-(length:--text-compact) text-muted-foreground tabular-nums">
            {index + 1} / {items.length}
          </span>
          <Button variant="outline" size="icon-sm" aria-label={tr("Ảnh sau")} disabled={!many} onClick={() => go(1)}>
            <ChevronRight />
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canHide && (
            <Button variant="ghost" onClick={onHide}>
              <EyeOff />
              {tr("Ẩn ảnh đã dán")}
            </Button>
          )}
          <Button variant="outline" disabled={gone} onClick={copy}>
            <Copy />
            {tr("Chép ảnh")}
          </Button>
          <Button variant="outline" disabled={gone} onClick={() => void save()}>
            <Download />
            {tr("Lưu ảnh…")}
          </Button>
        </div>
      </div>
      <p
        role="status"
        className={status?.error ? "min-h-5 text-(length:--text-compact) text-destructive" : "min-h-5 text-(length:--text-compact) text-muted-foreground"}
      >
        {status?.text}
      </p>
    </PictureView>
  );
}
