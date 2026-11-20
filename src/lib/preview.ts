// What ikePreview needs to know about a file before it reads it, and the small parsers it uses. Pure, so the check
// next to it can run in node.

export type PreviewKind = "md" | "code" | "json" | "csv" | "img" | "pdf" | "diff" | "log" | "html" | "bin";

const EXT: Record<string, PreviewKind> = {
  md: "md",
  markdown: "md",
  mdx: "md",
  json: "json",
  jsonc: "json",
  csv: "csv",
  tsv: "csv",
  png: "img",
  jpg: "img",
  jpeg: "img",
  gif: "img",
  webp: "img",
  avif: "img",
  bmp: "img",
  ico: "img",
  svg: "img",
  pdf: "pdf",
  diff: "diff",
  patch: "diff",
  log: "log",
  out: "log",
  html: "html",
  htm: "html",
};

/** The extension of `path`, lower case, or "" (a dotfile like ".env" has none). */
export const extOf = (path: string) => /\.([^./\\]+)$/.exec(path.replace(/^.*[/\\]\.?/, "x"))?.[1].toLowerCase() ?? "";

/** How ikePreview shows `path`. Anything not listed is code (plain text) when it is text, and `bin` otherwise. */
export const kindOf = (path: string): PreviewKind => EXT[extOf(path)] ?? "code";

export const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
  svg: "image/svg+xml",
  pdf: "application/pdf",
};

/** highlight.js's language for an extension, when it differs from the extension itself. */
const LANG: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  mts: "typescript",
  cts: "typescript",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  rs: "rust",
  py: "python",
  rb: "ruby",
  sh: "bash",
  zsh: "bash",
  yml: "yaml",
  md: "markdown",
  kt: "kotlin",
  cs: "csharp",
  h: "c",
  hpp: "cpp",
  cc: "cpp",
  toml: "ini",
  html: "xml",
  htm: "xml",
  svg: "xml",
  vue: "xml",
  jsonc: "json",
};
export const langOf = (path: string) => LANG[extOf(path)] ?? extOf(path);

/** `text` and the line and column at its end: "a.ts:12:5" is ["a.ts", 12, 5]. */
export function splitLine(text: string): [string, number | null, number | null] {
  const m = /^(.*?):(\d+)(?::(\d+))?$/.exec(text);
  return m ? [m[1], Number(m[2]), m[3] ? Number(m[3]) : null] : [text, null, null];
}

/** Rows of a CSV (or, with a tab, TSV) text: quoted fields may hold the separator, quotes ("") and new lines. */
export function parseCsv(text: string, sep = ","): string[][] {
  const rows: string[][] = [];
  let row: string[] = [],
    field = "",
    quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') ((field += '"'), i++);
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === sep) (row.push(field), (field = ""));
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      (row.push(field), rows.push(row), (row = []), (field = ""));
    } else field += c;
  }
  if (field !== "" || row.length) (row.push(field), rows.push(row));
  return rows;
}

/** A log line's level, read from the usual words. */
export function logLevel(line: string): "e" | "w" | "i" | "" {
  if (/\b(ERROR|ERR|FATAL|PANIC|CRITICAL)\b|^\s+at\s|Error:|Exception\b/.test(line)) return "e";
  if (/\b(WARN|WARNING)\b/.test(line)) return "w";
  if (/\b(INFO|DEBUG|TRACE)\b/.test(line)) return "i";
  return "";
}

/** A diff line's kind: a file header, a hunk header, an added, a removed, or a context line. */
export function diffKind(line: string): "file" | "hunk" | "add" | "del" | "" {
  if (/^(diff --git|\+\+\+ |--- |index )/.test(line)) return "file";
  if (line.startsWith("@@")) return "hunk";
  if (line.startsWith("+")) return "add";
  if (line.startsWith("-")) return "del";
  return "";
}

/** "1,2 KB", "3,4 MB". */
export function sizeText(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** One side of a two-column diff row: the line number on that side, its text, and whether it was removed or added. */
export type DiffSide = { n: number; text: string; kind: "del" | "add" | "" } | null;
export type DiffRow = { head: string; kind: "file" | "hunk" } | { left: DiffSide; right: DiffSide };

/**
 * A unified diff as rows of two columns: the old file on the left, the new on the right. Removed and added lines of
 * one change sit side by side; context lines are on both sides with their own numbers.
 */
export function sideBySide(text: string): DiffRow[] {
  const rows: DiffRow[] = [];
  let ln = 0,
    rn = 0,
    dels: DiffSide[] = [],
    adds: DiffSide[] = [];
  const flush = () => {
    for (let i = 0; i < Math.max(dels.length, adds.length); i++) rows.push({ left: dels[i] ?? null, right: adds[i] ?? null });
    dels = [];
    adds = [];
  };
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  for (const line of lines) {
    const k = diffKind(line);
    if (k === "file" || k === "hunk") {
      flush();
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
      if (m) [ln, rn] = [Number(m[1]), Number(m[2])];
      rows.push({ head: line, kind: k });
    } else if (k === "del") dels.push({ n: ln++, text: line.slice(1), kind: "del" });
    else if (k === "add") adds.push({ n: rn++, text: line.slice(1), kind: "add" });
    else {
      flush();
      if (line.startsWith("\\")) continue; // "\ No newline at end of file"
      rows.push({ left: { n: ln++, text: line.slice(1), kind: "" }, right: { n: rn++, text: line.slice(1), kind: "" } });
    }
  }
  flush();
  return rows;
}
