//! Two jobs that keep a headless host from putting words in a terminal's mouth.
//!
//! A program that asks the terminal a question (where is the cursor, what are you) gets the answer as keystrokes. A host with no
//! window attached has to answer the one question ConPTY always asks (`count_cursor_queries`). And when a window attaches later
//! and replays old output, its terminal would answer those old questions again, typing stray characters into the program;
//! `strip_queries` takes the questions out of what is replayed.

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
/// device attributes (`CSI c`, `> c`, `= c`), `CSI > q`, mode and window reports (`CSI … $ p`, `CSI 14 t` and kin), OSC colour and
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
}
