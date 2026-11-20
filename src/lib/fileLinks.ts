import { invoke } from "@tauri-apps/api/core";
import type { IDisposable, Terminal } from "@xterm/xterm";

/** A path in terminal output: `src/a.ts`, `./a.ts:12`, `/tmp/x.log`, `~/notes.md:3:1`. URLs are the web-links addon's. */
const CANDIDATE = /(?<![\w/.~@+-])[~.]?[\w./@+-]*[\w@+-](?::\d+){0,2}/g;

/** The parts of `line` that look like a file path, with where they start. Pure, for the check below. */
export function pathCandidates(line: string): { text: string; at: number }[] {
  const out: { text: string; at: number }[] = [];
  for (const m of line.matchAll(CANDIDATE)) {
    const text = m[0];
    if (/\w+:$/.test(line.slice(0, m.index!))) continue; // "//host/path" after "https:"
    // a slash, or a name with an extension: "a.ts", not "hello" or "1.5"
    const name = text.replace(/(?::\d+){1,2}$/, "");
    if (!name.includes("/") && !/[A-Za-z_-][\w-]*\.[A-Za-z][\w]{0,7}$/.test(name)) continue;
    out.push({ text, at: m.index! });
  }
  return out;
}

/** Which texts exist under `base`, asked once per base and text. */
const known = new Map<string, boolean>();
async function existing(texts: string[], base: string | null): Promise<Set<string>> {
  const key = (t: string) => `${base ?? ""}\n${t}`;
  const ask = texts.filter((t) => !known.has(key(t)));
  if (ask.length) {
    const found = new Set(await invoke<string[]>("existing_paths", { texts: ask, base }).catch(() => []));
    // ponytail: a file made later is found again only after a new base; good enough for output that names files
    for (const t of ask) known.set(key(t), found.has(t));
  }
  return new Set(texts.filter((t) => known.get(key(t))));
}

/** The URL or path in `line` that covers column `col` (0-based), as text. Pure, for the check. */
export function textAt(line: string, col: number): { text: string; url: boolean } | null {
  for (const m of line.matchAll(/https?:\/\/[^\s<>"'`]+[^\s<>"'`.,;:!?)\]}]/g))
    if (col >= m.index! && col < m.index! + m[0].length) return { text: m[0], url: true };
  const p = pathCandidates(line).find((c) => col >= c.at && col < c.at + c.text.length);
  return p ? { text: p.text, url: false } : null;
}

/**
 * The link under the mouse event `e`, found from the screen itself. xterm drops the link it found on hover whenever
 * the row draws again, and Claude Code draws its screen many times a second, so a click there often reaches no link.
 */
export async function linkAt(term: Terminal, e: MouseEvent, base: string | null): Promise<{ text: string; url: boolean } | null> {
  const screen = term.element?.querySelector(".xterm-screen");
  if (!screen) return null;
  const r = screen.getBoundingClientRect();
  const col = Math.floor(((e.clientX - r.left) / r.width) * term.cols);
  const row = Math.floor(((e.clientY - r.top) / r.height) * term.rows);
  if (col < 0 || row < 0 || col >= term.cols || row >= term.rows) return null;
  const buf = term.buffer.active;
  const cells = buf.getLine(buf.viewportY + row);
  if (!cells) return null;
  // the text of the row and, for the column, its index in that text (a wide character takes two columns)
  let line = "",
    at = -1;
  for (let x = 0; x < term.cols; x++) {
    const c = cells.getCell(x);
    if (!c || c.getWidth() === 0) continue;
    if (x <= col && col < x + c.getWidth()) at = line.length;
    line += c.getChars() || " ";
  }
  const hit = textAt(line, at);
  if (!hit || hit.url) return hit;
  return (await existing([hit.text], base)).has(hit.text) ? hit : null;
}

/**
 * Underlines file paths that exist (from `base()`, the folder the tab is in) and calls `open` on a click, which offers
 * the apps to open it with when Cmd/Ctrl is held or the click is a double one. `hover` and `leave` tell which path the
 * mouse is on, for a right click.
 */
export function fileLinks(
  term: Terminal,
  base: () => string | null,
  open: (e: MouseEvent, text: string) => void,
  hover: (text: string) => void,
  leave: () => void,
): IDisposable {
  return term.registerLinkProvider({
    provideLinks(y, callback) {
      const line = term.buffer.active.getLine(y - 1)?.translateToString(true) ?? "";
      const found = pathCandidates(line);
      if (!found.length) return callback(undefined);
      const b = base();
      void existing(
        found.map((f) => f.text),
        b,
      ).then((ok) =>
        callback(
          found
            .filter((f) => ok.has(f.text))
            .map((f) => ({
              text: f.text,
              range: { start: { x: f.at + 1, y }, end: { x: f.at + f.text.length, y } },
              decorations: { underline: true, pointerCursor: true },
              activate: (e: MouseEvent, text: string) => open(e, text),
              hover: (_e: MouseEvent, text: string) => hover(text),
              leave,
            })),
        ),
      );
    },
  });
}
