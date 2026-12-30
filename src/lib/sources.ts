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
  /** Up to three characters drawn inside the page icon. Empty when a glyph is drawn instead. */
  label: string;
  /** A picture inside the page in place of a label: an image, a key (may hold secrets), a lock (lockfile), git. */
  glyph?: "image" | "key" | "lock" | "git";
  color: string;
};

const T = (name: string, label: string, color: string): FileType => ({ name, label, color });
const G = (name: string, glyph: NonNullable<FileType["glyph"]>, color: string): FileType => ({ name, label: "", glyph, color });
const [BLUE, YELLOW, ORANGE, CYAN, SKY, RED, VIOLET, PINK, INDIGO, GREEN, EMERALD, GRAY] = [
  "#3b82f6",
  "#eab308",
  "#f97316",
  "#22d3ee",
  "#60a5fa",
  "#ef4444",
  "#a78bfa",
  "#f472b6",
  "#818cf8",
  "#4ade80",
  "#34d399",
  "#9ca3af",
];
const BY_EXT: Record<string, FileType> = {
  ts: T("TypeScript", "TS", BLUE),
  mts: T("TypeScript", "TS", BLUE),
  cts: T("TypeScript", "TS", BLUE),
  tsx: T("TypeScript JSX", "TSX", BLUE),
  js: T("JavaScript", "JS", YELLOW),
  mjs: T("JavaScript", "JS", YELLOW),
  cjs: T("JavaScript", "JS", YELLOW),
  jsx: T("JavaScript JSX", "JSX", YELLOW),
  rs: T("Rust", "RS", ORANGE),
  go: T("Go", "GO", CYAN),
  py: T("Python", "PY", SKY),
  rb: T("Ruby", "RB", RED),
  java: T("Java", "JV", ORANGE),
  kt: T("Kotlin", "KT", VIOLET),
  swift: T("Swift", "SW", ORANGE),
  c: T("C", "C", SKY),
  h: T("C header", "H", VIOLET),
  cpp: T("C++", "C++", SKY),
  cs: T("C#", "C#", VIOLET),
  php: T("PHP", "PHP", INDIGO),
  vue: T("Vue", "VUE", EMERALD),
  svelte: T("Svelte", "SV", ORANGE),
  html: T("HTML", "<>", ORANGE),
  htm: T("HTML", "<>", ORANGE),
  xml: T("XML", "<>", ORANGE),
  css: T("CSS", "CSS", VIOLET),
  scss: T("SCSS", "SC", PINK),
  less: T("Less", "LS", INDIGO),
  json: T("JSON", "{}", YELLOW),
  jsonc: T("JSON", "{}", YELLOW),
  md: T("Markdown", "MD", SKY),
  mdx: T("MDX", "MDX", SKY),
  txt: T("Text", "TXT", GRAY),
  yml: T("YAML", "YML", RED),
  yaml: T("YAML", "YML", RED),
  toml: T("TOML", "TML", GRAY),
  sh: T("Shell", "SH", GREEN),
  bash: T("Shell", "SH", GREEN),
  zsh: T("Shell", "SH", GREEN),
  sql: T("SQL", "SQL", PINK),
  csv: T("CSV", "CSV", EMERALD),
  png: G("Image", "image", VIOLET),
  jpg: G("Image", "image", VIOLET),
  jpeg: G("Image", "image", VIOLET),
  gif: G("Image", "image", VIOLET),
  webp: G("Image", "image", VIOLET),
  ico: G("Image", "image", VIOLET),
  svg: T("SVG", "SVG", YELLOW),
  lock: G("Lockfile", "lock", GRAY),
};
const BY_NAME: Record<string, FileType> = {
  dockerfile: T("Docker", "DK", SKY),
  "docker-compose.yml": T("Docker", "DK", SKY),
  "compose.yaml": T("Docker", "DK", SKY),
  makefile: T("Makefile", "MK", ORANGE),
  ".gitignore": G("Git", "git", ORANGE),
  ".gitattributes": G("Git", "git", ORANGE),
  ".gitmodules": G("Git", "git", ORANGE),
  ".gitlab-ci.yml": T("GitLab CI", "CI", ORANGE),
  "bitbucket-pipelines.yml": T("Bitbucket CI", "CI", SKY),
  "package.json": T("npm", "NPM", RED),
  "package-lock.json": G("Lockfile", "lock", GRAY),
  "pnpm-lock.yaml": G("Lockfile", "lock", GRAY),
  "yarn.lock": G("Lockfile", "lock", GRAY),
  "cargo.toml": T("Cargo", "CRG", ORANGE),
  "tsconfig.json": T("TS config", "TS", BLUE),
  license: T("License", "LIC", YELLOW),
  "license.md": T("License", "LIC", YELLOW),
  ".editorconfig": T("Config", "CFG", GRAY),
  ".prettierrc": T("Prettier", "PR", PINK),
  ".nvmrc": T("Node version", "NV", GREEN),
};
/** Config files named `<tool>.config.<script ext>`, like `vite.config.ts` or `tailwind.config.cjs`. */
const CONFIGS: Record<string, FileType> = {
  vite: T("Vite config", "VT", VIOLET),
  tailwind: T("Tailwind config", "TW", CYAN),
  postcss: T("PostCSS config", "PC", ORANGE),
  eslint: T("ESLint config", "ES", INDIGO),
  prettier: T("Prettier", "PR", PINK),
  playwright: T("Playwright config", "PW", GREEN),
  vitest: T("Vitest config", "VI", YELLOW),
  next: T("Next config", "NX", GRAY),
  commitlint: T("Commitlint config", "CL", GREEN),
  commitizen: T("Commitizen config", "CZ", GREEN),
};

/** Language name, label or glyph, and colour of a file: by its whole name, a `<tool>.config.*` name, then its extension.
 * `.env` files show a key (they may hold secrets); other dotfiles are config. */
export function fileType(name: string): FileType {
  const lower = name.toLowerCase();
  if (BY_NAME[lower]) return BY_NAME[lower];
  const config = /^\.?([a-z]+)(?:\.config|rc)\.[cm]?[jt]s$/.exec(lower);
  if (config && CONFIGS[config[1]]) return CONFIGS[config[1]];
  if (lower.startsWith(".env")) return G("Env", "key", YELLOW);
  const dot = lower.lastIndexOf(".");
  const ext = dot > 0 ? lower.slice(dot + 1) : "";
  if (BY_EXT[ext]) return BY_EXT[ext];
  if (lower.startsWith(".")) return T("Config", "CFG", GRAY);
  return T("Text", "TXT", GRAY);
}

/** A folder's colour, and whether it is build output or vendored code (drawn dim). */
export function folderStyle(name: string): { color: string; dim: boolean } {
  const lower = name.toLowerCase();
  if (["node_modules", "target", "dist", "build", ".git", ".next", "coverage", "out", ".turbo", ".cache"].includes(lower)) return { color: GRAY, dim: true };
  const special: Record<string, string> = {
    src: BLUE,
    "src-tauri": ORANGE,
    test: GREEN,
    tests: GREEN,
    e2e: GREEN,
    __tests__: GREEN,
    docs: SKY,
    public: YELLOW,
    assets: VIOLET,
    scripts: GREEN,
    ".github": GRAY,
    ".vscode": SKY,
    components: CYAN,
    lib: INDIGO,
  };
  return { color: special[lower] ?? "#a5b4c8", dim: false };
}

/**
 * What the source view says above a file: why git gave no change marks or no blame, each sentence once, since both can be refused in
 * the same words. `status` is the file's letter in the list of changes. Git has no blame for a new file (`?`), and a repo with no
 * commit has nothing to set an added one (`A`) against; neither is a failure. The latter is told by the ref's name, which git does
 * not translate as it does the words around it.
 */
export const refusals = (marks: string | null, blame: string | null, status?: string): string[] => [
  ...new Set([marks, status === "?" ? null : blame].filter((said): said is string => !!said && !(status === "A" && /\bHEAD\b/.test(said)))),
];
