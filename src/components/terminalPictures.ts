// The wiring of pictures into one terminal (IKE-343, docs/terminal-images-spec.md 11.1 and 11.18): the image addon, the
// guard in front of `term.write`, the OSC 1337 veto, the budget, the pasted pictures and the test hook. The decisions
// (what passes, what is evicted) are in src/lib/termImages.ts; this file only calls them. No Tauri import.
import type { IDisposable, Terminal } from "@xterm/xterm";
import { ImageAddon } from "@xterm/addon-image";
import { tr } from "@/lib/i18n";
import { beforeFontChange, images, imagesOn, nextAge, pictures, type ProgramPicture } from "@/lib/terminals";
import { afterParse, gapLines, ownLines, setsRegion, skippedMb } from "@/lib/termFeed";
import {
  IIP_BYTES_MAX,
  LIMIT_MIN,
  MAX_PICTURES,
  NOTICE_TEXT,
  PASTE_TEXT,
  PIXEL_LIMIT,
  PictureGuard,
  TERMINAL_BYTES,
  USAGE_UNIT,
  APP_BYTES,
  cellsOf,
  fitBudget,
  growLimit,
  noticeQueue,
  tabShares,
  iipCheck,
  addonStore,
  limitUnits,
  planPaste,
  terminalCost,
  thumbCells,
  type AddonStore,
  type BudgetTerminal,
  type Grid,
  type Notice,
  type PastedPicture,
} from "@/lib/termImages";

/** What the larger view shows: one picture, drawn at its own size on the canvas it is given. */
/** `draw` sizes the canvas to the picture, then draws it; it returns false when the picture is no longer held (evicted, or scrolled out): nothing was drawn. */
export type ViewItem = { key: string; at: number; width: number; height: number; draw: (canvas: HTMLCanvasElement) => boolean };
/** What the strip draws: a copy, so React sees a change when a picture is added, dropped or hidden. */
export type Strip = {
  pasted: PastedPicture<ImageBitmap>[];
  notices: string[];
  cell: { width: number; height: number };
  grid: { cols: number; rows: number };
};
export type HeldPicture = { tab: string; source: "program" | "pasted"; cols: number; rows: number; bytes: number; sha256: string | null };

/** The addon's own limit is a backstop at twice the budget; `fitBudget` evicts first (11.1 decision 6). */
const BACKSTOP = (2 * TERMINAL_BYTES) / USAGE_UNIT;
const NOTICES_MAX = 3;
/** Notices waiting to be written, queued and held together: past it the extra ones are dropped (a flood of refused pictures). */
const NOTICES_HELD_MAX = 64;

const instances = new Map<string, TerminalImages>();

/** One snapshot of every tab first, then each tab lowers its own limit: the order of the tabs changes nothing. */
beforeFontChange.add((nextFont) => {
  const shares = tabShares(
    [...pictures].map(([tab, p]) => budgetInput(tab, p)),
    TERMINAL_BYTES,
    APP_BYTES,
  );
  for (const [tab, t] of instances) {
    try {
      t.lowerFor(nextFont, shares.get(tab) ?? 0);
    } catch {
      // one tab's failure must not skip the others
    }
  }
});

/** What `fitBudget` reads for one terminal; the hook's `total` reads the same through `terminalCost`. */
function budgetInput(tab: string, p: { program: ProgramPicture[]; pasted: PastedPicture<ImageBitmap>[] }): BudgetTerminal {
  return {
    tab,
    usage: (images.get(tab)?.storageUsage ?? 0) * USAGE_UNIT,
    pictures: [
      ...p.program.map((e) => ({ at: e.at, source: "program" as const, bytes: e.bytes })),
      ...p.pasted.map((x) => ({ at: x.at, source: "pasted" as const, bytes: x.bytes, evicted: x.evicted })),
    ],
  };
}

/** Applies `fitBudget` to every terminal of the app: the oldest picture of a terminal, then of the app, is evicted. */
function runBudget() {
  try {
    fit();
  } finally {
    for (const t of instances.values()) t.noteUsage(); // what the budget saw: a later rise is a render's doing
  }
}

function fit() {
  const { evict, limits } = fitBudget([...pictures].map(([tab, p]) => budgetInput(tab, p)));
  if (evict.length === 0 && limits.length === 0) return;
  const lost = new Map<string, number>();
  const hit = new Set<string>();
  for (const ev of evict) {
    const p = pictures.get(ev.tab);
    if (!p) continue;
    hit.add(ev.tab);
    const program = p.program.find((e) => e.at === ev.at);
    if (program) {
      lost.set(ev.tab, (lost.get(ev.tab) ?? 0) + program.bytes);
      instances.get(ev.tab)?.drop(program);
      continue;
    }
    const pasted = p.pasted.find((x) => x.at === ev.at);
    if (pasted && !pasted.evicted) {
      pasted.evicted = true;
      pasted.handle.close();
    }
  }
  // A lower limit makes the addon drop its oldest pictures at once; the backstop goes back right after.
  const touched = new Set<string>();
  const setLimit = (tab: string, bytes: number) => {
    const addon = images.get(tab);
    if (!addon) return;
    addon.storageLimit = limitUnits(bytes);
    touched.add(tab);
  };
  for (const l of limits) setLimit(l.tab, l.bytes);
  for (const [tab, bytes] of lost) {
    if (limits.some((l) => l.tab === tab)) continue;
    setLimit(tab, Math.max(LIMIT_MIN, (images.get(tab)?.storageUsage ?? 0) * USAGE_UNIT - bytes));
  }
  for (const tab of touched) {
    const addon = images.get(tab);
    if (addon) addon.storageLimit = BACKSTOP;
    instances.get(tab)?.probe(); // the addon drops its own oldest: a listed picture it took is no longer there
  }
  for (const tab of hit) instances.get(tab)?.evicted();
}

export class TerminalImages {
  /** Text tiles of the strip (translated), at most NOTICES_MAX, newest last. */
  notices: string[] = [];
  readonly #term: Terminal;
  readonly #id: string;
  readonly #onChange: (strip: Strip) => void;
  readonly #guard = new PictureGuard();
  #addon: ImageAddon | null = null;
  /** The addon's picture table, read-only (`addonStore`); null when no addon is loaded. */
  #store: AddonStore | null = null;
  /** The addon loaded but its private shape is not the pinned version's: pictures stay off for good. */
  #broken = false;
  #veto: IDisposable | null = null;
  #csi: IDisposable | null = null;
  readonly #own: IDisposable[] = [];
  /** Notices the veto raised while parsing, then held until the write queue drains. */
  readonly #notes = noticeQueue(NOTICES_HELD_MAX);
  /** Whether the normal screen has a scroll region: below one, a line written at the last row would be overwritten. */
  #region = false;
  #disposed = false;
  /** The addon's usage when the budget last looked, in units of USAGE_UNIT; a render that raises it asks for another run. */
  #seen = 0;
  #watching = false;
  readonly #onSetting = () => this.#sync();
  /**
   * A font change makes the addon rescale each picture on its next draw, from the cell size it was stored at, and keep
   * the copy next to it without checking the limit (a hidden tab does so on its first show). The limit goes down
   * before that, to this tab's `share` over the worst factor (growLimit), so the addon evicts its oldest first; the
   * backstop goes back at once, and the next budget run sees what is left. A picture still decoding is stored at
   * whichever size is current when the decode ends, so both sizes count and it is recorded at the new one.
   */
  lowerFor(nextFont: number, share: number) {
    const addon = this.#addon;
    const p = pictures.get(this.#id);
    if (!addon || !p || this.#disposed) return;
    addon.storageLimit = limitUnits(
      growLimit(
        share,
        p.program.map((e) => e.fontSize),
        nextFont,
      ),
    );
    addon.storageLimit = BACKSTOP;
    for (const e of p.program) if (e.bytes === 0) e.fontSize = nextFont;
    const before = p.program.length;
    this.probe();
    this.noteUsage();
    if (pictures.get(this.#id)?.program.length !== before) this.evicted();
    else this.#emit();
  }

  constructor(term: Terminal, id: string, onChange: (strip: Strip) => void) {
    this.#term = term;
    this.#id = id;
    this.#onChange = onChange;
    pictures.set(id, { program: [], pasted: [] });
    instances.set(id, this);
  }

  /** After `term.open`: the veto is registered at once (a picture with the setting off still earns its line), the addon if the setting is on. */
  start() {
    this.#handlers();
    this.#sync();
    window.addEventListener("iketerm:images", this.#onSetting);
    // These only watch (`false` lets xterm do its work): xterm does not tell its scroll region.
    const normal = () => this.#term.buffer.active.type === "normal";
    const reset = () => {
      if (normal()) this.#region = false;
      return false;
    };
    this.#own.push(
      this.#term.parser.registerCsiHandler({ final: "r" }, (params) => {
        if (normal()) this.#region = setsRegion(params, this.#term.rows) ?? this.#region;
        return false;
      }),
      this.#term.parser.registerCsiHandler({ intermediates: "!", final: "p" }, reset),
      this.#term.parser.registerEscHandler({ final: "c" }, () => (this.#region = false)),
      this.#term.onResize(() => (this.#region = false)),
      this.#term.onResize(() => this.#emit()),
      this.#term.onRender(() => this.#watch()),
      this.#term.buffer.onBufferChange(() => {
        // The addon erases the alternate screen's pictures on the switch back.
        if (this.#term.buffer.active.type === "normal") for (const e of (pictures.get(this.#id)?.program ?? []).filter((x) => x.alt)) this.drop(e);
        this.#emit();
      }),
    );
  }

  /**
   * The addon can grow after a picture is stored: when it draws one at a cell size other than the one it was made at, it
   * keeps a second, rescaled canvas, and `storageUsage` counts both (ImageRenderer._rescaleImage, found by the e2e of
   * AC51: two such copies put one terminal 1.7 MB over 64 MiB with no event of ours to see it). The budget therefore
   * looks again after a render when the usage went up. A microtask, so the addon's own render handler has run first.
   */
  #watch() {
    if (this.#watching || !this.#addon) return;
    this.#watching = true;
    queueMicrotask(() => {
      this.#watching = false;
      const addon = this.#addon;
      if (this.#disposed || !addon) return;
      if (addon.storageUsage > this.#seen) {
        runBudget();
        this.probe();
        this.#emit();
      }
      this.noteUsage();
    });
  }

  noteUsage() {
    this.#seen = this.#addon?.storageUsage ?? 0;
  }

  #emit() {
    if (this.#disposed) return;
    const g = this.grid();
    this.#onChange({
      pasted: [...(pictures.get(this.#id)?.pasted ?? [])],
      notices: this.notices,
      cell: { width: g.cellWidth, height: g.cellHeight },
      grid: { cols: g.cols, rows: g.rows },
    });
  }

  // ---- the stream -------------------------------------------------------------------------------------------------

  /** Everything the host sends goes through here before `write`. */
  filter(text: string) {
    return this.#guard.feed(text);
  }
  /** The text held back at the end of a stream (a lone ESC, the start of a mark). */
  flush() {
    return this.#guard.flush();
  }
  /** Whether what `filter` has let through leaves no escape sequence open. */
  get clean() {
    return this.#guard.clean;
  }
  /**
   * Writes a chunk of text the guard let through, then calls `done`. Its notices and the veto's are held until
   * `mayTell`: nothing of the stream waits and no sequence is open, so a notice never splits a line or a sequence.
   */
  write(out: string, notices: Notice[], mayTell: () => boolean, done: () => void) {
    this.#term.write(
      out,
      afterParse(out.length, () => {
        try {
          this.#settled(notices, mayTell);
        } catch {
          // xterm calls this before it moves on: a throw here would stop this terminal's output for good
        } finally {
          done();
        }
      }),
    );
  }

  #settled(own: Notice[], mayTell: () => boolean) {
    if (this.#disposed) return;
    this.#notes.settle(own);
    if (this.#measure()) this.#reconcile();
    if (mayTell()) this.#tell();
  }

  #tell() {
    const shown = this.#notes.take();
    if (shown.length > 0) this.#notices(shown);
  }

  /**
   * Says where output was skipped (the feed calls it once the skipped part's state is parsed), with that part's
   * notices. `line`: a Shell tab. In its normal screen, with no scroll region, the words are a line at the last row;
   * else a tile, and nothing is written.
   */
  skipped(chars: number, notices: Notice[], line: boolean, mayTell: () => boolean) {
    if (this.#disposed) return;
    const text = tr("[đã bỏ qua {size} MB đầu ra: chương trình in nhanh hơn terminal đọc kịp]", { size: skippedMb(chars) });
    this.#notes.settle(notices);
    const buf = this.#term.buffer.active;
    if (line && buf.type === "normal" && !this.#region) {
      const blank = !buf.getLine(buf.baseY + this.#term.rows - 1)?.translateToString(true);
      this.#term.write(gapLines([text, ...this.#notes.take().map((n) => tr(NOTICE_TEXT[n]))], blank));
    } else {
      this.tile(text);
      if (mayTell()) this.#tell();
    }
  }

  /** All the held notices at once: one write, so the cursor is read once and no blank line falls between them. */
  #notices(list: Notice[]) {
    const texts = list.map((n) => tr(NOTICE_TEXT[n]));
    const buf = this.#term.buffer.active;
    // A full-screen program repaints over a line, and ESC 7 / ESC 8 would overwrite its own saved cursor: tiles instead.
    if (buf.type === "alternate") for (const text of texts) this.tile(text);
    else this.#term.write(ownLines(texts, buf.cursorX));
  }

  /** A text tile of the strip. */
  tile(text: string) {
    this.notices = [...this.notices, text].slice(-NOTICES_MAX);
    this.#emit();
  }
  closeNotice(index: number) {
    this.notices = this.notices.filter((_, i) => i !== index);
    this.#emit();
  }
  /** The budget dropped a picture of this terminal: one line in the strip, not added again while shown. */
  evicted() {
    const text = tr("[ảnh cũ đã bỏ để giữ bộ nhớ]");
    if (!this.notices.includes(text)) this.tile(text);
    else this.#emit();
  }

  // ---- the addon --------------------------------------------------------------------------------------------------

  /**
   * The cell size is read live, from the screen the renderer sized: the same 80 columns are 640 px under WebGL and
   * 672 px under the DOM renderer, and the addon sizes a picture from this pane (11.18 b).
   */
  grid(): Grid {
    const screen = this.#term.element?.querySelector<HTMLElement>(".xterm-screen");
    const { cols, rows } = this.#term;
    return {
      cols,
      rows,
      cellWidth: parseFloat(screen?.style.width ?? "") / cols,
      cellHeight: parseFloat(screen?.style.height ?? "") / rows,
    };
  }

  #sync() {
    if (this.#disposed) return;
    if (imagesOn() && !this.#addon && !this.#broken) this.#load();
    else if (!imagesOn() && this.#addon) this.#unload();
  }

  #load() {
    const addon = new ImageAddon({
      sixelSupport: false,
      enableSizeReports: false,
      pixelLimit: PIXEL_LIMIT,
      iipSizeLimit: IIP_BYTES_MAX,
      storageLimit: BACKSTOP,
      showPlaceholder: true,
    });
    this.#term.loadAddon(addon);
    const store = addonStore(addon);
    if (!store) {
      // Not the version this was written for: no pictures, the same path as the setting off.
      addon.dispose();
      this.#broken = true;
      this.#handlers();
      return;
    }
    this.#addon = addon;
    this.#store = store;
    images.set(this.#id, addon);
    this.#handlers(); // the new addon's handlers are newer than ours: ours must come after them
  }

  #unload() {
    this.#addon?.dispose();
    this.#addon = null;
    this.#store = null;
    images.delete(this.#id);
    this.#handlers();
    const p = pictures.get(this.#id);
    if (p) for (const e of p.program.slice()) this.drop(e); // a copy: drop() splices the list
    this.hide();
  }

  /** The newest handler runs first, so both are registered again after every `loadAddon` (11.18 c). */
  #handlers() {
    this.#veto?.dispose();
    this.#csi?.dispose();
    this.#veto = this.#term.parser.registerOscHandler(1337, (data) => this.#vet(data));
    // XTSMGRAPHICS (`CSI ? … S`) is answered by the addon whatever SIXEL says, and one form reports the pane's size: swallow it.
    this.#csi = this.#addon ? this.#term.parser.registerCsiHandler({ prefix: "?", final: "S" }, () => true) : null;
  }

  /** `false` lets the addon draw. Only a strict pass does; everything else, and any error, is vetoed. */
  #vet(data: string): boolean {
    try {
      const check = iipCheck(data, this.grid(), this.#addon !== null);
      if (check.verdict === "pass") {
        const store = this.#store;
        if (!store) return true;
        // The addon holds at most MAX_PICTURES: past it nothing is drawn (no cursor move, no reply) until some leave the scrollback.
        if (store.count() >= MAX_PICTURES) {
          this.#notes.queue("tooMany");
          return true;
        }
        // The parser waits for the addon's decode, so no other picture is stored before this one: its id is the next.
        this.#anchor(store.nextId());
        return false;
      }
      if (check.verdict !== "refuse") this.#notes.queue(check.verdict === "off" && this.#broken ? "noAddon" : check.verdict);
      return true;
    } catch {
      return true;
    }
  }

  /** Where the addon will put the picture's top-left cell: the cursor, read now, inside the handler (11.1 decision 13). */
  #anchor(id: number) {
    const p = pictures.get(this.#id);
    const store = this.#store;
    if (!p || !store) return;
    // The parser has waited for every earlier picture, so each is stored by now or never will be (its decode failed, or it
    // was over the pixel limit): drop all those, which keeps the registry at the addon's count plus this one.
    this.#forget(p.program.filter((x) => !store.live(x.id)));
    const buf = this.#term.buffer.active;
    const alt = buf.type === "alternate";
    const entry: ProgramPicture = {
      at: nextAge(),
      source: "program",
      id,
      bytes: 0,
      x: buf.cursorX,
      y: buf.baseY + buf.cursorY,
      alt,
      fontSize: this.#term.options.fontSize ?? 0,
      marker: alt ? null : (this.#term.registerMarker(0) ?? null),
      width: 0,
      height: 0,
    };
    entry.marker?.onDispose(() => this.drop(entry)); // its line left the scrollback
    p.program.push(entry);
  }

  #row(e: ProgramPicture): number {
    return e.alt ? e.y : e.marker && !e.marker.isDisposed ? e.marker.line : -1;
  }

  /** Whether the lookups of this entry address the buffer that is on screen. */
  #inView(e: ProgramPicture) {
    return e.alt === (this.#term.buffer.active.type === "alternate");
  }

  /** Forgets a program picture (the addon keeps or loses its pixels by its own rules). */
  drop(e: ProgramPicture) {
    const list = pictures.get(this.#id)?.program;
    const i = list?.indexOf(e) ?? -1;
    if (list && i >= 0) list.splice(i, 1);
    const marker = e.marker;
    e.marker = null;
    if (marker && !marker.isDisposed) marker.dispose();
  }

  /** Forgets many program pictures at once: one pass over the list, however many go. */
  #forget(gone: ProgramPicture[]) {
    const p = pictures.get(this.#id);
    if (!p || gone.length === 0) return;
    const set = new Set(gone);
    p.program = p.program.filter((x) => !set.has(x));
    for (const e of gone) {
      const marker = e.marker;
      e.marker = null;
      if (marker && !marker.isDisposed) marker.dispose();
    }
  }

  /** Reads each new picture once: the size of what the addon stored (`orig`), or drops the entry if the addon holds nothing under its id. */
  #measure(): boolean {
    const p = pictures.get(this.#id);
    const store = this.#store;
    if (!p || !store) return false;
    const fresh = p.program.filter((e) => e.bytes === 0);
    const gone: ProgramPicture[] = [];
    for (const e of fresh) {
      const size = store.size(e.id);
      if (!size) gone.push(e);
      else {
        e.bytes = size.width * size.height * 4;
        e.width = size.width;
        e.height = size.height;
      }
    }
    this.#forget(gone);
    return fresh.length > 0;
  }

  /** Drops the listed pictures the addon no longer holds: one table lookup each, no copy of any picture. The list is at most the addon's count plus one. */
  probe() {
    const p = pictures.get(this.#id);
    const store = this.#store;
    if (!p || !store) return;
    this.#forget(p.program.filter((e) => e.bytes !== 0 && !store.live(e.id)));
  }

  #reconcile() {
    this.probe();
    runBudget();
    this.#emit();
  }

  // ---- pasted pictures --------------------------------------------------------------------------------------------

  /**
   * After the save returned a path. The size comes from the header before any pixel is allocated (AC50); a picture that
   * cannot be decoded, or that is not one, draws nothing and says nothing (AC55). The bytes are not kept.
   */
  async paste(bytes: Uint8Array, mime: string): Promise<void> {
    if (!imagesOn() || this.#disposed) return;
    const plan = planPaste(bytes, mime);
    if (!plan.ok) {
      if (plan.reason === "pixels") this.tile(tr(PASTE_TEXT.pixels));
      return;
    }
    let sha256: string;
    let bitmap: ImageBitmap;
    try {
      const copy = new Uint8Array(bytes); // a plain ArrayBuffer for the digest and the Blob
      sha256 = [...new Uint8Array(await crypto.subtle.digest("SHA-256", copy))].map((b) => b.toString(16).padStart(2, "0")).join("");
      bitmap = await createImageBitmap(new Blob([copy], { type: mime }));
    } catch {
      return;
    }
    const p = pictures.get(this.#id);
    if (this.#disposed || !p || !imagesOn()) return bitmap.close();
    if (bitmap.width * bitmap.height > PIXEL_LIMIT) {
      bitmap.close();
      this.tile(tr(PASTE_TEXT.pixels));
      return;
    }
    p.pasted.push({
      at: nextAge(),
      source: "pasted",
      bytes: bitmap.width * bitmap.height * 4,
      sha256,
      width: bitmap.width,
      height: bitmap.height,
      handle: bitmap,
    });
    // Placeholders of dropped pictures are bounded too.
    while (p.pasted.length > MAX_PICTURES) {
      const i = p.pasted.findIndex((x) => x.evicted);
      if (i < 0) break;
      p.pasted.splice(i, 1);
    }
    runBudget();
    this.#emit();
  }

  /** "Ẩn ảnh đã dán": releases every pasted picture and clears the strip. */
  hide() {
    const p = pictures.get(this.#id);
    if (p) {
      for (const x of p.pasted) x.handle.close();
      p.pasted = [];
    }
    this.notices = [];
    this.#emit();
  }

  // ---- the larger view --------------------------------------------------------------------------------------------

  /** Every picture still held, oldest first: the pasted ones and the program's that still read at their anchor. */
  viewItems(): ViewItem[] {
    const p = pictures.get(this.#id);
    if (!p) return [];
    const items: ViewItem[] = [];
    for (const x of p.pasted) {
      if (x.evicted) continue;
      items.push({
        key: `p${x.at}`,
        at: x.at,
        width: x.width,
        height: x.height,
        draw: (c) => {
          c.width = x.width;
          c.height = x.height;
          if (x.evicted) return false;
          try {
            c.getContext("2d")?.drawImage(x.handle, 0, 0);
            return true;
          } catch {
            return false; // the bitmap was closed by the budget while the view was open
          }
        },
      });
    }
    // Built from the registry; the addon's own bitmap is looked up only when a picture is drawn, and never copied or kept.
    this.probe();
    for (const e of p.program) {
      if (e.bytes === 0 || !this.#inView(e)) continue;
      items.push({
        key: `g${e.at}`,
        at: e.at,
        width: e.width,
        height: e.height,
        draw: (c) => {
          c.width = e.width;
          c.height = e.height;
          const source = this.#store?.bitmap(e.id);
          if (!source) return false;
          try {
            c.getContext("2d")?.drawImage(source as CanvasImageSource, 0, 0);
            return true;
          } catch {
            return false; // the addon evicted it and closed its bitmap while the view was open
          }
        },
      });
    }
    return items.sort((a, b) => a.at - b.at);
  }

  /**
   * The program picture under the mouse, when the program has not turned mouse tracking on. A hover reads the registry
   * only; a click (`confirm`) also asks the addon whether it still holds the picture, and drops stale entries.
   */
  pictureAt(e: MouseEvent, confirm = false): ProgramPicture | null {
    const p = pictures.get(this.#id);
    if (!this.#addon || !p || p.program.length === 0 || this.#term.modes.mouseTrackingMode !== "none") return null;
    const screen = this.#term.element?.querySelector<HTMLElement>(".xterm-screen");
    if (!screen) return null;
    const g = this.grid();
    const rect = screen.getBoundingClientRect();
    const col = Math.floor((e.clientX - rect.left) / g.cellWidth);
    const row = this.#term.buffer.active.viewportY + Math.floor((e.clientY - rect.top) / g.cellHeight);
    for (let i = p.program.length - 1; i >= 0; i--) {
      const x = p.program[i];
      const top = this.#row(x);
      if (top < 0 || x.bytes === 0 || !this.#inView(x)) continue;
      if (col >= x.x && col < x.x + cellsOf(x.width, g.cellWidth) && row >= top && row < top + cellsOf(x.height, g.cellHeight)) {
        if (confirm && !this.#store?.live(x.id)) {
          this.probe();
          return null;
        }
        return x;
      }
    }
    return null;
  }

  // ---- the test hook (11.4 item 6) -------------------------------------------------------------------------------

  /** Oldest first within this tab; `at` lets the hook order pictures across tabs. */
  held(): (HeldPicture & { at: number })[] {
    const p = pictures.get(this.#id);
    if (!p) return [];
    const g = this.grid();
    const out: (HeldPicture & { at: number })[] = [];
    for (const x of p.pasted) {
      if (x.evicted) continue;
      const t = thumbCells(x.width, x.height, { width: g.cellWidth, height: g.cellHeight }, g);
      out.push({ at: x.at, tab: this.#id, source: "pasted", cols: t.cols, rows: t.rows, bytes: x.bytes, sha256: x.sha256 });
    }
    for (const e of p.program) {
      const size = this.#store?.size(e.id);
      const width = size?.width ?? 0;
      const height = size?.height ?? 0;
      // The size it was drawn at, not what the grid still shows: 0.9.0 clips a picture on screen and keeps it whole in storage.
      out.push({
        at: e.at,
        tab: this.#id,
        source: "program",
        cols: cellsOf(width, g.cellWidth),
        rows: cellsOf(height, g.cellHeight),
        bytes: e.bytes,
        sha256: null,
      });
    }
    return out.sort((a, b) => a.at - b.at);
  }

  /** The addon's real count and `storageUsage` (units of USAGE_UNIT bytes, as the addon reports it), for the test hook; null with no addon. */
  addonState(): { pictures: number; usage: number } | null {
    return this.#addon && this.#store ? { pictures: this.#store.count(), usage: this.#addon.storageUsage } : null;
  }

  /** What `fitBudget` reads: max(program entries' charges, the addon's usage) plus the pasted pictures. */
  total(): number {
    const p = pictures.get(this.#id);
    return p ? terminalCost(budgetInput(this.#id, p)) : 0;
  }

  dispose() {
    if (this.#disposed) return;
    window.removeEventListener("iketerm:images", this.#onSetting);
    const p = pictures.get(this.#id);
    if (p) for (const x of p.pasted) x.handle.close();
    for (const e of p?.program.slice() ?? []) this.drop(e); // a copy: drop() splices the list
    this.#disposed = true;
    for (const d of this.#own) d.dispose();
    this.#veto?.dispose();
    this.#csi?.dispose();
    this.#addon?.dispose();
    this.#addon = null;
    this.#store = null;
    pictures.delete(this.#id);
    images.delete(this.#id);
    instances.delete(this.#id);
  }
}

// Only in a dev build (the e2e runs on the Vite server): what the tests read.
if (import.meta.env.DEV) {
  const pick = (tab?: string) => [...instances].filter(([id]) => tab === undefined || id === tab).map(([, t]) => t);
  (window as unknown as Record<string, unknown>).__ikeTermImages = {
    // oldest first across the app (11.4 item 6)
    held: (tab?: string) =>
      pick(tab)
        .flatMap((t) => t.held())
        .sort((a, b) => a.at - b.at)
        .map(({ at: _at, ...h }) => h),
    total: (tab?: string) => pick(tab).reduce((n, t) => n + t.total(), 0),
    // What the addon really holds (its own picture table), not the registry: `usage` is `addon.storageUsage`, in units of 10^6 bytes.
    addon: (tab?: string) => {
      const states = pick(tab)
        .map((t) => t.addonState())
        .filter((x) => x !== null);
      return states.length === 0 ? null : { pictures: states.reduce((n, x) => n + x.pictures, 0), usage: states.reduce((n, x) => n + x.usage, 0) };
    },
  };
}
