//! Three jobs that keep a headless host from putting words in a terminal's mouth, and pictures out of its memory.
//!
//! A program that asks the terminal a question (where is the cursor, what are you) gets the answer as keystrokes. A host with no
//! window attached has to answer the one question ConPTY always asks (`count_cursor_queries`). And when a window attaches later
//! and replays old output, its terminal would answer those old questions again, typing stray characters into the program;
//! `strip_queries` takes the questions out of what is replayed.
//!
//! The third job (IKE-343): the ring keeps no picture. `PictureFilter` reads the output as it arrives, with the rules of xterm's own
//! parser (`@xterm/xterm` 6.0.0, `EscapeSequenceParser.ts`), and leaves out what carries a picture: a kitty APC, an `OSC 1337`, a SIXEL
//! `DCS q`. The live text a client is sent is whole, except for a client that attached inside a sequence the filter holds
//! (`PictureFilter::holding`): it is sent the filtered text until the filter is back in ground. What is stored (and so replayed) is filtered.

/// How many cursor position queries (`ESC [ 6 n`) `chunk` completes. `carry` holds the last bytes of the chunk before, so a query
/// cut between two reads is still seen once.
pub fn count_cursor_queries(carry: &mut Vec<u8>, chunk: &[u8]) -> usize {
    carry.extend_from_slice(chunk);
    let n = carry.windows(4).filter(|w| *w == b"\x1b[6n").count();
    let keep = carry.len().saturating_sub(3);
    carry.drain(..keep);
    n
}

/// `text` without the terminal queries a terminal would answer: status and cursor reports (`CSI 5 n`, `6 n`, `? 6 n` and kin),
/// device attributes (`CSI c`, `> c`, `= c`), `CSI > q`, mode and window reports (`CSI … $ p`, `CSI 14 t` and kin), graphics size queries
/// (`CSI ? … S`), OSC colour and
/// similar queries (`OSC … ; ?`), and DCS requests (`DCS $ q`, `DCS + q`). Everything else, colours and cursor moves included, stays.
/// A sequence cut by the end of `text` is left as it is.
pub fn strip_queries(text: &str) -> String {
    let b = text.as_bytes();
    let mut out = String::with_capacity(text.len());
    let (mut i, mut kept_from) = (0, 0);
    while i < b.len() {
        if b[i] == 0x1b && i + 1 < b.len() {
            let found = match b[i + 1] {
                b'[' => csi(b, i),
                b']' => osc(b, i),
                b'P' => dcs(b, i),
                _ => None,
            };
            if let Some((end, query)) = found {
                if query {
                    out.push_str(&text[kept_from..i]);
                    kept_from = end;
                }
                i = end;
                continue;
            }
        }
        i += 1;
    }
    out.push_str(&text[kept_from..]);
    out
}

/// `(end, is_query)` of the CSI sequence starting at `i`, or `None` when it is not a complete one.
fn csi(b: &[u8], i: usize) -> Option<(usize, bool)> {
    let mut j = i + 2;
    let params_at = j;
    while j < b.len() && (0x30..=0x3f).contains(&b[j]) {
        j += 1;
    }
    let params = &b[params_at..j];
    let inter_at = j;
    while j < b.len() && (0x20..=0x2f).contains(&b[j]) {
        j += 1;
    }
    let inter = &b[inter_at..j];
    let last = *b.get(j)?;
    if !(0x40..=0x7e).contains(&last) {
        return None;
    }
    let query = match (last, inter) {
        (b'n', []) => matches!(params, b"5" | b"6" | b"?6" | b"?15" | b"?25" | b"?26" | b"?53"),
        (b'c', []) => matches!(params, b"" | b"0" | b">" | b">0" | b"=" | b"=0"),
        (b'q', []) => matches!(params, b">" | b">0"),
        (b'p', [b'$']) => true,
        (b't', []) => matches!(params, b"14" | b"16" | b"18" | b"19" | b"20" | b"21"),
        // XTSMGRAPHICS (`CSI ? Pi ; Pa ; Pv S`): a graphics addon answers it with numbers
        (b'S', []) => params.first() == Some(&b'?'),
        _ => false,
    };
    Some((j + 1, query))
}

/// The end of a string sequence (up to BEL or `ESC \`) that starts at `i` with a two-byte introducer, and its body.
fn string_seq(b: &[u8], i: usize) -> Option<(usize, &[u8])> {
    let mut j = i + 2;
    while j < b.len() {
        if b[j] == 0x07 {
            return Some((j + 1, &b[i + 2..j]));
        }
        if b[j] == 0x1b && b.get(j + 1) == Some(&b'\\') {
            return Some((j + 2, &b[i + 2..j]));
        }
        j += 1;
    }
    None
}

fn osc(b: &[u8], i: usize) -> Option<(usize, bool)> {
    let (end, body) = string_seq(b, i)?;
    Some((end, body.ends_with(b";?")))
}

fn dcs(b: &[u8], i: usize) -> Option<(usize, bool)> {
    let (end, body) = string_seq(b, i)?;
    Some((end, body.starts_with(b"$q") || body.starts_with(b"+q")))
}

/// What a host sends after a replay that lost pictures (one APC, which a page's terminal ignores and the page turns into one line).
/// It is an APC, so the filter below drops it from the ring like any other: only the host's own mark reaches a replay. A program that
/// prints the same bytes live gets that same line and nothing more (a live client is sent what the program printed).
pub const REPLAY_MARK: &str = "\x1b_iketerm;pictures-not-kept\x1b\\";

/// A string sequence longer than this (in characters) is no longer dropped: what follows is kept as text.
const SEQUENCE_LIMIT: usize = 8 * 1024 * 1024;
/// The head of an OSC or DCS (before the id's `;` or the final byte), and the keys of a kitty command, are read up to this many
/// characters. A longer head is dropped: zero padding or long parameters cannot carry a picture past the filter.
const HEAD_LIMIT: usize = 256;

/// The characters xterm's parser executes without leaving a state, or ignores inside a string (`EXECUTABLES`: `0x00..=0x17`, `0x19`,
/// `0x1c..=0x1f`).
fn executable(c: char) -> bool {
    matches!(c, '\x00'..='\x17' | '\x19' | '\x1c'..='\x1f')
}

/// A combining mark as far as a kitty placeholder's diacritics go: the Unicode blocks they come from.
/// ponytail: the exact set is the Unicode general category M, which needs a table (no new dependency); these ranges hold every diacritic
/// of the kitty table and are close to `\p{M}` of the page. Extend if a placeholder shows a stray mark.
fn is_mark(c: char) -> bool {
    matches!(c as u32,
        0x0300..=0x036F | 0x0483..=0x0489 | 0x0591..=0x05BD | 0x05BF | 0x05C1..=0x05C2 | 0x05C4..=0x05C5 | 0x05C7
        | 0x0610..=0x061A | 0x064B..=0x065F | 0x0670 | 0x06D6..=0x06DC | 0x06DF..=0x06E4 | 0x06E7..=0x06E8 | 0x06EA..=0x06ED
        | 0x0730..=0x074A | 0x07EB..=0x07F3 | 0x0816..=0x0819 | 0x081B..=0x0823 | 0x0825..=0x0827 | 0x0829..=0x082D
        | 0x0951..=0x0954 | 0x0F82..=0x0F87 | 0x135D..=0x135F | 0x17DD | 0x193A | 0x1A17 | 0x1A75..=0x1A7C | 0x1B6B..=0x1B73
        | 0x1CD0..=0x1CD2 | 0x1CDA..=0x1CDB | 0x1CE0 | 0x1DC0..=0x1DFF | 0x20D0..=0x20F0 | 0x2CEF..=0x2CF1 | 0x2DE0..=0x2DFF
        | 0xA66F..=0xA672 | 0xA674..=0xA67D | 0xA6F0..=0xA6F1 | 0xA8E0..=0xA8F1 | 0xAAB0 | 0xAAB2..=0xAAB4 | 0xAAB7..=0xAAB8
        | 0xAABE..=0xAABF | 0xAAC1 | 0xFE20..=0xFE2F | 0x10A0F | 0x10A38 | 0x1D185..=0x1D189 | 0x1D1AA..=0x1D1AD | 0x1D242..=0x1D244)
}

/// The kitty placeholder character: a program draws a picture by writing it (plus diacritics for the row and column) into cells.
const PLACEHOLDER: char = '\u{10EEEE}';

#[derive(Clone, Copy, Default, PartialEq)]
enum Mode {
    #[default]
    Ground,
    /// An `ESC` was read and is held: what comes next says whether it starts a sequence.
    Esc,
    /// `ESC ]` (or C1 `OSC`) and the characters up to the id's `;`, held.
    OscHead,
    /// `ESC P` (or C1 `DCS`) and the characters up to the final byte, held.
    DcsHead,
    /// An OSC or DCS that is kept: its characters go to the ring as they come, until it ends.
    Pass,
    /// A sequence that is dropped, up to its end.
    Drop,
}

/// What a dropped sequence is read for while it passes: the keys of a kitty command, or the first five characters of an `OSC 1337`.
#[derive(Clone, Copy, Default, PartialEq)]
enum Probe {
    #[default]
    Off,
    Kitty,
    Iip,
}

/// What `PictureFilter::feed` made of one piece of output.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Fed {
    /// What goes to the ring.
    pub kept: String,
    /// Where in `kept` the last picture of this piece was dropped (a transmission or a placement, a SIXEL, an `OSC 1337 File=`),
    /// when one was. A support query, a delete and everything else dropped does not set it.
    pub picture_at: Option<usize>,
}

/// Takes the pictures out of the output a session stores. It reads characters, not bytes (`0x9E` is the end of "Ở" in UTF-8, and a
/// C1 control is the code point `U+009E`), and keeps its state between pieces. Its memory does not grow with a picture: a state, a
/// counter, a head of at most 256 characters, and at most 256 characters of a kitty command's keys.
///
/// It follows xterm's parser table, not the standard:
/// - `ESC`, `CAN`, `SUB` and the C1 codes `U+0080..=U+009F` end any string; `BEL` ends an OSC only; after a bare `ESC`, control
///   characters run and the sequence can still start; an APC, SOS or PM also ends at a character from `U+00A0` on;
/// - an OSC id is read as a number (`ESC ] 01337;` is 1337); control characters are ignored inside an OSC and a DCS head;
/// - DCS parameters are `0x30..=0x3b` (`:` too); a `<`, `=`, `>` or `?` after a parameter, or a parameter after an intermediate,
///   makes the core ignore the whole DCS (as the first byte it is a prefix and the core hooks the DCS, never as SIXEL: the filter
///   drops it too, which fails closed).
///
/// It drops: every APC, SOS and PM; every `OSC 1337`; a DCS with final `q` and no intermediate (SIXEL) and a DCS the core ignores;
/// an OSC or DCS whose head is over 256 characters. It keeps the rest as it comes (the head held until the id or the final decides).
/// A placeholder (`U+10EEEE`) and up to three combining marks after it become one space.
#[derive(Default)]
pub struct PictureFilter {
    mode: Mode,
    /// `OscHead`, `DcsHead`: what was read since the introducer, as written, to put in the ring when the sequence is kept.
    head: String,
    /// Characters of the sequence read so far, after its introducer.
    chars: usize,
    /// `OscHead`: the id read so far.
    id: Option<u64>,
    /// `DcsHead`: an intermediate byte was read.
    inter: bool,
    /// `Pass`, `Drop`: a `BEL` ends it (an OSC).
    bel_ends: bool,
    /// `Drop`: a character from `U+00A0` on ends it (an APC, SOS or PM: the table has no such row, so the parser leaves the string).
    nonascii_ends: bool,
    /// `Esc`: the `ESC` ended a dropped string, so `ESC \` is that string's terminator and goes with it.
    after_drop: bool,
    probe: Probe,
    probe_buf: String,
    /// Combining marks still to swallow after a placeholder.
    marks: u8,
}

/// Whether the keys of a kitty command (the text after `G`, up to `;`) make it a picture: a transmission or a placement.
/// `a` absent is a transmission, unless the command carries nothing but `m` and `q`: that is a continuation chunk, and the first chunk
/// of its transmission already told. `T`, `t` and `p` carry or place a picture; `q` (query), `d` (delete) and the rest do not.
fn kitty_picture(keys: &str) -> bool {
    let (mut action, mut other) = (None, false);
    for item in keys.split(',') {
        let (k, v) = item.split_once('=').unwrap_or((item, ""));
        match k {
            "a" => {
                other = true;
                action.get_or_insert(v.chars().next());
            }
            "m" | "q" | "" => {}
            _ => other = true,
        }
    }
    match action {
        None => other,
        Some(a) => matches!(a, Some('T' | 't' | 'p')),
    }
}

impl PictureFilter {
    pub fn new() -> PictureFilter {
        PictureFilter::default()
    }

    /// True while the filter holds something that is not in the ring: a lone `ESC`, an undecided head, a dropped sequence not yet
    /// ended, or placeholder marks still to come. A client that attaches then must be sent
    /// `Fed::kept`, not the live text, until this is false again (its replay has no head for what the live text would end).
    pub fn holding(&self) -> bool {
        matches!(self.mode, Mode::Esc | Mode::OscHead | Mode::DcsHead | Mode::Drop) || self.marks > 0
    }

    pub fn feed(&mut self, text: &str) -> Fed {
        let mut out = Fed { kept: String::with_capacity(text.len()), picture_at: None };
        for c in text.chars() {
            match self.mode {
                Mode::Ground => self.ground(c, &mut out),
                Mode::Esc => self.esc(c, &mut out),
                Mode::OscHead => self.osc_head(c, &mut out),
                Mode::DcsHead => self.dcs_head(c, &mut out),
                Mode::Pass => self.pass(c, &mut out),
                Mode::Drop => self.drop_char(c, &mut out),
            }
        }
        out
    }

    fn picture(out: &mut Fed) {
        out.picture_at = Some(out.kept.len());
    }

    fn ground(&mut self, c: char, out: &mut Fed) {
        self.mode = Mode::Ground;
        if c == PLACEHOLDER {
            out.kept.push(' ');
            self.marks = 3;
            return;
        }
        if self.marks > 0 && is_mark(c) {
            self.marks -= 1;
            return;
        }
        self.marks = 0;
        match c {
            '\x1b' => {
                self.mode = Mode::Esc;
                self.after_drop = false;
            }
            '\u{9d}' => self.start_osc("\u{9d}"),
            '\u{90}' => self.start_dcs("\u{90}"),
            '\u{9f}' => self.start_drop(false, true, Probe::Kitty, 0),
            '\u{98}' | '\u{9e}' => self.start_drop(false, true, Probe::Off, 0),
            c => out.kept.push(c),
        }
    }

    /// After a bare `ESC`. In the core's table the control characters and DEL run here without leaving the state, so a sequence can
    /// still start after them (`ESC CR _`); they are kept now and the `ESC` stays held.
    fn esc(&mut self, c: char, out: &mut Fed) {
        match c {
            '\x1b' => {} // the first ESC is void, the second is held
            '_' => self.start_drop(false, true, Probe::Kitty, 0),
            'X' | '^' => self.start_drop(false, true, Probe::Off, 0),
            ']' => self.start_osc("\x1b]"),
            'P' => self.start_dcs("\x1bP"),
            '\\' if self.after_drop => self.mode = Mode::Ground,
            c if executable(c) || c == '\x7f' => out.kept.push(c),
            // CAN, SUB and a C1 code cancel the `ESC`; a C1 code may start a sequence
            '\x18' | '\x1a' | '\u{80}'..='\u{9f}' => self.ground(c, out),
            c => {
                out.kept.push('\x1b');
                self.ground(c, out);
            }
        }
    }

    fn start_drop(&mut self, bel_ends: bool, nonascii_ends: bool, probe: Probe, chars: usize) {
        self.mode = Mode::Drop;
        self.bel_ends = bel_ends;
        self.nonascii_ends = nonascii_ends;
        self.probe = probe;
        self.probe_buf = String::new();
        self.chars = chars;
    }

    fn start_osc(&mut self, introducer: &str) {
        self.mode = Mode::OscHead;
        self.head.clear();
        self.head.push_str(introducer);
        self.chars = 0;
        self.id = None;
    }

    fn start_dcs(&mut self, introducer: &str) {
        self.mode = Mode::DcsHead;
        self.head.clear();
        self.head.push_str(introducer);
        self.chars = 0;
        self.inter = false;
    }

    /// The head is kept as written, and the sequence ends or goes on as `mode` says.
    fn flush_head(&mut self, out: &mut Fed) {
        out.kept.push_str(&self.head);
        self.head.clear();
    }

    /// A head character was read; over the limit the whole sequence is dropped.
    fn grow(&mut self) {
        self.chars += 1;
        if self.chars > HEAD_LIMIT {
            let (osc, chars) = (self.mode == Mode::OscHead, self.chars);
            self.head.clear();
            self.start_drop(osc, false, Probe::Off, chars);
        }
    }

    /// A character that ends a head that was not decided: the sequence is kept as it was written. True when `c` was one.
    fn head_ends(&mut self, c: char, out: &mut Fed) -> bool {
        match c {
            '\x1b' => {
                self.flush_head(out);
                self.mode = Mode::Esc;
                self.after_drop = false;
            }
            '\x18' | '\x1a' => {
                self.flush_head(out);
                out.kept.push(c);
                self.mode = Mode::Ground;
            }
            '\u{80}'..='\u{9f}' => {
                self.flush_head(out);
                self.ground(c, out);
            }
            _ => return false,
        }
        true
    }

    fn osc_head(&mut self, c: char, out: &mut Fed) {
        if c == '\x07' {
            self.flush_head(out);
            out.kept.push(c);
            self.mode = Mode::Ground;
            return;
        }
        if self.head_ends(c, out) {
            return;
        }
        if executable(c) {
            self.head.push(c);
            self.grow();
        } else if c == ';' {
            if self.id == Some(1337) {
                self.head.clear();
                self.start_drop(true, false, Probe::Iip, self.chars + 1);
            } else {
                self.flush_head(out);
                out.kept.push(c);
                self.mode = Mode::Pass;
                self.bel_ends = true;
            }
        } else if let Some(d) = c.to_digit(10) {
            self.id = Some(self.id.unwrap_or(0).saturating_mul(10).saturating_add(d as u64));
            self.head.push(c);
            self.grow();
        } else {
            // not a digit: the core drops the whole OSC, so it can carry no picture; kept as it comes
            self.flush_head(out);
            out.kept.push(c);
            self.mode = Mode::Pass;
            self.bel_ends = true;
        }
    }

    fn dcs_head(&mut self, c: char, out: &mut Fed) {
        if self.head_ends(c, out) {
            return;
        }
        let n = self.chars + 1;
        match c {
            c if executable(c) || c == '\x7f' => {
                self.head.push(c);
                self.grow();
            }
            '\x30'..='\x3b' if !self.inter => {
                self.head.push(c);
                self.grow();
            }
            '\x20'..='\x2f' => {
                self.inter = true;
                self.head.push(c);
                self.grow();
            }
            '\x40'..='\x7e' if !self.inter && c == 'q' => {
                self.head.clear();
                self.start_drop(false, false, Probe::Off, n);
                Self::picture(out);
            }
            '\x40'..='\x7e' => {
                self.flush_head(out);
                out.kept.push(c);
                self.mode = Mode::Pass;
                self.bel_ends = false;
            }
            // a character from U+00A0 on: the core leaves the DCS and the character with it, and what follows is text
            c if c >= '\u{a0}' => {
                self.flush_head(out);
                out.kept.push(c);
                self.mode = Mode::Ground;
            }
            // `<`, `=`, `>`, `?`, or a parameter after an intermediate: the core ignores the whole DCS
            _ => {
                self.head.clear();
                self.start_drop(false, false, Probe::Off, n);
            }
        }
    }

    /// An OSC or DCS that is kept.
    fn pass(&mut self, c: char, out: &mut Fed) {
        match c {
            '\x1b' => {
                self.mode = Mode::Esc;
                self.after_drop = false;
            }
            '\x18' | '\x1a' => {
                out.kept.push(c);
                self.mode = Mode::Ground;
            }
            '\x07' if self.bel_ends => {
                out.kept.push(c);
                self.mode = Mode::Ground;
            }
            '\u{80}'..='\u{9f}' => self.ground(c, out),
            c => out.kept.push(c),
        }
    }

    /// A sequence that is dropped.
    fn drop_char(&mut self, c: char, out: &mut Fed) {
        self.chars += 1;
        if self.chars > SEQUENCE_LIMIT {
            // cut: the rest is text
            self.end_drop(out);
            return self.ground(c, out);
        }
        match c {
            '\x1b' => {
                self.end_drop(out);
                self.mode = Mode::Esc;
                self.after_drop = true;
            }
            '\x18' | '\x1a' | '\u{9c}' => {
                self.end_drop(out);
                self.mode = Mode::Ground;
            }
            '\x07' if self.bel_ends => {
                self.end_drop(out);
                self.mode = Mode::Ground;
            }
            '\u{80}'..='\u{9f}' => {
                self.end_drop(out);
                self.ground(c, out);
            }
            c if c >= '\u{a0}' && self.nonascii_ends => {
                // the core has no row for it in an APC, SOS or PM: it leaves the string and the character is lost
                self.end_drop(out);
                self.mode = Mode::Ground;
            }
            c => self.probe_char(c, out),
        }
    }

    fn probe_char(&mut self, c: char, out: &mut Fed) {
        match self.probe {
            Probe::Off => {}
            Probe::Kitty => {
                if self.probe_buf.is_empty() && c != 'G' {
                    self.probe = Probe::Off;
                } else if c == ';' {
                    self.kitty_read(out, false);
                } else {
                    self.probe_buf.push(c);
                    if self.probe_buf.len() > HEAD_LIMIT {
                        self.kitty_read(out, true);
                    }
                }
            }
            Probe::Iip => {
                if executable(c) {
                    return;
                }
                // five characters (not bytes: a program may print only wide ones), then the probe is over and its buffer is freed
                self.probe_buf.push(c);
                if self.probe_buf.chars().count() >= 5 {
                    if self.probe_buf == "File=" {
                        Self::picture(out);
                    }
                    self.end_probe();
                }
            }
        }
    }

    fn end_probe(&mut self) {
        self.probe = Probe::Off;
        self.probe_buf = String::new();
    }

    /// The keys of a kitty command are in `probe_buf` (after the `G`). Keys that do not fit are read as a picture: nothing real
    /// has them, and a line too many is better than none.
    fn kitty_read(&mut self, out: &mut Fed, too_long: bool) {
        if too_long || kitty_picture(&self.probe_buf[1..]) {
            Self::picture(out);
        }
        self.end_probe();
    }

    /// A dropped sequence ended (or was cut). A kitty command that ended inside its keys is read now.
    fn end_drop(&mut self, out: &mut Fed) {
        if self.probe == Probe::Kitty && !self.probe_buf.is_empty() {
            self.kitty_read(out, false);
        }
        self.end_probe();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cursor_queries_are_counted_once_even_when_a_read_cuts_them() {
        let mut carry = Vec::new();
        assert_eq!(count_cursor_queries(&mut carry, b"abc\x1b[6nxyz"), 1);
        assert_eq!(count_cursor_queries(&mut carry, b"no query"), 0);
        // the same query split at every point is found exactly once
        for cut in 1..4 {
            let mut carry = Vec::new();
            let q = b"\x1b[6n";
            assert_eq!(count_cursor_queries(&mut carry, &q[..cut]) + count_cursor_queries(&mut carry, &q[cut..]), 1, "cut at {cut}");
        }
        let mut carry = Vec::new();
        assert_eq!(count_cursor_queries(&mut carry, b"\x1b[6n\x1b[6n"), 2);
        // a query already counted is not counted again from the carried bytes
        assert_eq!(count_cursor_queries(&mut carry, b"x"), 0);
    }

    #[test]
    fn queries_a_terminal_would_answer_are_taken_out_and_the_rest_stays() {
        let cases = [
            ("a\x1b[6nb", "ab"),
            ("\x1b[5n\x1b[?6n", ""),
            ("\x1b[c\x1b[0c\x1b[>c\x1b[>0c\x1b[=c", ""),
            ("x\x1b[>qy", "xy"),
            ("\x1b[?2004$p\x1b[4$p", ""),
            ("\x1b[18t\x1b[14t", ""),
            ("\x1b]11;?\x07", ""),
            ("\x1b]10;?\x1b\\after", "after"),
            ("\x1bP$qm\x1b\\", ""),
            ("\x1bP+q544e\x1b\\", ""),
            // not queries: colours, cursor moves, a window title, a set (not a query) of a colour, mode set, text
            ("\x1b[31mred\x1b[0m", "\x1b[31mred\x1b[0m"),
            ("\x1b[2J\x1b[1;1H", "\x1b[2J\x1b[1;1H"),
            ("\x1b]0;title\x07", "\x1b]0;title\x07"),
            ("\x1b]11;rgb:00/00/00\x07", "\x1b]11;rgb:00/00/00\x07"),
            ("\x1b[?2004h", "\x1b[?2004h"),
            ("\x1b[8;24;80t", "\x1b[8;24;80t"),
            ("héllo 中 😀", "héllo 中 😀"),
        ];
        for (input, want) in cases {
            assert_eq!(strip_queries(input), want, "input {input:?}");
        }
    }

    #[test]
    fn a_sequence_cut_by_the_end_is_left_alone() {
        for cut in ["abc\x1b", "abc\x1b[", "abc\x1b[6", "abc\x1b]11;?", "abc\x1bP$q"] {
            assert_eq!(strip_queries(cut), cut);
        }
    }

    // ---- PictureFilter (IKE-343, AC29 to AC32b)

    #[derive(serde::Deserialize)]
    struct Case {
        name: String,
        input: String,
        host_kept: String,
        picture: bool,
    }

    fn cases() -> Vec<Case> {
        serde_json::from_str(include_str!("picture_fixtures.json")).expect("the fixture file is valid JSON")
    }

    /// What the filter keeps from `chunks` fed in order, and whether it dropped a picture anywhere in them.
    fn run(chunks: &[String]) -> (String, bool) {
        let mut filter = PictureFilter::new();
        let (mut kept, mut picture) = (String::new(), false);
        for chunk in chunks {
            let fed = filter.feed(chunk);
            kept.push_str(&fed.kept);
            picture |= fed.picture_at.is_some();
        }
        (kept, picture)
    }

    #[test]
    fn the_ring_keeps_no_graphics_query_no_picture_and_no_placeholder() {
        let all = cases();
        assert!(all.len() > 50);
        for case in all {
            let chars: Vec<char> = case.input.chars().collect();
            // fed whole, in chunks of every size from one character, and cut in two at every character
            let mut splits: Vec<Vec<String>> = (1..=chars.len().max(1)).map(|n| chars.chunks(n).map(|c| c.iter().collect()).collect()).collect();
            splits.extend((0..=chars.len()).map(|cut| vec![chars[..cut].iter().collect(), chars[cut..].iter().collect()]));
            for split in splits {
                let (kept, picture) = run(&split);
                assert_eq!(kept, case.host_kept, "{}: kept, chunks {:?}", case.name, split.iter().map(|c| c.chars().count()).collect::<Vec<_>>());
                assert_eq!(picture, case.picture, "{}: picture flag", case.name);
            }
        }
    }

    #[test]
    fn what_the_filter_keeps_holds_no_picture_sequence_and_a_replay_holds_no_graphics_query() {
        for case in cases().into_iter().filter(|c| c.picture) {
            assert!(!case.host_kept.contains("\u{1b}_G") && !case.host_kept.contains("\u{1b}]1337") && !case.host_kept.contains("\u{1b}Pq"), "{}", case.name);
        }
        // the graphics queries the filter leaves alone are taken out of a replay
        for case in cases().into_iter().filter(|c| c.name.contains("strip_queries")) {
            assert_ne!(strip_queries(&case.host_kept), case.host_kept, "{}", case.name);
        }
    }

    #[test]
    fn strip_queries_takes_out_the_sixel_graphics_query() {
        for q in ["\x1b[?1;1;0S", "\x1b[?2;1;0S", "\x1b[?3;1;0S", "\x1b[?2;4;0S", "\x1b[?1S"] {
            assert_eq!(strip_queries(&format!("a{q}b")), "ab", "{q:?}");
        }
        // scroll up (`CSI Ps S`) and a sequence with an intermediate are not the query
        for keep in ["\x1b[3S", "\x1b[S", "\x1b[?1;1;0 S", "\x1b[>1S"] {
            assert_eq!(strip_queries(keep), keep, "{keep:?}");
        }
        // the whole chain a graphics program sends: the replay keeps none of it
        let sent = "\x1b[?1;1;0S\x1b[?2;1;0S\x1b[?3;1;0S\x1b[14t\x1b[16t\x1b[18t\x1b[c\x1b[6n";
        assert_eq!(strip_queries(sent), "");
    }

    #[test]
    fn vietnamese_text_with_bytes_9e_and_9f_is_kept_whole() {
        let text = "Ở ở Ệ ẞ ởỞ Tiếng Việt: Ở\u{1b}[0mở";
        let bytes = text.as_bytes();
        assert!(bytes.contains(&0x9e) && bytes.contains(&0x9f), "the text has both continuation bytes");
        for n in 1..=bytes.len() {
            let (mut filter, mut pending, mut kept) = (PictureFilter::new(), Vec::new(), String::new());
            for part in bytes.chunks(n) {
                pending.extend_from_slice(part);
                let piece = crate::pty::take_utf8(&mut pending);
                let fed = filter.feed(&piece);
                assert_eq!(fed.picture_at, None);
                kept.push_str(&fed.kept);
            }
            assert_eq!(kept, text, "chunks of {n} bytes");
            assert!(!filter.holding());
        }
        // the code points themselves are C1 codes, and start a sequence
        let mut filter = PictureFilter::new();
        assert_eq!(filter.feed("a\u{9e}hidden\u{9c}b").kept, "ab");
    }

    #[test]
    fn a_sequence_with_no_end_is_cut_at_8_mib_and_what_follows_is_text() {
        // (what starts it, the characters of it the filter counts before the body)
        let kinds = [("\x1b_G", 1), ("\x1b]1337;File=", 10), ("\x1bPq", 1), ("\x1bX", 0)];
        for (start, counted) in kinds {
            let tail = format!("{}AFTER", "A".repeat(SEQUENCE_LIMIT + 10));
            for size in [4093, 1 << 20] {
                let mut filter = PictureFilter::new();
                let mut kept = filter.feed(start).kept;
                for part in tail.as_bytes().chunks(size) {
                    kept.push_str(&filter.feed(std::str::from_utf8(part).unwrap()).kept);
                }
                assert_eq!(kept, format!("{}AFTER", "A".repeat(counted + 10)), "{start:?} in chunks of {size}");
                assert!(!filter.holding());
            }
        }
    }

    #[test]
    fn a_picture_is_marked_where_it_was_cut_out_and_a_query_is_not() {
        let mut f = PictureFilter::new();
        let fed = f.feed("ab\x1b_Ga=T;AAAA\x1b\\cd");
        assert_eq!((fed.kept.as_str(), fed.picture_at), ("abcd", Some(2)));
        let fed = f.feed("x\x1b_Ga=q,i=1;AAAA\x1b\\y\x1b[?1;1;0S");
        assert_eq!((fed.kept.as_str(), fed.picture_at), ("xy\x1b[?1;1;0S", None));
        // a SIXEL is known as soon as its final byte is read, before it ends
        let fed = f.feed("12\x1bPq#0~~");
        assert_eq!((fed.kept.as_str(), fed.picture_at, f.holding()), ("12", Some(2), true));
        let fed = f.feed("~~\x1b\\z");
        assert_eq!((fed.kept.as_str(), fed.picture_at, f.holding()), ("z", None, false));
        // a kitty command whose keys end the sequence (no payload) is read at its end
        let fed = f.feed("\x1b_Ga=p,i=1\x1b\\");
        assert_eq!(fed.picture_at, Some(0));
        // a program that prints the replay mark gets nothing into the ring
        assert_eq!(REPLAY_MARK, "\u{1b}_iketerm;pictures-not-kept\u{1b}\\");
        assert_eq!(f.feed(&format!("a{REPLAY_MARK}b")).kept, "ab");
    }

    #[test]
    fn the_filter_holds_what_the_ring_does_not_have() {
        let mut f = PictureFilter::new();
        for (piece, holds) in [
            ("text", false),
            ("\x1b", true),
            ("[0m", false),
            ("\x1b]0;ti", false), // an OSC that is kept is in the ring from its id on
            ("tle\x07", false),
            ("\x1b]13", true),
            ("37;File=AA", true),
            ("A\x07", false),
            ("\x1bP0;", true),
            ("0q#0~~", true),
            ("~\x1b\\", false),
            ("\u{10EEEE}\u{305}", true), // a placeholder waits for its marks
            ("x", false),
        ] {
            f.feed(piece);
            assert_eq!(f.holding(), holds, "after {piece:?}");
        }
    }

    #[test]
    fn a_continuation_chunk_is_no_picture_by_itself_and_the_probe_buffer_stays_small() {
        // the first chunk of a query, then its last chunk: nothing was a picture
        let mut f = PictureFilter::new();
        let (a, b) = (f.feed("x\x1b_Ga=q,i=1,m=1;AAAA\x1b\\").picture_at, f.feed("\x1b_Gm=0;BBBB\x1b\\y").picture_at);
        assert_eq!((a, b), (None, None));
        // a transmission is a picture at its first chunk, and its continuations add nothing
        let mut f = PictureFilter::new();
        assert!(f.feed("\x1b_Ga=T,f=100,m=1;AAAA\x1b\\").picture_at.is_some());
        assert_eq!(f.feed("\x1b_Gm=1;BBBB\x1b\\\x1b_Gm=0,q=2;CC\x1b\\").picture_at, None);
        // a transmission that never ends leaves nothing held after its chunk: the next client is sent whole pieces
        assert!(!f.holding());
        let mut f = PictureFilter::new();
        f.feed("\x1b_Ga=T,f=100,m=1;AAAA\x1b\\");
        assert!(!f.holding());
        // after `ESC ] 1337 ;` a program that prints only 2, 3 and 4 byte characters never ends the probe by byte count
        for ch in ['é', '\u{1ede}', '\u{1F600}'] {
            let mut f = PictureFilter::new();
            f.feed("\x1b]1337;");
            let wide: String = std::iter::repeat_n(ch, 1 << 18).collect();
            f.feed(&wide);
            assert!(f.probe_buf.capacity() < 64, "{ch:?}: the probe buffer holds {} bytes", f.probe_buf.capacity());
            assert!(f.holding(), "it is still inside the dropped sequence");
            assert_eq!(f.feed("\x07a").kept, "a");
        }
    }
}
