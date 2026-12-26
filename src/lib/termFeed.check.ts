// node --experimental-strip-types src/lib/termFeed.check.ts
import {
  COLOURS_MAX,
  HIDDEN_CHUNK,
  KEEP,
  OTHERS_MAX,
  SKIP_AT,
  VISIBLE_CHUNK,
  WAIT_MAX,
  afterParse,
  gapLines,
  markAnswer,
  ownLines,
  setsRegion,
  skippedMb,
  skippedState,
  termFeed,
  type Piece,
} from "./termFeed.ts";
// @ts-expect-error The project has no @types/node. Node runs this file.
import { readFileSync } from "node:fs";
import { noticeQueue, PictureGuard, type Notice } from "./termImages.ts";

let count = 0;
const ok = (value: unknown, what: string) => {
  count++;
  if (!value) throw new Error(what);
};
const eq = (a: unknown, b: unknown, what: string) =>
  ok(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)?.slice(0, 300)} !== ${JSON.stringify(b)?.slice(0, 300)}`);

const ESC = "\u001b";
const MB = 1024 * 1024;

/** An xterm that calls back only when asked, or inside `write` (`sync`), as it does after a key press. */
function fake({ sync = false } = {}) {
  const t = {
    hidden: false,
    /** `told`: what `mayTell` answered once the chunk was parsed. */
    chunks: [] as { text: string; notices: string[]; told: boolean; gap: boolean }[],
    alt: false,
    gaps: [] as { chars: number; notices: string[] }[],
    pending: null as null | (() => void),
    throws: false,
    /** Calls back until nothing is in flight. */
    drain() {
      while (t.pending) t.step();
    },
    step() {
      const done = t.pending!;
      t.pending = null;
      done();
    },
    feed: null as unknown as ReturnType<typeof termFeed<string>>,
  };
  t.feed = termFeed<string>({
    write(text, notices, mayTell, done) {
      if (t.throws) {
        t.throws = false;
        throw new Error("full");
      }
      ok(t.pending === null, "one write at a time");
      const chunk = { text, notices, told: false, gap: false };
      t.chunks.push(chunk);
      t.pending = () => {
        chunk.told = mayTell();
        done();
      };
      if (sync) t.step();
    },
    hidden: () => t.hidden,
    alt: () => t.alt,
    skipped(chars, notices) {
      t.chunks.at(-1)!.gap = true; // the write whose callback this is
      t.gaps.push({ chars, notices });
    },
  });
  return t;
}
const piece = (text: string, clean = true, notices: string[] = []): Piece<string> => ({ text, notices, clean });
/** What was handed to xterm of the stream itself (not the state written in place of a gap). */
const handed = (t: ReturnType<typeof fake>) =>
  t.chunks
    .filter((c) => !c.gap)
    .map((c) => c.text)
    .join("");
const skippedChars = (t: ReturnType<typeof fake>) => t.gaps.reduce((n, g) => n + g.chars, 0);
/** `size` characters that name their place, so an order or a hole shows. */
const numbered = (i: number, size: number) => `${i},`.padEnd(size, ".");

{
  // one at a time, joined up to the limit of the page's state, a larger piece whole
  const t = fake();
  t.feed.push([piece("a", true, ["n1"])]);
  eq(t.chunks.length, 1, "written at once when nothing is in flight");
  for (let i = 0; i < 5; i++) t.feed.push([piece("x".repeat(VISIBLE_CHUNK / 2), i % 2 === 0, [`n${i + 2}`])]);
  eq(t.chunks.length, 1, "the rest waits");
  t.drain();
  eq(
    t.chunks.map((c) => c.text.length),
    [1, VISIBLE_CHUNK, VISIBLE_CHUNK, VISIBLE_CHUNK / 2],
    "visible chunks",
  );
  eq(
    t.chunks.map((c) => c.told),
    [false, false, false, true],
    "no notice while more waits",
  );
  eq(t.chunks[1].notices, ["n2", "n3"], "notices joined");
  t.hidden = true;
  t.feed.push([piece("a")]);
  for (let i = 0; i < 9; i++) t.feed.push([piece("y".repeat(MB))]);
  t.feed.push([piece("z".repeat(HIDDEN_CHUNK + 1))]);
  t.drain();
  eq(
    t.chunks.slice(4).map((c) => c.text.length),
    [1, HIDDEN_CHUNK, HIDDEN_CHUNK, MB, HIDDEN_CHUNK + 1],
    "hidden chunks",
  );
  eq(t.gaps, [], "nothing skipped");
}

{
  // pieces that arrive together leave together
  const t = fake();
  t.feed.push([piece("a"), piece("b"), piece("c")]);
  eq(
    t.chunks.map((c) => c.text),
    ["abc"],
    "one chunk",
  );
}

{
  // up to SKIP_AT waiting nothing is skipped; one piece more and the newest KEEP stay
  for (const over of [false, true]) {
    const t = fake();
    const size = 64 * 1024;
    const sent = [numbered(0, size)];
    t.feed.push([piece(sent[0])]); // in flight
    for (let i = 1; i <= SKIP_AT / size + (over ? 1 : 0); i++) {
      sent.push(numbered(i, size));
      t.feed.push([piece(sent[i])]);
    }
    t.drain();
    if (!over) {
      eq(t.gaps.length, 0, "at the limit: nothing skipped");
      ok(handed(t) === sent.join(""), "character for character");
    } else {
      eq(t.gaps.length, 1, "past the limit: one gap");
      eq(handed(t).length + skippedChars(t), sent.join("").length, "came = handed + skipped");
      ok(handed(t) === sent[0] + sent.slice(-KEEP / size).join(""), "what was in flight and the newest KEEP");
      ok(t.chunks[1].gap && !t.chunks[1].text.startsWith("\u0018"), "the gap comes first, and needs no CAN");
    }
  }
}

{
  // 60 MB in small pieces, with xterm slower than the flood; two skips before the gap is written make one gap
  const t = fake();
  let came = 0;
  const size = 4096;
  for (let i = 0; i < (60 * MB) / size; i++) {
    // a mode in each of the two stretches the skips take
    const text = numbered(i, size) + (i === 100 ? `${ESC}[?2004h` : i === 9000 ? `${ESC}[?25l` : "");
    came += text.length;
    t.feed.push([piece(text, true, i === 100 || i === 9000 ? [`at${i}`] : [])]);
  }
  t.drain();
  eq(t.gaps.length, 1, "one gap, extended");
  eq(t.gaps[0].notices, ["at100", "at9000"], "the skipped notices are told");
  eq(t.chunks.find((c) => c.gap)!.text, `${ESC}[?2004h${ESC}[?25l`, "the state of both stretches");
  eq(handed(t).length + skippedChars(t), came, "came = handed + skipped");
  ok(handed(t).endsWith(numbered((60 * MB) / size - 1, size)), "the newest is there");
  ok(
    t.chunks.every((c) => c.text.length <= VISIBLE_CHUNK),
    "visible limit",
  );
}

{
  // the callback inside `write`
  const t = fake({ sync: true });
  for (let i = 0; i < 1000; i++) t.feed.push([piece(`${i};`)]);
  eq(handed(t), Array.from({ length: 1000 }, (_, i) => `${i};`).join(""), "all, in order");
}

{
  // no clean end for 40 MB: CAN, nothing more until a piece ends clean
  const t = fake();
  let came = 4;
  t.feed.push([piece("open", false)]);
  t.drain();
  for (let i = 0; i < 40; i++) {
    came += MB;
    t.feed.push([piece("q".repeat(MB), false)]);
    t.drain();
  }
  // until WAIT_MAX each piece is written as it comes, so nothing waits
  eq([t.gaps.length, handed(t).length], [0, came], "nothing waits, nothing is skipped");
  const busy = fake();
  busy.feed.push([piece("open", false)]);
  for (let i = 0; i < 40; i++) busy.feed.push([piece("q".repeat(MB), false)]);
  busy.drain();
  eq([busy.gaps.length, busy.chunks.length], [0, 1], "an open gap is not written yet");
  busy.feed.push([piece("end", true, ["late"])]);
  busy.feed.push([piece("after")]);
  busy.drain();
  eq([busy.gaps.length, busy.gaps[0].chars, busy.gaps[0].notices], [1, 40 * MB + 3, ["late"]], "all that waited, up to the clean end");
  ok(busy.chunks[1].text.startsWith("\u0018") && busy.chunks[1].gap, "one CAN in front");
  eq(handed(busy), "openafter", "then the stream goes on");
  ok(WAIT_MAX === 32 * MB && KEEP === 4 * MB, "the sizes of the spec");
}

{
  // a clean end that came to leave KEEP between two looks is still cut at, past WAIT_MAX
  const t = fake();
  t.feed.push([piece("a")]);
  for (let i = 0; i < 28; i++) t.feed.push([piece("q".repeat(MB), false)]);
  t.feed.push([piece("c")]);
  t.feed.push([piece("r".repeat(3.5 * MB), false)]);
  t.feed.push([piece("s".repeat(0.625 * MB), false)]);
  t.drain();
  eq([t.gaps.length, t.gaps[0].chars, handed(t).length], [1, 28 * MB + 1, 1 + 4.125 * MB], "the newest stays");
}

{
  // the stream ends inside an open gap: the exit line is still written, last
  const t = fake();
  t.feed.push([piece("open", false)]);
  for (let i = 0; i < 40; i++) t.feed.push([piece("q".repeat(MB), false)]);
  t.feed.end("EXIT");
  t.drain();
  eq(
    t.chunks.map((c) => c.text),
    ["open", "\u0018", "EXIT"],
    "gap, then the exit line",
  );
  // and it is never skipped itself, however much waits
  const full = fake();
  full.feed.push([piece("a")]);
  for (let i = 0; i < 32; i++) full.feed.push([piece("q".repeat(MB), false)]);
  full.feed.end("EXIT");
  full.drain();
  ok(handed(full).endsWith("EXIT"), "the exit line is written");
}

{
  // the exit line is a chunk of its own: the notices of what waited are written before it
  const t = fake();
  t.feed.push([piece("a")]);
  t.feed.push([piece("b", true, ["waiting"])]);
  t.feed.end("EXIT");
  t.drain();
  eq(
    t.chunks.map((c) => [c.text, c.notices]),
    [
      ["a", []],
      ["b", ["waiting"]],
      ["EXIT", []],
    ],
    "not joined to the last chunk",
  );
  // a stream that stopped inside a sequence is ended first, waiting or in flight
  for (const busy of [false, true]) {
    const cut = fake();
    cut.feed.push([piece(`${ESC}]0;t`, false, ["held"])]);
    if (!busy) cut.drain();
    cut.feed.end("EXIT");
    cut.drain();
    // the CAN is waiting (or written) by the time `mayTell` is asked for the unfinished piece
    eq(
      cut.chunks.map((c) => [c.text, c.told]),
      [
        [`${ESC}]0;t`, false],
        ["\u0018", true],
        ["EXIT", true],
      ],
      "CAN, then the line",
    );
  }
}

{
  // a closed tab: nothing more is written
  const t = fake();
  t.feed.push([piece("a")]);
  t.feed.push([piece("b")]);
  t.feed.dispose();
  t.feed.push([piece("c")]);
  t.feed.end("EXIT");
  t.drain();
  eq(t.chunks.length, 1, "only what was in flight");
}

{
  // a refused write does not stop the feed
  const t = fake();
  t.throws = true;
  let threw = false;
  try {
    t.feed.push([piece("a")]);
  } catch {
    threw = true;
  }
  t.feed.push([piece("b")]);
  eq([threw, handed(t)], [true, "b"], "the next piece is written");
  // what xterm was given of a refused write is not known: a CAN goes before the exit line
  const cut = fake();
  cut.throws = true;
  try {
    cut.feed.push([piece("a")]);
  } catch {
    // the refusal
  }
  cut.feed.end("EXIT");
  cut.drain();
  eq(
    cut.chunks.map((c) => c.text),
    ["\u0018", "EXIT"],
    "nothing is known of what is open",
  );
}

{
  // cuts with real streams: a CSI and a picture split between pieces; `clean` as TerminalView takes it
  const parts = [
    `text ${ESC}[3`,
    `1m red ${ESC}`,
    `[0m\r\n${ESC}]1337;File=inline=1:`,
    "A".repeat(100_000),
    "A".repeat(100_000),
    `\u0007${ESC}[?2004h line\r\n`,
    `plain ${ESC}]0;tit`,
    `le${ESC}\\ and ${ESC}(`,
    "0 done\r\n",
  ];
  const guard = new PictureGuard();
  const t = fake();
  let came = 0;
  for (let i = 0; came < 50 * MB; i++) {
    const { out } = guard.feed(parts[i % parts.length]);
    came += out.length;
    t.feed.push([piece(out, guard.clean)]);
    if (i % 23 === 0 && t.pending) t.step();
    if (i % 1800 === 1799) t.drain(); // nothing waits, on a whole piece: a notice may be written
  }
  t.drain();
  eq(handed(t).length + skippedChars(t), came, "came = handed + skipped");
  ok(t.gaps.length > 1, "several skips");
  // a fresh guard over what xterm got agrees wherever the feed said no sequence is open
  const seen = new PictureGuard();
  let agreed = true;
  let starts = true;
  let before = true;
  for (const c of t.chunks) {
    if (c.gap) starts &&= before;
    seen.feed(c.text);
    if (c.told && !seen.clean) agreed = false;
    before = seen.clean;
  }
  ok(agreed, "a notice is allowed only where nothing is open");
  ok(t.chunks.some((c) => c.told) && t.chunks.some((c) => !c.told), "both answers were seen");
  ok(starts, "a gap starts where nothing is open");
  ok(
    !/AAAA/.test(
      t.chunks
        .filter((c) => c.gap)
        .map((c) => c.text)
        .join(""),
    ),
    "no payload in a gap",
  );
}

// ---- the state of skipped text ----
const reduce = (text: string, step = text.length) => {
  const s = skippedState();
  for (let i = 0; i < text.length; i += step) s.scan(text.slice(i, i + step));
  return s.text();
};
{
  const kept = [
    `${ESC}[?2004h`,
    `${ESC}[?1000h`,
    `${ESC}[?25l`,
    `${ESC}[5;10r`,
    `${ESC}[31m`,
    `${ESC}[>4;2m`,
    `${ESC}[6n`,
    `${ESC}[c`,
    `${ESC}[2 q`,
    `${ESC}[!p`,
    `${ESC}[?1$p`,
    `${ESC}=`,
    `${ESC}(0`,
    `${ESC}]0;title\u0007`,
    `${ESC}]11;?\u0007`,
    `${ESC}]104\u0007`,
    `${ESC}]8;;http://x\u0007`,
    `${ESC}P$qr${ESC}\\`,
    `${ESC}c`,
  ];
  // a soft or full reset also takes the region back, written last
  for (const s of kept) eq(reduce(s), s === `${ESC}[!p` || s === `${ESC}c` ? `${s}${ESC}[r` : s, `kept ${JSON.stringify(s)}`);
  const dropped = [
    "plain text\r\n",
    `${ESC}[2J`,
    `${ESC}[10;5H`,
    `${ESC}[5A`,
    `${ESC}[K`,
    `${ESC}[14t`,
    `${ESC}7`,
    `${ESC}]1337;File=inline=1:${"A".repeat(10_000)}\u0007`,
    `${ESC}]9;hello\u0007`,
    `${ESC}]52;c;aGk=\u0007`,
    `${ESC}_Gpayload[?2004h${ESC}\\`,
    `${ESC}Pq#0;2;0;0;0${ESC}\\`,
    `${ESC}[31\u0018m`,
    `${ESC}]0;cut\u0018`,
  ];
  for (const s of dropped) eq(reduce(`a${s}b`), "", `dropped ${JSON.stringify(s.slice(0, 30))}`);
  eq(reduce(`${ESC}]2;t${ESC}\\`), `${ESC}]2;t\u0007`, "a string ended by ST");
  eq(reduce(`${ESC}[?20\r\n04h`), `${ESC}[?2004h`, "a C0 code inside a CSI is not part of it");
  eq(reduce(`${ESC}]0;a\u0007${ESC}]0;b\u0007${ESC}]2;c\u0007${ESC}]0;d\u0007`), `${ESC}]2;c\u0007${ESC}]0;d\u0007`, "one title per number");
  eq(reduce(`${ESC}[6n`.repeat(5)), `${ESC}[6n`, "a query once");
  eq(reduce(`${ESC}[31m${ESC}[?25l${ESC}[1m${ESC}[m${ESC}[32m`), `${ESC}[?25l${ESC}[m${ESC}[32m`, "a reset drops the colours before it");
  eq(reduce(`${ESC}[31m${ESC}[0;4m`), `${ESC}[0;4m`, "so does a reset with more after it");
  const many = Array.from({ length: COLOURS_MAX + 5 }, (_, i) => `${ESC}[38;5;${i}m`);
  eq(reduce(many.join("")), many.slice(5).join(""), "the newest colours");
  const titles = Array.from({ length: OTHERS_MAX + 5 }, (_, i) => `${ESC}]4;${i};red\u0007`);
  eq(reduce(titles.join("")), titles.slice(5).join(""), "the newest others");
  // regions and screens
  const alt = (text: string, on = false) => {
    const s = skippedState();
    s.scan(text);
    return s.text(on);
  };
  const [on, off, r] = [`${ESC}[?1049h`, `${ESC}[?1049l`, `${ESC}[5;10r`];
  eq(alt(`${on}${r}${off}${on}`), `${off}${on}${ESC}[r`, "a region of the full screen goes with it");
  eq(alt(`${r}${on}`), `${on}${ESC}[?47l${r}${ESC}[?47h`, "the region of the normal screen is set there");
  eq([alt(`${r}${off}`, true), alt(`${r}${off}`)], [off, `${off}${r}`], "a region set in a full screen that is left is dropped");
  eq(alt(`${ESC}[9;4r`), "", "a region xterm ignores is not one");
  // two stretches read one after the other, as when a waiting gap is taken into a larger one
  for (const start of [false, true])
    for (const [a, b] of [
      [`${on}${r}`, `${off}text`],
      [r, `${on}${ESC}[3;7r`],
      [`${off}${r}`, on],
      [r, `${ESC}c`],
    ]) {
      const [first, second] = [skippedState(), skippedState()];
      first.scan(a);
      second.scan(b);
      first.merge(second);
      eq(first.text(start), alt(a + b, start), `merged ${JSON.stringify([a, b, start])}`);
    }
  const all = kept.join(" text ") + dropped.join("");
  for (const step of [1, 2, 7]) eq(reduce(all, step), reduce(all), `any split (${step})`);
}

{
  // a random mix ends the same in a simple model with all of the sequences and with the reduced list; two screens,
  // each with its own scroll region, the alternate one's dropped on leaving; either screen at the start
  const csi = [
    "?2004h ?2004l ?1000h ?1002h ?1000l ?25h ?25l ?1h ?1l 4h 4l ?1049h ?1049l ?47h ?47l",
    "5;10r 3;7r r 9;4r m 0m 31m 32m 39m 1m 22m 4m 24m 0;33m 6n c",
  ]
    .join(" ")
    .split(" ")
    .map((x) => `${ESC}[${x}`);
  csi.push(`${ESC}=`, `${ESC}>`, `${ESC}c`, `${ESC}]0;one\u0007`, `${ESC}]0;two\u0007`, `${ESC}]2;three\u0007`);
  type Start = { alt: boolean; normal: string; other: string };
  const model = (text: string, start: Start) => {
    let screen = start.alt;
    const region = { normal: start.normal, other: start.other };
    let state: Record<string, unknown> = {};
    const asked = new Set<string>();
    let title = "";
    // oxlint-disable-next-line no-control-regex -- the sequences of the pool
    for (const [s] of text.matchAll(/\u001b(\[[?>!]?[\d;]*[a-z]|\][^\u0007]*\u0007|[=>c])/g)) {
      const body = s.slice(2, -1);
      const end = s.at(-1)!;
      if (s === `${ESC}c`) {
        screen = false;
        region.normal = region.other = "";
        state = {};
      } else if (s === `${ESC}[!p`) {
        region[screen ? "other" : "normal"] = "";
        state = {};
      } else if ((end === "h" || end === "l") && ["?47", "?1049"].includes(body)) {
        if (end === "l" && screen) region.other = "";
        screen = end === "h";
      } else if (end === "h" || end === "l") state[["?1000", "?1002"].includes(body) ? "mouse" : body] = end === "h" ? body : false;
      else if (end === "r") {
        if (s !== `${ESC}[9;4r`) region[screen ? "other" : "normal"] = body;
      } else if (end === "n" || end === "c") asked.add(s);
      else if (end === "m")
        for (const p of (body || "0").split(";").map(Number)) {
          if (p === 0) for (const k of ["fg", "bold", "line"]) delete state[k];
          else if (p === 1 || p === 22) state.bold = p === 1;
          else if (p === 4 || p === 24) state.line = p === 4;
          else state.fg = p;
        }
      else if (s[1] === "]") title = s.slice(4, -1);
      else state.keypad = s[1];
    }
    for (const k of ["fg", "bold", "line"]) if (state[k] === false || state[k] === 39) delete state[k];
    // the alternate screen's region is only there while that screen is
    return JSON.stringify([screen, region.normal, screen ? region.other : "", Object.entries(state).sort(), [...asked].sort(), title]);
  };
  let seed = 1;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let run = 0; run < 20_000; run++) {
    // half of the runs start with regions already set, and have no soft reset (the limit said at `skippedState`)
    const preset = run % 2 === 1;
    const pool = preset ? csi : [...csi, `${ESC}[!p`];
    const alt = random(2) === 1;
    const start = { alt, normal: preset ? "2;20" : "", other: preset && alt ? "4;9" : "" };
    const text = Array.from({ length: 1 + random(30) }, () => pool[random(pool.length)]).join("");
    const state = skippedState();
    const step = 1 + random(9);
    for (let i = 0; i < text.length; i += step) state.scan(text.slice(i, i + step));
    eq(model(state.text(alt), start), model(text, start), `run ${run} alt ${alt} ${JSON.stringify(text)}`);
  }
}

// ---- output the host skipped (section 10) ----
const told = (state: string, skipped: number): Piece<string> => ({ text: state, notices: [], clean: true, skipped });

{
  // alone: the reduced state in its place, the words with the host's size; it is no waiting text
  const t = fake();
  t.feed.push([piece("a")]);
  t.feed.push([told(`${ESC}[?2004h not text ${ESC}]52;c;aGk=\u0007${ESC}[2J`, 100 * MB)]);
  t.feed.push([piece("b".repeat(SKIP_AT - 1))]);
  t.drain();
  eq(
    t.chunks.map((c) => [c.gap, c.text.length > 100 ? c.text.length : c.text]),
    [
      [false, "a"],
      [true, `${ESC}[?2004h`],
      [false, SKIP_AT - 1],
    ],
    "only whole sequences the reducer keeps, in its place",
  );
  eq([t.gaps.length, t.gaps[0].chars], [1, 100 * MB], "nothing skipped here: the host's size is not waiting text");
}

{
  // With a skip of the page: a state that stopped inside a sequence swallows nothing. Before it they are one gap; after
  // it, with the kept text in between, two.
  for (const first of [true, false]) {
    const t = fake();
    t.feed.push([piece("a")]);
    const host = told(`${ESC}[?1h${ESC}]0;cut`, 1000);
    const flood = [piece(`${ESC}[?2004h`), ...Array.from({ length: 17 }, () => piece("q".repeat(MB))), piece(`${ESC}[?25l`)];
    if (first) t.feed.push([host, ...flood]);
    else {
      for (const p of flood) t.feed.push([p]);
      t.feed.push([host]);
    }
    t.drain();
    const came = flood.reduce((n, p) => n + p.text.length, 0);
    eq([t.gaps.length, skippedChars(t) + handed(t).length - 1], [first ? 1 : 2, came + 1000], `sizes added (${first})`);
    const state = t.chunks
      .filter((c) => c.gap)
      .map((c) => c.text)
      .join("");
    for (const mode of ["[?1h", "[?2004h"]) ok(state.includes(`${ESC}${mode}`), `${mode} is kept (${first})`);
    ok(!state.includes("cut"), "the unfinished title is not");
  }
}

{
  // two told skips in a row are one gap, and what the first one left unfinished is not finished by the second
  const t = fake();
  t.feed.push([piece("a")]);
  t.feed.push([told(`${ESC}[?1h${ESC}]0;cut`, 10), told(`${ESC}[?2004h`, 5)]);
  t.drain();
  eq([t.gaps.length, t.gaps[0].chars, t.chunks[1].text], [1, 15, `${ESC}[?1h${ESC}[?2004h`], "one gap of whole sequences");
}

{
  // a told skip between waiting texts: what is skipped is still the oldest, and the two sizes make one gap
  const t = fake();
  t.feed.push([piece("a")]);
  const sent = Array.from({ length: 17 }, (_, i) => numbered(i, MB));
  for (let i = 0; i < 10; i++) t.feed.push([piece(sent[i])]);
  t.feed.push([told("", 1000)]);
  for (let i = 10; i < 17; i++) t.feed.push([piece(sent[i])]);
  t.drain();
  ok(handed(t) === "a" + sent.slice(-KEEP / MB).join(""), "the newest KEEP stays, the oldest goes");
  eq([t.gaps.length, t.gaps[0].chars], [1, 13 * MB + 1000], "one gap");
}

{
  // a told skip while a gap still takes pieces: the view's CAN ends it first, and both are told as one
  const t = fake();
  t.feed.push([piece("open", false)]);
  for (let i = 0; i < 40; i++) t.feed.push([piece("q".repeat(MB), false)]);
  const guard = new PictureGuard();
  guard.feed(`${ESC}]0;t`);
  ok(!guard.clean, "open");
  t.feed.push([piece(guard.feed("\u0018").out, guard.clean)]);
  t.feed.push([told(`${ESC}[?25l`, 5)]);
  t.drain();
  eq([t.gaps.length, t.gaps[0].chars], [1, 40 * MB + 1 + 5], "one gap");
  eq(t.chunks[1].text, `\u0018${ESC}[?25l`, "written after a CAN, as xterm has a sequence open");
}

{
  // a gap left waiting where a sequence is open takes a later skip in: it starts there, and does not become a second one
  const t = fake();
  t.feed.push([piece("open", false)]);
  for (let i = 0; i < 40; i++) t.feed.push([piece("q".repeat(MB), false)]);
  t.feed.push([piece("end")]);
  for (let i = 0; i < 17; i++) t.feed.push([piece("r".repeat(MB))]);
  t.drain();
  eq([t.gaps.length, t.gaps[0].chars + handed(t).length], [1, 4 + 40 * MB + 3 + 17 * MB], "one gap");
}

{
  // CAN leaves the guard clean from any state
  for (const open of ["\u001b", "\u001b(", "\u001b[3", "\u001b]0;t", "\u001bP1", "\u001b_x", "\u001b_iketerm;pic"]) {
    const guard = new PictureGuard();
    guard.feed(open);
    guard.feed("\u0018");
    ok(guard.clean, `clean after CAN on ${JSON.stringify(open)}`);
  }
}

{
  // the host's reduced text leaves the page in the state the whole skipped text leaves it in (AC17), from either screen
  // the cases the host's own tests hold its reducer to
  const cases: { name: string; input: string; state: string }[] = JSON.parse(
    readFileSync(new URL("../../src-tauri/src/host/skip_fixtures.json", import.meta.url), "utf8"),
  );
  ok(cases.length > 0, "the fixture file has its rows");
  for (const { name, input, state } of cases)
    for (const alt of [false, true]) {
      const page = (text: string) => {
        const read = skippedState();
        read.scan(text);
        return read.text(alt);
      };
      eq(page(state), page(input), `${name} (alt ${alt})`);
    }
}

{
  // marks: said at once; after a refusal the last number again until it is taken, or nothing is to be resent
  const wait = () => new Promise((resolve) => setTimeout(resolve, 40));
  const said: number[] = [];
  /** A slow machine's timers are late: waits for the count, not for a time. */
  const until = async (times: number) => {
    for (let i = 0; i < 400 && said.length < times; i++) await new Promise((resolve) => setTimeout(resolve, 5));
  };
  let refuse = 0;
  const marks = markAnswer((n) => {
    said.push(n);
    return refuse-- > 0 ? Promise.reject(new Error("no")) : Promise.resolve();
  }, 5);
  marks.mark(7);
  eq(said, [7], "at once");
  await wait();
  eq(said, [7], "taken: once");
  said.length = 0;
  refuse = 2;
  marks.mark(8);
  await until(3);
  await wait();
  eq(said, [8, 8, 8], "until it is taken");
  said.length = 0;
  refuse = 2;
  marks.mark(9);
  marks.mark(3); // a new host counts from the start: the last one that came, not the largest
  await until(3);
  await wait();
  eq(said, [9, 3, 3], "the newer mark takes over");
  said.length = 0;
  refuse = 2;
  marks.mark(5);
  marks.mark(5); // the host says a mark again with the same number
  await until(3);
  await wait();
  eq(said, [5, 5, 5], "one resend for each delay, not one for each refusal");
  said.length = 0;
  refuse = 1000;
  marks.mark(10);
  await until(3);
  ok(said.length >= 3, "again and again");
  marks.stopResending();
  const count = said.length;
  await wait();
  eq(said.length, count, "nothing is resent");
  marks.mark(11); // still said, once, though refused
  eq(said.slice(count), [11], "a mark after that is said");
  await wait();
  eq(said.slice(count), [11], "and not again");
  // a refusal that comes late, after a newer number was taken, sends nothing again
  const late: number[] = [];
  let refuseOld = () => {};
  const slow = markAnswer((n) => {
    late.push(n);
    return n === 1 ? new Promise<void>((_, reject) => (refuseOld = () => reject(new Error("no")))) : Promise.resolve();
  }, 5);
  slow.mark(1);
  slow.mark(2);
  refuseOld();
  await wait();
  eq(late, [1, 2], "the old number is not said again");
}

eq([skippedMb(1), skippedMb(1.4 * MB), skippedMb(12 * MB)], [1, 1, 12], "whole MB");
eq(
  [[0], [3, 7], [1, 24], [1, 99], [0, 10], [2], [7, 3]].map((p) => setsRegion(p, 24)),
  [false, true, false, false, true, true, null],
  "scroll region as xterm reads it",
);

{
  // with the real xterm: after large chunks its queue keeps no finished one, with a notice written after each too,
  // and order, one write at a time and disposal hold across the microtask of `afterParse`
  const { Terminal } = (await import("@xterm/xterm")).default;
  for (const dispose of [false, true]) {
    const term = new Terminal({ cols: 80, rows: 24, scrollback: 1000, allowProposedApi: true });
    const queue = () => (term as unknown as { _core: { _writeBuffer: { _writeBuffer: string[] } } })._core._writeBuffer._writeBuffer;
    let held = 0;
    let flying = 0;
    const order: string[] = [];
    let finish = () => {};
    const finished = new Promise<void>((resolve) => (finish = resolve));
    const feed = termFeed<string>({
      write(text, notices, _mayTell, done) {
        ok(flying++ === 0, "one write at a time");
        term.write(
          text,
          afterParse(text.length, () => {
            held = Math.max(
              held,
              queue().reduce((n, x) => n + x.length, 0),
            );
            order.push(text.slice(0, 2), ...notices);
            if (notices.length) term.write("[notice]\r\n");
            flying--;
            done();
            if (text === "EXIT") finish();
          }),
        );
        if (dispose) {
          feed.dispose();
          setTimeout(finish, 200);
        }
      },
      hidden: () => false,
      alt: () => false,
      skipped: () => {},
    });
    const big = (i: number) => `${i};`.padEnd(2, " ") + ("x".repeat(62) + "\r\n").repeat(MB / 64);
    for (let i = 0; i < 6; i++) feed.push([piece(big(i), true, [`n${i}`])]);
    feed.end("EXIT");
    await finished;
    if (dispose) eq(order, ["0;", "n0"], "nothing is written after a dispose");
    else {
      eq(order, [...[0, 1, 2, 3, 4, 5].flatMap((i) => [`${i};`, `n${i}`]), "EX"], "all in order, the exit line last");
      ok(held < 2 * MB, `xterm keeps no finished chunk: ${held}`);
    }
    term.dispose();
  }
}

{
  // notices are written where HEAD wrote them (each piece its own write, told when the last queued one is parsed):
  // the same pieces, arriving in the same bursts, leave the same screen
  const { Terminal } = (await import("@xterm/xterm")).default;
  const parsed = (term: InstanceType<typeof Terminal>) => new Promise<void>((resolve) => term.write("", resolve));
  const screen = (term: InstanceType<typeof Terminal>) =>
    Array.from({ length: term.buffer.active.length }, (_, y) => term.buffer.active.getLine(y)!.translateToString(true))
      .join("\n")
      .trimEnd();
  const terminal = () => {
    const term = new Terminal({ cols: 80, rows: 24, scrollback: 1000, allowProposedApi: true });
    const notes = noticeQueue(64);
    const tell = () => {
      const shown = notes.take();
      if (shown.length > 0) term.write(ownLines(shown, term.buffer.active.cursorX));
    };
    const settle = (vetoed: Notice[]) => {
      for (const n of vetoed) notes.queue(n);
      notes.settle([]);
    };
    return { term, settle, tell };
  };
  const run = async (bursts: [string, Notice[]][][]) => {
    const head = terminal();
    let pending = 0;
    const t2 = terminal();
    const feed = termFeed<Notice>({
      write(text, notices, mayTell, done) {
        t2.term.write(text, () => {
          t2.settle(notices);
          if (mayTell()) t2.tell();
          done();
        });
      },
      hidden: () => false,
      alt: () => false,
      skipped: () => {},
    });
    for (const burst of bursts) {
      for (const [text, notices] of burst) {
        pending++;
        head.term.write(text, () => {
          head.settle(notices);
          if (--pending === 0) head.tell();
        });
        feed.push([piece(text, true, notices) as Piece<Notice>]);
      }
      // twice: the second waits for what the first one's callbacks wrote
      for (const x of [head.term, head.term, t2.term, t2.term, t2.term]) await parsed(x);
    }
    return [screen(head.term), screen(t2.term)];
  };
  const [was, is] = await run([
    [
      ["", ["tooBig"]],
      ["HELLO-", []],
      ["WORLD\r\n", []],
    ],
    [
      ["a", ["tooMany"]],
      ["b", ["tooMany"]],
      ["c\r\n", ["tooMany"]],
    ],
  ]);
  eq(is, was, "as HEAD");
  eq(is, "HELLO-WORLD\ntooBig\nabc\ntooMany", "a line is not split, and one notice stands for three");
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const texts = ["HELLO-", "WORLD\r\n", "x", "\r\n", "", "long line ".repeat(30)];
  const said: Notice[] = ["tooMany", "tooBig", "noSize"];
  for (let i = 0; i < 40; i++) {
    const bursts = Array.from({ length: 1 + random(4) }, () =>
      Array.from({ length: 1 + random(6) }, (): [string, Notice[]] => [texts[random(texts.length)], random(3) ? [] : [said[random(said.length)]]]),
    );
    const [before, after] = await run(bursts);
    eq(after, before, `as HEAD, run ${i} ${JSON.stringify(bursts).slice(0, 200)}`);
  }

  // the regions written from the other screen are the ones xterm would have had
  for (const text of [`${ESC}[5;10r${ESC}[?1049h`, `${ESC}[5;10r${ESC}[?1049h${ESC}[3;7r`]) {
    const state = skippedState();
    state.scan(text);
    const asked = async (first: string) => {
      const term = new Terminal({ cols: 80, rows: 24, allowProposedApi: true });
      const replies: string[] = [];
      term.onData((d) => replies.push(d));
      term.write(`${first}${ESC}P$qr${ESC}\\${ESC}[?1049l${ESC}P$qr${ESC}\\`);
      await parsed(term);
      term.dispose();
      return replies;
    };
    eq(await asked(state.text(false)), await asked(text), `both regions ${JSON.stringify(text)}`);
  }

  // our words are read whatever the program left in force, and the program gets it back
  const term = new Terminal({ cols: 80, rows: 5, allowProposedApi: true });
  const row = (y: number) => term.buffer.active.getLine(term.buffer.active.baseY + y)!;
  const hidden = `${ESC}[31;8m${ESC}(0${ESC})0\u000e${ESC}]8;;http://x\u0007`;
  // the link of a cell is not in xterm's public cell
  const link = (y: number) => (row(y).getCell(0) as unknown as { extended: { urlId: number } }).extended.urlId;
  term.write(`top\r\n${hidden}${gapLines(["skipped words"], true)}q`);
  await parsed(term);
  const said1 = row(3);
  eq([said1.translateToString(true), said1.getCell(0)!.isInvisible(), said1.getCell(0)!.isFgDefault()], ["skipped words", 0, true], "the gap's line");
  eq(link(3), 0, "the gap's line is in no link");
  const after = row(4).getCell(0)!;
  eq([after.getChars(), after.isInvisible() !== 0, after.getFgColor()], ["\u2500", true, 1], "hidden, red and line drawing again");
  term.write(`\r\n${hidden}${ownLines(["a notice"], 0)}`);
  await parsed(term);
  eq([row(3).translateToString(true), row(3).getCell(0)!.isInvisible(), link(3)], ["a notice", 0, 0], "a notice");
  term.dispose();
}

console.log(`termFeed.check: ok (${count} checks)`);
