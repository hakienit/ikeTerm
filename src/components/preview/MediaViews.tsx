import { Card } from "@/components/ui/card";
/** Views of what is not text: images, HTML in a sandbox, PDF pages, and a binary file's facts. */
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { tr } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { sizeText } from "@/lib/preview";
import { isMac, baseName } from "@/components/preview/common";
import type { PreviewTab, FileInfo } from "@/components/preview/common";

/** An image on a checkerboard, fitted to the pane or at its own size. */
export function ImageView({ src, name }: { src: string | null; name: string }) {
  const [zoom, setZoom] = useState<number | null>(null); // null: fit the pane
  const [size, setSize] = useState<[number, number] | null>(null);
  if (!src) return null;
  return (
    <div className="relative grid min-h-full place-items-center bg-[repeating-conic-gradient(#ffffff0a_0_25%,transparent_0_50%)] bg-[length:20px_20px] p-4">
      <img
        src={src}
        alt={name}
        onLoad={(e) => setSize([e.currentTarget.naturalWidth, e.currentTarget.naturalHeight])}
        style={zoom === null ? { maxWidth: "100%", maxHeight: "100%" } : { width: (size?.[0] ?? 0) * zoom, maxWidth: "none" }}
        className="rounded shadow-lg"
      />
      <Card className="sticky right-3 bottom-3 ml-auto flex items-center gap-1 self-end justify-self-end rounded-lg p-0.5 text-xs">
        {size && (
          <span className="px-2 text-muted-foreground tabular-nums">
            {size[0]} × {size[1]}
          </span>
        )}
        <Button variant="ghost" size="xs" aria-label={tr("Thu nhỏ")} onClick={() => setZoom((z) => Math.max(0.1, (z ?? 1) / 1.25))}>
          −
        </Button>
        <Button variant="ghost" size="xs" onClick={() => setZoom(null)}>
          {tr("Vừa khung")}
        </Button>
        <Button variant="ghost" size="xs" onClick={() => setZoom(1)}>
          100%
        </Button>
        <Button variant="ghost" size="xs" aria-label={tr("Phóng to")} onClick={() => setZoom((z) => Math.min(16, (z ?? 1) * 1.25))}>
          +
        </Button>
      </Card>
    </div>
  );
}

/** HTML in a frame with no script, no forms and no network of its own beyond the app's rules. */
export function HtmlView({ text }: { text: string }) {
  return (
    <>
      <iframe title="HTML" sandbox="" srcDoc={text} className="h-[calc(100%-28px)] w-full border-0 bg-white" />
      <p className="px-3 py-1 text-(length:--text-caption) text-muted-foreground">
        {tr("Chạy trong khung cách ly: không script. Cần chạy đầy đủ thì mở trong trình duyệt ikeTerm.")}
      </p>
    </>
  );
}

/** A file ikePreview cannot show: what it is, and the ways to open it. */
export function BinaryView({ tab, info }: { tab: PreviewTab; info: FileInfo }) {
  const open = (w: string) => void invoke("open_with", { text: tab.path, base: null, with: w }).catch((e) => toast.error(String(e)));
  return (
    <div className="grid h-full place-items-center p-6 text-center">
      <div className="max-w-sm">
        <p className="font-medium">{tr("Không xem trước được loại file này")}</p>
        <p className="mt-1 font-mono text-xs text-muted-foreground">
          {baseName(tab.path)} · {sizeText(info.size)}
          {info.modified && ` · ${new Date(info.modified).toLocaleString()}`}
        </p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <Button variant="outline" size="sm" onClick={() => open("default")}>
            {tr("Mở bằng ứng dụng mặc định")}
          </Button>
          <Button variant="outline" size="sm" onClick={() => open("reveal")}>
            {isMac ? tr("Hiện trong Finder") : tr("Hiện trong thư mục")}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** A PDF drawn by pdf.js (the same on every platform; WebKitGTK shows no PDF in a frame): page thumbnails, then pages. */
export function PdfView({ bytes }: { bytes: ArrayBuffer }) {
  type Doc = { numPages: number; getPage(n: number): Promise<unknown>; destroy(): Promise<void> };
  const [doc, setDoc] = useState<Doc | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [at, setAt] = useState(1);
  const pages = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let gone = false,
      loaded: Doc | null = null;
    void (async () => {
      const pdfjs = await import("pdfjs-dist");
      pdfjs.GlobalWorkerOptions.workerSrc = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
      // a copy: pdf.js hands the buffer to its worker, and the tab may read the file again
      loaded = (await pdfjs.getDocument({ data: new Uint8Array(bytes.slice(0)), isEvalSupported: false }).promise) as unknown as Doc;
      if (gone) return void loaded.destroy();
      setDoc(loaded);
    })().catch((e) => !gone && setError(String(e)));
    return () => {
      gone = true;
      void loaded?.destroy();
    };
  }, [bytes]);
  if (error)
    return (
      <p role="alert" className="p-4 text-sm text-destructive">
        {error}
      </p>
    );
  if (!doc) return null;
  const count = Math.min(doc.numPages, 300); // ponytail: a longer PDF shows its first 300 pages; open it elsewhere for the rest
  const go = (n: number) => pages.current?.querySelector(`[data-page="${n}"]`)?.scrollIntoView({ behavior: "smooth" });
  return (
    <div className="flex h-full">
      <div aria-label={tr("Trang")} className="w-28 shrink-0 space-y-3 overflow-auto border-r bg-sidebar p-3">
        {Array.from({ length: count }, (_, i) => (
          <Button
            variant="row"
            size="row"
            key={i}
            type="button"
            aria-label={tr("Trang {n}", { n: i + 1 })}
            aria-current={at === i + 1}
            className="p-0 justify-center block w-full text-center"
            onClick={() => go(i + 1)}
          >
            <PdfCanvas
              doc={doc}
              n={i + 1}
              width={84}
              className={cn("w-full rounded-sm bg-white", at === i + 1 ? "ring-2 ring-primary ring-offset-2 ring-offset-sidebar" : "opacity-70")}
            />
            <span className="text-(length:--text-caption) text-muted-foreground">{i + 1}</span>
          </Button>
        ))}
      </div>
      <div
        ref={pages}
        className="min-w-0 flex-1 space-y-4 overflow-auto bg-muted/40 p-4"
        onScroll={(e) => {
          const top = e.currentTarget.getBoundingClientRect().top + 40;
          const seen = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-page]")].filter((p) => p.getBoundingClientRect().top < top).pop();
          if (seen) setAt(Number(seen.dataset.page));
        }}
      >
        {Array.from({ length: count }, (_, i) => (
          <div key={i} data-page={i + 1}>
            <PdfCanvas doc={doc} n={i + 1} width={760} className="mx-auto w-full max-w-[760px] bg-white shadow-lg" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** One page of a PDF, drawn when it comes into view, at `width` css pixels (sharp on a Retina screen). */
function PdfCanvas({ doc, n, width, className }: { doc: { getPage(n: number): Promise<unknown> }; n: number; width: number; className: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    let done = false;
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting || done) return;
        done = true;
        io.disconnect();
        void doc.getPage(n).then((p) => {
          const page = p as {
            getViewport(o: { scale: number }): { width: number; height: number };
            render(o: { canvasContext: CanvasRenderingContext2D; viewport: unknown }): { promise: Promise<void> };
          };
          const base = page.getViewport({ scale: 1 }),
            vp = page.getViewport({ scale: (width / base.width) * devicePixelRatio });
          c.width = vp.width;
          c.height = vp.height;
          return page.render({ canvasContext: c.getContext("2d")!, viewport: vp }).promise;
        });
      },
      { rootMargin: "400px" },
    );
    io.observe(c);
    return () => io.disconnect();
  }, [doc, n, width]);
  // a page is about A4 until it is drawn, so the list does not jump
  return <canvas ref={ref} className={className} style={{ aspectRatio: "1 / 1.414" }} />;
}
