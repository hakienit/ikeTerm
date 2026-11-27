import type { Terminal } from "@xterm/xterm";
import type { SearchAddon } from "@xterm/addon-search";

/** Live terminals by tab id, so the app can read a selection or paste into a tab. */
export const terminals = new Map<string, Terminal>();

/** Element each live terminal is drawn in, by tab id. */
export const hosts = new Map<string, HTMLElement>();

/** Search addon of each live terminal, by tab id. */
export const searches = new Map<string, SearchAddon>();

/** Last `n` non-empty lines of a tab's screen and scrollback. Empty when the tab has no live terminal. Every tab keeps its terminal while hidden. */
export function tail(id: string, n: number): string[] {
  const buf = terminals.get(id)?.buffer.active;
  if (!buf) return [];
  const lines: string[] = [];
  for (let i = buf.length - 1; i >= 0 && lines.length < n; i--) {
    const text = buf.getLine(i)?.translateToString(true).trimEnd();
    if (text) lines.push(text);
  }
  return lines.reverse();
}

const SIZE_KEY = "iketerm.fontSize";
export const DEFAULT_FONT_SIZE = 13;
const MIN_FONT_SIZE = 8;
const MAX_FONT_SIZE = 32;

/** One size for every terminal, kept across restarts. */
export function fontSize(): number {
  const saved = Number(localStorage.getItem(SIZE_KEY));
  return saved >= MIN_FONT_SIZE && saved <= MAX_FONT_SIZE ? saved : DEFAULT_FONT_SIZE;
}

/** Sets the size on every live terminal. Each terminal's own ResizeObserver refits it. `delta` 0 resets. */
export function zoomFont(delta: number) {
  const next = delta === 0 ? DEFAULT_FONT_SIZE : Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, fontSize() + delta));
  localStorage.setItem(SIZE_KEY, String(next));
  for (const term of terminals.values()) term.options.fontSize = next;
  // Each terminal refits its columns and rows to the new size (see TerminalView).
  window.dispatchEvent(new Event("iketerm:font-size"));
}

const FONT_KEY = "iketerm.terminalFont";
/** Terminal fonts to pick from. SF Mono (ui-monospace) has every Vietnamese letter; Menlo lacks some ("ố", "ằ"). */
export const TERMINAL_FONTS = [
  { id: "sf", label: "SF Mono", family: "ui-monospace" },
  { id: "menlo", label: "Menlo", family: "Menlo" },
  { id: "monaco", label: "Monaco", family: "Monaco" },
  { id: "jetbrains", label: "JetBrains Mono", family: '"JetBrains Mono"' },
  { id: "fira", label: "Fira Code", family: '"Fira Code"' },
] as const;
const FALLBACK = ', Menlo, Consolas, "Courier New", monospace';

export function terminalFontId(): string {
  const saved = localStorage.getItem(FONT_KEY);
  return TERMINAL_FONTS.some((f) => f.id === saved) ? saved! : "sf";
}

/** One font for every terminal, kept across restarts. A font that is not installed falls back to the next. */
export function terminalFont(): string {
  return TERMINAL_FONTS.find((f) => f.id === terminalFontId())!.family + FALLBACK;
}

export function setTerminalFont(id: string) {
  localStorage.setItem(FONT_KEY, id);
  for (const term of terminals.values()) term.options.fontFamily = terminalFont();
  window.dispatchEvent(new Event("iketerm:font-size"));
}

/**
 * True while a pane divider or a panel edge is dragged. Terminals wait for the drag to end before they refit:
 * every refit makes Claude Code repaint its whole screen, which flickered on each pause of the pointer.
 */
let dragging = false;
export const isDragging = () => dragging;
/** No text gets selected while the pointer drags: the selection highlight flashed across pane headers as it moved. */
/** One cursor over the whole window while a drag runs (see the `data-dragging` rule in index.css); null ends it. */
export function setDragCursor(cursor: string | null) {
  const root = document.documentElement;
  if (cursor) (root.style.setProperty("--drag-cursor", cursor), (root.dataset.dragging = ""));
  else (root.style.removeProperty("--drag-cursor"), delete root.dataset.dragging);
}
export function startDrag(cursor: string) {
  dragging = true;
  setDragCursor(cursor);
  document.body.style.userSelect = "none";
  document.body.style.setProperty("-webkit-user-select", "none");
  window.getSelection()?.removeAllRanges();
}
export function endDrag() {
  if (!dragging) return;
  dragging = false;
  setDragCursor(null);
  document.body.style.userSelect = "";
  document.body.style.removeProperty("-webkit-user-select");
  window.dispatchEvent(new Event("iketerm:drag-end"));
}
