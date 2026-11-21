/**
 * What the preview's parts share: its tabs and what it read of a file, the kinds and their views, and the queue
 * of files sent from terminals.
 */
import type { PreviewKind } from "@/lib/preview";

export type PreviewTab = { id: string; path: string; line: number | null };

export type Saved = { tabs: PreviewTab[]; active: string | null };

export type FileInfo = { size: number; modified: number | null; text: string | null; truncated: boolean };

export const TABS_KEY = "iketerm.previewTabs";

export const isMac = navigator.platform.startsWith("Mac");

export const load = (): Saved => {
  try {
    const s = JSON.parse(localStorage.getItem(TABS_KEY) ?? "") as Saved;
    if (Array.isArray(s.tabs)) return s;
  } catch {
    /* nothing saved yet */
  }
  return { tabs: [], active: null };
};

/** Files sent from a terminal, waiting for the panel: it may be closed when one is clicked. */
export const pending: { path: string; line: number | null }[] = [];

/** Shows the file at the absolute `path` (at `line`) in ikePreview; the app opens the panel if it is closed. */
export function preview(path: string, line: number | null = null) {
  pending.push({ path, line });
  window.dispatchEvent(new Event("iketerm:preview"));
}

export const KIND_NAME: Record<PreviewKind, string> = {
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
export const MODES: Partial<Record<PreviewKind, string[]>> = {
  md: ["Xem", "Mã nguồn"],
  json: ["Cây", "Mã nguồn"],
  csv: ["Bảng", "Mã nguồn"],
  html: ["Xem", "Mã nguồn"],
  log: ["Theo đuôi", "Từ đầu"],
  diff: ["Gộp", "Hai cột"],
};

export const baseName = (p: string) => p.split(/[/\\]/).pop() ?? p;
