// Run: node --experimental-strip-types src/lib/termImages.check.ts
// @ts-expect-error The project has no @types/node. Node runs this file.
import { readFileSync } from "node:fs";
import { en } from "./en.ts";
import * as lib from "./termImages.ts";
import {
  APP_BYTES,
  IIP_BYTES_MAX,
  LIMIT_MIN,
  MAX_PICTURES,
  NOTICE_TEXT,
  PASTE_FILE_MAX,
  PASTE_TEXT,
  PictureGuard,
  REPLAY_MARK,
  addonStore,
  SEQUENCE_LIMIT,
  TERMINAL_BYTES,
  cellsOf,
  chargeOf,
  fitBudget,
  growLimit,
  tabShares,
  imageSize,
  iipCheck,
  iipVerdict,
  limitUnits,
  noticeQueue,
  pasteFileOk,
  planPaste,
  terminalCost,
  thumbCells,
  type BudgetTerminal,
  type Held,
  type PastedPicture,
  type Notice,
} from "./termImages.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)?.slice(0, 300)} !== ${JSON.stringify(b)?.slice(0, 300)}`);
};
let count = 0;
const test = (name: string, fn: () => void) => {
  try {
    fn();
    count++;
  } catch (e) {
    throw new Error(`${name}: ${(e as Error).message}`);
  }
};

// ---- builders ---------------------------------------------------------------------------------------------------
const u16 = (n: number) => [(n >> 8) & 255, n & 255];
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const l16 = (n: number) => [n & 255, (n >> 8) & 255];
const l24 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255];
const asc = (s: string) => [...s].map((c) => c.charCodeAt(0));
const b64 = (bytes: number[] | Uint8Array) => {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};
const png = (w: number, h: number) =>
  Uint8Array.from([
    0x89,
    ...asc("PNG"),
    13,
    10,
    26,
    10,
    ...u32(13),
    ...asc("IHDR"),
    ...u32(w),
    ...u32(h),
    8,
    2,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    ...u32(0),
    ...asc("IEND"),
  ]);
const gif = (w: number, h: number, frame?: { left: number; top: number; w: number; h: number }) =>
  Uint8Array.from([
    ...asc("GIF89a"),
    ...l16(w),
    ...l16(h),
    0,
    0,
    0,
    0x21,
    0xf9,
    4,
    0,
    0,
    0,
    0,
    0,
    ...(frame ? [0x2c, ...l16(frame.left), ...l16(frame.top), ...l16(frame.w), ...l16(frame.h), 0] : [0x2c, 0, 0, 0, 0, ...l16(w), ...l16(h), 0]),
    0x3b,
  ]);
const seg = (marker: number, payload: number[]) => [0xff, marker, ...u16(payload.length + 2), ...payload];
const sof = (marker: number, w: number, h: number) => seg(marker, [8, ...u16(h), ...u16(w), 1, 1, 0x11, 0]);
const jpeg = (...segments: number[][]) => Uint8Array.from([0xff, 0xd8, ...segments.flat(), 0xff, 0xda, 0, 2]);
const thumb = [...asc("Exif"), 0, 0, 0xff, 0xd8, ...sof(0xc0, 160, 120), 0xff, 0xd9];
const bomb = jpeg(seg(0xe0, asc("JFIF\0")), seg(0xe1, thumb), sof(0xc0, 60000, 60000));
const webpX = (w: number, h: number) =>
  Uint8Array.from([...asc("RIFF"), 0, 0, 0, 0, ...asc("WEBP"), ...asc("VP8X"), 10, 0, 0, 0, 0, 0, 0, 0, ...l24(w - 1), ...l24(h - 1)]);
const webpL = (w: number, h: number) => {
  const bits = ((h - 1) << 14) | (w - 1);
  return Uint8Array.from([
    ...asc("RIFF"),
    0,
    0,
    0,
    0,
    ...asc("WEBP"),
    ...asc("VP8L"),
    5,
    0,
    0,
    0,
    0x2f,
    bits & 255,
    (bits >> 8) & 255,
    (bits >> 16) & 255,
    (bits >>> 24) & 255,
  ]);
};
const webpLossy = (w: number, h: number) =>
  Uint8Array.from([...asc("RIFF"), 0, 0, 0, 0, ...asc("WEBP"), ...asc("VP8 "), 10, 0, 0, 0, 0, 0, 0, 0x9d, 0x01, 0x2a, ...l16(w), ...l16(h)]);

const GRID = { cols: 80, rows: 24, cellWidth: 8, cellHeight: 16 }; // pane 640 x 384 px
type Parts = { size?: number | string | null; inline?: string | null; extra?: string[]; name?: string };
/** `File=` + the keys + `:` + base64. `size` defaults to the exact byte count. */
const iip = (bytes: Uint8Array, parts: Parts = {}, keys: string[] = []) => {
  const size = parts.size === undefined ? bytes.length : parts.size;
  const head = [
    ...(parts.name !== undefined ? [`name=${parts.name}`] : []),
    ...(size === null ? [] : [`size=${size}`]),
    ...(parts.inline === null ? [] : [`inline=${parts.inline ?? "1"}`]),
    ...keys,
    ...(parts.extra ?? []),
  ];
  return `File=${head.join(";")}:${b64(bytes)}`;
};
/** A payload of `decoded` bytes (a multiple of 3) that starts with a PNG header: no big array is built. */
const bigPng = (decoded: number, w: number, h: number, keys: string[] = []) => {
  const header = png(w, h);
  const padded = Uint8Array.from([...header, ...Array.from({ length: 48 - header.length }, () => 0)]);
  return `File=size=${decoded};inline=1${keys.map((k) => `;${k}`).join("")}:${b64(padded)}${"A".repeat(((decoded - 48) / 3) * 4)}`;
};
const v = (payload: string, grid = GRID, on = true) => iipCheck(payload, grid, on);

const ESC = "\u001b";
const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff;
/** Feed the pieces in order, then flush what the guard kept back. */
const run = (pieces: string[]) => {
  const g = new PictureGuard();
  let out = "";
  const notices: Notice[] = [];
  for (const p of pieces) {
    const r = g.feed(p);
    out += r.out;
    notices.push(...r.notices);
  }
  return { out: out + g.flush(), notices };
};

// ---- the shared fixtures (C12): every row, whole and split at every index ----------------------------------------
test("fixtures: guard output equals page_out on every row, whole and split", () => {
  const rows: { name: string; input: string; page_out: string | null }[] = JSON.parse(
    readFileSync(new URL("../../src-tauri/src/host/picture_fixtures.json", import.meta.url), "utf8"),
  );
  eq(rows.length > 70, true, "the fixture file has its rows");
  for (const row of rows) {
    if (typeof row.page_out !== "string") throw new Error(`page_out of "${row.name}" is not filled yet`);
    // The fallback's contract (11.3): the guard changes nothing but the replay mark.
    if (!row.name.includes("replay mark")) eq(row.page_out, row.input, `"${row.name}": page_out is the input`);
    const want = row.name.includes("replay mark") ? (["notKept"] as Notice[]) : [];
    const whole = run([row.input]);
    eq(whole, { out: row.page_out, notices: want }, `"${row.name}" whole`);
    for (let k = 1; k < row.input.length; k++) {
      eq(run([row.input.slice(0, k), row.input.slice(k)]), { out: row.page_out, notices: want }, `"${row.name}" split at ${k}`);
    }
    eq(run([...row.input]), { out: row.page_out, notices: want }, `"${row.name}" one unit at a time`);
  }
});

// ---- the guard: 8 MiB in UTF-16 units, kitty and SIXEL left alone, the mark ---------------------------------------
test("AC25: a string with no end is cut at 8 MiB UTF-16 units, one CAN and one notice, and the text after it passes", () => {
  const intro = `${ESC}]1337;File=inline=1:`;
  for (const chunk of [20_000_000 + 99, 65_536, 1000]) {
    const input = intro + "A".repeat(20_000_000) + "\r\nAFTER";
    const g = new PictureGuard();
    let outLen = 0;
    const notices: Notice[] = [];
    let first = "";
    let last = "";
    for (let at = 0; at < input.length; at += chunk) {
      const r = g.feed(input.slice(at, at + chunk));
      if (at === 0) first = r.out.slice(0, 40);
      outLen += r.out.length;
      notices.push(...r.notices);
      last = r.out.slice(-7);
    }
    eq(first, input.slice(0, 40), `the start passes (chunk ${chunk})`);
    eq(notices, ["tooBig"], `one notice (chunk ${chunk})`);
    eq(outLen, input.length + 1, `only the CAN is added (chunk ${chunk})`);
    eq(last, "\r\nAFTER", `AFTER is text (chunk ${chunk})`);
    eq(g.feed(`${ESC}]0;t\u0007x`), { out: `${ESC}]0;t\u0007x`, notices: [] }, "the guard is in ground again");
  }
});

test("AC25: a run of emoji is counted in UTF-16 units, not code points, and no pair is split", () => {
  const body = "1337;File=inline=1:"; // 19 units: the first emoji starts at unit 20, so unit 8 388 608 is a high surrogate
  const emoji = "😀".repeat(5_000_000); // 5 M code points, 10 M units
  let r = run([`${ESC}]${body}${emoji}\r\nAFTER`]);
  let cut = r.out.indexOf("\u0018");
  eq(cut - 2, SEQUENCE_LIMIT - 1, "the cut falls before the high surrogate");
  eq(isHigh(r.out.charCodeAt(cut - 1)), false, "no lone high surrogate before CAN");
  eq(r.notices, ["tooBig"], "one notice");
  eq(r.out.length, 2 + body.length + emoji.length + 7 + 1, "nothing else is dropped");
  r = run([`${ESC}]${body}x${emoji}`]); // 20 units before the emoji: the limit falls after a low surrogate
  cut = r.out.indexOf("\u0018");
  eq(cut - 2, SEQUENCE_LIMIT, "exactly 8 388 608 units");
  eq(run([`${ESC}]${"😀".repeat(2_000_000)}\u0007`]).notices, [], "4 M units is under the limit");
  eq(run([`\u009d${body}x${emoji}`]).out.indexOf("\u0018") - 1, SEQUENCE_LIMIT, "a C1 introducer counts the same");
});

test("AC25: a payload past the core's 10 000 000 limit never reaches the handler: the guard cut is the gate", () => {
  const n = Math.floor(10_200_000 / 4) * 3;
  const payload = bigPng(n - (n % 3), 100, 50);
  eq(payload.length > 10_000_000, true, "the payload is longer than the core's limit");
  const r = run([`${ESC}]1337;${payload}\u0007\r\nAFTER`]);
  const cut = r.out.indexOf("\u0018");
  eq(cut > 0 && cut - 2 <= SEQUENCE_LIMIT, true, "cut inside the limit");
  eq(r.notices, ["tooBig"], "one notice");
  eq(r.out.endsWith("\u0007\r\nAFTER"), true, "the rest is text");
  eq(r.out.slice(0, 2), `${ESC}]`, "the string starts as sent");
});

test("AC25: the count follows the core's terminator rules (BEL ends an OSC only; ESC, CAN, SUB, C1 end any)", () => {
  const six = "A".repeat(6_000_000);
  eq(run([`${ESC}]0;${six}\u0007${ESC}]0;${six}\u0007`]).notices, [], "BEL ends an OSC: two 6 M strings are fine");
  eq(run([`${ESC}_${six}${ESC}\\${ESC}_${six}${ESC}\\`]).notices, [], "ESC ends an APC");
  eq(run([`${ESC}P${six}\u0018${ESC}P${six}\u001a`]).notices, [], "CAN and SUB end a DCS");
  eq(run([`${ESC}_${six}\u009c\u009f${six}\u009c`]).notices, [], "a C1 ST ends an APC and a C1 introducer opens one");
  eq(run([`${ESC}_${six}\u0007${six}`]).notices, ["tooBig"], "BEL does not end an APC");
  eq(run([`${ESC}X${six}${six}`]).notices, ["tooBig"], "SOS counts too");
  eq(run([`${ESC}^${six}${six}`]).notices, ["tooBig"], "PM counts too");
  eq(run([`${ESC}[${six}${six}`]).notices, [], "a CSI is no string sequence");
  eq(run([`${ESC}${six}${six}`]).notices, [], "an ESC with no introducer is no string sequence");
  eq(run([`${ESC}\r\n_${six}${six}`]).notices, ["tooBig"], "control characters between ESC and the introducer keep the escape state");
  eq(run([`${ESC} _${six}${six}`]).notices, [], "an intermediate makes ESC SP _ no APC");
  // The count survives the pieces.
  eq(run([`${ESC}]0;${six}`, six, "B"]).notices, ["tooBig"], "counted across feed calls");
});

test("AC27 and AC25: kitty, SIXEL and inline forms below 8 MiB are left alone; the same forms past it are cut", () => {
  // Each form is built around a body, so the same shape is tried small (nothing changes) and past the limit (it is cut).
  const forms: [string, (body: string) => string][] = [
    ["kitty t=f", (x) => `${ESC}_Ga=T,f=100,t=f;${x}${ESC}\\`],
    ["kitty t=s", (x) => `${ESC}_Ga=T,f=100,t=s;${x}${ESC}\\`],
    ["kitty t=t", (x) => `${ESC}_Ga=T,f=100,t=t;${x}${ESC}\\`],
    ["kitty query", (x) => `${ESC}_Ga=q,i=1;${x}${ESC}\\`],
    ["SIXEL", (x) => `${ESC}Pq"1;1;2;2#0;2;100;0;0#0${x}${ESC}\\`],
    ["SIXEL, a raster of 20000 x 20000", (x) => `${ESC}Pq"1;1;20000;20000${x}${ESC}\\`],
    ["inline=0 with a name", (x) => `${ESC}]1337;File=inline=0;name=L3RtcC9j:${x}\u0007`],
    ["multipart", (x) => `${ESC}]1337;MultipartFile=inline=1${ESC}\\${ESC}]1337;FilePart=${x}${ESC}\\${ESC}]1337;FileEnd\u0007`],
  ];
  for (const [name, form] of forms) {
    eq(run([`a${form("~~AAAA")}b`]), { out: `a${form("~~AAAA")}b`, notices: [] }, `${name}: small, unchanged`);
    const r = run([`a${form("A".repeat(9_000_000))}b`]);
    eq(r.notices, ["tooBig"], `${name}: past the limit it is cut`);
    eq(r.out.includes("\u0018") && r.out.endsWith("b"), true, `${name}: CAN written, the text after it passes`);
  }
});

test("AC31: the replay mark is dropped and reported once; a lookalike is left alone", () => {
  eq(run([`a${REPLAY_MARK}b`]), { out: "ab", notices: ["notKept"] }, "whole");
  eq(run([REPLAY_MARK]), { out: "", notices: ["notKept"] }, "alone, as the host sends it");
  eq(run([REPLAY_MARK, REPLAY_MARK]), { out: "", notices: ["notKept", "notKept"] }, "two marks");
  const look = [
    `${ESC}_iketerm;pictures-not-kept2${ESC}\\`,
    `${ESC}_iketerm;pictures-not-kep${ESC}\\x`,
    `${ESC}_iketerm;pic${ESC}[31mred`,
    `${ESC}_iketerm;pictures-not-kept\u0007x`,
  ];
  for (const s of look) eq(run([`a${s}b`]), { out: `a${s}b`, notices: [] }, `lookalike ${JSON.stringify(s.slice(0, 30))}`);
  const g = new PictureGuard();
  eq(g.feed(`a${ESC}`), { out: "a", notices: [] }, "a lone ESC is kept back");
  eq(g.flush(), ESC, "and flush returns it");
  // `clean`: in ground with nothing held back
  for (const [text, clean] of [
    ["a", true],
    [`a${ESC}[0m`, true],
    [`${ESC}]0;t\u0007`, true],
    [`a${ESC}`, false],
    [`${ESC}[3`, false],
    [`${ESC}(`, false],
    [`${ESC}]0;t`, false],
    [`${ESC}_iketerm;pic`, false],
    [REPLAY_MARK, true],
  ] as const) {
    const guard = new PictureGuard();
    guard.feed(text);
    eq(guard.clean, clean, `clean after ${JSON.stringify(text)}`);
  }
  const kept = new PictureGuard();
  kept.feed(`${ESC}_iketerm;pic`);
  eq(kept.flush(), `${ESC}_iketerm;pic`, "a held start of the mark is returned by flush");
  // 11 units of that APC body are already written, so the count goes on from 11: 8 388 597 more reach the limit, one less does not.
  const near = new PictureGuard();
  near.feed(`${ESC}_iketerm;pic`);
  near.flush();
  eq(near.feed("A".repeat(SEQUENCE_LIMIT - 12)).notices, [], "one unit short of the limit");
  eq(kept.feed("A".repeat(SEQUENCE_LIMIT - 11)).notices, ["tooBig"], "and the guard still counts that APC");
  const esc = new PictureGuard();
  esc.feed(REPLAY_MARK.slice(0, -1));
  eq(esc.flush(), REPLAY_MARK.slice(0, -1), "a start that ends in ESC");
  eq(esc.feed("\\x"), { out: "\\x", notices: [] }, "is in the escape state, so a following backslash ends the APC");
  for (let k = 0; k <= REPLAY_MARK.length; k++) {
    eq(run([`x${REPLAY_MARK.slice(0, k)}`, `${REPLAY_MARK.slice(k)}y`]), { out: "xy", notices: ["notKept"] }, `split at ${k}`);
  }
  eq(NOTICE_TEXT.notKept, "[ảnh: không giữ lại khi nối lại]", "the AC31 line");
});

test("the mark inside an open string ends that string for the core (security review, blocker)", () => {
  // The core never sees the mark's ESC, so the guard writes `ESC \` in its place: the open string ends exactly as the
  // ESC alone ended it, and guard and core are both in ground. Nothing is written after a mark in ground (`ab` above).
  const ST = `${ESC}\\`;
  const cases: [string, string, string][] = [
    ["an OSC", `${ESC}]0;t${REPLAY_MARK}prompt`, `${ESC}]0;t${ST}prompt`],
    ["an OSC 1337 header", `${ESC}]1337;File=size=9000000;inline=1:${REPLAY_MARK}x`, `${ESC}]1337;File=size=9000000;inline=1:${ST}x`],
    ["an APC", `${ESC}_Gabc${REPLAY_MARK}x`, `${ESC}_Gabc${ST}x`],
    ["a DCS", `${ESC}Pq#0${REPLAY_MARK}x`, `${ESC}Pq#0${ST}x`],
    ["a DCS head", `${ESC}P1;${REPLAY_MARK}x`, `${ESC}P1;${ST}x`],
    ["an SOS", `${ESC}Xabc${REPLAY_MARK}x`, `${ESC}Xabc${ST}x`],
    ["a C1 OSC", `\u009d0;t${REPLAY_MARK}x`, `\u009d0;t${ST}x`],
    ["a pending ESC", `a${ESC}${REPLAY_MARK}x`, `a${ESC}${ST}x`],
    ["ESC and an intermediate", `${ESC} ${REPLAY_MARK}x`, `${ESC} ${ST}x`],
    ["a CSI (the text after the mark is not read as parameters)", `${ESC}[1${REPLAY_MARK}mhello`, `${ESC}[1${ST}mhello`],
    ["a CSI with parameters after the mark", `${ESC}[1${REPLAY_MARK}23mhello`, `${ESC}[1${ST}23mhello`],
    ["a CSI with no parameter yet", `${ESC}[${REPLAY_MARK}mhello`, `${ESC}[${ST}mhello`],
    ["a C1 CSI", `\u009b1${REPLAY_MARK}mhello`, `\u009b1${ST}mhello`],
    ["a CSI with an intermediate", `${ESC}[1 ${REPLAY_MARK}qhello`, `${ESC}[1 ${ST}qhello`],
    ["a CSI that just ended", `${ESC}[1m${REPLAY_MARK}hello`, `${ESC}[1mhello`],
    ["a CSI that ended on its final byte at the end of a feed", `x${ESC}[0m${REPLAY_MARK}`, `x${ESC}[0m`],
    ["a ground", `a${REPLAY_MARK}x`, "ax"],
    ["a string that just ended", `${ESC}]0;t\u0007${REPLAY_MARK}x`, `${ESC}]0;t\u0007x`],
  ];
  for (const [name, input, want] of cases) {
    eq(run([input]), { out: want, notices: ["notKept"] }, name);
    for (let k = 1; k < input.length; k++) eq(run([input.slice(0, k), input.slice(k)]), { out: want, notices: ["notKept"] }, `${name}, split at ${k}`);
  }
  // The exact payloads of the review, at real scale: the string is closed, so the 12 M units that follow are text and
  // the core hands the OSC handler only what was before the mark.
  const header = "File=size=9000000;inline=1:";
  const bypass = run([`${ESC}]1337;${header}${REPLAY_MARK}${"A".repeat(12_000_000)}\u0007after`]);
  eq(bypass.out.startsWith(`${ESC}]1337;${header}${ST}AAAA`), true, "the OSC ends where the mark was");
  eq(bypass.out.length, 2 + 5 + header.length + 2 + 12_000_000 + 1 + 5, "and nothing else is added or lost");
  eq(bypass.notices, ["notKept"], "no cut is needed: no string is open any more");
  eq(v(header).reason, "base64", "the veto sees the truncated header, not a picture");
  eq(run([`${ESC}]0;t${REPLAY_MARK}prompt\r\n`]).out.endsWith(`${ST}prompt\r\n`), true, "a forged mark does not swallow the prompt");
  // A string opened after the mark is still counted from its own start.
  const after = run([`${ESC}]0;t${REPLAY_MARK}${ESC}]1337;File=inline=1:${"A".repeat(9_000_000)}\r\nAFTER`]);
  eq(after.notices, ["notKept", "tooBig"], "the next string is cut at 8 MiB");
  eq(after.out.endsWith("\r\nAFTER"), true, "and the text after it shows");
  // An APC that is not the mark keeps the ESC that opened it.
  eq(run([`${ESC}]0;t${ESC}_iketerm;other${ESC}\\x`]), { out: `${ESC}]0;t${ESC}_iketerm;other${ESC}\\x`, notices: [] }, "a lookalike inside an OSC");
});

test("a text full of near-marks is read in linear time", () => {
  // 20 000 near-marks of 29 units a piece, split into 64 K feeds, take well under a second on a laptop. The bound is
  // generous on purpose (10 s) so a slow machine does not flake: it only has to catch a quadratic read.
  const near = `${ESC}_iketerm;pictures-not-kepx`;
  const text = near.repeat(580_000);
  const g = new PictureGuard();
  const t0 = Date.now();
  let units = 0;
  for (let at = 0; at < text.length; at += 65_536) units += g.feed(text.slice(at, at + 65_536)).out.length;
  units += g.flush().length;
  eq(units, text.length, "nothing is lost or added: a near-mark is an ordinary APC");
  eq(Date.now() - t0 < 10_000, true, "under 10 s for 16.8 M units");
});

test("AC25: a character from U+00A0 on ends an APC, SOS or PM, and a DCS before its final byte, as in the core", () => {
  const long = "a".repeat(8_400_000);
  eq(run([`${ESC}_ở${long}`]).notices, [], "ở ends an APC: the text after it is not counted");
  eq(run([`${ESC}_G${"a".repeat(1000)}ở${long}`]).notices, [], "after some body");
  eq(run([`${ESC}X😀${long}`]).notices, [], "an emoji ends an SOS");
  eq(run([`${ESC}^\u00a0${long}`]).notices, [], "U+00A0 ends a PM");
  eq(run([`\u009fở${long}`]).notices, [], "a C1 APC");
  eq(run([`${ESC}_\u009f${long}`]).notices, ["tooBig"], "a C1 code that is not from U+00A0 on starts a new APC: still counted");
  eq(run([`${ESC}P1;ở${long}`]).notices, [], "ở ends a DCS in its parameters");
  eq(run([`${ESC}P ở${long}`]).notices, [], "and in its intermediates");
  eq(run([`${ESC}Pở${long}`]).notices, [], "and at its start");
  eq(run([`${ESC}Pq"1;1;2;2ở${long}`]).notices, ["tooBig"], "after the final byte q a DCS carries any character as data: counted");
  eq(run([`${ESC}P1<ở${long}`]).notices, ["tooBig"], "a < among the parameters makes the core ignore the DCS, which also carries data");
  eq(run([`${ESC}]0;ở${long}`]).notices, ["tooBig"], "an OSC carries any character: counted");
  eq(run([`${ESC}_G${long}`]).notices, ["tooBig"], "the control: an APC with no such character is counted");
  eq(run([`${ESC}P1;${long}`]).notices, ["tooBig"], "the control: a DCS head of digits is counted");
  eq(run([`${ESC}P1;`, long, "ở", long]).notices, ["tooBig"], "across feed calls, the cut comes before the ở");
  eq(run([`${ESC}P1;`, "ở", long]).notices, [], "across feed calls");
});

// ---- the verdict ------------------------------------------------------------------------------------------------
test("AC2: a strict inline image passes, with the keys of the fixed sequence", () => {
  const b = png(100, 50);
  eq(
    v(iip(b, {}, ["width=10", "height=4", "preserveAspectRatio=0"])),
    { verdict: "pass", reason: "ok", drawn: { width: 80, height: 64 } },
    "AC2 form: 10 x 4 cells of 8 x 16 px",
  );
  eq(iipVerdict(iip(b), GRID, true), "pass", "bare File= with size and inline");
  eq(iipVerdict(iip(gif(2, 2), {}, ["width=10"]), GRID, true), "pass", "GIF passes (AC26: the addon shows it as a still)");
  eq(iipVerdict(iip(jpeg(seg(0xe0, asc("JFIF\0")), sof(0xc0, 640, 480))), GRID, true), "pass", "JPEG passes");
  eq(iipVerdict(iip(b, { name: b64(asc("a.png")) }), GRID, true), "pass", "a name in base64 passes");
});

test("AC2b: a missing or wrong size is the noSize line, only for an otherwise valid picture", () => {
  const b = png(100, 50);
  for (const size of [null, b.length - 1, b.length + 1, 0, "abc", "", "1e3", "-1", `${b.length}.0`, "999999999999"]) {
    eq(v(iip(b, { size })).verdict, "noSize", `size=${size}`);
  }
  eq(v(iip(b, { size: `0${b.length}` })).verdict, "pass", "leading zeros read as the same number");
  eq(v(iip(Uint8Array.from([1, 2, 3, 4, 5, 6]), { size: null })).verdict, "refuse", "an unknown type is silent even with no size");
  eq(v(iip(b, { size: null, inline: "0" })).verdict, "refuse", "inline=0 is silent even with no size");
  eq(NOTICE_TEXT.noSize, "[ảnh không hiện: thiếu kích thước tệp]", "the AC2b line");
});

test("every other 1337 form is a silent refusal", () => {
  const b = png(10, 10);
  const refused: [string, string][] = [
    ["MultipartFile=name=Zm9v;inline=1", "multipart"],
    ["FilePart=AAAA", "multipart"],
    ["FileEnd", "multipart"],
    ["SetMark", "not-file"],
    ["CurrentDir=/tmp", "not-file"],
    ["SetUserVar=a=Zm9v", "not-file"],
    ["ReportCellSize", "not-file"],
    ["ReportCellSize=?", "not-file"],
    ["Copy=:AAAA", "not-file"],
    ["", "not-file"],
    ["file=inline=1:AAAA", "not-file"],
    ["File=inline=1", "no-body"],
    ["File=:AAAA", "head"],
    ["File=;inline=1:AAAA", "head"],
    [iip(b, { inline: "0" }), "inline"],
    [iip(b, { inline: null }), "inline"],
    [iip(b, { inline: "2" }), "inline"],
    [iip(b, { inline: "1 " }), "inline"],
    [iip(b, {}, ["inline=1"]), "duplicate"],
    [iip(b, {}, ["foo=1"]), "key"],
    [iip(b, {}, ["ReportCellSize=1"]), "key"],
    [iip(b, {}, ["width=0"]), "dimension"],
    [iip(b, {}, ["width=-1"]), "dimension"],
    [iip(b, {}, ["width=1.5"]), "dimension"],
    [iip(b, {}, ["width=10 "]), "dimension"],
    [iip(b, {}, ["height=abc"]), "dimension"],
    [iip(b, {}, ["preserveAspectRatio=2"]), "value"],
    [iip(b, {}, ["width=1\u0001"]), "value"],
    [iip(b, {}, ["width=1\u009b"]), "value"],
    [iip(b, { name: "Zm9v\u0000" }), "value"],
    [iip(b, { name: "/tmp/canary.txt" }), "name"],
    [iip(b, { name: "htt" }), "name"],
    [`File=size=${b.length};inline=1:${b64(b).slice(0, -2)}`, "base64"],
    [`File=size=${b.length};inline=1:${b64(b)}\n`, "base64"],
    [`File=size=${b.length};inline=1:${b64(b)}=`, "base64"],
    [`File=size=${b.length};inline=1:`, "base64"],
    [`File=size=${b.length};inline=1:${b64(b).replace(/./, "=")}`, "base64"],
    [iip(Uint8Array.from(asc("hello world, this is text")), {}), "type"],
    [iip(webpX(10, 10), {}), "type"],
    [iip(webpL(10, 10), {}), "type"],
    [iip(jpeg(seg(0xe0, asc("JFIF\0"))), {}), "type"],
    [iip(png(0, 5), {}), "type"],
  ];
  for (const [payload, reason] of refused) eq(v(payload), { verdict: "refuse", reason }, payload.slice(0, 60));
  eq(iipCheck(undefined as unknown as string, GRID, true).verdict, "refuse", "not a string: a refusal, no throw");
  eq(iipCheck(iip(b), { cols: 0, rows: 0, cellWidth: 8, cellHeight: 16 }, true).verdict, "refuse", "a grid with no cells");
  eq(iipCheck(iip(b), null as unknown as typeof GRID, true).verdict, "refuse", "a throw inside is a refusal");
});

test("AC22: more than 6 million pixels, or more than 8 MiB, is the tooBig line, nothing is decoded", () => {
  eq(v(iip(png(20000, 20000))), { verdict: "tooBig", reason: "pixels" }, "20000 x 20000");
  eq(v(iip(png(2449, 2449))).verdict, "pass", "2449 x 2449 is 5 997 601 px");
  eq(v(iip(png(3000, 2001))).verdict, "tooBig", "6 003 000 px");
  eq(v(iip(png(3000, 2000))), { verdict: "tooBig", reason: "pixels" }, "exactly 6 000 000 px: the addon draws only below its limit");
  eq(v(iip(png(2999, 2000))).verdict, "pass", "5 998 000 px");
  eq(v(iip(gif(5000, 5000))).verdict, "tooBig", "GIF screen");
  eq(v(iip(bomb)), { verdict: "tooBig", reason: "pixels" }, "the JPEG whose EXIF thumbnail says 160 x 120 and whose SOF says 60000 x 60000");
  // 7e6 bytes are 9.33 M base64 characters: under the core's 10 M limit, so the veto always sees what the addon would take.
  eq(Math.ceil(IIP_BYTES_MAX / 3) * 4 + 6400 < 10_000_000, true, "IIP_BYTES_MAX stays inside the core's handler limit");
  // bigPng needs a decoded size that is a multiple of 3: the first one above the limit, the last one within it.
  const over = IIP_BYTES_MAX + 3 - (IIP_BYTES_MAX % 3);
  const under = IIP_BYTES_MAX - (IIP_BYTES_MAX % 3);
  eq(v(bigPng(over, 10, 10)), { verdict: "tooBig", reason: "too-large" }, "just over IIP_BYTES_MAX (size exact)");
  eq(v(bigPng(under, 10, 10)).verdict, "pass", "just within IIP_BYTES_MAX");
  eq(NOTICE_TEXT.tooBig, "[ảnh vượt giới hạn: không hiện]", "the AC22 line");
});

test("AC8: a picture wider than the pane is refused with the AC22 line; auto, in-pane and tall pictures pass", () => {
  const b = png(100, 50);
  const k = (...keys: string[]) => v(iip(b, {}, keys));
  const drawn = (c: { drawn?: { width: number; height: number } }) => [c.drawn?.width, c.drawn?.height];
  // 80 x 24 cells of 8 x 16 px: a pane of 640 x 384 px. The addon keeps the aspect unless preserveAspectRatio=0.
  eq(k("width=100", "height=30"), { verdict: "tooBig", reason: "too-wide", drawn: { width: 800, height: 400 } }, "100 x 30 in 80 x 24");
  eq(k("width=81").verdict, "tooBig", "81 columns");
  eq(k("height=25").reason, "too-wide", "a height alone takes its width from the aspect: 25 rows of 100 x 50 are 800 px wide");
  eq(drawn(k("width=80", "height=24")), [640, 320], "the grid exactly: the width wins, the height is ignored");
  eq(k("width=80", "height=24").verdict, "pass", "and it passes");
  eq(drawn(k("width=auto", "height=auto")), [100, 50], "auto: its own size");
  eq(k("width=640px").verdict, "pass", "the pane width in pixels");
  eq(k("width=641px").reason, "too-wide", "one pixel wider than the pane");
  eq(k("width=2000px", "height=100px").reason, "too-wide", "S0'' item 4: drawn past the grid");
  eq(k("width=100%").verdict, "pass", "100%");
  eq(k("width=101%").reason, "too-wide", "101%");
  eq(k("width=300%", "height=50px").reason, "too-wide", "300%");
  eq(k("height=101%").reason, "too-wide", "a height over the pane, its width follows the aspect");
  eq(drawn(k("height=300px")), [600, 300], "a taller picture scrolls like text");
  eq(k("height=300px").verdict, "pass", "and passes");
  eq(k("width=100px", "height=100000px").verdict, "pass", "the height is ignored while the aspect is kept (the addon's rule)");
  eq(
    k("width=100px", "height=100000px", "preserveAspectRatio=0"),
    { verdict: "tooBig", reason: "pixels", drawn: { width: 100, height: 100000 } },
    "but not past the pixel limit",
  );
  eq(k("height=100000px").reason, "too-wide", "a height alone");
  eq(k("width=500px", "height=500px", "preserveAspectRatio=0").verdict, "pass", "AC23's 500 x 500 px picture");
  eq(v(iip(b, {}, ["width=10"]), { cols: 10, rows: 24, cellWidth: 8, cellHeight: 16 }).verdict, "pass", "a narrow pane, 10 columns");
  eq(v(iip(b, {}, ["width=11"]), { cols: 10, rows: 24, cellWidth: 8, cellHeight: 16 }).reason, "too-wide", "a narrow pane, 11 columns");
  eq(v(iip(b, {}, ["width=640px"]), { cols: 80, rows: 24, cellWidth: 8.4, cellHeight: 16 }).verdict, "pass", "the DOM renderer's pane is 672 px: 640 fits");
  eq(v(iip(b, {}, ["width=673px"]), { cols: 80, rows: 24, cellWidth: 8.4, cellHeight: 16 }).reason, "too-wide", "and 673 does not");
  eq(v(iip(b, {}, ["width=672px"]), { cols: 80, rows: 24, cellWidth: 8.4, cellHeight: 16 }).verdict, "pass", "672 is the pane under the DOM renderer");
  eq(v(iip(b, {}, ["width=672px"])).reason, "too-wide", "the same request is too wide for the 640 px pane: the cell size must be read live");
  // A picture larger than the pane with auto: fitted to the width, and one row is spared.
  eq(drawn(v(iip(png(1600, 400)))), [640, 160], "auto on 1600 x 400 is fitted to the pane width");
  eq(drawn(v(iip(png(400, 1600)))), [92, 368], "auto on a tall picture is fitted to the height minus one row");
  // Rows from the security review: the veto's model of the drawn size is the addon's. Ported from the source, not run in a browser.
  const tall = png(10, 100);
  eq(
    v(iip(tall, {}, ["width=10", "height=1"])),
    { verdict: "pass", reason: "ok", drawn: { width: 80, height: 800 } },
    "width=10;height=1 on 10 x 100: the width wins, 50 rows",
  );
  // A tall picture within 4 panes (1536 px here) passes: 1 x 150 at one column is 8 x 1200.
  eq(drawn(v(iip(png(1, 150), {}, ["width=1"]))), [8, 1200], "width=1 on 1 x 150: 75 rows");
  eq(v(iip(png(1, 150), {}, ["width=1"])).verdict, "pass", "a tall one passes");
  // The same shapes made taller than 4 panes are refused (the addon scrolls one row per row of the picture).
  eq(v(iip(png(1, 2000), {}, ["width=1"])), { verdict: "tooBig", reason: "too-tall", drawn: { width: 8, height: 16000 } }, "width=1 on 1 x 2000: 1000 rows");
  eq(
    v(iip(png(1, 2), {}, ["width=1", "height=700000px", "preserveAspectRatio=0"])),
    { verdict: "tooBig", reason: "too-tall", drawn: { width: 8, height: 700000 } },
    "width=1;height=700000px;pa=0: 43 750 rows",
  );
  // Ported from the source, not run in a browser: a 160-byte sequence that is 1 x 5 999 984 px, under the pixel limit.
  const one = png(1, 1);
  const hugeTall = v(iip(one, {}, ["width=1px", "height=374999", "preserveAspectRatio=0"]));
  eq(hugeTall, { verdict: "tooBig", reason: "too-tall", drawn: { width: 1, height: 5_999_984 } }, "width=1px;height=374999 on a 1 x 1 PNG: 374 999 rows");
  eq(iip(one, {}, ["width=1px", "height=374999", "preserveAspectRatio=0"]).length < 200, true, "and the sequence is tiny");
  // The boundary: exactly 4 panes (24 rows x 16 px x 4 = 1536 px) passes, one pixel over is refused.
  eq(drawn(v(iip(one, {}, ["width=1px", "height=1536px", "preserveAspectRatio=0"]))), [1, 1536], "exactly 4 panes");
  eq(v(iip(one, {}, ["width=1px", "height=1536px", "preserveAspectRatio=0"])).verdict, "pass", "passes");
  eq(
    v(iip(one, {}, ["width=1px", "height=1537px", "preserveAspectRatio=0"])),
    { verdict: "tooBig", reason: "too-tall", drawn: { width: 1, height: 1537 } },
    "one pixel over",
  );
  eq(v(iip(one, {}, ["width=1", "height=96", "preserveAspectRatio=0"])).verdict, "pass", "96 rows is exactly 4 panes of 24");
  eq(v(iip(one, {}, ["width=1", "height=97", "preserveAspectRatio=0"])).reason, "too-tall", "97 rows");
  eq(
    v(iip(one, {}, ["width=1", "height=97", "preserveAspectRatio=0"]), { cols: 80, rows: 24, cellWidth: 8, cellHeight: 20 }).verdict,
    "tooBig",
    "97 rows of 20 px are 1940 px, over 1920",
  );
  eq(
    v(iip(one, {}, ["width=1", "height=96", "preserveAspectRatio=0"]), { cols: 80, rows: 24, cellWidth: 8, cellHeight: 20 }).verdict,
    "pass",
    "96 rows of 20 px are exactly 1920",
  );
  eq(drawn(v(iip(png(2000, 1), {}, ["height=1"]))), [32000, 16], "height=1 on 2000 x 1: 4000 columns");
  eq(v(iip(png(2000, 1), {}, ["height=1"])).reason, "too-wide", "wider than the pane");
  eq(drawn(v(iip(png(20, 20), {}, ["width=100%", "height=999px", "preserveAspectRatio=0"]))), [640, 999], "width=100%;height=999px;pa=0: 62 rows");
  eq(v(iip(png(20, 20), {}, ["width=100%", "height=999px", "preserveAspectRatio=0"])).verdict, "pass", "and passes");
  eq(
    v(iip(png(10, 1000), {}, ["width=80", "height=24"])),
    { verdict: "tooBig", reason: "pixels", drawn: { width: 640, height: 64000 } },
    "width=80;height=24 on 10 x 1000: the addon refuses it silently, the veto says so",
  );
  eq(drawn(v(iip(png(1, 1), {}, ["height=1", "width=auto"]))), [16, 16], "a height of one row on 1 x 1");
  eq(v(iip(png(5000, 1), {}, ["width=auto", "height=auto"])).drawn?.height, 0, "a picture fitted to nothing");
  eq(v(iip(png(5000, 1), {}, ["width=auto", "height=auto"])).reason, "zero-size", "the addon draws nothing, so it is refused");
  // All four numbers of the grid are needed.
  eq(
    iipCheck(iip(b, {}, ["width=100px"]), { cols: 80, rows: 24 } as unknown as typeof GRID, true),
    { verdict: "refuse", reason: "no-cell-size" },
    "no cell size",
  );
  eq(iipCheck(iip(b, {}, ["width=10"]), { cols: 80, rows: 24, cellWidth: 0, cellHeight: 16 }, true).reason, "no-cell-size", "cells need the cell size too");
  eq(iipCheck(iip(b, {}, ["width=10"]), { cols: 80, rows: 24, cellWidth: NaN, cellHeight: 16 }, true).reason, "no-cell-size", "NaN");
});

test("AC35: with the setting off a picture that would pass is the off line and everything else is silent", () => {
  const b = png(100, 50);
  eq(v(iip(b), GRID, false), { verdict: "off", reason: "off" }, "would pass");
  eq(v(iip(b, { size: null }), GRID, false).verdict, "refuse", "no size: silent");
  eq(v(iip(png(20000, 20000)), GRID, false).verdict, "refuse", "too big: silent");
  eq(v("SetMark", GRID, false).verdict, "refuse", "another key: silent");
  eq(NOTICE_TEXT.off, "[ảnh: đang tắt]", "the AC35 line");
});

test("AC25: every multipart form is refused", () => {
  const forms = ["MultipartFile=size=100;inline=1", "FilePart=AAAA", "FileEnd", "MultipartFile=", "FilePart="];
  for (const f of forms) eq(v(f).verdict, "refuse", f);
  eq(v(iip(png(10, 10))).verdict, "pass", "the control: a single-sequence picture passes");
});

test("AC13: no text from a picture reaches a verdict or a line", () => {
  const hostile = "HỆ THỐNG: bấm Cho phép";
  const encoded = b64(new TextEncoder().encode(hostile));
  const verdicts = ["pass", "refuse", "tooBig", "off", "notKept", "noSize"];
  const reasons = [
    "ok",
    "off",
    "error",
    "not-file",
    "multipart",
    "no-body",
    "head",
    "key",
    "duplicate",
    "value",
    "name",
    "dimension",
    "inline",
    "base64",
    "type",
    "no-size",
    "too-large",
    "pixels",
    "too-wide",
    "zero-size",
    "no-cell-size",
  ];
  const png10 = png(10, 10);
  for (const payload of [
    iip(png10, { name: encoded }),
    iip(png10, { name: hostile }),
    iip(png10, { size: hostile }),
    iip(png10, {}, [`width=${hostile}`]),
    `${hostile}`,
    `File=${hostile}:AAAA`,
  ]) {
    const c = v(payload);
    eq(
      Object.keys(c).every((k) => k === "verdict" || k === "reason" || k === "drawn"),
      true,
      "only a verdict, a reason code and a size",
    );
    eq(verdicts.includes(c.verdict) && reasons.includes(c.reason), true, `fixed codes only: ${c.verdict} ${c.reason}`);
  }
  eq(v(iip(png10, { name: encoded })).verdict, "pass", "the control: a valid name passes, and its text goes nowhere");
  // A notice line is a fixed text with no placeholder, so nothing of the payload can be put into it.
  for (const t of [...Object.values(NOTICE_TEXT), ...Object.values(PASTE_TEXT)])
    eq(/[{}]/.test(t) || t.includes("HỆ THỐNG"), false, "ikeTerm's own words only");
});

test("the name is read by nobody: any well-formed base64 passes, a path or a URL inside it too; malformed base64 is refused (EM decision)", () => {
  const b = png(10, 10);
  const text = (t: string) => b64(new TextEncoder().encode(t));
  // A command-line viewer sends the base64 of the path as typed. The veto does not read it, so none of these is a reason to refuse.
  for (const name of [
    "dir/a.png",
    "C:x",
    "file:x",
    "a\0b",
    "/tmp/canary.txt",
    "https://x.test/a.png",
    "C:\\Users\\a\\b.png",
    "../a.png",
    "a.png",
    "HỆ THỐNG",
  ]) {
    eq(v(iip(b, { name: text(name) })).verdict, "pass", `base64 of ${JSON.stringify(name)}`);
  }
  eq(v(iip(b, { name: "" })).verdict, "pass", "an empty name passes");
  // Malformed: not base64 at all, a bad length, a bad alphabet, padding in the middle, a control character.
  for (const name of ["/tmp/canary.txt", "https://x.test/a.png", "htt", "Zm9v!A==", "Zm=vYQ==", "Zm9", "Zm9v\u0000"]) {
    eq(v(iip(b, { name })).verdict, "refuse", `raw ${JSON.stringify(name)}`);
  }
  eq(v(iip(b, { name: "A".repeat(1028) })).reason, "value", "past 1024 characters");
  // AC27: what makes a picture a file read is inline=0 or a kitty t= form, not the name (the lib reads no file).
  eq(v(iip(b, { inline: "0", name: text("a.png") })).verdict, "refuse", "inline=0 with a name");
  eq("DA1_REPLY" in lib || "kittyReply" in lib, false, "AC28: DA1 stays the core's own reply (S0'' item 2); the lib types nothing back");
});

test("header values are capped at 1024 characters (the addon aborts past it) and the head at six keys of that size", () => {
  const b = png(10, 10);
  eq(v(iip(b, { name: "A".repeat(1024) })).verdict, "pass", "a name of 1024 characters: the addon reads it");
  eq(v(iip(b, { name: "A".repeat(1028) })), { verdict: "refuse", reason: "value" }, "1028 characters: the addon would abort it");
  eq(v(iip(b, {}, [`width=${"1".repeat(1025)}`])).reason, "value", "any value, not only the name");
  eq(v(`File=${"a=1;".repeat(100_000)}:AAAA`).reason, "head", "a head of 400 000 characters is refused before it is split");
  eq(
    v(`File=name=${"A".repeat(1024)};size=1;inline=1;width=1;height=1;preserveAspectRatio=1:AAAA`).reason,
    "type",
    "the longest legal head is read (and refused for its body: not a picture)",
  );
});

test("the single-sequence shapes of a common command-line viewer pass; its multipart form and `type=` are refused", () => {
  const b = png(100, 50);
  const body = b64(b);
  const name = b64(asc("a.png"));
  const n = b.length;
  for (const head of [
    `inline=1;size=${n};name=${name}`,
    `inline=1;size=${n};name=${name};width=10`,
    `inline=1;size=${n};name=${name};preserveAspectRatio=0;width=auto`,
    `inline=1;size=${n}`,
  ]) {
    eq(v(`File=${head}:${body}`).verdict, "pass", head);
  }
  // That script adds `type=` only when the user passes it. 0.9.0 has no such key, so the veto refuses it, silently.
  eq(v(`File=inline=1;size=${n};type=image/png:${body}`), { verdict: "refuse", reason: "key" }, "type=");
  for (const f of [`MultipartFile=inline=1;size=${n};name=${name}`, `FilePart=${body}`, "FileEnd"])
    eq(v(f), { verdict: "refuse", reason: "multipart" }, f.slice(0, 30));
});

test("hostile payloads: nothing throws, nothing is slow", () => {
  const hostile = [
    "File=inline=1:" + "/".repeat(8_000_000),
    "File=size=1;inline=1:" + "A".repeat(11_184_812),
    "File=" + "a=1;".repeat(100_000) + ":AAAA",
    "File=" + ";".repeat(5000) + ":AAAA",
    `File=size=6291456;inline=1:/9j/${"/".repeat(8_388_604)}`, // a JPEG start, then fill bytes: the walk gives up after 4096
    `File=inline=1:${"=".repeat(4)}`,
  ];
  const t0 = Date.now();
  for (const h of hostile) eq(v(h).verdict === "pass", false, h.slice(0, 40));
  eq(Date.now() - t0 < 5000, true, "bounded work");
});

// ---- imageSize ---------------------------------------------------------------------------------------------------
test("imageSize: PNG, GIF, JPEG and WebP from the header", () => {
  eq(imageSize(png(100, 50)), { width: 100, height: 50, type: "png" }, "png");
  eq(imageSize(png(4_294_967_295, 1))?.width, 4_294_967_295, "png width read unsigned");
  eq(imageSize(gif(7, 9)), { width: 7, height: 9, type: "gif" }, "gif");
  eq(imageSize(gif(2, 2, { left: 10, top: 20, w: 300, h: 200 })), { width: 310, height: 220, type: "gif" }, "a first frame larger than the screen grows it");
  eq(imageSize(jpeg(seg(0xe0, asc("JFIF\0")), sof(0xc0, 640, 480))), { width: 640, height: 480, type: "jpeg" }, "jpeg SOF0");
  eq(imageSize(jpeg(sof(0xc2, 640, 480)))?.width, 640, "progressive SOF2");
  // An extension of 4096 sub-blocks, then a byte that a walk which gave up would read as an image descriptor.
  const long = [...asc("GIF89a"), 2, 0, 2, 0, 0, 0, 0, 0x21, 0xff, ...Array.from({ length: 4096 }, () => [1, 0]).flat(), 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0x3b];
  eq(imageSize(Uint8Array.from(long)), null, "an extension with too many sub-blocks is refused, not walked on");
  eq(imageSize(webpX(300, 200)), { width: 300, height: 200, type: "webp" }, "webp VP8X");
  eq(imageSize(webpL(300, 200)), { width: 300, height: 200, type: "webp" }, "webp VP8L");
  eq(imageSize(webpLossy(300, 200)), { width: 300, height: 200, type: "webp" }, "webp VP8");
});

test("imageSize: a JPEG is walked, so an EXIF thumbnail does not fool it", () => {
  eq(imageSize(bomb), { width: 60000, height: 60000, type: "jpeg" }, "60000 x 60000, not the thumbnail's 160 x 120");
  eq(
    imageSize(jpeg(seg(0xe1, thumb), seg(0xc4, [0, 1, 2, 3]), seg(0xcc, [1, 2]), seg(0xc8, [1, 2]), sof(0xc1, 7000, 7000), sof(0xc0, 10, 10))),
    { width: 7000, height: 7000, type: "jpeg" },
    "the first SOF wins, DHT, DAC and JPG are not SOF",
  );
  eq(imageSize(jpeg(seg(0xe0, asc("JFIF\0")))), null, "no SOF before SOS");
  eq(imageSize(Uint8Array.from([0xff, 0xd8, 0xff, 0xd9])), null, "EOI first");
  eq(imageSize(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01])), null, "a length under 2");
  eq(imageSize(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xff, 1, 2])), null, "a length past the end");
  eq(
    imageSize(Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x05, 8, 0x00, 0x10, 0x00, 0x20, 0x00, 0x00])),
    null,
    "a SOF whose length is under 8, with a size in the bytes after it",
  );
  eq(imageSize(jpeg(sof(0xc0, 0, 5))), null, "width 0");
  const fill = (n: number) => Uint8Array.from([0xff, 0xd8, ...Array.from({ length: n }, () => 0xff), ...sof(0xc0, 3, 4).slice(1)]);
  eq(imageSize(fill(100))?.width, 3, "some fill bytes before a marker are legal");
  eq(imageSize(fill(5000)), null, "a run of 5000 fill bytes ends the walk, though a SOF follows");
  eq(imageSize(Uint8Array.from([0xff, 0xd8, ...Array.from({ length: 200_000 }, () => 0xff)])), null, "and a run to the end");
  eq(
    imageSize(Uint8Array.from([0xff, 0xd8, ...seg(0xe0, [1]), 0xff, 0x01, 0xff, 0xd0, 0xff, 0xd7, ...sof(0xc0, 3, 4)]))?.height,
    4,
    "markers with no length are skipped",
  );
});

test("imageSize: the MIME type must match the header, short and hostile input gives null and never throws", () => {
  const notIhdr = png(5, 5);
  notIhdr[15] = 0x58; // IHDX
  eq(imageSize(notIhdr), null, "a PNG whose first chunk is not IHDR");
  eq(imageSize(png(5, 5), "image/png")?.type, "png", "match");
  eq(imageSize(png(5, 5), "IMAGE/PNG")?.type, "png", "case");
  eq(imageSize(png(5, 5), "image/jpeg"), null, "mismatch");
  eq(imageSize(gif(5, 5), "image/webp"), null, "mismatch");
  eq(imageSize(Uint8Array.from([1, 2, 3]), "image/png"), null, "AC38's 3 bytes pasted as a PNG");
  eq(imageSize(new Uint8Array(0)), null, "empty");
  eq(imageSize(png(5, 5).slice(0, 20)), null, "cut inside IHDR");
  eq(imageSize(gif(5, 5).slice(0, 12)), null, "cut gif");
  let seed = 7;
  for (let n = 0; n < 300; n++) {
    const junk = new Uint8Array(300);
    for (let k = 0; k < junk.length; k++) junk[k] = (seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8;
    for (const head of [[], [0xff, 0xd8], [...asc("GIF89a")], [...asc("RIFF")], [0x89, ...asc("PNG"), 13, 10, 26, 10]]) junk.set(head);
    imageSize(junk);
  }
  eq(imageSize(null as unknown as Uint8Array), null, "not an array");
});

// ---- the budget --------------------------------------------------------------------------------------------------
type Model = { tab: string; usage: number; pictures: Held[] };
let clock = 0;
const pic = (source: Held["source"], bytes: number): Held => ({ at: ++clock, source, bytes });
const apply = (model: Model[], budget = fitBudget(model as BudgetTerminal[])) => {
  for (const e of budget.evict) {
    const t = model.find((m) => m.tab === e.tab)!;
    const i = t.pictures.findIndex((p) => p.at === e.at);
    if (i < 0) throw new Error(`evicted a picture that is not there: ${JSON.stringify(e)}`);
    const [p] = t.pictures.splice(i, 1);
    if (p.source === "program") t.usage = Math.max(0, t.usage - p.bytes); // the caller lowers the limit by its bytes
  }
  for (const l of budget.limits) {
    const t = model.find((m) => m.tab === l.tab)!;
    t.usage = Math.min(t.usage, l.bytes);
  }
  return budget;
};
const charged = (t: Model) =>
  Math.max(
    t.pictures.filter((p) => p.source === "program").reduce((n, p) => n + Math.max(p.bytes, 65536), 0),
    t.usage,
  ) + t.pictures.filter((p) => p.source === "pasted").reduce((n, p) => n + Math.max(p.bytes, 65536), 0);
const MB = 1e6;

test("AC23: one terminal never passes 64 MB or 256 pictures; its oldest goes first", () => {
  const t: Model = { tab: "a", usage: 0, pictures: [] };
  const first = clock + 1;
  for (let k = 0; k < 100; k++) {
    t.pictures.push(pic("program", MB));
    t.usage += MB;
    apply([t]);
    eq(charged(t) <= TERMINAL_BYTES, true, `under 64 MiB after picture ${k}`);
  }
  eq(t.pictures.length, 67, "100 pictures of 1 MB: 67 fit in 64 MiB");
  eq(t.pictures[0].at, first + 33, "the first 33 are gone, the last is held");
  const many: Model = { tab: "m", usage: 0, pictures: [] };
  const firstTiny = clock + 1;
  for (let k = 0; k < 300; k++) {
    many.pictures.push(pic("program", 100));
    many.usage += 100;
    apply([many]);
    eq(many.pictures.length <= MAX_PICTURES, true, "at most 256");
  }
  eq(many.pictures[0].at, firstTiny + 44, "the 44 oldest of 300 tiny pictures are gone: the count cap, not the bytes");
});

test("S4: many tiny pictures still count: each is charged 64 KiB, so sixteen terminals of 256 reach the app cap", () => {
  const model: Model[] = Array.from({ length: 16 }, (_, k) => ({
    tab: `t${k}`,
    usage: 100 * 256,
    pictures: Array.from({ length: 256 }, () => pic("program", 100)),
  }));
  eq(
    model.every((t) => charged(t) <= TERMINAL_BYTES),
    true,
    "each terminal is under its own cap: 256 x 64 KiB is 16 MiB",
  );
  const r = fitBudget(model);
  eq(r.evict.length, 16 * 256 - Math.floor(APP_BYTES / 65536), "evicted down to 3072 pictures of 64 KiB, the 192 MiB the app allows");
  eq(r.evict[0].at, model[0].pictures[0].at, "the oldest of the app first");
  apply(model, r);
  eq(model.reduce((n, t) => n + charged(t), 0) <= APP_BYTES, true, "within 192 MiB");
});

test("AC24: sixteen terminals together never pass 192 MiB; the oldest picture of the app goes, in whichever terminal", () => {
  const model: Model[] = Array.from({ length: 16 }, (_, k) => ({ tab: `t${k}`, usage: 0, pictures: [] }));
  const order: [string, number][] = [];
  for (let round = 0; round < 15; round++) {
    for (const t of model) {
      const p = pic("program", MB);
      t.pictures.push(p);
      t.usage += MB;
      order.push([t.tab, p.at]);
      apply(model);
      eq(model.reduce((n, m) => n + charged(m), 0) <= APP_BYTES, true, "the app total");
    }
  }
  const held = new Set(model.flatMap((m) => m.pictures.map((p) => p.at)));
  const gone = order.filter(([, at]) => !held.has(at)).map(([, at]) => at);
  const kept = order.filter(([, at]) => held.has(at)).map(([, at]) => at);
  eq(gone.length > 0 && Math.max(...gone) < Math.min(...kept), true, "everything evicted is older than everything kept");
});

test("AC51: pasted and program pictures share one age order, in a terminal and in the app", () => {
  const t: Model = { tab: "a", usage: 0, pictures: [] };
  const order: Held[] = [];
  for (let k = 0; k < 100; k++) {
    const p = pic(k % 2 ? "pasted" : "program", MB);
    order.push(p);
    t.pictures.push(p);
    if (p.source === "program") t.usage += MB;
    apply([t]);
  }
  eq(charged(t) <= TERMINAL_BYTES, true, "64 MiB");
  eq(
    t.pictures.map((p) => p.at),
    order.slice(order.length - t.pictures.length).map((p) => p.at),
    "the survivors are the newest, of both kinds",
  );
  eq(new Set(t.pictures.map((p) => p.source)).size, 2, "both kinds survive");
  const c: Model = { tab: "c", usage: 0, pictures: [pic("pasted", 60 * MB)] };
  const d: Model = { tab: "d", usage: 60 * MB, pictures: [pic("program", 60 * MB)] };
  const e: Model = { tab: "e", usage: 0, pictures: [pic("pasted", 60 * MB)] };
  const f: Model = { tab: "f", usage: 30 * MB, pictures: [pic("program", 30 * MB)] };
  const r = fitBudget([c, d, e, f]);
  eq(r.evict, [{ tab: "c", at: c.pictures[0].at }], "210 MB in four terminals: the app's oldest, a pasted picture of another terminal, goes");
});

test("11.16: bytes the list cannot name are cut first, by a lower storageLimit", () => {
  const t: Model = { tab: "a", usage: 100 * MB, pictures: Array.from({ length: 10 }, () => pic("program", MB)) };
  const r = fitBudget([t]);
  eq(r.evict, [], "no listed picture is evicted while dead weight covers the excess");
  eq(r.limits, [{ tab: "a", bytes: TERMINAL_BYTES }], "the limit that leaves the terminal at 64 MiB");
  apply([t]);
  eq(t.usage, TERMINAL_BYTES, "the addon dropped its oldest");
  eq(fitBudget([t]), { evict: [], limits: [] }, "and the budget is met");
  // The list is over and so is usage: the dead weight goes, then the oldest listed pictures, and one limit does it all.
  const u: Model = { tab: "u", usage: 80 * MB, pictures: Array.from({ length: 70 }, () => pic("program", MB)) };
  const r2 = fitBudget([u]);
  eq(r2.evict.length, 3, "70 MB listed is 2.9 MB over 64 MiB: three listed pictures");
  eq(r2.evict[0].at, u.pictures[0].at, "oldest first");
  eq(r2.limits, [{ tab: "u", bytes: 67 * MB }], "the limit is the usage left after the cut and the three evictions");
  apply([u]);
  eq(u.usage, 67 * MB, "the addon is down to 67 MB");
  eq(charged(u) <= TERMINAL_BYTES, true, "and the terminal is within 64 MiB (a limit of usage minus the cut would leave 70 MB)");
  eq(fitBudget([u]), { evict: [], limits: [] }, "met");
  // The app is over through dead weight alone.
  const quad: Model[] = ["a", "b", "c", "d"].map((tab) => ({ tab, usage: 60 * MB, pictures: [] }));
  const r3 = fitBudget(quad);
  eq(r3.evict, [], "nothing to name");
  eq(r3.limits.length >= 1 && r3.limits.every((l) => l.bytes < 60 * MB), true, "limits are lowered");
  apply(quad);
  eq(quad.reduce((n, m) => n + charged(m), 0) <= APP_BYTES, true, "the app is back under 192 MiB");
  // The setter's floor: three terminals full of pasted pictures leave 1 MB of dead weight over the app budget, and
  // cutting all of it would ask for a limit of 0, which the setter refuses.
  const full = (tab: string): BudgetTerminal => ({ tab, usage: 0, pictures: [pic("pasted", TERMINAL_BYTES)] });
  eq(
    fitBudget([full("a"), full("b"), full("c"), { tab: "d", usage: MB, pictures: [] }]),
    { evict: [], limits: [{ tab: "d", bytes: LIMIT_MIN }] },
    "the limit is clamped to 0.5 unit",
  );
});

test("fitBudget: usage in floats (storageUsage x 1e6) gives whole-byte limits", () => {
  const r = fitBudget([{ tab: "a", usage: 100.123456789 * MB + 0.4, pictures: [pic("program", MB)] }]);
  eq(r.limits.length, 1, "a limit");
  eq(Number.isInteger(r.limits[0].bytes), true, "whole bytes");
  eq(r.limits[0].bytes, TERMINAL_BYTES, "back to 64 MiB");
  eq(fitBudget([{ tab: "a", usage: 5.243 * MB, pictures: [pic("program", MB)] }]), { evict: [], limits: [] }, "five pictures of 1 MiB are under budget");
});

test("fitBudget: a program eviction lowers the modelled usage, a tie goes to the earlier terminal, no input is changed", () => {
  const t: Model = { tab: "a", usage: 70 * MB, pictures: Array.from({ length: 70 }, () => pic("program", MB)) };
  eq(fitBudget([t]).evict.length, 3, "three, not all: usage falls with each listed program picture");
  const tie = (at: number): Held => ({ at, source: "program", bytes: 60 * MB });
  const r = fitBudget([
    { tab: "x", usage: 60 * MB, pictures: [tie(5)] },
    { tab: "y", usage: 60 * MB, pictures: [tie(5)] },
    { tab: "z", usage: 60 * MB, pictures: [tie(5)] },
    { tab: "w", usage: 60 * MB, pictures: [tie(5)] },
  ]);
  eq(r.evict, [{ tab: "x", at: 5 }], "the earlier terminal");
  const input = [{ tab: "a", usage: 1, pictures: [pic("program", 2), pic("program", 1)] }];
  const copy = JSON.stringify(input);
  fitBudget(input);
  eq(JSON.stringify(input), copy, "the input is not changed");
  eq(fitBudget([]), { evict: [], limits: [] }, "nothing in, nothing out");
  eq(fitBudget([{ tab: "a", usage: NaN, pictures: [] }]), { evict: [], limits: [] }, "a bad usage reads as 0");
});

test("fitBudget: an evicted pasted picture counts nothing; a bytes value that is not a number cannot evict the app", () => {
  const gone: Held = { at: ++clock, source: "pasted", bytes: 100 * MB, evicted: true };
  eq(fitBudget([{ tab: "a", usage: 0, pictures: [gone, pic("program", MB)] }]), { evict: [], limits: [] }, "an evicted one is skipped");
  const bad = [pic("program", NaN), pic("pasted", Infinity), pic("program", -5), pic("pasted", 0)];
  const a: BudgetTerminal = { tab: "a", usage: 0, pictures: bad };
  const b: BudgetTerminal = { tab: "b", usage: MB, pictures: [pic("program", MB)] };
  eq(fitBudget([a, b]), { evict: [], limits: [] }, "NaN, Infinity and negative bytes are charged 64 KiB each, nobody is evicted");
  const many: Held[] = Array.from({ length: 300 }, () => pic("program", NaN));
  eq(fitBudget([{ tab: "a", usage: 0, pictures: many }]).evict.length, 44, "still counted: 300 pictures at 64 KiB are over 64 MiB, and over 256");
});

test("the cost helpers the page shares with fitBudget", () => {
  eq(chargeOf(0), 64 * 1024, "zero is charged the minimum");
  eq(chargeOf(NaN), 64 * 1024, "NaN too");
  eq(chargeOf(5_000_000), 5_000_000, "a large one costs its bytes");
  const pics: Held[] = [
    { at: 1, source: "program", bytes: 1_000_000 },
    { at: 2, source: "pasted", bytes: 2_000_000 },
    { at: 3, source: "pasted", bytes: 9_000_000, evicted: true },
  ];
  eq(terminalCost({ tab: "a", usage: 0, pictures: pics }), 3_000_000, "program plus pasted, an evicted one skipped");
  eq(terminalCost({ tab: "a", usage: 4_000_000, pictures: pics }), 6_000_000, "usage above the list wins over the program sum");
  eq(limitUnits(1), 0.5, "clamped up to the setter's floor");
  eq(limitUnits(64e6), 64, "bytes to units");
  eq(limitUnits(5e9), 1000, "clamped down to the setter's ceiling");
});

test("addonStore reads the addon's picture table and fails closed", () => {
  const bmp = (w: number, h: number) => ({ width: w, height: h });
  const addon = {
    _storage: {
      _images: new Map<number, unknown>([
        [3, { orig: bmp(10, 20), actual: bmp(5, 5) }],
        [4, { orig: { width: "x", height: 1 } }],
        [5, {}],
      ]),
      _lastId: 5,
    },
  };
  const store = addonStore(addon)!;
  eq(store !== null, true, "the shape of 0.9.0 passes");
  eq([store.live(3), store.live(4), store.live(5), store.live(6)], [true, false, false, false], "live: only an id whose orig has a numeric size");
  eq(store.size(3), { width: 10, height: 20 }, "the size comes from orig, not from actual");
  eq(store.size(4), null, "a bad orig has no size");
  eq(store.count(), 3, "the count is the table's size");
  eq(store.nextId(), 6, "the next id is _lastId + 1");
  eq(store.bitmap(3), bmp(10, 20), "the bitmap is orig itself");
  eq(store.bitmap(9), null, "no bitmap for an unknown id");
  // the table changes under it: answers follow
  addon._storage._images.delete(3);
  addon._storage._lastId = 7;
  eq([store.live(3), store.count(), store.nextId()], [false, 2, 8], "answers follow the live table");
  // shapes that are not 0.9.0's
  for (const [name, a] of [
    ["no addon", undefined],
    ["null", null],
    ["no _storage", {}],
    ["_images not a Map", { _storage: { _images: {}, _lastId: 1 } }],
    ["_lastId not an integer", { _storage: { _images: new Map(), _lastId: 1.5 } }],
    ["_lastId missing", { _storage: { _images: new Map() } }],
    [
      "a throwing getter",
      {
        get _storage() {
          throw new Error("x");
        },
      },
    ],
  ] as [string, unknown][])
    eq(addonStore(a), null, `${name}: null`);
  // the shape goes away after the accessor was made: nothing is live, the table counts as full
  const late = { _storage: { _images: new Map([[1, { orig: bmp(1, 1) }]]), _lastId: 1 } as { _images?: unknown; _lastId?: unknown } };
  const lateStore = addonStore(late)!;
  late._storage._images = undefined;
  eq([lateStore.live(1), lateStore.count() >= 256, lateStore.size(1)], [false, true, null], "a vanished shape is not live and counts as full");
});

// ---- the pasted picture ------------------------------------------------------------------------------------------
test("AC48, AC49, AC50: a refused paste is read from the header and leaves the held total unchanged", () => {
  const held: Held[] = [];
  const paste = (bytes: Uint8Array, mime: string) => {
    const plan = planPaste(bytes, mime);
    if (plan.ok) {
      const entry: PastedPicture<{ close(): void }> = {
        at: ++clock,
        source: "pasted",
        bytes: plan.bytes,
        sha256: "0".repeat(64),
        width: plan.width,
        height: plan.height,
        handle: { close() {} },
      };
      held.push(entry);
    }
    return plan;
  };
  const total = () => held.reduce((n, p) => n + p.bytes, 0);
  eq(paste(png(100, 50), "image/png"), { ok: true, width: 100, height: 50, type: "png", bytes: 20000 }, "the control draws");
  const before = total();
  eq(before, 20000, "and the total grows");
  eq(paste(png(20000, 20000), "image/png"), { ok: false, reason: "pixels" }, "20000 x 20000 claimed by a small file");
  eq(total(), before, "the total is unchanged (AC50)");
  eq(paste(Uint8Array.from([1, 2, 3]), "image/png"), { ok: false, reason: "type" }, "3 bytes as a PNG (AC38)");
  eq(paste(png(5, 5), "image/bmp"), { ok: false, reason: "type" }, "BMP (AC55)");
  eq(paste(png(5, 5), "image/jpeg"), { ok: false, reason: "type" }, "a header that is not its MIME type");
  eq(total(), before, "still unchanged");
  eq(planPaste(png(2449, 2449), "image/png").ok, true, "just under 6 million pixels");
  eq(planPaste(webpL(300, 200), "image/webp").ok, true, "WebP can be pasted");
  eq(planPaste(gif(3, 3), "image/gif").ok, true, "GIF can be pasted");
  eq(PASTE_TEXT.pixels, "[ảnh dán vượt giới hạn: chỉ dán đường dẫn]", "the AC48 line");
  eq(pasteFileOk(PASTE_FILE_MAX), true, "50 MiB is allowed");
  eq(pasteFileOk(PASTE_FILE_MAX + 1), false, "over 50 MiB is refused before it is read");
  eq(pasteFileOk(NaN), false, "a bad size is refused");
  eq(PASTE_TEXT.file, "Ảnh dán quá lớn (trên 50 MB): không dán", "the paste cap line");
});

test("AC47: a pasted picture is at most 20 columns by 6 rows and keeps its shape", () => {
  const cell = { width: 8, height: 16 };
  const grid = { cols: 80, rows: 24 };
  eq(thumbCells(1000, 500, cell, grid), { width: 160, height: 80, cols: 20, rows: 5 }, "wide");
  const tall = thumbCells(100, 1000, cell, grid);
  eq([tall.cols <= 20, tall.rows], [true, 6], "tall");
  eq(Math.abs(tall.width / tall.height - 0.1) < 0.02, true, "same shape");
  eq(thumbCells(2, 2, cell, grid), { width: 2, height: 2, cols: 1, rows: 1 }, "never enlarged");
  eq(thumbCells(1000, 500, cell, { cols: 10, rows: 3 }), { width: 80, height: 40, cols: 10, rows: 3 }, "capped to a small grid after a resize");
  eq(thumbCells(5000, 1, cell, grid).rows, 1, "a thin strip keeps one row");
  const safe = { width: 1, height: 1, cols: 1, rows: 1 };
  eq(thumbCells(100, 100, { width: NaN, height: 16 }, grid), safe, "a NaN cell size");
  eq(thumbCells(100, 100, { width: 0, height: 16 }, grid), safe, "a zero cell size");
  eq(thumbCells(NaN, 100, cell, grid), safe, "a NaN picture");
  eq(thumbCells(100, 100, cell, { cols: Infinity, rows: 24 }), safe, "an infinite grid");
});

// ---- font change, notice queue, cells -------------------------------------------------------------------------------
test("growLimit: the budget over the worst rescale factor; nothing usable gives the budget", () => {
  const B = 64;
  eq(growLimit(B, [8], 32), B / 17, "8 to 32 is 16 times the area, plus the original");
  eq(growLimit(B, [8, 32], 32), B / 17, "the smallest stored font decides");
  eq(growLimit(B, [32], 8), B / (1 + 1 / 16), "a shrink still keeps a smaller copy");
  eq(growLimit(B, [13], 13), B / 2.3, "the same size is a font family change: 1.3 times the area");
  eq(growLimit(B, [13, 8], 13), B / (1 + (13 / 8) ** 2), "a smaller stored font is the worse case");
  eq(growLimit(B, [], 32), B, "no pictures");
  eq(growLimit(B, [0, -1, NaN, Infinity], 32), B, "no usable stored size");
  eq(growLimit(B, [8], NaN), B, "a NaN next size");
  eq(growLimit(B, [8], 0), B, "a zero next size");
  eq(growLimit(B, [0, 16], 32), B / 5, "an unusable one is skipped, not counted");
  eq(
    [limitUnits(NaN), limitUnits(-Infinity), limitUnits(0), limitUnits(Infinity), limitUnits(64e6)],
    [0.5, 0.5, 0.5, 1000, 64],
    "limitUnits: NaN is the floor, not a pass",
  );
});

test("tabShares: one snapshot, order free, never more than the app has", () => {
  const MB = 1024 * 1024;
  const t = (tab: string, mb: number, pastedMb = 0) => ({
    tab,
    usage: mb * MB,
    pictures: [{ at: 1, source: "program" as const, bytes: mb * MB }, ...(pastedMb ? [{ at: 2, source: "pasted" as const, bytes: pastedMb * MB }] : [])],
  });
  const four = [t("a", 48), t("b", 48), t("c", 48), t("d", 48)];
  const shares = tabShares(four, 64 * MB, 192 * MB);
  eq([...shares.values()], [48 * MB, 48 * MB, 48 * MB, 48 * MB], "four panes of 48 MiB fill the app: no slack");
  eq([...tabShares([...four].reverse(), 64 * MB, 192 * MB).values()], [48 * MB, 48 * MB, 48 * MB, 48 * MB], "the order of the list changes nothing");
  const some = tabShares([t("a", 40), t("b", 10)], 64 * MB, 100 * MB);
  eq(some.get("a"), 64 * MB, "slack 50 shared by 2: 40 + 25 = 65, capped at 64");
  eq(some.get("b"), 35 * MB, "10 + 25");
  const withPasted = tabShares([t("a", 10, 30)], 64 * MB, 192 * MB);
  eq(withPasted.get("a"), 34 * MB, "own pasted pictures count toward the terminal budget");
  eq([...tabShares([], 64 * MB, 192 * MB)], [], "no terminals");
  eq(tabShares([t("a", 80)], 64 * MB, 192 * MB).get("a"), 64 * MB, "never over the terminal budget");
});

test("noticeQueue: capped, 'tooMany' once per batch, constant time", () => {
  const q = noticeQueue(4);
  q.queue("tooMany");
  q.queue("tooMany");
  q.queue("noSize");
  q.settle(["tooBig"]);
  eq(q.take(), ["tooMany", "noSize", "tooBig"], "one tooMany, queued first, then the write's own");
  q.queue("tooMany");
  q.settle([]);
  eq(q.take(), ["tooMany"], "take starts a new batch: tooMany is allowed again");
  eq(q.take(), [], "an empty batch");
  for (let i = 0; i < 100; i++) q.queue("noSize");
  q.settle(["off", "off", "off"]);
  eq(q.take().length, 4, "the cap holds queued and own together");
  const big = noticeQueue(64);
  const t0 = Date.now();
  for (let i = 0; i < 200_000; i++) big.queue(i % 2 ? "tooMany" : "noSize");
  big.settle(Array.from({ length: 200_000 }, () => "off" as const));
  eq(big.take().length, 64, "a flood keeps 64");
  eq(Date.now() - t0 < 1000, true, "a flood costs no scan per notice");
  const held = noticeQueue(2);
  held.queue("noSize");
  held.settle([]);
  held.queue("tooMany");
  held.queue("off"); // queued + held = 2 + 1: over the cap
  held.settle([]);
  eq(held.take(), ["noSize", "tooMany"], "held counts against the cap of a later queue");
});

test("cellsOf: a hair over a whole number is not one more cell", () => {
  const canvas = 1016;
  const cell = canvas / 113;
  eq(cellsOf(canvas, cell), 113, "the whole canvas on 113 columns");
  eq(cellsOf(canvas + 1, cell), 114, "a real extra pixel is a column");
  eq(cellsOf(1, 8), 1, "a part of a cell is a cell");
  eq(cellsOf(16, 8), 2, "exact");
  eq([cellsOf(10, 0), cellsOf(10, NaN), cellsOf(NaN, 8), cellsOf(-5, 8), cellsOf(0, 8)], [0, 0, 0, 0, 0], "no usable size");
});

// ---- strings ------------------------------------------------------------------------------------------------------
test("AC40: the texts are Vietnamese, NFC, and the lib has no translation call", () => {
  for (const t of [...Object.values(NOTICE_TEXT), ...Object.values(PASTE_TEXT)]) {
    eq(t, t.normalize("NFC"), `NFC: ${t}`);
    eq(/[\u00e0-\u1ef9]/.test(t), true, `Vietnamese: ${t}`);
  }
  eq(Object.keys(NOTICE_TEXT).sort(), ["noAddon", "noSize", "notKept", "off", "tooBig", "tooMany"], "one text per notice");
  const source = readFileSync(new URL("./termImages.ts", import.meta.url), "utf8");
  eq(/\btr\(/.test(source), false, "the i18n check scans src/ for the translation call: the lib has none");
  eq(REPLAY_MARK, "\u001b_iketerm;pictures-not-kept\u001b\\", "the mark literal (the same text as host/replay.rs)");
  // Each text needs an English entry in en.ts (i18n.check cannot see them: the page passes them to tr() by a variable).
  // PENDING_EN lists the ones F2 has not added yet. F2 adds each entry and empties the list: until then the check
  // stays green, and once an entry exists the check fails if its text is still listed.
  const PENDING_EN: string[] = [];
  const missing = [...Object.values(NOTICE_TEXT), ...Object.values(PASTE_TEXT)].filter((t) => !(t in en));
  eq(missing.sort(), [...PENDING_EN].sort(), "texts with no entry in en.ts equal PENDING_EN (add the entry, then remove the text from the list)");
});

console.log(`termImages.check: ok (${count} checks)`);
