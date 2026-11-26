import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
/** Views of text: code with highlighting, markdown, JSON as a tree, CSV as a table, log and diff lines, side by side. */
import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { marked } from "marked";
import DOMPurify from "dompurify";
import hljs from "highlight.js/lib/common";
import { browse } from "@/components/BrowserPanel";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { tr } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { MIME, extOf, langOf, parseCsv, sideBySide, type DiffSide } from "@/lib/preview";
import { preview } from "@/components/preview/common";

export const DIFF_CLASS = {
  file: "pt-2 font-medium text-foreground",
  hunk: "bg-state-shell/10 text-state-shell",
  add: "bg-state-busy/10 text-state-busy",
  del: "bg-state-error/10 text-state-error",
  "": "text-muted-foreground",
};

export const LOG_CLASS = { e: "bg-state-error/10 text-state-error", w: "text-state-waiting", i: "", "": "" };

/** Highlighted code with line numbers; the line from the path is marked and scrolled to. */
export function CodeView({ text, path, line }: { text: string; path: string; line: number | null }) {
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
export function MarkdownView({ text, path }: { text: string; path: string }) {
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
            <Button
              variant="row"
              size="row"
              key={h.id}
              type="button"
              className="h-auto rounded-none px-0 block w-full truncate py-0.5 text-left hover:text-foreground"
              style={{ paddingLeft: (h.level - 1) * 8 }}
              onClick={() => box.current?.querySelector(`#${h.id}`)?.scrollIntoView({ behavior: "smooth" })}
            >
              {h.text}
            </Button>
          ))}
        </nav>
      )}
    </div>
  );
}

/** JSON as a tree that folds; invalid JSON shows its source with the parse error. */
export function JsonView({ text, path }: { text: string; path: string }) {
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
  const key = name !== undefined && <span className="text-state-shell">{JSON.stringify(name)}</span>;
  if (value === null || typeof value !== "object")
    return (
      <div className="pl-4">
        {key}
        {key && ": "}
        <span className={typeof value === "string" ? "text-state-busy" : "text-state-waiting"}>{JSON.stringify(value)}</span>
      </div>
    );
  const entries = Array.isArray(value) ? value.map((v, i) => [String(i), v] as const) : Object.entries(value);
  const [open, close] = Array.isArray(value) ? ["[", "]"] : ["{", "}"];
  return (
    <Collapsible open={depth < 2} className={depth ? "pl-4" : ""}>
      <CollapsibleTrigger className="cursor-pointer">
        {key}
        {key && ": "}
        {open} <span className="text-muted-foreground">{tr("{count} mục", { count: entries.length })}</span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        {entries.map(([k, v]) => (
          <JsonNode key={k} name={Array.isArray(value) ? undefined : k} value={v} depth={depth + 1} />
        ))}
        <div>{close}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** CSV or TSV as a table: a sticky header and row numbers, a filter, a sort by any column. */
export function CsvView({ text, sep }: { text: string; sep: string }) {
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
        <Input aria-label={tr("Lọc hàng")} placeholder={tr("Lọc hàng…")} className="h-7 text-xs" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <span className="shrink-0 text-(length:--text-caption) text-muted-foreground tabular-nums">
          {Math.min(shown.length, MAX)} / {body.length}
        </span>
      </div>
      <Table containerClassName="overflow-visible" className="min-w-full border-separate border-spacing-0 text-xs">
        <TableHeader>
          <TableRow className="border-0 hover:bg-transparent">
            <TableHead className="sticky top-[41px] left-0 z-10 h-auto border-r border-b bg-sidebar px-2 py-1.5 text-right font-mono font-normal text-muted-foreground">
              #
            </TableHead>
            {head.map((h, c) => (
              <TableHead
                key={c}
                aria-sort={sort?.col === c ? (sort.desc ? "descending" : "ascending") : undefined}
                className="sticky top-[41px] h-auto cursor-pointer border-r border-b bg-card px-3 py-1.5 text-left font-medium whitespace-nowrap"
                onClick={() => setSort((s) => (s?.col === c ? (s.desc ? null : { col: c, desc: true }) : { col: c, desc: false }))}
              >
                {h}
                {sort?.col === c && (sort.desc ? " ▾" : " ▴")}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.slice(0, MAX).map(({ r, i }) => (
            <TableRow key={i} className="border-0 hover:bg-muted/40">
              <TableCell className="sticky left-0 border-r border-b bg-sidebar px-2 py-1 text-right font-mono text-muted-foreground">{i + 1}</TableCell>
              {head.map((_, c) => (
                <TableCell key={c} className={cn("border-r border-b px-3 py-1 whitespace-nowrap", numeric[c] && "text-right font-mono tabular-nums")}>
                  {r[c]}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}

/** Lines coloured one by one (a diff, a log); a log follows its tail. */
export function LinesView({ text, classOf, tail = false }: { text: string; classOf: (line: string) => string; tail?: boolean }) {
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

/** A unified diff in two columns: the old file on the left, the new one on the right, each with its line numbers. */
export function SideBySideView({ text }: { text: string }) {
  const rows = useMemo(() => sideBySide(text), [text]);
  const cell = (side: DiffSide) => [
    <TableCell key="n" className="h-auto w-10 border-r px-2 py-0 align-top text-right text-muted-foreground/50 select-none">
      {side?.n}
    </TableCell>,
    <TableCell
      key="t"
      className={cn(
        "h-auto w-1/2 px-2 py-0 align-top whitespace-pre",
        side?.kind === "del" && "bg-state-error/10 text-state-error",
        side?.kind === "add" && "bg-state-busy/10 text-state-busy",
        !side && "bg-muted/30",
      )}
    >
      {side?.text ?? ""}
    </TableCell>,
  ];
  return (
    <Table containerClassName="overflow-visible" className="min-w-full border-collapse font-mono text-xs leading-5">
      <TableBody>
        {rows.map((r, i) =>
          "head" in r ? (
            <TableRow key={i} className="border-0 hover:bg-transparent">
              <TableCell colSpan={4} className={cn("h-auto px-3 py-0 whitespace-pre", DIFF_CLASS[r.kind])}>
                {r.head}
              </TableCell>
            </TableRow>
          ) : (
            <TableRow key={i} className="border-0 hover:bg-transparent">
              {cell(r.left)}
              {cell(r.right)}
            </TableRow>
          ),
        )}
      </TableBody>
    </Table>
  );
}
