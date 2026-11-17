import type { DiffLine } from "./review.ts";

export type TreeRow = { kind: "dir" | "file"; path: string; name: string; depth: number };

/** Rows of a file tree, folders before files at each level. Only what sits in an expanded folder is listed. */
export function treeRows(paths: string[], expanded: ReadonlySet<string>): TreeRow[] {
  type Dir = { dirs: Map<string, Dir>; files: string[] };
  const root: Dir = { dirs: new Map(), files: [] };
  for (const p of new Set(paths)) {
    const parts = p.split("/");
    let at = root;
    for (const part of parts.slice(0, -1)) {
      if (!at.dirs.has(part)) at.dirs.set(part, { dirs: new Map(), files: [] });
      at = at.dirs.get(part)!;
    }
    at.files.push(parts.at(-1)!);
  }
  const rows: TreeRow[] = [];
  const walk = (dir: Dir, prefix: string, depth: number) => {
    for (const name of [...dir.dirs.keys()].sort()) {
      const path = prefix + name;
      rows.push({ kind: "dir", path, name, depth });
      if (expanded.has(path)) walk(dir.dirs.get(name)!, path + "/", depth + 1);
    }
    for (const name of dir.files.sort()) rows.push({ kind: "file", path: prefix + name, name, depth });
  };
  walk(root, "", 0);
  return rows;
}

export type Mark = "add" | "mod" | "del";

/** What changed at each line of the new file, from its diff: added, modified (it replaced removed lines), or `del` on the line that follows a removal. */
export function changeMarks(diff: DiffLine[]): Map<number, Mark> {
  const marks = new Map<number, Mark>();
  // Removed lines not yet paired with an added one, and whether this run of changes added anything.
  let removed = 0;
  let added = false;
  for (const l of diff) {
    if (l.kind === "del") removed++;
    else if (l.kind === "add") {
      marks.set(l.no!, removed-- > 0 ? "mod" : "add");
      added = true;
    } else {
      if (removed > 0 && !added && l.kind === "ctx") marks.set(l.no!, "del");
      removed = 0;
      added = false;
    }
  }
  return marks;
}

export type Token = { text: string; kind: "com" | "str" | "kw" | "num" | "fn" | "type" | "head" | null };

const WORDS =
  "abstract as async await break case catch class const continue def default defer do else enum export extends false final finally fn for from func function if impl implements import in interface let match mod mut new nil None null package private protected pub public return self static struct super switch this throw trait true try type typeof undefined use var void where while yield";
const SLASH = "ts tsx js jsx mjs cjs json css scss less rs go java kt swift c h cpp hpp cs php sql vue svelte";
const HASH = "py sh bash zsh rb yml yaml toml";
const MARKUP = "html htm xml svg vue svelte";
const has = (list: string, ext: string) => list.split(" ").includes(ext);

/**
 * A file's text as lines of coloured tokens: comments, strings, keywords, numbers. A file type it does not know comes back plain.
 * ponytail: one regex for every language, so it knows no grammar (a regex literal or a Rust lifetime can read as a string start).
 * Swap in a highlighter library, loaded on first use, if that ever matters.
 */
export function tokenize(text: string, ext: string): Token[][] {
  const lines: Token[][] = [[]];
  const push = (chunk: string, kind: Token["kind"]) =>
    chunk.split("\n").forEach((part, i) => {
      if (i > 0) lines.push([]);
      if (part) lines.at(-1)!.push({ text: part, kind });
    });
  const comment = [has(SLASH, ext) && "\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/", has(HASH, ext) && "#[^\\n]*", has(MARKUP, ext) && "<!--[\\s\\S]*?-->"].filter(
    Boolean,
  );
  if (ext === "md" || ext === "mdx" || ext === "markdown") {
    for (const [i, line] of text.split("\n").entries()) {
      if (i > 0) lines.push([]);
      if (/^#{1,6}\s/.test(line)) {
        push(line, "head");
        continue;
      }
      let at = 0;
      for (const m of line.matchAll(/^(\s*(?:\d+\.|[-*+]))(?=\s)|(\*\*[^*]+\*\*|__[^_]+__)|(`[^`]+`)|(\[[^\]]*\]\([^)]*\))/g)) {
        push(line.slice(at, m.index), null);
        push(m[0], m[1] ? "num" : m[2] ? "kw" : m[3] ? "str" : "fn");
        at = m.index + m[0].length;
      }
      push(line.slice(at), null);
    }
    return lines;
  }
  if (comment.length === 0) {
    push(text, null);
    return lines;
  }
  // Rust and Go write 'a for a lifetime or a rune, so only double quotes open a string there.
  const quotes = ext === "rs" || ext === "go" ? "" : "|'(?:[^'\\\\\\n]|\\\\.)*'|`(?:[^`\\\\]|\\\\.)*`";
  const re = new RegExp(
    `(${comment.join("|")})|("(?:[^"\\\\\\n]|\\\\.)*"${quotes})|\\b(${WORDS.replaceAll(" ", "|")})\\b|\\b(\\d[\\w.]*)\\b|\\b([A-Za-z_$][\\w$]*)(?=\\s*\\()|\\b([A-Z][\\w$]*)\\b`,
    "g",
  );
  let at = 0;
  for (const m of text.matchAll(re)) {
    push(text.slice(at, m.index), null);
    push(m[0], m[1] ? "com" : m[2] ? "str" : m[3] ? "kw" : m[4] ? "num" : m[5] ? "fn" : "type");
    at = m.index + m[0].length;
  }
  push(text.slice(at), null);
  return lines;
}

export type FileType = {
  name: string;
  /** Icon group, picked by the panel. */ icon: "code" | "json" | "text" | "image" | "config" | "shell" | "style" | "web";
  color: string;
};

const T = (name: string, icon: FileType["icon"], color: string): FileType => ({ name, icon, color });
const BY_EXT: Record<string, FileType> = {
  ts: T("TypeScript", "code", "#3b82f6"),
  tsx: T("TypeScript JSX", "code", "#3b82f6"),
  mts: T("TypeScript", "code", "#3b82f6"),
  js: T("JavaScript", "code", "#eab308"),
  jsx: T("JavaScript JSX", "code", "#eab308"),
  mjs: T("JavaScript", "code", "#eab308"),
  cjs: T("JavaScript", "code", "#eab308"),
  rs: T("Rust", "code", "#f97316"),
  go: T("Go", "code", "#22d3ee"),
  py: T("Python", "code", "#60a5fa"),
  rb: T("Ruby", "code", "#ef4444"),
  java: T("Java", "code", "#f97316"),
  kt: T("Kotlin", "code", "#a78bfa"),
  swift: T("Swift", "code", "#f97316"),
  c: T("C", "code", "#60a5fa"),
  h: T("C header", "code", "#a78bfa"),
  cpp: T("C++", "code", "#60a5fa"),
  cs: T("C#", "code", "#a78bfa"),
  php: T("PHP", "code", "#818cf8"),
  vue: T("Vue", "web", "#34d399"),
  svelte: T("Svelte", "web", "#f97316"),
  html: T("HTML", "web", "#f97316"),
  htm: T("HTML", "web", "#f97316"),
  xml: T("XML", "web", "#f97316"),
  css: T("CSS", "style", "#a78bfa"),
  scss: T("SCSS", "style", "#f472b6"),
  less: T("Less", "style", "#818cf8"),
  json: T("JSON", "json", "#eab308"),
  md: T("Markdown", "text", "#60a5fa"),
  mdx: T("MDX", "text", "#60a5fa"),
  txt: T("Text", "text", "#9ca3af"),
  yml: T("YAML", "config", "#f87171"),
  yaml: T("YAML", "config", "#f87171"),
  toml: T("TOML", "config", "#9ca3af"),
  sh: T("Shell", "shell", "#4ade80"),
  bash: T("Shell", "shell", "#4ade80"),
  zsh: T("Shell", "shell", "#4ade80"),
  sql: T("SQL", "code", "#f472b6"),
  png: T("Image", "image", "#c084fc"),
  jpg: T("Image", "image", "#c084fc"),
  jpeg: T("Image", "image", "#c084fc"),
  gif: T("Image", "image", "#c084fc"),
  svg: T("SVG", "image", "#fbbf24"),
  webp: T("Image", "image", "#c084fc"),
  ico: T("Image", "image", "#c084fc"),
  lock: T("Lockfile", "config", "#9ca3af"),
};
const BY_NAME: Record<string, FileType> = {
  dockerfile: T("Docker", "config", "#38bdf8"),
  makefile: T("Makefile", "shell", "#f97316"),
  ".gitignore": T("Git", "config", "#f97316"),
  ".gitattributes": T("Git", "config", "#f97316"),
  ".gitlab-ci.yml": T("GitLab CI", "config", "#f97316"),
  "package.json": T("npm", "json", "#ef4444"),
  "cargo.toml": T("Cargo", "config", "#f97316"),
};

/** Language name, icon group and colour of a file, by its name and then its extension. Dotfiles like `.env.local` and `.nvmrc` are config. */
export function fileType(name: string): FileType {
  const lower = name.toLowerCase();
  if (BY_NAME[lower]) return BY_NAME[lower];
  const dot = lower.lastIndexOf(".");
  const ext = dot > 0 ? lower.slice(dot + 1) : "";
  if (BY_EXT[ext]) return BY_EXT[ext];
  if (lower.startsWith(".env")) return T("Env", "config", "#eab308");
  if (lower.startsWith(".")) return T("Config", "config", "#9ca3af");
  return T("Text", "text", "#9ca3af");
}
