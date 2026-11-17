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

export type Token = { text: string; kind: "com" | "str" | "kw" | "num" | null };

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
  if (comment.length === 0) {
    push(text, null);
    return lines;
  }
  // Rust and Go write 'a for a lifetime or a rune, so only double quotes open a string there.
  const quotes = ext === "rs" || ext === "go" ? "" : "|'(?:[^'\\\\\\n]|\\\\.)*'|`(?:[^`\\\\]|\\\\.)*`";
  const re = new RegExp(`(${comment.join("|")})|("(?:[^"\\\\\\n]|\\\\.)*"${quotes})|\\b(${WORDS.replaceAll(" ", "|")})\\b|\\b(\\d[\\w.]*)\\b`, "g");
  let at = 0;
  for (const m of text.matchAll(re)) {
    push(text.slice(at, m.index), null);
    push(m[0], m[1] ? "com" : m[2] ? "str" : m[3] ? "kw" : "num");
    at = m.index + m[0].length;
  }
  push(text.slice(at), null);
  return lines;
}
