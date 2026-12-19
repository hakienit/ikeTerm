import { useEffect, useRef, useState, type RefObject } from "react";
import { EyeOff, ImageOff, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { tr } from "@/lib/i18n";
import { thumbCells, type PastedPicture } from "@/lib/termImages";

const GAP = 4;
/** A "+n" tile and a dropped picture's tile are both this wide (11 x 4 px units: 44 x 36). */
const TILE_W = 44;

/** How many of the newest tiles fit in `budget` pixels; at least one. */
function fit(widths: number[], budget: number): number {
  let used = 0;
  let shown = 0;
  for (let i = widths.length - 1; i >= 0; i--) {
    const need = widths[i] + GAP;
    if (used + need > budget && shown > 0) break;
    used += need;
    shown++;
  }
  return shown;
}

function Thumb({ picture, width, height }: { picture: PastedPicture<ImageBitmap>; width: number; height: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    // Drawn at the screen's pixel density, so a thumbnail is not blurred on a high-density display.
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(width * dpr);
    c.height = Math.round(height * dpr);
    try {
      c.getContext("2d")?.drawImage(picture.handle, 0, 0, c.width, c.height);
    } catch {
      // the bitmap was closed by the budget: the strip draws the placeholder on its next render
    }
  }, [picture, width, height]);
  return <canvas ref={canvas} aria-hidden="true" className="block" style={{ width, height }} />;
}

/**
 * The strip over the top-right corner of a pane: the tab's pasted pictures (newest on the right) and text tiles. Page
 * elements only; nothing is written into the terminal, so the grid does not shrink and no resize reaches the program.
 */
export function PictureOverlay({
  pictures,
  cell,
  grid,
  notices,
  hideRef,
  onOpen,
  onCloseNotice,
  onHide,
}: {
  /** The tab's pasted pictures, oldest first; `evicted` ones are placeholders. */
  pictures: PastedPicture<ImageBitmap>[];
  cell: { width: number; height: number };
  grid: { cols: number; rows: number };
  /** Translated lines, newest last. */
  notices: string[];
  /** The "Ẩn ảnh đã dán" button: the terminal's key brings the focus here when no picture is held. */
  hideRef: RefObject<HTMLButtonElement | null>;
  /** `index` is the picture's place in `pictures`; `opener` gets the focus back when the view closes. */
  onOpen: (index: number, opener: HTMLElement) => void;
  onCloseNotice: (index: number) => void;
  onHide: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [paneWidth, setPaneWidth] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setPaneWidth(el.clientWidth));
    ro.observe(el);
    setPaneWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const empty = pictures.length === 0 && notices.length === 0;
  const sizes = pictures.map((p) => thumbCells(p.width, p.height, cell, grid));
  const widths = pictures.map((p, i) => (p.evicted ? TILE_W : sizes[i].width + 2));
  // As many tiles as fit in half the pane; a "+n" tile at the left end gathers the older ones.
  const half = Math.max(80, paneWidth / 2 - 24);
  let shown = fit(widths, half);
  if (shown < pictures.length) shown = fit(widths, half - TILE_W - GAP);
  const first = pictures.length - shown;

  return (
    <div ref={box} className="pointer-events-none absolute inset-0">
      {!empty && (
        <div className="pointer-events-auto absolute top-2 right-2 flex max-w-[calc(100%-1rem)] flex-col items-end gap-1 rounded-md bg-popover/90 p-1 ring-1 ring-foreground/10">
          {notices.length > 0 && (
            <div className="flex flex-col items-end gap-1">
              {notices.map((text, i) => (
                <div
                  key={`${i}:${text}`}
                  className="flex max-w-80 items-center gap-1.5 rounded-sm border border-border bg-terminal py-0.5 pr-0.5 pl-2 text-(length:--text-caption) text-foreground"
                >
                  <span className="flex-1">{text}</span>
                  <Button variant="ghost" size="icon-xs" aria-label={tr("Đóng thông báo")} onClick={() => onCloseNotice(i)}>
                    <X />
                  </Button>
                </div>
              ))}
            </div>
          )}
          {pictures.length > 0 && (
            <div className="flex items-end gap-1">
              {first > 0 && (
                <Button
                  variant="outline"
                  className="h-9 w-11 rounded-sm bg-terminal p-0 text-(length:--text-compact) text-muted-foreground"
                  aria-label={tr("Mở ảnh đã dán {n}", { n: first })}
                  onClick={(e) => onOpen(first - 1, e.currentTarget)}
                >
                  +{first}
                </Button>
              )}
              {pictures.slice(first).map((p, j) => {
                const index = first + j;
                if (p.evicted)
                  return (
                    <div
                      key={p.at}
                      role="img"
                      aria-label={tr("Ảnh đã bỏ để giữ bộ nhớ")}
                      className="grid h-9 w-11 place-items-center rounded-sm border border-dashed border-muted-foreground/60 text-muted-foreground"
                    >
                      <ImageOff className="size-4" />
                    </div>
                  );
                return (
                  <Button
                    key={p.at}
                    variant="outline"
                    className="h-auto overflow-hidden rounded-sm bg-terminal p-0"
                    aria-label={tr("Mở ảnh đã dán {n}", { n: index + 1 })}
                    onClick={(e) => onOpen(index, e.currentTarget)}
                  >
                    <Thumb picture={p} width={sizes[index].width} height={sizes[index].height} />
                  </Button>
                );
              })}
            </div>
          )}
          <Button ref={hideRef} variant="ghost" size="xs" onClick={onHide}>
            <EyeOff />
            {tr("Ẩn ảnh đã dán")}
          </Button>
        </div>
      )}
    </div>
  );
}
