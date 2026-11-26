import { Badge } from "@/components/ui/badge";
/** One file in the preview panel: read it, pick the view for its kind, follow it as it changes. */
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ChevronDown, Folder } from "lucide-react";
import { Button } from "@/components/ui/button";
import { OpenWithMenu, type OpenTarget } from "@/components/OpenWithMenu";
import { cn } from "@/lib/utils";
import { tr } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { MIME, diffKind, extOf, kindOf, logLevel, sizeText, type PreviewKind } from "@/lib/preview";
import { isMac, KIND_NAME, MODES, baseName } from "@/components/preview/common";
import type { PreviewTab, FileInfo } from "@/components/preview/common";
import { DIFF_CLASS, LOG_CLASS, CodeView, MarkdownView, JsonView, CsvView, LinesView, SideBySideView } from "@/components/preview/TextViews";
import { ImageView, HtmlView, BinaryView, PdfView } from "@/components/preview/MediaViews";

/** One file: its bar (path, live, view, open with), its body by kind, its footer. Reads it again when it changes. */
export function FileView({ tab }: { tab: PreviewTab }) {
  const kind0 = kindOf(tab.path);
  const [info, setInfo] = useState<FileInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [blob, setBlob] = useState<string | null>(null);
  const [bytes, setBytes] = useState<ArrayBuffer | null>(null);
  const [mode, setMode] = useState(0);
  const [openAt, setOpenAt] = useState<OpenTarget | null>(null);
  const binary = kind0 === "img" || kind0 === "pdf";
  // a text file that turns out not to be text is shown as a binary
  const kind: PreviewKind = !binary && info && info.text === null ? "bin" : kind0;

  useEffect(() => {
    let stop = false,
      seen: number | null | undefined;
    const read = () =>
      invoke<FileInfo>("preview_read", { path: tab.path }).then(
        (f) => {
          if (stop) return;
          seen = f.modified;
          setInfo(f);
          setError(null);
          if (binary)
            invoke<ArrayBuffer>("preview_bytes", { path: tab.path }).then(
              (b) => {
                if (stop) return;
                setBytes(b);
                setBlob(URL.createObjectURL(new Blob([b], { type: MIME[extOf(tab.path)] ?? "application/octet-stream" })));
              },
              (e) => !stop && setError(String(e)),
            );
        },
        (e) => !stop && setError(String(e)),
      );
    void read();
    // the file on screen is followed: a change on disk reads it again
    const poll = setInterval(() => {
      if (document.hidden) return;
      void invoke<number | null>("preview_stat", { path: tab.path }).then((m) => m !== seen && seen !== undefined && read());
    }, 1000);
    return () => {
      stop = true;
      clearInterval(poll);
    };
  }, [tab.path]);
  useEffect(() => () => void (blob && URL.revokeObjectURL(blob)), [blob]);

  const modes = MODES[kind] ?? [];
  const parts = tab.path.split(/[/\\]/);
  const lines = info?.text ? info.text.split("\n").length : 0;
  const openMenu = (e: React.MouseEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    setOpenAt({ text: tab.path, base: null, x: r.left, y: r.bottom });
  };

  return (
    <>
      <div className="flex shrink-0 items-center gap-2 border-b px-2.5 py-1.5">
        <div className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground" title={tab.path}>
          {parts.slice(-4, -1).join(" / ")}
          {parts.length > 1 && " / "}
          <span className="text-foreground">{parts.at(-1)}</span>
        </div>
        <Badge
          variant="outline"
          className="flex shrink-0 items-center gap-1 border border-state-busy/30 px-2 text-(length:--text-caption) text-state-busy"
          title={tr("Tự đọc lại khi file đổi trên đĩa")}
        >
          <span className="size-1.5 rounded-full bg-state-busy" />
          {tr("đang theo dõi")}
        </Badge>
        {modes.length > 0 && (
          <div role="group" aria-label={tr("Cách xem")} className="flex shrink-0 rounded-md border bg-background p-px">
            {modes.map((m, i) => (
              <Button
                variant="segment"
                size="xs"
                key={m}
                type="button"
                aria-pressed={mode === i}
                className={cn("rounded px-2 text-xs", mode === i ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground")}
                onClick={() => setMode(i)}
              >
                {tr(m)}
              </Button>
            ))}
          </div>
        )}
        <Button variant="outline" size="xs" onClick={openMenu}>
          {tr("Mở bằng…")}
          <ChevronDown data-icon="inline-end" />
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={isMac ? tr("Hiện trong Finder") : tr("Hiện trong thư mục")}
          title={isMac ? tr("Hiện trong Finder") : tr("Hiện trong thư mục")}
          onClick={() => void invoke("open_with", { text: tab.path, base: null, with: "reveal" }).catch((e) => toast.error(String(e)))}
        >
          <Folder />
        </Button>
      </div>
      <div className="@container relative min-h-0 flex-1 overflow-auto" data-testid="preview-body">
        {error ? (
          <p role="alert" className="p-4 text-sm text-destructive">
            {error}
          </p>
        ) : !info ? null : (
          <Body kind={kind} mode={mode} tab={tab} info={info} blob={blob} bytes={bytes} />
        )}
      </div>
      <div className="flex shrink-0 gap-3 border-t bg-sidebar px-2.5 py-1 text-(length:--text-caption) text-muted-foreground">
        <span>{tr(KIND_NAME[kind])}</span>
        {info && <span>{sizeText(info.size)}</span>}
        {lines > 0 && <span>{tr("{count} dòng", { count: lines })}</span>}
        {tab.line && <span>{tr("dòng {line}", { line: tab.line })}</span>}
        {info?.truncated && <span className="text-state-waiting">{tr("chỉ hiện 2 MB đầu")}</span>}
      </div>
      <OpenWithMenu target={openAt} onClose={() => setOpenAt(null)} />
    </>
  );
}

function Body({
  kind,
  mode,
  tab,
  info,
  blob,
  bytes,
}: {
  kind: PreviewKind;
  mode: number;
  tab: PreviewTab;
  info: FileInfo;
  blob: string | null;
  bytes: ArrayBuffer | null;
}) {
  const text = info.text ?? "";
  if (kind === "img") return <ImageView src={blob} name={baseName(tab.path)} />;
  if (kind === "pdf") return bytes ? <PdfView bytes={bytes} /> : null;
  if (kind === "bin") return <BinaryView tab={tab} info={info} />;
  if (kind === "md" && mode === 0) return <MarkdownView text={text} path={tab.path} />;
  if (kind === "json" && mode === 0) return <JsonView text={text} path={tab.path} />;
  if (kind === "csv" && mode === 0) return <CsvView text={text} sep={extOf(tab.path) === "tsv" ? "\t" : ","} />;
  if (kind === "html" && mode === 0) return <HtmlView text={text} />;
  if (kind === "diff" && mode === 1) return <SideBySideView text={text} />;
  if (kind === "diff") return <LinesView text={text} classOf={(l) => DIFF_CLASS[diffKind(l)]} />;
  if (kind === "log") return <LinesView text={text} tail={mode === 0} classOf={(l) => LOG_CLASS[logLevel(l)]} />;
  return <CodeView text={text} path={tab.path} line={tab.line} />;
}
