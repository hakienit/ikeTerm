import type { Terminal } from "@xterm/xterm";
import type { SearchAddon } from "@xterm/addon-search";

/** Live terminals by tab id, so the app can read a selection or paste into a tab. */
export const terminals = new Map<string, Terminal>();

/** Search addon of each live terminal, by tab id. */
export const searches = new Map<string, SearchAddon>();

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
}
