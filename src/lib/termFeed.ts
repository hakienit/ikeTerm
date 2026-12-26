// The output on its way to one terminal (IKE-415, docs/terminal-output-spec.md 5.3 and 5.4). Pure: no DOM, no xterm.
// xterm is handed one chunk at a time and the rest waits here, so its 50 MB limit is never reached. When too much
// waits, the oldest is skipped, between places where no escape sequence is open (`clean`, told by the picture guard),
// and of the skipped text only the sequences that set how the terminal behaves, or ask it something, are written.
// All sizes are JavaScript string lengths.

const MB = 1024 * 1024;
export const VISIBLE_CHUNK = 128 * 1024;
export const HIDDEN_CHUNK = 4 * MB;
export const SKIP_AT = 16 * MB;
export const KEEP = 4 * MB;
export const WAIT_MAX = 32 * MB;
/** How much more must arrive before a skip that found no place to cut looks again. */
const RETRY = MB;
const NOTICES_MAX = 64;
export const COLOURS_MAX = 64;
export const OTHERS_MAX = 1000;
/** A longer CSI or OSC is not one that sets a mode, a colour or a title. */
const CSI_MAX = 256;
const STRING_MAX = 4096;

/** The size the words of a gap say: whole MB, never "0". */
export const skippedMb = (chars: number) => Math.max(1, Math.round(chars / MB));

/** What `CSI top ; bottom r` does to the scroll region: sets one, takes it back (false), or nothing (null), as xterm reads it. */
export function setsRegion(params: (number | number[])[], rows: number): boolean | null {
  const top = Number(params[0]) || 1;
  const asked = Number(params[1]) || rows;
  const bottom = asked > rows ? rows : asked;
  return bottom > top ? top > 1 || bottom < rows : null;
}

// oxlint-disable-next-line no-control-regex -- where a string sequence's run of plain text stops
const CONTROL = /[\u0000-\u001f\u0080-\u009f]/g;
const OSC_KEPT = new Set(["0", "1", "2", "4", "8", "10", "11", "12", "104", "110", "111", "112"]);
/** Of these only the last one counts, whatever it says: the titles and the open link. */
const OSC_ONE = new Set(["0", "1", "2", "8"]);

// Shift in, the ASCII set, no attribute but dim, no open link: what the program left in force (hidden text, the
// line-drawing set) does not hide our words, and they are not part of its link. The link does not come back.
const PLAIN = "\u000f\u001b(B\u001b[0;2m\u001b]8;;\u0007";
/** Our own lines in the stream (the notices of pictures), from the start of a line. */
export const ownLines = (texts: string[], column: number) => `${column > 0 ? "\r\n" : ""}${texts.map((t) => `${PLAIN}${t}\u001b[0m\r\n`).join("")}`;
/**
 * The words of a gap at the last row of the normal screen, below what is there (`blank`: the row is empty). ESC 7 and
 * ESC 8 give the program its colours and character set back; its own saved cursor is lost, which the spec accepts.
 */
export const gapLines = (texts: string[], blank: boolean) => `\u001b7\u001b[999;1H${blank ? "" : "\r\n"}${ownLines(texts, 0)}\u001b8\u001b[999;1H`;

/** The screen xterm ends on, and the region a stretch of text leaves on each screen (null: as it was before). */
type Screens = { alt: boolean; normal: string | null; other: string | null };
const FULL = "\u001b[r";

/**
 * Reads skipped text, fed in any split, and keeps its whole sequences that change a mode or ask something. Of equal ones
 * only the last stays, in the order of their last places. Every ESC starts anew, as it does for xterm.
 * A scroll region belongs to the screen it was set on, and leaving the alternate screen drops the one set there. So
 * regions are not kept among the sequences: both screens are followed, from either screen the text may have started
 * on, and the regions are written last.
 * ponytail: at most COLOURS_MAX colour sequences and OTHERS_MAX others, the newest; a program that sets more distinct
 * ones than that inside one skipped stretch loses the oldest. Raise the caps if one is ever seen to.
 * ponytail: a soft reset is written once, maybe on the other screen, and then takes a region set there before the skip.
 */
export function skippedState() {
  const colours = new Map<string, [number, string]>();
  const others = new Map<string, [number, string]>();
  let n = 0;
  // "g" ground, "e" after ESC, "i" after ESC and an intermediate, "c" inside a CSI, "s" inside a string sequence
  let st: "g" | "e" | "i" | "c" | "s" = "g";
  /** What the open sequence has after its introducer. */
  let body = "";
  let intro = "";
  let long = false;
  // by the screen the text started on: [normal, alternate]
  let from: [Screens, Screens] = [
    { alt: false, normal: null, other: null },
    { alt: true, normal: null, other: null },
  ];
  const region = (text: string) => {
    for (const s of from) s[s.alt ? "other" : "normal"] = text;
  };

  const keep = (map: typeof colours, cap: number, key: string, text: string) => {
    map.delete(key);
    map.set(key, [n++, text]);
    if (map.size > cap) map.delete(map.keys().next().value!);
  };
  const other = (text: string, key = text) => keep(others, OTHERS_MAX, key, text);
  const add = (text: string, max: number) => {
    if (long || body.length + text.length > max) long = true;
    else body += text;
  };
  const csi = (final: string) => {
    const text = `\u001b[${body}${final}`;
    if (final === "m" && /^[\d;:]*$/.test(body)) {
      if (/^0*(;|$)/.test(body)) colours.clear(); // a reset: what came before it no longer counts
      keep(colours, COLOURS_MAX, text, text);
    } else if (final === "r" && /^[\d;]*$/.test(body)) {
      const [top, bottom] = body.split(";").map(Number);
      if (!bottom || bottom > (top || 1)) region(text); // else xterm ignores it
    } else if ("hlmrnc".includes(final) || (final === "q" && body.endsWith(" ")) || (final === "p" && /[!$]$/.test(body))) {
      other(text);
      if (body === "!") region(FULL);
      else if ((final === "h" || final === "l") && /^\?(\d*;)*(47|1047|1049)(;\d*)*$/.test(body))
        for (const s of from) {
          if (final === "l" && s.alt) s.other = FULL;
          s.alt = final === "h";
        }
    }
  };
  const string = () => {
    if (long) return;
    if (intro === "]") {
      const num = body.split(";", 1)[0];
      if (!OSC_KEPT.has(num)) return;
      const text = `\u001b]${body}\u0007`;
      other(text, OSC_ONE.has(num) ? `]${num}` : text);
    } else if (intro === "P" && body.startsWith("$q")) other(`\u001bP${body}\u001b\\`);
  };

  const kept = () =>
    [...colours.values(), ...others.values()]
      .sort((a, b) => a[0] - b[0])
      .map((x) => x[1])
      .join("");

  const state = {
    scan(text: string) {
      let i = 0;
      while (i < text.length) {
        if (st === "g") {
          const esc = text.indexOf("\u001b", i);
          if (esc < 0) return;
          i = esc;
        } else if (st === "s") {
          CONTROL.lastIndex = i;
          const at = CONTROL.exec(text)?.index ?? text.length;
          if (at > i) add(text.slice(i, at), STRING_MAX);
          i = at;
          if (i >= text.length) return;
        }
        const c = text.charCodeAt(i);
        const ch = text[i++];
        if (c === 0x1b) {
          if (st === "s") string(); // xterm ends a string at any ESC, with success
          st = "e";
          body = "";
          long = false;
        } else if (c === 0x18 || c === 0x1a || (c >= 0x80 && c <= 0x9f)) st = "g";
        else if (st === "s") {
          if (c === 0x07 && intro === "]") {
            string();
            st = "g";
          } // other C0 codes are ignored in a string
        } else if (c < 0x20 || c === 0x7f) continue;
        else if (c >= 0x80) st = "g";
        else if (st === "c") {
          if (c >= 0x40) {
            if (!long) csi(ch);
            st = "g";
          } else add(ch, CSI_MAX);
        } else if (c < 0x30) {
          add(ch, CSI_MAX);
          st = "i";
        } else if (st === "i") {
          if (!long && "()*+".includes(body[0])) other(`\u001b${body}${ch}`);
          st = "g";
        } else if (ch === "[") st = "c";
        else if ("]PX^_".includes(ch)) {
          intro = ch;
          st = "s";
        } else {
          if ("=>c".includes(ch)) other(`\u001b${ch}`);
          // a full reset takes both regions back and ends on the normal screen; said outright, so that it also wins
          // over a region of an earlier stretch (`merge`)
          if (ch === "c") for (const s of from) Object.assign(s, { alt: false, normal: FULL, other: FULL });
          st = "g";
        }
      }
    },
    /** Puts what `later` read after what this one read. */
    merge(later: { kept(): string; from: () => [Screens, Screens] }) {
      const before = from.map((s) => ({ ...s }));
      state.scan(later.kept());
      from = before.map((a) => {
        const b = later.from()[a.alt ? 1 : 0];
        return { alt: b.alt, normal: b.normal ?? a.normal, other: b.other ?? a.other };
      }) as [Screens, Screens];
    },
    kept,
    from: () => from,
    /** What to write in place of the skipped text; `alt`: whether the alternate screen is active as it is written. */
    text(alt = false) {
      const s = from[alt ? 1 : 0];
      if (!s.alt) return kept() + (s.normal ?? "");
      // the normal screen's region can only be set from there; the alternate screen is empty again after that anyway
      return kept() + (s.normal ? `\u001b[?47l${s.normal}\u001b[?47h` : "") + (s.other ?? "");
    },
  };
  return state;
}

/**
 * The callback to give `term.write` for a chunk of `chars`: `settle`, after a large chunk one microtask later. xterm
 * frees what it has parsed only when its queue empties, so a write made inside the callback keeps up to 50 finished
 * chunks alive (hundreds of MB at HIDDEN_CHUNK). All of `settle` waits, as a notice it writes would do the same.
 */
export const afterParse = (chars: number, settle: () => void) => (chars > VISIBLE_CHUNK ? () => queueMicrotask(settle) : settle);

/**
 * Says each mark of the host back (`pty_seen`, 10.6). After a refusal the number that came last is said again, every
 * `delay`, until it is taken or `stopResending`: it means the text arrived here, so it waits for nothing else.
 */
export function markAnswer(seen: (n: number) => Promise<unknown>, delay = 1000) {
  let last = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let resend = true;
  const say = (n: number) =>
    void seen(n).catch(() => {
      if (!resend || n !== last) return;
      clearTimeout(timer);
      timer = setTimeout(say, delay, n);
    });
  return {
    mark(n: number) {
      last = n;
      clearTimeout(timer);
      say(n);
    },
    /** The view, the program or the host is gone. A mark that still comes is said, once: unanswered it would hold text back. */
    stopResending() {
      resend = false;
      clearTimeout(timer);
    },
  };
}

export type FeedOut<N> = {
  /**
   * Hands xterm one chunk; `done` is called once it is parsed, possibly before this returns. `mayTell`, asked once it
   * is parsed: whether a notice may be written now, that is nothing of the stream waits and no sequence is open.
   */
  write(text: string, notices: N[], mayTell: () => boolean, done: () => void): void;
  /** Whether the page is hidden: its timers are slow, so a chunk may be larger. */
  hidden(): boolean;
  /** Whether the alternate screen is active; asked when all that was handed is parsed. */
  alt(): boolean;
  /** After the state of a skipped stretch is parsed: says what is missing. */
  skipped(chars: number, notices: N[], mayTell: () => boolean): void;
};

/** `alone`: written as a chunk of its own (the exit line, so that the notices of what waits come before it). */
export type Piece<N> = {
  text: string;
  notices: N[];
  clean: boolean;
  alone?: boolean;
  /** Output the host skipped (section 10): how much of it; `text` is then the state the host reduced it to. */
  skipped?: number;
};
/** Skipped output waiting to be told. Not `clean` while the pieces that arrive still belong to it. */
type Gap<N> = { chars: number; notices: N[]; clean: boolean; state: ReturnType<typeof skippedState> };

export function termFeed<N>(out: FeedOut<N>) {
  // ponytail: cut from the front with splice; the host sends pieces of kilobytes, so it holds thousands, not millions
  let q: (Piece<N> | Gap<N>)[] = [];
  let waiting = 0;
  let next = SKIP_AT;
  let busy = false;
  let gone = false;
  /** Whether what was last handed to xterm ended with no sequence open. */
  let atClean = true;

  const absorb = (gap: Gap<N>, chars: number, notices: N[], text: string, clean: boolean) => {
    gap.chars += chars;
    gap.notices.push(...notices.slice(0, NOTICES_MAX - gap.notices.length));
    gap.state.scan(text);
    gap.clean = clean;
  };

  /** Makes one gap of the entries `from` to `to`. */
  function cut(from: number, to: number) {
    const gap: Gap<N> = { chars: 0, notices: [], clean: true, state: skippedState() };
    for (const e of q.slice(from, to + 1)) {
      if ("state" in e) {
        absorb(gap, e.chars, e.notices, "", e.clean);
        gap.state.merge(e.state);
      } else {
        waiting -= e.text.length;
        absorb(gap, e.text.length, e.notices, e.text, e.clean);
      }
    }
    q.splice(from, to - from + 1, gap);
  }

  /** Skips from the first place with no sequence open to the last clean end that still leaves KEEP; gaps in between join. */
  function skip() {
    // the front, when nothing is open there or a gap waits there (its CAN ends what is); else after the first clean piece
    const from = atClean || "state" in q[0] ? 0 : q.findIndex((e) => e.clean) + 1 || -1;
    if (from < 0) return;
    let after = 0;
    for (let to = q.length - 1; to >= from; to--) {
      const e = q[to];
      if (after >= KEEP && e.clean) {
        if (to > from || !("state" in q[from])) cut(from, to); // a gap alone is left as it is
        return;
      }
      if (!("state" in e)) after += e.text.length;
    }
  }

  // the exit line does not count: it is written after all notices
  const mayTell = () => atClean && (q.length === 0 || !!(q[0] as Piece<N>).alone);

  function send(text: string, notices: N[], then?: () => void) {
    busy = true; // before the call: after a key press xterm parses, and calls back, inside `write`
    try {
      out.write(text, notices, mayTell, () => {
        busy = false;
        if (gone) return;
        try {
          then?.();
        } catch {
          // xterm is the caller: a throw here would stop this terminal's output for good
        }
        pump();
      });
    } catch (e) {
      busy = false; // no callback will come
      atClean = false; // and what of a sequence xterm was given is not known
      throw e;
    }
  }

  function pump() {
    const head = q[0];
    if (busy || gone || !head) return;
    if ("state" in head) {
      if (!head.clean) return;
      q.shift();
      // CAN ends what xterm has open: only after a skip that found no clean end to start from (WAIT_MAX)
      const text = (atClean ? "" : "\u0018") + head.state.text(out.alt());
      atClean = true;
      send(text, [], () => out.skipped(head.chars, head.notices, mayTell));
      return;
    }
    const max = out.hidden() ? HIDDEN_CHUNK : VISIBLE_CHUNK;
    let size = head.text.length;
    let count = 1;
    for (; count < q.length; count++) {
      const e = q[count];
      if ("state" in e || e.alone || size + e.text.length > max) break;
      size += e.text.length;
    }
    const parts = q.splice(0, count) as Piece<N>[];
    waiting -= size;
    atClean = parts[count - 1].clean;
    send(
      parts.map((p) => p.text).join(""),
      parts.flatMap((p) => p.notices),
    );
  }

  function add({ text, notices, clean, skipped }: Piece<N>) {
    const last = q[q.length - 1];
    if (skipped !== undefined) {
      // a gap of the host's, not waiting text; it joins a gap that ends the queue
      const gap: Gap<N> = last && "state" in last ? last : { chars: 0, notices: [], clean, state: skippedState() };
      if (gap !== last) q.push(gap);
      // A reader of its own: the host's state never reaches xterm as it came, and a sequence it leaves open stays
      // in that reader instead of swallowing the text skipped next to it.
      const told = skippedState();
      told.scan(text);
      absorb(gap, skipped, notices, "", clean);
      gap.state.merge(told);
    } else if (last && "state" in last && !last.clean) absorb(last, text.length, notices, text, clean);
    else {
      q.push({ text, notices, clean });
      waiting += text.length;
    }
    if (waiting <= SKIP_AT) next = SKIP_AT;
    else if (waiting > next) {
      skip();
      next = Math.max(SKIP_AT, waiting + RETRY);
    }
    // No clean place to cut by now: all of it goes, and what follows too, until a piece ends clean.
    if (waiting > WAIT_MAX) {
      skip(); // a clean end may have come to leave KEEP since the last look
      if (waiting > WAIT_MAX) cut(0, q.length - 1);
    }
  }

  return {
    /** Pieces that arrived together are all queued before the first is written, so they can leave as one chunk. */
    push(pieces: Piece<N>[]) {
      if (gone) return;
      for (const p of pieces) add(p);
      pump();
    },
    /** The stream ended: a gap still taking pieces takes no more, and `line` is written after everything, never skipped. */
    end(line: string) {
      if (gone) return;
      const last = q[q.length - 1];
      if (last && "state" in last) last.clean = true;
      // a stream that stopped inside a sequence: CAN ends it, so the notices held for a clean end still come first
      const cut = last ? !last.clean : !atClean;
      if (cut) q.push({ text: "\u0018", notices: [], clean: true });
      q.push({ text: line, notices: [], clean: true, alone: true });
      waiting += line.length + (cut ? 1 : 0);
      pump();
    },
    /** The tab is closed: what waits is dropped and nothing more is written. */
    dispose() {
      gone = true;
      q = [];
    },
  };
}
