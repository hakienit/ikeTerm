// Pictures in the terminal (IKE-343, docs/terminal-images-spec.md section 11). Pure: no DOM, no xterm, no Tauri.
// The page asks this module four things: what to cut from the stream (PictureGuard), whether an inline image may
// reach the addon (iipVerdict), how big a picture really is (imageSize), and what to evict (fitBudget).
// The Vietnamese texts are plain constants; the component wraps them for translation.

export const PIXEL_LIMIT = 6_000_000;
export const TERMINAL_BYTES = 64 * 1024 * 1024;
export const APP_BYTES = 192 * 1024 * 1024;
export const SEQUENCE_LIMIT = 8 * 1024 * 1024;
/**
 * The most decoded bytes an inline image may carry (`size=`), and the addon's own `iipSizeLimit`. Kept below what the
 * core hands to a handler: past 10 000 000 UTF-16 units the core skips every handler of a string, ours included, and the
 * addon then draws what the veto never saw, so the addon's limit must refuse it first (7 000 000 bytes are 9.33 M base64
 * characters). The page's own cut is the guard's SEQUENCE_LIMIT, which is lower still. Every writer of program bytes
 * must go through `filter` (src/components/terminalPictures.ts): a write that skips the guard skips the cut.
 */
export const IIP_BYTES_MAX = 7_000_000;
export const PASTE_FILE_MAX = 50 * 1024 * 1024;
export const PASTED_MAX = { cols: 20, rows: 6 };
export const MAX_PICTURES = 256;
/** A drawn picture may be this many panes tall (the addon scrolls one row at a time). */
export const TALL_PANES = 4;
export const MIN_CHARGE = 64 * 1024;
/** Bytes in one unit of the addon's `storageUsage` and `storageLimit`. */
export const USAGE_UNIT = 1e6;
/** The setter of `storageLimit` accepts 0.5 to 1000 units. A limit never exceeds the terminal budget, so only the floor is clamped. */
export const LIMIT_MIN = 0.5 * USAGE_UNIT;
/** The host sends this after a replay that held a picture. The same text is a `const` in host/replay.rs. */
export const REPLAY_MARK = "\u001b_iketerm;pictures-not-kept\u001b\\";

export type Notice = "tooBig" | "off" | "notKept" | "noSize" | "tooMany" | "noAddon";
export type Verdict = "pass" | "refuse" | Notice;

export const NOTICE_TEXT: Record<Notice, string> = {
  tooBig: "[ảnh vượt giới hạn: không hiện]",
  off: "[ảnh: đang tắt]",
  notKept: "[ảnh: không giữ lại khi nối lại]",
  noSize: "[ảnh không hiện: thiếu kích thước tệp]",
  /** The addon already holds MAX_PICTURES pictures: nothing is drawn until some leave the scrollback. */
  tooMany: "[quá nhiều ảnh trong terminal: không hiện thêm]",
  /** The installed addon is not the version ikeTerm was built for (its private shape is gone): pictures stay off. */
  noAddon: "[ảnh: bộ vẽ ảnh không dùng được]",
};
export const PASTE_TEXT = {
  /** In the strip, once per refused paste (AC48). */
  pixels: "[ảnh dán vượt giới hạn: chỉ dán đường dẫn]",
  /** The error line; nothing is saved and no path is typed (S12). */
  file: "Ảnh dán quá lớn (trên 50 MB): không dán",
};

// ---------------------------------------------------------------------------------------------------------------
// 1. The guard: a scanner in front of term.write.

// oxlint-disable-next-line no-control-regex -- the core's own control and C1 codes
const RE_GROUND = /[\u001b\u0080-\u009f]/g;
// oxlint-disable-next-line no-control-regex -- the core's own control and C1 codes
const RE_STRING = /[\u001b\u0018\u001a\u0080-\u009f]/g;
// oxlint-disable-next-line no-control-regex -- the core's own control and C1 codes
const RE_OSC = /[\u001b\u0018\u001a\u0007\u0080-\u009f]/g;
// An APC, SOS or PM also ends at any character from U+00A0 on: the core's table has no row for it (error, then ground).
// oxlint-disable-next-line no-control-regex -- the core's own control and C1 codes
const RE_APC = /[\u001b\u0018\u001a\u0080-\uffff]/g;
const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff;
/** The introducers after ESC that open a string: P (DCS), ] (OSC), X (SOS), ^ (PM); `_` (APC) is handled apart. */
const ESC_INTRO = new Set([0x50, 0x5d, 0x58, 0x5e]);
const C1_INTRO = new Set([0x90, 0x98, 0x9d, 0x9e, 0x9f]);
type Kind = "osc" | "dcs" | "apc";
const kindOfEsc = (c: number): Kind => (c === 0x5d ? "osc" : c === 0x50 ? "dcs" : "apc");
const kindOfC1 = (c: number): Kind => (c === 0x9d ? "osc" : c === 0x90 ? "dcs" : "apc");

/**
 * The DCS head states of the core's table: 1 entry, 2 parameters, 3 intermediates, 0 hooked or ignored (data). Until the
 * final byte (0x40 to 0x7e) a character from U+00A0 on ends the DCS (no table row); after it, it is data.
 */
function dcsHead(h: number, c: number): number {
  if (c >= 0x40 && c <= 0x7e) return 0;
  if (c >= 0x20 && c <= 0x2f) return 3;
  if (c >= 0x30 && c <= 0x3f) return h === 1 ? 2 : h === 2 && c <= 0x3b ? 2 : 0;
  return h; // C0 codes and DEL are ignored
}

/**
 * It reads no key and no payload. It follows the core's own terminator rules (11.3) to count the length of every
 * string sequence (OSC, DCS, APC, SOS, PM) in UTF-16 units, the unit of the core's 10 000 000 limit. Past
 * SEQUENCE_LIMIT it writes CAN (the core aborts the sequence), reports "tooBig" once, and lets the rest pass as text.
 * It turns REPLAY_MARK into the "notKept" notice. Everything else passes unchanged.
 * Rules chosen:
 * - The count is of the body after the introducer; the body keeps at most SEQUENCE_LIMIT units, and a surrogate pair
 *   is never split (the cut falls before a high surrogate that would be the last unit).
 * - An APC, SOS or PM ends at a character from U+00A0 on, and a DCS does before its final byte, as the core's does
 *   (the count stops, so such text never shows a false "tooBig").
 * - The mark's own ESC is dropped with it. When that ESC would have ended an open string, or cut an escape sequence,
 *   the core must still see it: `ESC \` goes out in its place (ST: it ends an OSC or DCS with success, an APC with
 *   no effect, and leaves the core in ground, exactly as the ESC alone did). Without it the core would stay inside
 *   the string while the guard counted from ground, and the cut would be skipped (security review, blocker). In
 *   ground nothing is written, so `a<mark>b` gives `ab`. CAN was not chosen: it would abort an OSC, where the ESC ends it.
 * State lives across feed() calls. An ESC, and the start of a text that may be the mark, stay unwritten until the
 * next unit decides; flush() returns them (after it, feed() goes on counting what flush wrote).
 */
export class PictureGuard {
  // "g" ground, "e" after ESC, "i" after ESC and an intermediate, "s" inside a string sequence, "c" inside a CSI.
  #st: "g" | "e" | "i" | "s" | "c" = "g";
  #escHeld = false;
  #kind: Kind = "apc";
  #head = 0;
  #count = 0;
  /** How many units of REPLAY_MARK are held back (0: none; the first held unit pair is the ESC and the underscore). */
  #hold = 0;
  /** The core was not in ground when the last ESC came, so that ESC ended or cut something. */
  #open = false;

  /** In ground with nothing held back: what `feed` has let through leaves no sequence open (the feed cuts only there). */
  get clean() {
    return this.#st === "g";
  }

  feed(text: string): { out: string; notices: Notice[] } {
    const parts: string[] = [];
    const notices: Notice[] = [];
    this.#run(text, parts, notices);
    return { out: parts.length === 1 ? parts[0] : parts.join(""), notices };
  }

  /** The text kept back: a lone ESC, or the start of a possible mark. For the end of a stream and for tests. */
  flush(): string {
    const held = this.#hold;
    const out = (this.#st === "e" && this.#escHeld ? "\u001b" : "") + REPLAY_MARK.slice(0, held);
    if (held > 0) {
      // What was kept back now reaches the core as an APC, so the count goes on from there.
      this.#hold = 0;
      if (REPLAY_MARK.charCodeAt(held - 1) === 0x1b) {
        this.#st = "e";
        this.#escHeld = false;
      } else this.#count = held - 2;
    } else if (this.#st === "e") this.#escHeld = false;
    return out;
  }

  #start(kind: Kind) {
    this.#st = "s";
    this.#kind = kind;
    this.#head = kind === "dcs" ? 1 : 0;
    this.#count = 0;
  }

  /** A C1 code point: it ends whatever is open, and an introducer opens a string. */
  #c1(c: number, out: string[]) {
    out.push(String.fromCharCode(c));
    if (C1_INTRO.has(c)) this.#start(kindOfC1(c));
    else this.#st = c === 0x9b ? "c" : "g";
  }

  /** Past the limit: CAN makes the core abort the sequence; the rest is text. Returns the new position. */
  #cut(text: string, from: number, room: number, out: string[], notices: Notice[]): number {
    let end = from + room;
    if (isHigh(text.charCodeAt(end - 1))) end--;
    if (end > from) out.push(text.slice(from, end));
    out.push("\u0018");
    notices.push("tooBig");
    this.#st = "g";
    return end;
  }

  #run(text: string, out: string[], notices: Notice[]) {
    const n = text.length;
    let i = 0;
    while (i < n) {
      if (this.#hold > 0) {
        // One unit against the mark: no string is built, so a text full of near-marks stays fast.
        const k = this.#hold;
        if (REPLAY_MARK.charCodeAt(k) === text.charCodeAt(i)) {
          i++;
          if (k + 1 === REPLAY_MARK.length) {
            this.#hold = 0;
            this.#st = "g";
            if (this.#open) out.push("\u001b\\");
            notices.push("notKept");
          } else this.#hold = k + 1;
          continue;
        }
        // Not the mark: an ordinary APC. Write its start and read what was held again, then this unit.
        const held = REPLAY_MARK.slice(0, k);
        this.#hold = 0;
        out.push(held.slice(0, 2));
        this.#start("apc");
        this.#run(held.slice(2) + text[i], out, notices);
        i++;
        continue;
      }
      if (this.#st === "g") {
        RE_GROUND.lastIndex = i;
        const m = RE_GROUND.exec(text);
        if (!m) {
          out.push(i === 0 ? text : text.slice(i));
          return;
        }
        if (m.index > i) out.push(text.slice(i, m.index));
        i = m.index + 1;
        const c = text.charCodeAt(m.index);
        if (c === 0x1b) {
          this.#st = "e";
          this.#escHeld = true;
          this.#open = false;
        } else this.#c1(c, out);
      } else if (this.#st === "s") {
        if (this.#head > 0) {
          // A DCS before its final byte: read unit by unit (the head is short in any real sequence).
          const room = SEQUENCE_LIMIT - this.#count;
          let j = i;
          while (
            j < n &&
            this.#head > 0 &&
            j - i < room &&
            text.charCodeAt(j) < 0x80 &&
            text.charCodeAt(j) !== 0x1b &&
            text.charCodeAt(j) !== 0x18 &&
            text.charCodeAt(j) !== 0x1a
          ) {
            this.#head = dcsHead(this.#head, text.charCodeAt(j));
            j++;
          }
          if (j > i) out.push(text.slice(i, j));
          this.#count += j - i;
          i = j;
          if (this.#count >= SEQUENCE_LIMIT) {
            out.push("\u0018");
            notices.push("tooBig");
            this.#st = "g";
            continue;
          }
          if (i >= n) return;
          if (this.#head > 0 && text.charCodeAt(i) >= 0xa0) {
            this.#st = "g"; // no row in the core's table: the DCS ends, and this character is text
            continue;
          }
          if (this.#head === 0) continue;
          // else a terminator at i: the code below handles it
        }
        const room = SEQUENCE_LIMIT - this.#count;
        const re = this.#kind === "osc" ? RE_OSC : this.#kind === "dcs" ? RE_STRING : RE_APC;
        re.lastIndex = i;
        const m = re.exec(text);
        const t = m ? m.index : n;
        if (t - i < room) {
          if (t > i) out.push(text.slice(i, t));
          this.#count += t - i;
          i = t;
          if (!m) return;
          const c = text.charCodeAt(t);
          if (c >= 0xa0) {
            this.#st = "g"; // an APC, SOS or PM ends here; the character is read again as text
            continue;
          }
          i++;
          if (c === 0x1b) {
            this.#st = "e";
            this.#escHeld = true;
            this.#open = true;
          } else if (c >= 0x80) this.#c1(c, out);
          else {
            out.push(text[t]);
            this.#st = "g";
          }
        } else i = this.#cut(text, i, room, out, notices);
      } else {
        const c = text.charCodeAt(i);
        const ch = text[i];
        i++;
        const esc = this.#st === "e" && this.#escHeld ? "\u001b" : "";
        if (c === 0x1b) {
          if (esc) out.push(esc);
          this.#st = "e";
          this.#escHeld = true;
          this.#open = true;
        } else if (c === 0x18 || c === 0x1a) {
          out.push(esc + ch);
          this.#st = "g";
        } else if (c < 0x20 || c === 0x7f) {
          out.push(esc + ch); // executed; the state stays
          this.#escHeld = false;
        } else if (c >= 0x80 && c <= 0x9f) {
          if (esc) out.push(esc);
          this.#st = "g";
          this.#c1(c, out);
        } else if (this.#st === "e" && c === 0x5f) {
          if (esc) this.#hold = 2;
          else out.push(ch);
          this.#start("apc");
        } else if (this.#st === "e" && ESC_INTRO.has(c)) {
          out.push(esc + ch);
          this.#start(kindOfEsc(c));
        } else if (this.#st === "e" && c === 0x5b) {
          out.push(esc + ch);
          this.#st = "c";
        } else if (this.#st === "c") {
          out.push(ch); // a CSI ends at its final byte; a character from U+00A0 on is kept inside it (open is the safe side)
          if (c >= 0x40 && c <= 0x7e) this.#st = "g";
        } else if (c <= 0x2f) {
          out.push(esc + ch);
          this.#st = "i";
        } else {
          out.push(esc + ch);
          this.#st = "g";
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// 2. imageSize: the real size of a picture, read from its header. A lazy reader, so a base64 payload is decoded
// only where the walk looks. Never throws; the walk is bounded.

export type ImageType = "png" | "jpeg" | "gif" | "webp";
export type ImageInfo = { width: number; height: number; type: ImageType };
const MIME: Record<string, ImageType> = { "image/png": "png", "image/jpeg": "jpeg", "image/gif": "gif", "image/webp": "webp" };
const MAX_STEPS = 4096;

type Reader = { length: number; at(i: number): number };
const bytesReader = (b: Uint8Array): Reader => ({ length: b.length, at: (i) => (i >= 0 && i < b.length ? b[i] : -1) });

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const SEXTET = new Uint8Array(128);
for (let k = 0; k < 64; k++) SEXTET[ALPHABET.charCodeAt(k)] = k;

/** `s` must already be strict base64 (alphabet, length a multiple of 4, `=` only at the end). */
function base64Reader(s: string): Reader {
  const pad = s.endsWith("==") ? 2 : s.endsWith("=") ? 1 : 0;
  const length = (s.length / 4) * 3 - pad;
  const v = (k: number) => SEXTET[s.charCodeAt(k)];
  return {
    length,
    at(i) {
      if (i < 0 || i >= length) return -1;
      const g = Math.floor(i / 3) * 4;
      const r = i % 3;
      if (r === 0) return (v(g) << 2) | (v(g + 1) >> 4);
      if (r === 1) return ((v(g + 1) & 15) << 4) | (v(g + 2) >> 2);
      return ((v(g + 2) & 3) << 6) | v(g + 3);
    },
  };
}

/** `n` bytes from `i` as a number, big or little endian; -1 when any byte is past the end. */
function num(r: Reader, i: number, n: number, little: boolean): number {
  let x = 0;
  for (let k = 0; k < n; k++) {
    const b = r.at(i + (little ? n - 1 - k : k));
    if (b < 0) return -1;
    x = x * 256 + b;
  }
  return x;
}
const has = (r: Reader, i: number, bytes: number[]) => bytes.every((b, k) => r.at(i + k) === b);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

function sizePng(r: Reader): ImageInfo | null {
  if (!has(r, 0, [0x89, ...ascii("PNG"), 0x0d, 0x0a, 0x1a, 0x0a]) || num(r, 8, 4, false) !== 13 || !has(r, 12, ascii("IHDR"))) return null;
  const width = num(r, 16, 4, false);
  const height = num(r, 20, 4, false);
  return width > 0 && height > 0 ? { width, height, type: "png" } : null;
}

/** The logical screen, grown to the first frame when that is larger (some decoders do the same). */
function sizeGif(r: Reader): ImageInfo | null {
  if (!has(r, 0, ascii("GIF8")) || (r.at(4) !== 0x37 && r.at(4) !== 0x39) || r.at(5) !== 0x61) return null;
  let width = num(r, 6, 2, true);
  let height = num(r, 8, 2, true);
  const flags = r.at(10);
  if (width < 0 || height < 0 || flags < 0) return null;
  let p = 13 + (flags & 0x80 ? 3 * (1 << ((flags & 7) + 1)) : 0);
  for (let step = 0; step < MAX_STEPS; step++) {
    const b = r.at(p);
    if (b === 0x2c) {
      const [left, top, w, h] = [num(r, p + 1, 2, true), num(r, p + 3, 2, true), num(r, p + 5, 2, true), num(r, p + 7, 2, true)];
      if (h < 0) return null;
      width = Math.max(width, left + w);
      height = Math.max(height, top + h);
      return width > 0 && height > 0 ? { width, height, type: "gif" } : null;
    }
    if (b !== 0x21) return null; // trailer, or not a block
    p += 2;
    let closed = false;
    for (let sub = 0; sub < MAX_STEPS && !closed; sub++) {
      const len = r.at(p);
      if (len < 0) return null;
      p += 1 + len;
      closed = len === 0;
    }
    if (!closed) return null; // too many sub-blocks: the walk would lose its place
  }
  return null;
}

/** Skip every segment by its length (an EXIF thumbnail inside APP1 is never read); take the first SOF. */
function sizeJpeg(r: Reader): ImageInfo | null {
  if (r.at(0) !== 0xff || r.at(1) !== 0xd8) return null;
  let p = 2;
  let fill = 0;
  for (let step = 0; step < MAX_STEPS; step++) {
    while (r.at(p) === 0xff && r.at(p + 1) === 0xff) {
      if (++fill > MAX_STEPS) return null;
      p++; // fill byte
    }
    if (r.at(p) !== 0xff) return null;
    const m = r.at(p + 1);
    if (m <= 0 || m === 0xd9 || m === 0xda) return null; // stuffed, EOI, or SOS before any SOF
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) {
      p += 2;
      continue;
    }
    const len = num(r, p + 2, 2, false);
    if (len < 2) return null;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      if (len < 8) return null;
      const height = num(r, p + 5, 2, false);
      const width = num(r, p + 7, 2, false);
      return width > 0 && height > 0 ? { width, height, type: "jpeg" } : null;
    }
    p += 2 + len;
  }
  return null;
}

function sizeWebp(r: Reader): ImageInfo | null {
  if (!has(r, 0, ascii("RIFF")) || !has(r, 8, ascii("WEBP"))) return null;
  let width = -1;
  let height = -1;
  if (has(r, 12, ascii("VP8X"))) {
    width = num(r, 24, 3, true) + 1;
    height = num(r, 27, 3, true) + 1;
  } else if (has(r, 12, ascii("VP8L")) && r.at(20) === 0x2f) {
    const bits = num(r, 21, 4, true);
    if (bits >= 0) {
      width = (bits & 0x3fff) + 1;
      height = ((bits >>> 14) & 0x3fff) + 1;
    }
  } else if (has(r, 12, ascii("VP8 ")) && has(r, 23, [0x9d, 0x01, 0x2a])) {
    width = num(r, 26, 2, true) & 0x3fff;
    height = num(r, 28, 2, true) & 0x3fff;
  }
  return width > 0 && height > 0 ? { width, height, type: "webp" } : null;
}

function sizeOf(r: Reader): ImageInfo | null {
  return sizePng(r) ?? sizeGif(r) ?? sizeJpeg(r) ?? sizeWebp(r);
}

/** The declared size of a PNG, GIF, JPEG or WebP, or null (unknown type, no SOF, cut short). `mime`, when given, must match the header. */
export function imageSize(bytes: Uint8Array, mime?: string): ImageInfo | null {
  try {
    const info = sizeOf(bytesReader(bytes));
    if (info && mime !== undefined && MIME[mime.toLowerCase()] !== info.type) return null;
    return info;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// 3. The verdict on an inline image (OSC 1337). It returns "pass" (the addon may draw) only for a strict form;
// every other path refuses. A throw refuses too.

/**
 * What the verdict needs of the pane. All four are required and must be read LIVE: the same 80 columns are 640 px
 * wide under the WebGL renderer and 672 px under the DOM one (S0''), and the addon sizes a picture from the pane it
 * draws in, so a stale cell size gives a wrong verdict. Without a positive cell size every picture is refused.
 */
export type Grid = {
  cols: number;
  rows: number;
  /** CSS pixels of one cell. */
  cellWidth: number;
  cellHeight: number;
};
export type Reason =
  | "ok"
  | "off"
  | "error"
  | "not-file"
  | "multipart"
  | "no-body"
  | "head"
  | "key"
  | "duplicate"
  | "value"
  | "name"
  | "dimension"
  | "inline"
  | "base64"
  | "type"
  | "no-size"
  | "too-large"
  | "pixels"
  | "too-wide"
  | "too-tall"
  | "zero-size"
  | "no-cell-size";
/** `drawn` (only on a pass or a size refusal): the pixels the addon would draw, floored, ported from its `_resize`. */
export type Check = { verdict: Verdict; reason: Reason; drawn?: { width: number; height: number } };

const KEYS = new Set(["name", "size", "width", "height", "preserveAspectRatio", "inline"]);
/** The addon aborts a header value or key past 1024 characters (`MAX_FIELDCHARS`). */
const VALUE_MAX = 1024;
/** Six distinct keys with values of at most VALUE_MAX characters, and their `key=` and `;`. */
const HEAD_MAX = 6 * (VALUE_MAX + 32);
// oxlint-disable-next-line no-control-regex -- the core's own control and C1 codes
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const STRICT_BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
type Dim = { kind: "auto" } | { kind: "cells" | "px" | "pct"; n: number };

function parseDim(v: string | undefined): Dim | null {
  if (v === undefined || v === "auto") return { kind: "auto" };
  let m = /^([1-9][0-9]{0,5})$/.exec(v);
  if (m) return { kind: "cells", n: Number(m[1]) };
  m = /^([1-9][0-9]{0,5})px$/.exec(v);
  if (m) return { kind: "px", n: Number(m[1]) };
  m = /^([1-9][0-9]{0,2})%$/.exec(v);
  return m ? { kind: "pct", n: Number(m[1]) } : null;
}

/** The name is base64 of whatever the program typed (a viewer sends the path as typed). Nothing reads it, so only its form is checked. */
function wellFormedName(name: string): boolean {
  return name.length <= VALUE_MAX && name.length % 4 === 0 && STRICT_BASE64.test(name);
}

const refuse = (reason: Reason): Check => ({ verdict: "refuse", reason });
const line = (verdict: Notice, reason: Reason): Check => ({ verdict, reason });

function judge(payload: string, grid: Grid): Check {
  if (typeof payload !== "string" || !(grid.cols > 0 && grid.rows > 0)) return refuse("error");
  if (!(grid.cellWidth > 0 && grid.cellHeight > 0 && Number.isFinite(grid.cellWidth + grid.cellHeight))) return refuse("no-cell-size");
  if (!payload.startsWith("File=")) return refuse(/^(MultipartFile|FilePart|FileEnd)/.test(payload) ? "multipart" : "not-file");
  const colon = payload.indexOf(":");
  if (colon < 0) return refuse("no-body");
  if (colon > 5 + HEAD_MAX) return refuse("head");
  const kv = new Map<string, string>();
  for (const part of payload.slice(5, colon).split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) return refuse("head");
    const key = part.slice(0, eq);
    const value = part.slice(eq + 1);
    if (!KEYS.has(key)) return refuse("key");
    if (kv.has(key)) return refuse("duplicate");
    if (value.length > VALUE_MAX || CONTROL.test(value)) return refuse("value");
    kv.set(key, value);
  }
  if (kv.get("inline") !== "1") return refuse("inline");
  const name = kv.get("name");
  // The name is base64 by the protocol and nothing reads it: a path, a URL or a NUL inside it changes nothing (a
  // command-line viewer sends the path as typed). Only malformed base64 is refused.
  if (name !== undefined && !wellFormedName(name)) return refuse("name");
  const keep = kv.get("preserveAspectRatio");
  if (keep !== undefined && keep !== "0" && keep !== "1") return refuse("value");
  const width = parseDim(kv.get("width"));
  const height = parseDim(kv.get("height"));
  if (!width || !height) return refuse("dimension");

  const body = payload.slice(colon + 1);
  if (body.length === 0 || body.length % 4 !== 0 || !STRICT_BASE64.test(body)) return refuse("base64");
  const reader = base64Reader(body);
  const info = sizeOf(reader);
  if (!info || info.type === "webp") return refuse("type"); // the addon draws PNG, JPEG and GIF only
  const size = kv.get("size");
  if (size === undefined || !/^[0-9]{1,10}$/.test(size) || Number(size) !== reader.length) return line("noSize", "no-size");

  // The live cap of the guard is 8 MiB of base64, about 6.29 MiB decoded, so "too-large" cannot fire live; it guards a direct call.
  if (reader.length > IIP_BYTES_MAX) return line("tooBig", "too-large");
  // The addon draws only when the source has fewer than pixelLimit pixels (`w * h < pixelLimit`).
  if (info.width * info.height >= PIXEL_LIMIT) return line("tooBig", "pixels");
  const [dw, dh] = drawnSize(info, width, height, kv.get("preserveAspectRatio") !== "0", grid).map(Math.floor);
  const drawn = { width: dw, height: dh };
  if (!(dw > 0 && dh > 0)) return { ...refuse("zero-size"), drawn }; // the addon draws nothing
  // AC8: a picture wider than the pane is refused (the addon clips it); a taller one scrolls like text, within the pixel limit.
  if (dw > grid.cols * grid.cellWidth + 1e-6) return { ...line("tooBig", "too-wide"), drawn };
  if (dw * dh >= PIXEL_LIMIT) return { ...line("tooBig", "pixels"), drawn };
  // The addon does one line feed per row, so a few bytes could push the whole scrollback away: at most TALL_PANES panes tall.
  // A picture sized auto always fits one pane, so a normal viewer is not touched.
  if (dh > TALL_PANES * grid.rows * grid.cellHeight + 1e-6) return { ...line("tooBig", "too-tall"), drawn };
  return { verdict: "pass", reason: "ok", drawn };
}

/**
 * The size the addon draws, ported from `IIPHandler._resize` and `_dim` of @xterm/addon-image 0.9.0 (read from the
 * package source, not run in a browser). The addon defaults `preserveAspectRatio` to 1, so a given width wins and the
 * height is ignored; a height alone takes its width from the aspect; `auto` on both fits the pane (one row spared).
 * The pane is the grid's cells times the cell size, as the addon reads it from the renderer.
 */
function drawnSize(info: ImageInfo, width: Dim, height: Dim, keep: boolean, grid: Grid): [number, number] {
  const paneW = grid.cols * grid.cellWidth;
  const paneH = grid.rows * grid.cellHeight;
  const dim = (d: Dim, total: number, cell: number) => (d.kind === "auto" ? 0 : d.kind === "pct" ? (d.n * total) / 100 : d.kind === "px" ? d.n : d.n * cell);
  const rw = dim(width, paneW, grid.cellWidth);
  const rh = dim(height, paneH, grid.cellHeight);
  const { width: w, height: h } = info;
  if (!rw && !rh) {
    const f = Math.min(paneW / w, (paneH - grid.cellHeight) / h);
    return f < 1 ? [w * f, h * f] : [w, h];
  }
  if (!rw) return [(w * rh) / h, rh];
  return keep || !rh ? [rw, (h * rw) / w] : [rw, rh];
}

/**
 * `payload` is what the OSC 1337 handler receives (`File=...:base64`). With `on` false, a payload that would pass
 * gives "off" and every other one is refused silently. The reason code is for tests and logs; the notice line comes
 * from the verdict alone.
 */
export function iipCheck(payload: string, grid: Grid, on: boolean): Check {
  let c: Check;
  try {
    c = judge(payload, grid);
  } catch {
    c = refuse("error");
  }
  if (!on) return c.verdict === "pass" ? line("off", "off") : refuse(c.reason);
  return c;
}

export const iipVerdict = (payload: string, grid: Grid, on: boolean): Verdict => iipCheck(payload, grid, on).verdict;

// ---------------------------------------------------------------------------------------------------------------
// 4. The budget (11.1 decision 6). `usage` is storageUsage x USAGE_UNIT, in bytes.

/** `evicted`: a pasted picture the budget already dropped (handle closed, tile a placeholder): it no longer counts, and fitBudget skips it. */
export type Held = { at: number; source: "program" | "pasted"; bytes: number; evicted?: boolean };
/** A pasted picture as the page holds it. `handle` is opaque here (an ImageBitmap in the page, closed on eviction). */
export type PastedPicture<H = unknown> = Held & {
  source: "pasted";
  sha256: string;
  width: number;
  height: number;
  handle: H;
};
export type BudgetTerminal = { tab: string; usage: number; pictures: Held[] };
export type Budget = { evict: { tab: string; at: number }[]; limits: { tab: string; bytes: number }[] };

/** What one picture of `bytes` costs: at least MIN_CHARGE; a value that is not a finite positive number is charged MIN_CHARGE too. */
export const chargeOf = (bytes: number) => Math.max(Number.isFinite(bytes) && bytes > 0 ? bytes : 0, MIN_CHARGE);
const own = (p: Held) => (Number.isFinite(p.bytes) && p.bytes > 0 ? p.bytes : 0);
const charge = (p: Held) => chargeOf(p.bytes);

/** The three sums of a terminal: its program pictures, its pasted pictures (evicted ones skipped) and the addon's usage. */
function costParts(t: BudgetTerminal) {
  const list = t.pictures.filter((p) => !p.evicted);
  const sum = (src: Held["source"]) => list.filter((p) => p.source === src).reduce((n, p) => n + charge(p), 0);
  return { list, program: sum("program"), pasted: sum("pasted"), usage: Number.isFinite(t.usage) ? Math.max(0, Math.round(t.usage)) : 0 };
}

/** What a terminal costs: max(its program pictures, usage) plus its pasted pictures (the sum `fitBudget` reads; the hook's `total`). */
export function terminalCost(t: BudgetTerminal): number {
  const { program, pasted, usage } = costParts(t);
  return Math.max(program, usage) + pasted;
}

/**
 * How many cells a length in pixels covers. A picture the addon fits to the pane is `floor(canvas width)` wide and the
 * cell is `canvas width / cols`, so the quotient can come out a hair over a whole number (113.00000000000001): the
 * hair is not a column. A non-finite or non-positive cell size covers 0.
 */
export function cellsOf(px: number, cell: number): number {
  if (!(cell > 0) || !Number.isFinite(px) || px <= 0) return 0;
  return Math.ceil(px / cell - 1e-6);
}

/** The worst area factor of a font family change at one size (line heights differ up to about 13%, widths about as much). */
const SAME_FONT_FACTOR = 1.3;

/**
 * What each terminal's addon may hold while a font change is pending, from ONE snapshot of every terminal: its own
 * program allowance (max of its program pictures and usage) plus an equal part of the slack the app has left, and never
 * more than TERMINAL_BYTES minus its pasted pictures. The shares add up to at most `appBytes` minus the pasted
 * pictures (or to what the terminals already hold, when they are over). Order does not matter.
 */
export function tabShares(terminals: BudgetTerminal[], terminalBytes: number, appBytes: number): Map<string, number> {
  const parts = terminals.map((t) => ({ tab: t.tab, ...costParts(t) }));
  const used = parts.reduce((n, x) => n + Math.max(x.program, x.usage) + x.pasted, 0);
  const slack = Math.max(0, appBytes - used) / Math.max(1, parts.length);
  return new Map(parts.map((x) => [x.tab, Math.max(0, Math.min(terminalBytes - x.pasted, Math.max(x.program, x.usage) + slack))]));
}

/**
 * The limit to give the addon just before the terminal font changes to `nextFont`. A picture is rescaled, on its next
 * draw, from the cell size it was STORED at (`storedFonts`, one per picture) and the copy is kept next to it, so usage
 * can reach orig x (1 + (next / stored)^2), and a rescale never checks the limit. The limit is `budget` divided by
 * that worst factor, which makes the addon evict its oldest first. Nothing usable in the list gives `budget`.
 */
export function growLimit(budget: number, storedFonts: number[], nextFont: number): number {
  if (!(nextFont > 0) || !Number.isFinite(nextFont)) return budget;
  let worst = 0;
  for (const stored of storedFonts) {
    if (!(stored > 0) || !Number.isFinite(stored)) continue;
    // The same size is a font family change: the cell width and the line height move (up to about 30% of the area).
    worst = Math.max(worst, stored === nextFont ? SAME_FONT_FACTOR : (nextFont / stored) ** 2);
  }
  return worst > 0 ? budget / (1 + worst) : budget;
}

/**
 * Notices raised while a write is parsed. `queue` (from the veto) and `settle` (the write callback) keep at most `cap`
 * together and drop the rest; "tooMany" is kept once per batch. `take` hands over the batch, and a new one starts.
 * Every call is constant time per notice.
 */
export function noticeQueue(cap: number) {
  let queued: Notice[] = [];
  let held: Notice[] = [];
  let tooMany = false;
  return {
    queue(n: Notice) {
      if (queued.length + held.length >= cap) return;
      if (n === "tooMany") {
        if (tooMany) return;
        tooMany = true;
      }
      queued.push(n);
    },
    /** Moves what the veto queued, then `own` (what the guard found in this write), to the held list. */
    settle(own: Notice[]) {
      for (const n of queued) if (held.length < cap) held.push(n);
      for (const n of own) if (held.length < cap) held.push(n);
      queued = [];
    },
    take(): Notice[] {
      const out = held;
      held = [];
      tooMany = false;
      return out;
    },
  };
}

/** A byte count as the addon's `storageLimit` (units of USAGE_UNIT), inside the setter's range 0.5 to 1000. */
export const limitUnits = (bytes: number) => Math.min(1000, Math.max(0.5, bytes / USAGE_UNIT || 0.5));

/**
 * A terminal costs max(its program pictures, usage) + its pasted pictures. Each listed picture is charged at least
 * MIN_CHARGE. Bytes in `usage` that no listed picture accounts for (overwritten or scrolled in the same write) are
 * dead weight: they go first, by lowering that terminal's storageLimit to the `bytes` returned in `limits` (set it,
 * then put the backstop back). Then, in this order: while a terminal is over TERMINAL_BYTES or MAX_PICTURES, its
 * oldest picture; while the app is over APP_BYTES, the oldest of the app. `at` is one app-wide counter, so it orders
 * program and pasted pictures together; a tie goes to the earlier terminal.
 * `limits` is returned for a terminal that has dead weight to cut: its `bytes` is the usage left after every cut and
 * after every program picture evicted in the same call (clamped to the setter's range), so one setting does it all;
 * set it, then put the backstop back. For a terminal with no dead weight, the caller lowers the limit by the bytes of
 * the program picture evicted (11.1 decision 6). Pasted pictures marked `evicted` are skipped: the page leaves them
 * out of its own sums, and a non-finite or negative `bytes` is charged MIN_CHARGE.
 */
export function fitBudget(terminals: BudgetTerminal[]): Budget {
  const evict: Budget["evict"] = [];
  const s = terminals.map((t) => {
    const { list, ...parts } = costParts(t);
    return { tab: t.tab, list: list.sort((a, b) => a.at - b.at), ...parts, cut: 0 };
  });
  type S = (typeof s)[number];
  const cost = (x: S) => Math.max(x.program, x.usage) + x.pasted;
  const dead = (x: S) => x.usage - x.program;
  const cutDead = (x: S, over: number) => {
    const take = Math.min(dead(x), over);
    x.usage -= take;
    x.cut += take;
  };
  const dropOldest = (x: S) => {
    const p = x.list.shift()!;
    evict.push({ tab: x.tab, at: p.at });
    if (p.source === "program") {
      x.program -= charge(p);
      x.usage = Math.max(0, x.usage - own(p));
    } else x.pasted -= charge(p);
  };

  for (const x of s) {
    while (cost(x) > TERMINAL_BYTES || x.list.length > MAX_PICTURES) {
      const over = cost(x) - TERMINAL_BYTES;
      if (over > 0 && dead(x) > 0) cutDead(x, over);
      else if (x.list.length > 0) dropOldest(x);
      else break; // nothing left to name: the limit above is all there is
    }
  }
  for (;;) {
    const over = s.reduce((n, x) => n + cost(x), 0) - APP_BYTES;
    if (over <= 0) break;
    const unlisted = s.find((x) => dead(x) > 0);
    if (unlisted) {
      cutDead(unlisted, over);
      continue;
    }
    let oldest: S | undefined;
    for (const x of s) if (x.list.length > 0 && (!oldest || x.list[0].at < oldest.list[0].at)) oldest = x;
    if (!oldest) break;
    dropOldest(oldest);
  }
  // The limit that leaves the terminal at its modelled usage after every cut and every program eviction.
  const limits = s.filter((x) => x.cut > 0).map((x) => ({ tab: x.tab, bytes: Math.round(Math.max(LIMIT_MIN, x.usage)) }));
  return { evict, limits };
}

// ---------------------------------------------------------------------------------------------------------------
// 4b. The addon's own store, read-only.

/** What the page may read of a picture the addon holds: a bitmap or a canvas with a size. */
export type StoredBitmap = { width: number; height: number };
export type AddonStore = {
  /** The addon holds picture `id` (and its decoded `orig` has a size). */
  live(id: number): boolean;
  /** The size of the decoded picture, or null when it is not held. */
  size(id: number): { width: number; height: number } | null;
  /** How many pictures the addon holds now. */
  count(): number;
  /** The id the addon gives its next picture. */
  nextId(): number;
  /** The decoded picture itself, to draw from. Never a copy: do not keep it, a later eviction closes it. */
  bitmap(id: number): StoredBitmap | null;
};

/**
 * The ONE private-API exception to docs/terminal-images-spec.md 11.18 (granted by the PM's delegation): ikeTerm reads
 * the image addon's picture table instead of asking the public `getImageAtBufferCell` / `extractTileAtBufferCell`.
 * Why: those two copy a whole picture (the first) or rescale it into a second canvas the addon keeps and counts (the
 * second), so a probe of many stale entries could allocate gigabytes; the public API has no picture count either.
 * What it reads: `addon._storage._images` (a Map of id to `{ orig, actual, … }`) and `_lastId`, nothing else, nothing
 * of xterm's core, and it writes nothing. The names survive minification in `lib/addon-image.mjs`; class names do not, so
 * the shape is detected, never the class.
 * Safe because the addon is pinned to exactly 0.9.0 (`src/lib/addonShape.check.ts` fails when the version or any of
 * the literals this reads changes) and because it fails closed: a shape that is not this returns null, and the page then
 * disposes the addon and shows no pictures at all.
 * When the addon version changes: read its ImageStorage again, update this accessor and the literals in
 * addonShape.check.ts together, and re-run the e2e of the picture budget. Do not widen what it reads.
 */
export function addonStore(addon: unknown): AddonStore | null {
  type Storage = { _images?: unknown; _lastId?: unknown };
  type Spec = { orig?: { width?: unknown; height?: unknown } } | undefined;
  // Read again at every call, so a shape that goes away later is seen as "not live", never as a stale answer.
  const storage = () => {
    try {
      const s = (addon as { _storage?: Storage } | null | undefined)?._storage;
      return s && s._images instanceof Map && Number.isInteger(s._lastId) ? { images: s._images as Map<unknown, Spec>, lastId: s._lastId as number } : null;
    } catch {
      return null;
    }
  };
  if (!storage()) return null;
  const orig = (id: number) => {
    const o = storage()?.images.get(id)?.orig;
    return o && typeof o.width === "number" && typeof o.height === "number" ? (o as StoredBitmap) : null;
  };
  return {
    live: (id) => orig(id) !== null,
    size: (id) => {
      const o = orig(id);
      return o ? { width: o.width, height: o.height } : null;
    },
    count: () => storage()?.images.size ?? Number.POSITIVE_INFINITY, // a vanished shape counts as full: nothing more is drawn
    nextId: () => (storage()?.lastId ?? -1) + 1,
    bitmap: (id) => orig(id),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// 5. The pasted picture (AC22 to AC25 share the budget above; this is AC47 to AC50).

export type PastePlan = { ok: true; width: number; height: number; type: ImageType; bytes: number } | { ok: false; reason: "type" | "pixels" };

/** Before the file is read: a clipboard file over PASTE_FILE_MAX is refused, nothing saved and no path typed. */
export const pasteFileOk = (fileSize: number) => Number.isFinite(fileSize) && fileSize <= PASTE_FILE_MAX;

/**
 * From the header only, before any pixel is allocated (AC50). "type": the header is not the MIME type or not a
 * known type: no picture, no line (AC55). "pixels": over PIXEL_LIMIT: the strip line (AC48), the path is still typed.
 * `bytes` is what the bitmap will hold, 4 per pixel.
 */
export function planPaste(bytes: Uint8Array, mime: string): PastePlan {
  const info = imageSize(bytes, mime);
  if (!info) return { ok: false, reason: "type" };
  if (info.width * info.height > PIXEL_LIMIT) return { ok: false, reason: "pixels" };
  return { ok: true, width: info.width, height: info.height, type: info.type, bytes: info.width * info.height * 4 };
}

/** The thumbnail of a pasted picture: at most PASTED_MAX cells and the grid, the same shape, never enlarged. */
export function thumbCells(width: number, height: number, cell: { width: number; height: number }, grid: { cols: number; rows: number }) {
  if (![width, height, cell.width, cell.height, grid.cols, grid.rows].every((x) => Number.isFinite(x) && x > 0))
    return { width: 1, height: 1, cols: 1, rows: 1 };
  const maxCols = Math.max(1, Math.min(PASTED_MAX.cols, grid.cols));
  const maxRows = Math.max(1, Math.min(PASTED_MAX.rows, grid.rows));
  const scale = Math.min(1, (maxCols * cell.width) / width, (maxRows * cell.height) / height);
  const w = Math.max(1, Math.floor(width * scale));
  const h = Math.max(1, Math.floor(height * scale));
  return { width: w, height: h, cols: Math.min(maxCols, cellsOf(w, cell.width)), rows: Math.min(maxRows, cellsOf(h, cell.height)) };
}
