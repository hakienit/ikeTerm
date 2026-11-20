import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { marked } from "marked";
import DOMPurify from "dompurify";
import hljs from "highlight.js/lib/common";
import { ChevronDown, Folder, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { OpenWithMenu, type OpenTarget } from "@/components/OpenWithMenu";
import { browse } from "@/components/BrowserPanel";
import { usePanelWidth } from "@/lib/panelWidth";
import { cn } from "@/lib/utils";
import { tr } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { MIME, diffKind, extOf, kindOf, langOf, logLevel, parseCsv, sideBySide, sizeText, type DiffSide, type PreviewKind } from "@/lib/preview";

const TABS_KEY = "iketerm.previewTabs";
type PreviewTab = { id: string; path: string; line: number | null };
type Saved = { tabs: PreviewTab[]; active: string | null };
type FileInfo = { size: number; modified: number | null; text: string | null; truncated: boolean };

const isMac = navigator.platform.startsWith("Mac");
const load = (): Saved => {
  try {
    const s = JSON.parse(localStorage.getItem(TABS_KEY) ?? "") as Saved;
    if (Array.isArray(s.tabs)) return s;
  } catch {
    /* nothing saved yet */
  }
  return { tabs: [], active: null };
};

/** Files sent from a terminal, waiting for the panel: it may be closed when one is clicked. */
const pending: { path: string; line: number | null }[] = [];
/** Shows the file at the absolute `path` (at `line`) in ikePreview; the app opens the panel if it is closed. */
export function preview(path: string, line: number | null = null) {
  pending.push({ path, line });
  window.dispatchEvent(new Event("iketerm:preview"));
}

const KIND_NAME: Record<PreviewKind, string> = {
  md: "Markdown",
  code: "Code",
  json: "JSON",
  csv: "CSV",
  img: "Ảnh",
  pdf: "PDF",
  diff: "Diff",
  log: "Log",
  html: "HTML",
  bin: "Nhị phân",
};
/** The views a kind offers; the first is the default. */
const MODES: Partial<Record<PreviewKind, string[]>> = {
  md: ["Xem", "Mã nguồn"],
  json: ["Cây", "Mã nguồn"],
  csv: ["Bảng", "Mã nguồn"],
  html: ["Xem", "Mã nguồn"],
  log: ["Theo đuôi", "Từ đầu"],
  diff: ["Gộp", "Hai cột"],
};
const baseName = (p: string) => p.split(/[/\\]/).pop() ?? p;

/** Files named in terminals, shown beside them: Markdown, code, JSON, CSV, images, PDF, diffs, logs, HTML. */
export function PreviewPanel({ onClose }: { onClose: () => void }) {
  const { width, handle } = usePanelWidth("iketerm.previewWidth", "right", 560, 320, 1400);
  const [saved, setSaved] = useState(load);
  const active = saved.tabs.find((t) => t.id === saved.active) ?? saved.tabs[0] ?? null;
  const update = (fn: (s: Saved) => Saved) =>
    setSaved((s) => {
      const next = fn(s);
      if (next !== s) localStorage.setItem(TABS_KEY, JSON.stringify(next));
      return next;
    });

  // a file sent while the panel was closed, or now: its tab (a file already open moves to its new line)
  useEffect(() => {
    const take = () => {
      for (let f = pending.shift(); f; f = pending.shift()) {
        const { path, line } = f;
        update((s) => {
          const had = s.tabs.find((t) => t.path === path);
          if (had) return { tabs: s.tabs.map((t) => (t === had ? { ...t, line } : t)), active: had.id };
          const t = { id: Math.random().toString(36).slice(2, 10), path, line };
          return { tabs: [...s.tabs, t], active: t.id };
        });
      }
    };
    take();
    window.addEventListener("iketerm:preview", take);
    return () => window.removeEventListener("iketerm:preview", take);
  }, []);

  const close = (id: string) =>
    update((s) => {
      const i = s.tabs.findIndex((t) => t.id === id);
      const rest = s.tabs.filter((t) => t.id !== id);
      return { tabs: rest, active: s.active === id ? (rest[Math.min(i, rest.length - 1)]?.id ?? null) : s.active };
    });

  return (
    <aside
      style={{ width, maxWidth: "max(280px, 100vw - 640px)" }}
      aria-label="ikePreview"
      className="relative flex min-h-0 shrink-0 flex-col border-l bg-background text-foreground"
      onKeyDown={(e) => {
        if (e.key === "Escape" && active && !(e.target instanceof HTMLInputElement)) close(active.id);
      }}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={tr("Đổi độ rộng ikePreview")}
        {...handle}
        className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none transition-colors hover:bg-primary/40 active:bg-primary/60"
      />
      <div data-tauri-drag-region className="flex h-12 shrink-0 items-center gap-1 border-b bg-sidebar px-2">
        <div role="tablist" aria-label={tr("File đang xem")} className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {saved.tabs.map((t) => (
            <div
              key={t.id}
              className={cn(
                "flex h-7 max-w-48 min-w-0 shrink-0 items-center rounded-md font-mono text-xs",
                t.id === active?.id ? "bg-primary/20 text-primary" : "text-muted-foreground hover:bg-muted",
              )}
            >
              <button
                type="button"
                role="tab"
                aria-selected={t.id === active?.id}
                title={t.path}
                className="min-w-0 truncate pl-2"
                onClick={() => update((s) => ({ ...s, active: t.id }))}
              >
                {baseName(t.path)}
              </button>
              <button
                type="button"
                aria-label={tr("Đóng tab {name}", { name: baseName(t.path) })}
                className="mx-0.5 grid size-4 shrink-0 place-items-center rounded opacity-60 hover:bg-muted hover:opacity-100"
                onClick={() => close(t.id)}
              >
                <X className="size-3" />
              </button>
            </div>
          ))}
          {saved.tabs.length === 0 && <span className="px-1 text-sm font-medium">ikePreview</span>}
        </div>
        <Button variant="ghost" size="icon-xs" aria-label={tr("Đóng ikePreview")} onClick={onClose}>
          <X />
        </Button>
      </div>
      {active ? (
        <FileView key={active.id + ":" + active.line} tab={active} />
      ) : (
        <div className="grid flex-1 place-items-center p-6 text-center text-sm text-muted-foreground">
          {tr('Bấm một đường dẫn file trong terminal rồi chọn "Xem trong ikePreview".')}
        </div>
      )}
    </aside>
  );
}

/** One file: its bar (path, live, view, open with), its body by kind, its footer. Reads it again when it changes. */
function FileView({ tab }: { tab: PreviewTab }) {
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
        <span
          className="flex shrink-0 items-center gap-1 rounded-full border border-state-busy/30 px-2 text-[11px] text-state-busy"
          title={tr("Tự đọc lại khi file đổi trên đĩa")}
        >
          <span className="size-1.5 rounded-full bg-state-busy" />
          {tr("đang theo dõi")}
        </span>
        {modes.length > 0 && (
          <div role="group" aria-label={tr("Cách xem")} className="flex shrink-0 rounded-md border bg-background p-px">
            {modes.map((m, i) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === i}
                className={cn("rounded px-2 text-xs", mode === i ? "bg-primary/20 text-primary" : "text-muted-foreground hover:text-foreground")}
                onClick={() => setMode(i)}
              >
                {tr(m)}
              </button>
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
      <div className="flex shrink-0 gap-3 border-t bg-sidebar px-2.5 py-1 text-[11px] text-muted-foreground">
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

const DIFF_CLASS = {
  file: "pt-2 font-medium text-foreground",
  hunk: "bg-cyan-400/10 text-cyan-300",
  add: "bg-emerald-400/10 text-emerald-200",
  del: "bg-red-400/10 text-red-200",
  "": "text-muted-foreground",
};
const LOG_CLASS = { e: "bg-red-400/10 text-red-300", w: "text-amber-300", i: "", "": "" };

/** Highlighted code with line numbers; the line from the path is marked and scrolled to. */
function CodeView({ text, path, line }: { text: string; path: string; line: number | null }) {
  const html = useMemo(() => {
    const lang = langOf(path);
    // a big file is shown plain: highlighting megabytes stalls the app
    if (text.length > 400_000) return null;
    try {
      return hljs.getLanguage(lang) ? hljs.highlight(text, { language: lang, ignoreIllegals: true }).value : hljs.highlightAuto(text.slice(0, 100_000)).value;
    } catch {
      return null;
    }
  }, [text, path]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (line) box.current?.querySelector(`[data-line="${line}"]`)?.scrollIntoView({ block: "center" });
  }, [line, html]);
  const count = text.split("\n").length;
  return (
    <div ref={box} className="relative flex min-w-max py-2 font-mono text-xs leading-5">
      {line && (
        <div aria-hidden className="pointer-events-none absolute inset-x-0 h-5 border-l-2 border-primary bg-primary/15" style={{ top: 8 + (line - 1) * 20 }} />
      )}
      <div aria-hidden className="shrink-0 pr-3 pl-3 text-right text-muted-foreground/50 select-none">
        {Array.from({ length: count }, (_, i) => (
          <div key={i} data-line={i + 1} className={cn(i + 1 === line && "text-primary")}>
            {i + 1}
          </div>
        ))}
      </div>
      {html === null ? <pre className="m-0 pr-4">{text}</pre> : <pre className="hljs-ike m-0 pr-4" dangerouslySetInnerHTML={{ __html: html }} />}
    </div>
  );
}

/** Markdown rendered (cleaned of scripts and handlers), its code highlighted, a table of contents beside it. */
function MarkdownView({ text, path }: { text: string; path: string }) {
  const html = useMemo(() => DOMPurify.sanitize(marked.parse(text, { async: false, gfm: true }) as string), [text]);
  const box = useRef<HTMLElement>(null);
  const [toc, setToc] = useState<{ id: string; text: string; level: number }[]>([]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.querySelectorAll<HTMLElement>("pre code").forEach((c) => hljs.highlightElement(c));
    const urls: string[] = [];
    let stop = false;
    for (const img of el.querySelectorAll("img")) {
      // the path as written is kept aside: an effect that runs again (React's dev check) reads it from there
      const src = img.dataset.src ?? img.getAttribute("src") ?? "";
      if (!src || /^(https?|data|blob):/.test(src)) continue;
      img.dataset.src = src;
      img.removeAttribute("src"); // not a URL the app's page can load
      void invoke<string>("resolve_path", { text: decodeURIComponent(src.split(/[?#]/)[0]), base: path.replace(/[/\\][^/\\]*$/, "") })
        .then((p) => invoke<ArrayBuffer>("preview_bytes", { path: p }).then((b) => [p, b] as const))
        .then(([p, b]) => {
          if (stop) return;
          const u = URL.createObjectURL(new Blob([b], { type: MIME[extOf(p)] ?? "image/png" }));
          urls.push(u);
          img.src = u;
        })
        .catch(() => (img.alt = img.alt || src));
    }
    const heads = [...el.querySelectorAll<HTMLElement>("h1, h2, h3")].map((h, i) => {
      h.id = `h${i}`;
      return { id: h.id, text: h.textContent ?? "", level: Number(h.tagName[1]) };
    });
    setToc(heads.length > 2 ? heads : []);
    return () => {
      stop = true;
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [html, path]);
  // a link never navigates the app's own page: the web goes to ikeTerm's browser, a file to a new preview tab
  const click = (e: React.MouseEvent) => {
    const a = (e.target as HTMLElement).closest("a");
    const href = a?.getAttribute("href");
    if (!href) return;
    e.preventDefault();
    if (href.startsWith("#")) return void box.current?.querySelector(`[id="${CSS.escape(href.slice(1))}"]`)?.scrollIntoView();
    if (/^https?:/.test(href)) return browse(href);
    const dir = path.replace(/[/\\][^/\\]*$/, "");
    void invoke<string>("resolve_path", { text: decodeURIComponent(href.split("#")[0]), base: dir }).then(
      (p) => preview(p),
      () => toast.error(tr("Không thấy {path}.", { path: href })),
    );
  };
  return (
    <div className="flex">
      <article ref={box} onClick={click} className="ike-md min-w-0 flex-1 px-6 py-5" dangerouslySetInnerHTML={{ __html: html }} />
      {toc.length > 0 && (
        <nav
          aria-label={tr("Mục lục")}
          className="sticky top-0 hidden max-h-full w-44 shrink-0 self-start overflow-auto border-l py-5 pl-3 text-xs text-muted-foreground @2xl:block"
        >
          <div className="mb-1 font-medium text-foreground">{tr("Mục lục")}</div>
          {toc.map((h) => (
            <button
              key={h.id}
              type="button"
              className="block w-full truncate py-0.5 text-left hover:text-foreground"
              style={{ paddingLeft: (h.level - 1) * 8 }}
              onClick={() => box.current?.querySelector(`#${h.id}`)?.scrollIntoView({ behavior: "smooth" })}
            >
              {h.text}
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}

/** JSON as a tree that folds; invalid JSON shows its source with the parse error. */
function JsonView({ text, path }: { text: string; path: string }) {
  const parsed = useMemo(() => {
    try {
      return { ok: true as const, value: JSON.parse(text) };
    } catch (e) {
      return { ok: false as const, error: String(e) };
    }
  }, [text]);
  if (!parsed.ok)
    return (
      <>
        <p className="border-b px-3 py-1.5 text-xs text-state-waiting">{parsed.error}</p>
        <CodeView text={text} path={path} line={null} />
      </>
    );
  return (
    <div className="px-3 py-2 font-mono text-xs leading-6">
      <JsonNode value={parsed.value} depth={0} />
    </div>
  );
}
function JsonNode({ name, value, depth }: { name?: string; value: unknown; depth: number }) {
  const key = name !== undefined && <span className="text-sky-300">{JSON.stringify(name)}</span>;
  if (value === null || typeof value !== "object")
    return (
      <div className="pl-4">
        {key}
        {key && ": "}
        <span className={typeof value === "string" ? "text-emerald-300" : "text-amber-300"}>{JSON.stringify(value)}</span>
      </div>
    );
  const entries = Array.isArray(value) ? value.map((v, i) => [String(i), v] as const) : Object.entries(value);
  const [open, close] = Array.isArray(value) ? ["[", "]"] : ["{", "}"];
  return (
    <details open={depth < 2} className={depth ? "pl-4" : ""}>
      <summary className="cursor-pointer marker:text-muted-foreground">
        {key}
        {key && ": "}
        {open} <span className="text-muted-foreground">{tr("{count} mục", { count: entries.length })}</span>
      </summary>
      {entries.map(([k, v]) => (
        <JsonNode key={k} name={Array.isArray(value) ? undefined : k} value={v} depth={depth + 1} />
      ))}
      <div>{close}</div>
    </details>
  );
}

/** CSV or TSV as a table: a sticky header and row numbers, a filter, a sort by any column. */
function CsvView({ text, sep }: { text: string; sep: string }) {
  const rows = useMemo(() => parseCsv(text, sep), [text, sep]);
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState<{ col: number; desc: boolean } | null>(null);
  const [head, ...body] = rows.length ? rows : [[]];
  const numeric = head.map((_, c) => body.length > 0 && body.every((r) => r[c] === undefined || r[c] === "" || !isNaN(Number(r[c].replace(/[ ,_]/g, "")))));
  const shown = useMemo(() => {
    const q = filter.toLowerCase();
    let list = body.map((r, i) => ({ r, i })).filter(({ r }) => !q || r.some((f) => f.toLowerCase().includes(q)));
    if (sort) {
      const n = numeric[sort.col],
        val = (r: string[]) => (n ? Number((r[sort.col] ?? "").replace(/[ ,_]/g, "")) : (r[sort.col] ?? ""));
      list = [...list].sort((a, b) => (val(a.r) > val(b.r) ? 1 : val(a.r) < val(b.r) ? -1 : 0) * (sort.desc ? -1 : 1));
    }
    return list;
  }, [rows, filter, sort]);
  const MAX = 2000; // rows drawn at once: the filter finds the rest
  return (
    <>
      <div className="sticky top-0 z-20 flex items-center gap-2 border-b bg-background px-2.5 py-1.5">
        <input
          aria-label={tr("Lọc hàng")}
          placeholder={tr("Lọc hàng…")}
          className="h-7 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
          {Math.min(shown.length, MAX)} / {body.length}
        </span>
      </div>
      <table className="min-w-full border-separate border-spacing-0 text-xs">
        <thead>
          <tr>
            <th className="sticky top-[41px] left-0 z-10 border-r border-b bg-sidebar px-2 py-1.5 text-right font-mono font-normal text-muted-foreground">#</th>
            {head.map((h, c) => (
              <th
                key={c}
                aria-sort={sort?.col === c ? (sort.desc ? "descending" : "ascending") : undefined}
                className="sticky top-[41px] cursor-pointer border-r border-b bg-card px-3 py-1.5 text-left font-medium whitespace-nowrap"
                onClick={() => setSort((s) => (s?.col === c ? (s.desc ? null : { col: c, desc: true }) : { col: c, desc: false }))}
              >
                {h}
                {sort?.col === c && (sort.desc ? " ▾" : " ▴")}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.slice(0, MAX).map(({ r, i }) => (
            <tr key={i} className="hover:bg-muted/40">
              <td className="sticky left-0 border-r border-b bg-sidebar px-2 py-1 text-right font-mono text-muted-foreground">{i + 1}</td>
              {head.map((_, c) => (
                <td key={c} className={cn("border-r border-b px-3 py-1 whitespace-nowrap", numeric[c] && "text-right font-mono tabular-nums")}>
                  {r[c]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

/** An image on a checkerboard, fitted to the pane or at its own size. */
function ImageView({ src, name }: { src: string | null; name: string }) {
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
      <div className="sticky right-3 bottom-3 ml-auto flex items-center gap-1 self-end justify-self-end rounded-lg border bg-card p-0.5 text-xs">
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
      </div>
    </div>
  );
}

/** HTML in a frame with no script, no forms and no network of its own beyond the app's rules. */
function HtmlView({ text }: { text: string }) {
  return (
    <>
      <iframe title="HTML" sandbox="" srcDoc={text} className="h-[calc(100%-28px)] w-full border-0 bg-white" />
      <p className="px-3 py-1 text-[11px] text-muted-foreground">
        {tr("Chạy trong khung cách ly: không script. Cần chạy đầy đủ thì mở trong trình duyệt ikeTerm.")}
      </p>
    </>
  );
}

/** Lines coloured one by one (a diff, a log); a log follows its tail. */
function LinesView({ text, classOf, tail = false }: { text: string; classOf: (line: string) => string; tail?: boolean }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (tail) end.current?.scrollIntoView({ block: "end" });
  }, [text, tail]);
  return (
    <div className="py-2 font-mono text-xs leading-5">
      {text.split("\n").map((l, i) => (
        <div key={i} className={cn("px-3 whitespace-pre", classOf(l))}>
          {l || " "}
        </div>
      ))}
      <div ref={end} />
    </div>
  );
}

/** A file ikePreview cannot show: what it is, and the ways to open it. */
function BinaryView({ tab, info }: { tab: PreviewTab; info: FileInfo }) {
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

/** A unified diff in two columns: the old file on the left, the new one on the right, each with its line numbers. */
function SideBySideView({ text }: { text: string }) {
  const rows = useMemo(() => sideBySide(text), [text]);
  const cell = (side: DiffSide) => [
    <td key="n" className="w-10 border-r px-2 text-right text-muted-foreground/50 select-none">
      {side?.n}
    </td>,
    <td
      key="t"
      className={cn(
        "w-1/2 px-2 whitespace-pre",
        side?.kind === "del" && "bg-red-400/10 text-red-200",
        side?.kind === "add" && "bg-emerald-400/10 text-emerald-200",
        !side && "bg-muted/30",
      )}
    >
      {side?.text ?? ""}
    </td>,
  ];
  return (
    <table className="min-w-full border-collapse font-mono text-xs leading-5">
      <tbody>
        {rows.map((r, i) =>
          "head" in r ? (
            <tr key={i}>
              <td colSpan={4} className={cn("px-3 whitespace-pre", DIFF_CLASS[r.kind])}>
                {r.head}
              </td>
            </tr>
          ) : (
            <tr key={i}>
              {cell(r.left)}
              {cell(r.right)}
            </tr>
          ),
        )}
      </tbody>
    </table>
  );
}

/** A PDF drawn by pdf.js (the same on every platform; WebKitGTK shows no PDF in a frame): page thumbnails, then pages. */
function PdfView({ bytes }: { bytes: ArrayBuffer }) {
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
          <button
            key={i}
            type="button"
            aria-label={tr("Trang {n}", { n: i + 1 })}
            aria-current={at === i + 1}
            className="block w-full text-center"
            onClick={() => go(i + 1)}
          >
            <PdfCanvas
              doc={doc}
              n={i + 1}
              width={84}
              className={cn("w-full rounded-sm bg-white", at === i + 1 ? "ring-2 ring-primary ring-offset-2 ring-offset-sidebar" : "opacity-70")}
            />
            <span className="text-[11px] text-muted-foreground">{i + 1}</span>
          </button>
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
