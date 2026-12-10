/** What the update card and the Settings row show. Pure: the updater itself lives in `src/app/updater.ts`. */
export type UpdateState =
  | { phase: "none" }
  | { phase: "found"; version: string; current: string }
  /** `total` is null while the size is unknown. */
  | { phase: "downloading"; version: string; current: string; done: number; total: number | null }
  | { phase: "installing"; version: string; current: string }
  | { phase: "error"; version: string; current: string; error: string };

/** The events of the updater plugin's download. */
export type DownloadEvent =
  { event: "Started"; data: { contentLength?: number | null } } | { event: "Progress"; data: { chunkLength: number } } | { event: "Finished" };

/** Whole percent, or null while the total is unknown. */
export function percent(done: number, total: number | null): number | null {
  return total && total > 0 ? Math.min(100, Math.round((done / total) * 100)) : null;
}

const KB = 1024;
const MB = KB * KB;

/** "41 / 66 MB", or "12 MB" while the total is unknown. One unit for both numbers, chosen by the total. */
export function sizeText(done: number, total: number | null): string {
  const mb = (total ?? done) >= MB;
  const n = (v: number) => (mb ? (v >= 10 * MB || v === 0 ? String(Math.round(v / MB)) : (v / MB).toFixed(1)) : String(Math.round(v / KB)));
  const unit = mb ? "MB" : "KB";
  return total ? `${n(done)} / ${n(total)} ${unit}` : `${n(done)} ${unit}`;
}

/** The state after one download event. The end of the download is the start of the install. */
export function onDownload(s: UpdateState, e: DownloadEvent): UpdateState {
  if (s.phase !== "downloading") return s;
  if (e.event === "Started") return { ...s, done: 0, total: e.data.contentLength ?? null };
  if (e.event === "Progress") return { ...s, done: s.done + e.data.chunkLength };
  return { phase: "installing", version: s.version, current: s.current };
}
