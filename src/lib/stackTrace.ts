import type { Terminal } from "@xterm/xterm";

// One frame line of a Node, Python or Rust trace, or the header that starts one.
const FRAME = /^\s+at .+:\d+:\d+\)?$|^\s+File ".+", line \d+|^Traceback \(most recent call last\)|panicked at .+:\d+:\d+|^\s+\d+: \S/;
const SCAN_LINES = 80;
const MAX_GAP = 2;

/**
 * The stack trace nearest the bottom of `lines`, with the message line above (Node) and the lines below (Python), or null.
 * Frames more than MAX_GAP lines apart are separate traces; only the last one counts.
 */
export function findStackTrace(lines: string[]): string | null {
  const hits: number[] = [];
  lines.forEach((l, i) => FRAME.test(l) && hits.push(i));
  if (hits.length === 0) return null;
  let first = hits.length - 1;
  while (first > 0 && hits[first] - hits[first - 1] <= MAX_GAP + 1) first--;
  // A Traceback header is the first line itself. For Node the message sits one line above the first frame.
  const start = lines[hits[first]].startsWith("Traceback") ? hits[first] : Math.max(0, hits[first] - 1);
  // Python: one source line and then the error line follow the last frame. Node: the next line is usually the prompt.
  const end = Math.min(lines.length, hits[hits.length - 1] + 3);
  return lines.slice(start, end).join("\n").trim() || null;
}

/** Reads the last lines of the terminal's screen and scrollback. */
export function terminalTrace(term: Terminal): string | null {
  const buf = term.buffer.active;
  const lines: string[] = [];
  for (let i = Math.max(0, buf.length - SCAN_LINES); i < buf.length; i++) {
    lines.push(buf.getLine(i)?.translateToString(true) ?? "");
  }
  return findStackTrace(lines);
}
