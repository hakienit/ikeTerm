import { createHash } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";

/**
 * IKE-343, docs/terminal-images-spec.md 11.9. Pictures and escape sequences for e2e/terminal-images.spec.ts.
 * Everything here is built from the spec's contract (the iTerm2 inline-image protocol and the PNG, GIF and JPEG formats),
 * not from the page's code. A big payload is a function, never a module constant: every worker imports this file.
 */

// ---------------------------------------------------------------------------------------------------------------
// The texts the page shows. Hard-coded on purpose: a wrong constant in src/ must not make a test pass.

export const LINE = {
  /** AC22, AC25, AC8: a picture over a limit. */
  tooBig: "[ảnh vượt giới hạn: không hiện]",
  /** AC35: the switch is off. */
  off: "[ảnh: đang tắt]",
  /** AC31: after a reload that replayed a picture. */
  notKept: "[ảnh: không giữ lại khi nối lại]",
  /** AC2b: no size= or a wrong one. */
  noSize: "[ảnh không hiện: thiếu kích thước tệp]",
  /** AC48: in the strip, once per refused paste. */
  pasteTooBig: "[ảnh dán vượt giới hạn: chỉ dán đường dẫn]",
  /** D11: a clipboard image over 50 MB. */
  pasteFile: "Ảnh dán quá lớn (trên 50 MB): không dán",
  /** AC51: the notice tile of an eviction. */
  evicted: "[ảnh cũ đã bỏ để giữ bộ nhớ]",
} as const;
/** What the host sends after a replay that held a picture (11.4 item 4). */
export const REPLAY_MARK = "\u001b_iketerm;pictures-not-kept\u001b\\";

export const MiB = 1024 * 1024;
export const TERMINAL_LIMIT = 64 * MiB;
export const APP_LIMIT = 192 * MiB;
export const PIXEL_LIMIT = 6_000_000;

// ---------------------------------------------------------------------------------------------------------------
// PNG, GIF, JPEG

const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
};
const chunk = (type: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  return Buffer.concat([u32(data.length), body, u32(crc32(body))]);
};
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ihdr = (width: number, height: number) => {
  const d = Buffer.alloc(13);
  d.writeUInt32BE(width, 0);
  d.writeUInt32BE(height, 4);
  d[8] = 8; // bit depth
  d[9] = 6; // RGBA
  return chunk("IHDR", d);
};
export type Rgba = [number, number, number, number];
export const RED: Rgba = [220, 40, 40, 255];
export const BLUE: Rgba = [40, 40, 220, 255];
export const GREEN: Rgba = [40, 200, 40, 255];

/** A valid RGBA PNG of one colour. A real decoder draws it. */
export function png(width: number, height: number, color: Rgba = RED): Buffer {
  const row = Buffer.alloc(1 + width * 4);
  for (let x = 0; x < width; x++) row.set(color, 1 + x * 4);
  const raw = Buffer.alloc(row.length * height);
  for (let y = 0; y < height; y++) row.copy(raw, y * row.length);
  return Buffer.concat([SIGNATURE, ihdr(width, height), chunk("IDAT", deflateSync(raw, { level: 6 })), chunk("IEND", Buffer.alloc(0))]);
}

/** A tiny file that CLAIMS a size (its header says so; the body is one pixel row). For the refusals only: it does not draw. */
export function pngClaiming(width: number, height: number): Buffer {
  return Buffer.concat([SIGNATURE, ihdr(width, height), chunk("IDAT", deflateSync(Buffer.from([0]))), chunk("IEND", Buffer.alloc(0))]);
}

/**
 * A valid size over a body that NO engine decodes: the header says colour type 5, which PNG does not have, so Chromium and WebKit
 * both refuse it in `createImageBitmap` (checked in both). A file cut inside its image data is not enough: WebKit shows what it has.
 */
export function pngUndecodable(): Buffer {
  const d = Buffer.alloc(13);
  d.writeUInt32BE(64, 0);
  d.writeUInt32BE(64, 4);
  d[8] = 8;
  d[9] = 5;
  return Buffer.concat([SIGNATURE, chunk("IHDR", d), chunk("IDAT", deflateSync(Buffer.alloc(1 + 64 * 4 * 64))), chunk("IEND", Buffer.alloc(0))]);
}

/** A valid header over a body cut inside its image data (no IEND, no CRC): Chromium refuses it, WebKit decodes what it has. */
export function pngTruncated(): Buffer {
  const whole = png(64, 64);
  return whole.subarray(0, SIGNATURE.length + 25 + 8 + 10);
}

/** A JPEG that CLAIMS a size: SOF0 with the given width and height, then EOI. Not decodable. */
export function jpegClaiming(width: number, height: number): Buffer {
  const sof = Buffer.alloc(17);
  sof.writeUInt16BE(17, 0);
  sof[2] = 8;
  sof.writeUInt16BE(height, 3);
  sof.writeUInt16BE(width, 5);
  sof[7] = 3;
  sof.set([1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1], 8);
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xc0]), sof, Buffer.from([0xff, 0xd9])]);
}

/** A 2x2 GIF of two frames (red, then blue), looping: the first frame is red. Each frame is clear, pixel, clear, pixel ... end, with a
 * 2-bit minimum code size, so its codes are all 3 bits and the stream is valid by construction. */
export function gifTwoFrames(): Buffer {
  const lzw = (pixel: number) => {
    const codes = [4, pixel, 4, pixel, 4, pixel, 4, pixel, 5];
    let bits = 0;
    let n = 0;
    const out: number[] = [];
    for (const c of codes) {
      bits |= c << n;
      n += 3;
      while (n >= 8) {
        out.push(bits & 0xff);
        bits >>>= 8;
        n -= 8;
      }
    }
    if (n > 0) out.push(bits & 0xff);
    return Buffer.from(out);
  };
  const frame = (pixel: number) => {
    const data = lzw(pixel);
    return Buffer.concat([
      Buffer.from([0x21, 0xf9, 0x04, 0x00, 0x0a, 0x00, 0x00, 0x00]), // graphic control: 100 ms
      Buffer.from([0x2c, 0, 0, 0, 0, 2, 0, 2, 0, 0x00]), // image descriptor: 2x2 at 0,0
      Buffer.from([0x02, data.length]),
      data,
      Buffer.from([0x00]),
    ]);
  };
  const table = Buffer.from([0, 0, 0, ...RED.slice(0, 3), ...BLUE.slice(0, 3), 255, 255, 255]); // 0 black, 1 red, 2 blue, 3 white
  return Buffer.concat([
    Buffer.from("GIF89a", "latin1"),
    Buffer.from([2, 0, 2, 0, 0xf1, 0, 0]),
    table,
    Buffer.from([0x21, 0xff, 0x0b, ...Buffer.from("NETSCAPE2.0", "latin1"), 0x03, 0x01, 0x00, 0x00, 0x00]),
    frame(1),
    frame(2),
    Buffer.from([0x3b]),
  ]);
}

export const b64 = (data: Uint8Array | string) => Buffer.from(data as Uint8Array).toString("base64");
export const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

// ---------------------------------------------------------------------------------------------------------------
// The inline image protocol (OSC 1337 ; File=...)

const OSC = "\u001b]1337;";
const BEL = "\u0007";

export type IipOpts = {
  /** Plain text: the builder base64-encodes it. Absent: no name key. */
  name?: string;
  /** Default: the exact byte count. `null`: no size key. A number: that value. */
  size?: number | null;
  width?: string | number;
  height?: string | number;
  preserveAspectRatio?: number;
  /** Default 1. */
  inline?: number | string;
  /** Default BEL. */
  end?: "bel" | "st";
};

/** One inline image with its exact `size=`, unless the test is about `size=`. */
export function iip(bytes: Uint8Array, o: IipOpts = {}): string {
  const keys: string[] = [];
  if (o.name !== undefined) keys.push(`name=${b64(o.name)}`);
  if (o.size !== null) keys.push(`size=${o.size ?? bytes.length}`);
  keys.push(`inline=${o.inline ?? 1}`);
  if (o.width !== undefined) keys.push(`width=${o.width}`);
  if (o.height !== undefined) keys.push(`height=${o.height}`);
  if (o.preserveAspectRatio !== undefined) keys.push(`preserveAspectRatio=${o.preserveAspectRatio}`);
  return `${OSC}File=${keys.join(";")}:${b64(bytes)}${o.end === "st" ? "\u001b\\" : BEL}`;
}

/** The AC2 sequence: `size=<exact>;inline=1;width=<cols>;height=<rows>;preserveAspectRatio=0`, sized in cells. */
export const iipCells = (bytes: Uint8Array, cols: number, rows: number, o: IipOpts = {}) =>
  iip(bytes, { ...o, width: cols, height: rows, preserveAspectRatio: 0 });
/** Sized in pixels, both sides given, aspect not kept: the picture is drawn exactly `w` by `h` px (AC23, AC24). */
export const iipPx = (bytes: Uint8Array, w: number, h: number, o: IipOpts = {}) =>
  iip(bytes, { ...o, width: `${w}px`, height: `${h}px`, preserveAspectRatio: 0 });
/** The shape of the published `imgcat` script: one File= with size= and inline=1 first, and no sizing keys (auto). */
export const imgcat = (bytes: Uint8Array) => `${OSC}File=size=${bytes.length};inline=1:${b64(bytes)}${BEL}`;
/** The same script with a name and explicit auto sizing, the longer form. */
export const imgcatNamed = (bytes: Uint8Array, name: string) =>
  `${OSC}File=name=${b64(name)};size=${bytes.length};inline=1;width=auto;height=auto;preserveAspectRatio=1:${b64(bytes)}${BEL}`;

/** The multipart form (`MultipartFile`, two `FilePart`, `FileEnd`): a complete picture in several parts. */
export function iipMultipart(bytes: Uint8Array, cols = 10, rows = 4): string {
  const half = Math.floor(bytes.length / 2);
  const part = (b: Uint8Array) => `${OSC}FilePart=${b64(b)}${BEL}`;
  return (
    `${OSC}MultipartFile=size=${bytes.length};inline=1;width=${cols};height=${rows};preserveAspectRatio=0${BEL}` +
    part(bytes.subarray(0, half)) +
    part(bytes.subarray(half)) +
    `${OSC}FileEnd${BEL}`
  );
}

/**
 * AC28: sequences whose name and parameters are filled with a command text. None of them may make the terminal type anything.
 * A valid picture first (name = the text), then shapes that are not pictures, then keys that ask the terminal for something.
 */
export function iipHostile(command: string, bytes: Uint8Array): string {
  return [
    iip(bytes, { name: `; ${command} ;`, width: 4, height: 2, preserveAspectRatio: 0 }),
    `${OSC}File=name=${b64(command)};size=${bytes.length};inline=1;width=$(${command});height=\`${command}\`:${b64(bytes)}${BEL}`,
    `${OSC}ReportCellSize${BEL}`,
    `${OSC}ReportCellSize=${command}${BEL}`,
    `${OSC}SetUserVar=${command}=${b64(command)}${BEL}`,
    `${OSC}RequestAttention=${command}${BEL}`,
    `${OSC}File=${command}:${b64(command)}${BEL}`,
    `${OSC}${command}${BEL}`,
  ].join("");
}

// ---------------------------------------------------------------------------------------------------------------
// Sequences that must draw nothing (AC3, AC27)

/** A 2x2 SIXEL with raster attributes (AC3: the terminal draws no SIXEL). */
export const sixelSmall = () => '\u001bPq"1;1;2;2#0;2;100;0;0#0~~-~~\u001b\\';
/** A SIXEL with no raster attributes and a run that makes it 20000 px wide (AC3). */
export const sixelWide = () => "\u001bPq#0;2;100;0;0#0!20000~\u001b\\";

/** A kitty graphics command that names a file, a temporary file or shared memory (AC27). `medium` is the `t=` key. */
export const kittyNaming = (medium: "f" | "t" | "s", path: string) => `\u001b_Ga=T,f=100,t=${medium};${b64(path)}\u001b\\`;

// ---------------------------------------------------------------------------------------------------------------
// Queries a program sends to the terminal (AC5, AC28)

export const QUERY = {
  /** XTVERSION */
  version: "\u001b[>q",
  versionZero: "\u001b[>0q",
  /** DA1 */
  da1: "\u001b[c",
  /** window pixel size, cell pixel size, window size in characters */
  size14: "\u001b[14t",
  size16: "\u001b[16t",
  size18: "\u001b[18t",
  /** XTSMGRAPHICS: colour registers, then geometry, then the sets */
  graphics1: "\u001b[?1;1S",
  graphics2: "\u001b[?2;1S",
  graphics3: "\u001b[?1;3;256S",
  graphics4: "\u001b[?2;3;800;600S",
} as const;
export const SIZE_QUERIES = [QUERY.size14, QUERY.size16, QUERY.size18];
export const GRAPHICS_QUERIES = [QUERY.graphics1, QUERY.graphics2, QUERY.graphics3, QUERY.graphics4];
/** The core's own answer to DA1, which does not claim SIXEL (no parameter 4). */
export const DA1_REPLY = "\u001b[?1;2c";
/** AC28: every reply the picture feature can cause is one control sequence of this form. */
export const REPLY_FORM = /^\u001b\[[?>]?[0-9;]*[A-Za-z]$/;

// ---------------------------------------------------------------------------------------------------------------
// Big payloads, built lazily and sent in pieces by the page

/** Text sent as: `head`, then `fill` repeated `count` times (in pieces of `piece` characters), then `tail`. The spec builds the repetition inside the page. */
export type Stream = { head: string; fill: string; count: number; tail: string };

/** AC25: an inline image sequence that never ends: 20 MB of base64 characters and no terminator, then a line break and `AFTER`. */
export const endlessIip = (): Stream => ({ head: `${OSC}File=inline=1:`, fill: "A", count: 20 * 1000 * 1000, tail: "\r\nAFTER" });

/**
 * AC25: a COMPLETE inline image whose payload is about 10 200 000 base64 characters, past the core's 10 000 000-unit check
 * limit. A real PNG: its header, a private ancillary chunk of 7 650 000 zero bytes (a run of `A` in base64), its CRC, then
 * the image data and IEND, so the whole file is structurally valid and `size=` is its exact decoded length.
 */
export function longIip(): Stream {
  const zeros = 7_650_000; // a multiple of 3, so the run is whole base64 groups
  const small = png(100, 100);
  const idat = small.subarray(SIGNATURE.length + 25); // IDAT and IEND of a real picture
  const type = Buffer.from("prVt", "latin1"); // private, ancillary, safe to copy: a decoder ignores it
  // pad a tiny chunk before the big one so the part before the zeros is a multiple of 3 bytes
  let pad = 0;
  let before: Buffer;
  for (;;) {
    before = Buffer.concat([SIGNATURE, ihdr(100, 100), chunk("paDd", Buffer.alloc(pad)), u32(zeros), type]);
    if (before.length % 3 === 0) break;
    pad++;
  }
  // the CRC covers the chunk type and its data
  const crc = u32(crc32(Buffer.concat([type, Buffer.alloc(zeros)])));
  const after = Buffer.concat([crc, idat]);
  const size = before.length + zeros + after.length;
  return {
    head: `${OSC}File=size=${size};inline=1;width=10;height=4;preserveAspectRatio=0:${b64(before)}`,
    fill: "A",
    count: (zeros / 3) * 4,
    // b64(after) comes next, then the terminator and the sentinel line
    tail: `${b64(after)}${BEL}\r\nAFTER`,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Sizes

/** `n` different (width, height) pairs near `base` pixels with n different areas, so each picture is told apart by its decoded bytes (`w * h * 4`). */
export function distinctSizes(n: number, base: number): { w: number; h: number; bytes: number }[] {
  const used = new Set<number>();
  const out: { w: number; h: number; bytes: number }[] = [];
  for (let k = 0; k < n; k++) {
    const w = base + (k % 40);
    let h = base + Math.floor(k / 40);
    while (used.has(w * h)) h++;
    used.add(w * h);
    out.push({ w, h, bytes: w * h * 4 });
  }
  return out;
}

/** Plain colour of the n-th picture: different bytes, so a pasted one has its own SHA-256. */
export const colorOf = (n: number): Rgba => [(n * 53) % 256, (n * 97) % 256, (n * 193) % 256, 255];
