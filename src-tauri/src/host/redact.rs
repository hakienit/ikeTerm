//! The filter of a run's transcript (V3-6, IKE-386; docs/v3-home-operations-spec.md 4F.9 D3): every text of a record is cleaned of the
//! values the host knows and of what has the shape or the name of a secret, then cut. Pure: it reads no file, no key store and no clock.
//!
//! A text is searched in up to nine views (as it is, its JSON escapes undone once and twice; each of the three also without what a terminal
//! does not show, once with whole escape sequences gone and once with only the unseen characters gone) and in what every base64 or hex run of a view decodes to. A hit becomes `***` in the text. Where the filter cannot tell, it takes more
//! away, never less. Each scan goes forward from its anchor and skips the anchors inside what it has read, so no input makes it quadratic.
#![cfg_attr(not(test), deny(clippy::string_slice, clippy::indexing_slicing, clippy::unwrap_used, clippy::expect_used, clippy::arithmetic_side_effects))]

use aho_corasick::automaton::Automaton as _;
use aho_corasick::nfa::contiguous::NFA;
use aho_corasick::{AhoCorasick, AhoCorasickKind, Anchored, MatchKind};
use base64::Engine as _;
use base64::engine::{DecodePaddingMode, GeneralPurpose, GeneralPurposeConfig};
use serde_json::Value;
use std::borrow::Cow;
use std::collections::HashMap;
use std::ops::Range;
use std::sync::OnceLock;

/// The most secrets one filter holds: over it none is built, and no record is kept.
pub const SECRETS_MAX: usize = 1000;
/// A value under this is not matched: it would take words away everywhere.
const VALUE_MIN: usize = 4;
/// The fewest base64 or hex characters that are read as an encoded run.
const RUN_MIN: usize = 16;
/// How far back from its word a name is read.
const LOOK_BACK: usize = 128;
/// How deep a tool's input is walked: the parser gives no deeper one.
const DEPTH: usize = 128;
const GONE: &str = "***";
const ANY_B64: GeneralPurpose = GeneralPurpose::new(&base64::alphabet::STANDARD, GeneralPurposeConfig::new().with_decode_allow_trailing_bits(true).with_decode_padding_mode(DecodePaddingMode::Indifferent));

/// The exact values, ready to be searched. It holds the values: it has no `Debug`, `Clone` or `Serialize`, and is shared by `Arc`.
pub struct Filter {
    values: NFA,
    anchors: &'static AhoCorasick,
}

/// A cleaned text, cut to its cap: `text`, and over the cap `tail` too, with the `left` bytes between them left out.
#[derive(Debug, PartialEq)]
pub struct Cut {
    pub text: String,
    pub left: usize,
    pub tail: Option<String>,
}

impl Filter {
    /// `None` when it cannot be built, or for over `SECRETS_MAX` secrets. A secret is a value as it is saved: of a header (`Bearer t`,
    /// `Basic b`) the token is matched, and of `Basic` also what stands after the `:` of its decoded form.
    pub fn new(secrets: &[String]) -> Option<Filter> {
        if secrets.len() > SECRETS_MAX {
            return None;
        }
        Some(Filter { values: NFA::builder().match_kind(MatchKind::Standard).build(patterns(secrets)).ok()?, anchors: anchors()? })
    }

    /// `text` cleaned, then cut to `max` bytes (its first and last half).
    pub fn text(&self, text: &str, max: usize) -> Cut {
        cut(self.clean(text), max)
    }

    /// A tool's input cleaned string by string, written as compact JSON, then cut to `max` bytes.
    pub fn input(&self, input: &Value, max: usize) -> Cut {
        cut(serde_json::to_string(&self.value(input, Named::No, 0)).unwrap_or_else(|_| GONE.into()), max)
    }

    /// The text with every hit as `***`, and with no control or direction character but tab and line breaks.
    fn clean(&self, text: &str) -> String {
        self.tail(text, 0)
    }

    /// The cleaned `text` from the byte `from` on. What is secret is looked for in the whole of `text`, so a cut at `from` never leaves a part
    /// of a value: one that lies across it is `***`.
    pub fn tail(&self, text: &str, from: usize) -> String {
        let from = text.ceil_char_boundary(from.min(text.len()));
        let mut out = String::with_capacity(text.len().saturating_sub(from));
        let mut at = from;
        for r in self.found(text).into_iter().filter(|r| r.end > from) {
            // a range is widened to whole characters, never dropped
            let start = text.floor_char_boundary(r.start).max(at);
            let end = text.ceil_char_boundary(r.end).max(start);
            out.push_str(text.get(at..start).unwrap_or_default());
            out.push_str(GONE);
            at = end;
        }
        out.push_str(text.get(at..).unwrap_or_default());
        if out.chars().any(|c| shown(c) != c) { out.chars().map(shown).collect() } else { out }
    }

    /// `named`: what the key or the flag this value stands behind says of it.
    fn value(&self, v: &Value, named: Named, depth: usize) -> Value {
        if depth > DEPTH {
            return Value::from(GONE);
        }
        if named != Named::No && !v.is_null() {
            let count = named == Named::Plural && (v.is_u64() || v.as_str().is_some_and(|s| digits(s.as_bytes())));
            return if count { v.clone() } else { Value::from(GONE) };
        }
        let deeper = depth.saturating_add(1);
        match v {
            Value::String(s) => Value::from(self.clean(s)),
            Value::Object(map) => {
                let mut out = serde_json::Map::new();
                // `{"name": "DB_PASSWORD", "value": "x"}`: the name a key or a name gives is the name of `value`, in any order
                let pair = map
                    .iter()
                    .filter(|(k, _)| k.eq_ignore_ascii_case("name") || k.eq_ignore_ascii_case("key"))
                    .filter_map(|(_, v)| v.as_str().filter(|s| s.bytes().all(path_char)))
                    .map(|s| says_secret(s.as_bytes()))
                    .find(|&said| said != Named::No)
                    .unwrap_or(Named::No);
                // two keys that clean to one text are numbered; each number is tried once
                let mut numbers = HashMap::new();
                for (k, v) in map {
                    let cleaned = self.clean(k);
                    let mut key = cleaned.clone();
                    while out.contains_key(&key) {
                        let n = numbers.entry(cleaned.clone()).or_insert(1usize);
                        *n = n.saturating_add(1);
                        key = format!("{cleaned} {n}");
                    }
                    let mut named = says_secret(k.as_bytes());
                    if named == Named::No && k.eq_ignore_ascii_case("value") {
                        named = pair;
                    }
                    out.insert(key, self.value(v, named, deeper));
                }
                Value::Object(out)
            }
            Value::Array(list) => {
                let mut next = Named::No;
                let items = list.iter().map(|item| {
                    let out = self.value(item, next, deeper);
                    // a flag such as `--token` names the item after it
                    next = item.as_str().filter(|s| s.starts_with('-') && !s.contains(|c: char| c == '=' || c.is_whitespace())).map_or(Named::No, |s| says_secret(s.as_bytes()));
                    out
                });
                Value::Array(items.collect())
            }
            Value::Number(n) => {
                let text = n.to_string();
                if self.clean(&text) == text { v.clone() } else { Value::from(GONE) }
            }
            Value::Null | Value::Bool(_) => v.clone(),
        }
    }

    /// Whether `text` holds a saved value as it is written: no shape, no decoding and no other view (V4-1, the arguments of a check).
    pub(in crate::host) fn holds_value(&self, text: &str) -> bool {
        let mut hits = Vec::new();
        self.values_in(text.as_bytes(), &mut hits);
        !hits.is_empty()
    }

    /// Every range of `text` to take out, sorted and merged.
    fn found(&self, text: &str) -> Vec<Range<usize>> {
        let views = views(text);
        let (mut out, mut decoded) = (Vec::new(), Vec::new());
        for (at, view) in views.iter().enumerate() {
            let mut hits = Vec::new();
            self.values_in(&view.bytes, &mut hits);
            self.shapes_in(&view.bytes, &mut hits);
            // a hit in what a run decodes to takes the whole run
            encoded_runs(&view.bytes, |run, code, chars| {
                if each_decoding(chars, code, &mut decoded, |bytes| self.holds(bytes)) {
                    hits.push(run);
                }
            });
            out.append(&mut to_text(&views, at, merged(hits)));
        }
        merged(out)
    }

    /// Every match of every value, walked by hand: the iterator of the crate takes one call for each match, which is
    /// seconds where hundreds of values end at the same byte. All that end at a byte lie inside the longest of them.
    // ponytail: known and kept: 1000 values that each end the next, on a text of them, are 0.7 s for each view and MiB. Real secrets do
    // not look so, so there is no cache and no cap.
    fn values_in(&self, bytes: &[u8], out: &mut Vec<Range<usize>>) {
        visit(bytes.len());
        let values = &self.values;
        let Ok(mut state) = values.start_state(Anchored::No) else { return out.push(0..bytes.len()) };
        let mut own = Vec::new();
        for (at, &byte) in bytes.iter().enumerate() {
            state = values.next_state(Anchored::No, state, byte);
            if values.is_match(state) {
                let longest = (0..values.match_len(state)).map(|i| values.pattern_len(values.match_pattern(state, i))).max();
                let end = at.saturating_add(1);
                push_merged(&mut own, end.saturating_sub(longest.unwrap_or(end))..end);
            }
        }
        out.append(&mut own);
    }

    fn holds(&self, bytes: &[u8]) -> bool {
        visit(bytes.len());
        let values = &self.values;
        let Ok(mut state) = values.start_state(Anchored::No) else { return true };
        let valued = bytes.iter().any(|&byte| {
            state = values.next_state(Anchored::No, state, byte);
            values.is_match(state)
        });
        if valued {
            return true;
        }
        let mut hits = Vec::new();
        self.shapes_in(bytes, &mut hits);
        !hits.is_empty()
    }

    /// What has the shape or the name of a secret, from the words of `ANCHORS`.
    fn shapes_in(&self, b: &[u8], out: &mut Vec<Range<usize>>) {
        visit(b.len());
        let Ok(matches) = self.anchors.try_find_overlapping_iter(b) else { return out.push(0..b.len()) };
        // how far each scan has read: an anchor inside that gives the same answer
        let (mut tokens, mut jwt, mut url, mut named, mut paired) = ([0usize; 4], 0, 0, 0, 0);
        // the name the last pair was taken by
        let mut pair = Named::No;
        // where a private key block is open
        let mut open = None;
        for m in matches {
            let Range { start: s, end: e } = m.range();
            let Some(&(word, anchor)) = ANCHORS.get(m.pattern().as_usize()) else { continue };
            // the words of shapes are of one case; those of names and `bearer` of any
            if !matches!(anchor, Anchor::Name | Anchor::Bearer | Anchor::Value) && b.get(s..e) != Some(word.as_bytes()) {
                continue;
            }
            match anchor {
                Anchor::Token(class, min) => {
                    if matches!(class, Class::Slack) && b.get(e.saturating_add(1)) != Some(&b'-') {
                        continue;
                    }
                    let Some(to) = tokens.get_mut(class as usize).filter(|to| s >= **to) else { continue };
                    let end = run(b, e, |c| class.holds(c));
                    if end.saturating_sub(e) >= min {
                        out.push(s..end);
                        *to = end;
                    }
                }
                Anchor::Jwt => {
                    if s < jwt {
                        continue;
                    }
                    let head = run(b, e, base64url);
                    jwt = head;
                    if head.saturating_sub(e) >= 4 && b.get(head) == Some(&b'.') {
                        let body = run(b, head.saturating_add(1), base64url);
                        if body.saturating_sub(head) > 4 && b.get(body) == Some(&b'.') {
                            jwt = run(b, body.saturating_add(1), base64url);
                            out.push(s..jwt);
                        }
                    }
                }
                Anchor::Url => {
                    let authority = run(b, e, |c| !space(c) && !matches!(c, b'/' | b'?' | b'#' | b'"' | b'<' | b'>' | b'`'));
                    user_info(b, e, authority, out);
                    // a `:` with no port behind it: the password may hold `/` or `#`, so the read goes on. An anchor inside that read
                    // would end where it ends and find the same `@`, so it is not read again.
                    let after = b.get(e..authority).and_then(|a| a.iter().position(|&c| c == b':').and_then(|colon| a.get(colon.saturating_add(1)..)));
                    if s >= url && after.is_some_and(|port| port.is_empty() || !port.iter().all(u8::is_ascii_digit)) {
                        url = run(b, e, |c| !space(c) && !matches!(c, b'"' | b'\'' | b'`' | b'<' | b'>'));
                        user_info(b, e, url, out);
                    }
                }
                Anchor::Bearer => {
                    let from = run(b, e, blank);
                    if from == e {
                        continue;
                    }
                    let end = run(b, from, |c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'_' | b'~' | b'+' | b'/' | b'=' | b'-'));
                    if end.saturating_sub(from) >= 8 {
                        out.push(from..end);
                    }
                }
                Anchor::Begin | Anchor::End => {
                    let label_end = run(b.get(..e.saturating_add(100)).unwrap_or(b), e, |c| !matches!(c, b'-' | b'\r' | b'\n'));
                    if !b.get(e..label_end).is_some_and(|l| l.windows(11).any(|w| w == b"PRIVATE KEY")) {
                        continue;
                    }
                    let marker_end = run(b.get(..label_end.saturating_add(5)).unwrap_or(b), label_end, |c| c == b'-');
                    if matches!(anchor, Anchor::Begin) {
                        open.get_or_insert(s);
                    } else {
                        // an end with no first line takes what is before it
                        push_merged(out, open.take().unwrap_or(0)..marker_end);
                    }
                }
                Anchor::Value => {
                    // the sign is looked for first: it is cheap, and `valueFrom` and `values` have none right behind the word
                    let sign = run(b, e, |c| blank(c) || matches!(c, b'"' | b'\''));
                    if s < paired || !matches!(b.get(sign), Some(b':' | b'=')) {
                        continue;
                    }
                    let said = pair_name(b, s, (paired, pair));
                    if said == Named::No {
                        continue;
                    }
                    if let Some((value, _)) = value_after(b, s, e) {
                        (paired, pair) = (value.end, said);
                        if !(said == Named::Plural && b.get(value.clone()).is_some_and(digits)) {
                            push_merged(out, value);
                        }
                    }
                }
                Anchor::Name => {
                    if e <= named {
                        continue;
                    }
                    let start = name_start(b, s, name_char);
                    named = run(b, e, name_char);
                    let said = says_secret(b.get(start..named).unwrap_or_default());
                    if said == Named::No || a_place(b, start, named) {
                        continue;
                    }
                    if let Some((value, of_flag)) = value_after(b, start, named) {
                        // a flag's value that is itself a flag (`"--auth-x", "--password", "x"`) names the next one, as in a tool's input
                        // Only a bare name is one: a value that runs on past a quote is read once, and no name in it is read again.
                        if !(of_flag && is_flag(b.get(value.clone()).unwrap_or_default())) {
                            named = named.max(value.end);
                        }
                        if !(said == Named::Plural && b.get(value.clone()).is_some_and(digits)) {
                            push_merged(out, value);
                        }
                    }
                }
            }
        }
        // a block with no end line takes all that follows its first
        if let Some(from) = open {
            push_merged(out, from..b.len());
        }
    }
}

/// Takes out what stands before the last `@` of `from..to` when it has a `:`.
fn user_info(b: &[u8], from: usize, to: usize, out: &mut Vec<Range<usize>>) {
    let part = b.get(from..to).unwrap_or_default();
    visit(part.len());
    if let Some(at) = part.iter().rposition(|&c| c == b'@')
        && part.get(..at).is_some_and(|user| user.contains(&b':'))
    {
        out.push(from..from.saturating_add(at));
    }
}

/// Whether a value is a flag and nothing else, its own quotes and backticks aside.
fn is_flag(value: &[u8]) -> bool {
    let inside = |c: &u8| !matches!(c, b'"' | b'\'' | b'`');
    let from = value.iter().position(inside).unwrap_or(value.len());
    let to = value.iter().rposition(inside).map_or(from, |last| last.saturating_add(1));
    let name = value.get(from..to).unwrap_or_default();
    name.first() == Some(&b'-') && name.iter().all(|&c| name_char(c))
}

/// The patterns of the saved secrets, each once.
fn patterns(secrets: &[String]) -> Vec<Vec<u8>> {
    let mut out: Vec<Vec<u8>> = Vec::new();
    for secret in secrets.iter().map(|s| s.trim()) {
        if let Some(token) = secret.strip_prefix("Bearer ") {
            out.push(token.trim().into());
        } else if let Some(basic) = secret.strip_prefix("Basic ") {
            out.push(basic.trim().into());
            if let Ok(both) = ANY_B64.decode(basic.trim())
                && let Some(at) = both.iter().position(|&c| c == b':')
            {
                out.push(both.get(at.saturating_add(1)..).unwrap_or_default().into());
            }
        } else {
            out.push(secret.into());
        }
    }
    out.retain(|p| p.len() >= VALUE_MIN);
    out.sort_unstable();
    out.dedup();
    out
}

/// The words a shape or a name is looked for from. Built once, with no secret in it.
fn anchors() -> Option<&'static AhoCorasick> {
    static ONCE: OnceLock<Option<AhoCorasick>> = OnceLock::new();
    let build = || AhoCorasick::builder().match_kind(MatchKind::Standard).kind(Some(AhoCorasickKind::ContiguousNFA)).ascii_case_insensitive(true).build(ANCHORS.iter().map(|a| a.0)).ok();
    ONCE.get_or_init(build).as_ref()
}

#[derive(Clone, Copy)]
enum Anchor {
    Token(Class, usize),
    Jwt,
    Begin,
    End,
    Url,
    Bearer,
    Name,
    /// The word `value`: a secret name may stand before it as the value of `name` or `key`.
    Value,
}

/// What the rest of a token is made of.
#[derive(Clone, Copy)]
enum Class {
    Word,
    Base64,
    Upper,
    Slack,
}

impl Class {
    fn holds(self, c: u8) -> bool {
        match self {
            Class::Word => base64url(c),
            Class::Base64 => base64url(c) || matches!(c, b'=' | b'+' | b'/'),
            Class::Upper => c.is_ascii_uppercase() || c.is_ascii_digit(),
            // `%`: the cookie's form (`xoxd-`) is written as in a URL
            Class::Slack => c.is_ascii_alphanumeric() || c == b'-' || c == b'%',
        }
    }
}

const ANCHORS: &[(&str, Anchor)] = {
    use Anchor::Token;
    use Class::{Base64, Slack, Upper, Word};
    &[
        ("ghp_", Token(Word, 8)),
        ("gho_", Token(Word, 8)),
        ("ghu_", Token(Word, 8)),
        ("ghs_", Token(Word, 8)),
        ("ghr_", Token(Word, 8)),
        ("github_pat_", Token(Word, 8)),
        ("sk-ant-", Token(Word, 8)),
        ("AKIA", Token(Upper, 12)),
        ("ASIA", Token(Upper, 12)),
        // one letter for the kind and `-` follow: two of the ten
        ("xox", Token(Slack, 10)),
        ("ikt_", Token(Word, 8)),
        ("iktp_", Token(Word, 8)),
        ("glpat-", Token(Word, 8)),
        ("lin_api_", Token(Word, 8)),
        ("ATATT", Token(Base64, 8)),
        ("sntrys_", Token(Base64, 8)),
        ("sntryu_", Token(Base64, 8)),
        ("eyJ", Anchor::Jwt),
        ("-----BEGIN ", Anchor::Begin),
        ("-----END ", Anchor::End),
        ("://", Anchor::Url),
        ("bearer", Anchor::Bearer),
        ("secret", Anchor::Name),
        ("token", Anchor::Name),
        ("password", Anchor::Name),
        ("passwd", Anchor::Name),
        ("pwd", Anchor::Name),
        ("credential", Anchor::Name),
        ("auth", Anchor::Name),
        ("key", Anchor::Name),
        ("value", Anchor::Value),
    ]
};

/// What a name says of the value behind it.
#[derive(Clone, Copy, PartialEq)]
enum Named {
    No,
    Secret,
    /// The plural of one of the words: a value of only digits is a count.
    Plural,
}

/// A name says a secret when it has one of the words (`author` is not `auth`), or ends in key.
fn says_secret(name: &[u8]) -> Named {
    const WORDS: [&[u8]; 8] = [b"secret", b"token", b"password", b"passwd", b"pwd", b"credential", b"auth", b"key"];
    let lower = name.to_ascii_lowercase();
    let end = lower.len().saturating_sub(lower.iter().rev().take_while(|c| matches!(c, b'-' | b'.' | b'_')).count());
    let lower = lower.get(..end).unwrap_or_default();
    let has = |word: &[u8]| lower.windows(word.len()).any(|w| w == word);
    let auth = lower.windows(4).enumerate().any(|(at, w)| {
        let rest = lower.get(at.saturating_add(4)..).unwrap_or_default();
        // `author`, `authority`; but `authorization`, `authorise`
        w == b"auth" && !(rest.starts_with(b"or") && !rest.starts_with(b"oriz") && !rest.starts_with(b"oris"))
    });
    let single = lower.strip_suffix(b"s");
    let said = auth || WORDS.iter().take(6).any(|w| has(w)) || single.unwrap_or(lower).ends_with(b"key");
    match said {
        false => Named::No,
        true if single.is_some_and(|one| WORDS.iter().any(|w| one.ends_with(w))) => Named::Plural,
        true => Named::Secret,
    }
}

/// `src/auth.rs:42:5` is a place in a source file, not a name and its value.
fn a_place(b: &[u8], start: usize, end: usize) -> bool {
    const SOURCES: [&str; 20] = ["rs", "ts", "tsx", "js", "jsx", "mjs", "py", "go", "java", "kt", "swift", "c", "h", "cpp", "cs", "rb", "php", "vue", "css", "html"];
    let name = b.get(start..end).unwrap_or_default();
    let ending = name.iter().rposition(|&c| c == b'.').and_then(|dot| name.get(dot.saturating_add(1)..));
    let source = ending.is_some_and(|x| x == b"md" || SOURCES.iter().any(|s| s.as_bytes() == x));
    if !source || b.get(end) != Some(&b':') {
        return false;
    }
    let line = run(b, end.saturating_add(1), |c| c.is_ascii_digit());
    line > end.saturating_add(1) && b.get(line).is_none_or(|&c| c == b':' || space(c))
}

fn name_char(c: u8) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-' | b'.')
}

/// What the name of a pair is made of: it may be a path (`/prod/db/password`).
fn path_char(c: u8) -> bool {
    name_char(c) || c == b'/'
}

fn base64url(c: u8) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-')
}

fn blank(c: u8) -> bool {
    matches!(c, b' ' | b'\t')
}

fn space(c: u8) -> bool {
    matches!(c, b' ' | b'\t' | b'\r' | b'\n')
}

fn name_start(b: &[u8], word: usize, keep: fn(u8) -> bool) -> usize {
    let before = b.get(word.saturating_sub(LOOK_BACK)..word).unwrap_or_default();
    let n = before.iter().rev().take_while(|&&c| keep(c)).count();
    visit(n);
    word.saturating_sub(n)
}

/// Where the run of bytes `keep` takes ends, from `from`.
fn run(b: &[u8], from: usize, keep: impl Fn(u8) -> bool) -> usize {
    let n = b.get(from..).map_or(0, |rest| rest.iter().take_while(|&&c| keep(c)).count());
    visit(n);
    from.saturating_add(n)
}

/// Where the run of bytes `keep` takes begins, back from `to`.
fn back(b: &[u8], to: usize, keep: impl Fn(u8) -> bool) -> usize {
    let n = b.get(..to).map_or(0, |before| before.iter().rev().take_while(|&&c| keep(c)).count());
    visit(n);
    to.saturating_sub(n)
}

/// What the name says that `name` or `key` gives right before the word `value` at `at`: `{"name": "DB_PASSWORD", "value": "x"}` as JSON,
/// YAML (also under line numbers and in a diff) and HCL write it.
fn pair_name(b: &[u8], at: usize, (end_of_last, last): (usize, Named)) -> Named {
    let before = |at: usize| at.checked_sub(1).and_then(|at| b.get(at)).copied();
    let unquote = |at: usize| at.saturating_sub(usize::from(matches!(before(at), Some(b'"' | b'\''))));
    // between the two: blanks, a comma, line breaks, and what starts a line
    let gap = back(b, unquote(at), |c| space(c) || c.is_ascii_digit() || matches!(c, b',' | b'+' | b'-' | b':') || "→".as_bytes().contains(&c));
    // nothing but the start of a line since the value of the last pair: the old and the new `value` of a diff
    if gap <= end_of_last && last != Named::No {
        return last;
    }
    let end = unquote(gap);
    let name = name_start(b, end, path_char);
    let said = says_secret(b.get(name..end).unwrap_or_default());
    let sign = back(b, unquote(name), blank);
    if said == Named::No || !matches!(before(sign), Some(b':' | b'=')) {
        return Named::No;
    }
    let end = unquote(back(b, sign.saturating_sub(1), blank));
    let is = |word: &[u8]| {
        end.checked_sub(word.len()).is_some_and(|from| b.get(from..end).is_some_and(|w| w.eq_ignore_ascii_case(word)) && !before(from).is_some_and(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-')))
    };
    if is(b"name") || is(b"key") { said } else { Named::No }
}

/// Past blanks, and past a `\` that carries the line on to the next one and its indent.
fn gap(b: &[u8], mut at: usize) -> usize {
    loop {
        at = run(b, at, blank);
        let rest = b.get(at..).unwrap_or_default();
        if rest.starts_with(b"\\\n") {
            at = past_newline(b, at.saturating_add(1));
        } else if rest.starts_with(b"\\\r\n") {
            at = past_newline(b, at.saturating_add(2));
        } else {
            return at;
        }
    }
}

/// Past the number a view of a file puts before the line at `line`: `12` and a tab or `→`, and when `grep` says so the `12:` and `13-` of
/// `grep -n`.
fn numbered(b: &[u8], line: usize, grep: bool) -> usize {
    let digits = run(b, line, blank);
    let after = run(b, digits, |c| c.is_ascii_digit());
    if after == digits {
        line
    } else if b.get(after) == Some(&b'\t') {
        after.saturating_add(1)
    } else if b.get(after..).is_some_and(|rest| rest.starts_with("→".as_bytes())) {
        after.saturating_add("→".len())
    } else if grep && digits == line && matches!(b.get(after), Some(b':' | b'-')) {
        after.saturating_add(1)
    } else {
        line
    }
}

/// Past the mark of a diff at `at`. The two dashes of a flag are no mark.
fn sign(b: &[u8], at: usize) -> usize {
    let flag = matches!(b.get(at..).unwrap_or_default(), [b'-', b'-', c, ..] if *c != b'-');
    at.saturating_add(usize::from(!flag && matches!(b.get(at), Some(b'+' | b'-'))))
}

/// Whether the line that ends at `end` begins with the number of `grep -n`. Only after such a line is `1234-` or `8080:` at the start of the
/// next one a number, not the start of a value.
fn grepped(b: &[u8], end: usize) -> bool {
    let before = b.get(..end).unwrap_or_default();
    let line = before.iter().rposition(|&c| c == b'\n').map_or(0, |n| n.saturating_add(1));
    visit(before.len().saturating_sub(line));
    let digits = run(b, line, |c| c.is_ascii_digit());
    digits > line && matches!(b.get(digits), Some(b':' | b'-'))
}

/// Where the indent of the line after the line break at `newline` begins.
fn past_newline(b: &[u8], newline: usize) -> usize {
    sign(b, numbered(b, newline.saturating_add(1), grepped(b, newline)))
}

/// Past the `- ` of an item of a YAML list.
fn item(b: &[u8], from: usize) -> usize {
    let next = from.saturating_add(1);
    if b.get(from) == Some(&b'-') && b.get(next).is_some_and(|&c| blank(c)) { run(b, next, blank) } else { from }
}

/// Whether nothing stands before `start` on its line but blanks and what a list, a diff or a numbered view puts there. A NUL ends a line as
/// in `/proc/<pid>/cmdline`.
fn alone(b: &[u8], start: usize) -> bool {
    let before = b.get(..start).unwrap_or_default();
    let n = before.iter().rev().take_while(|&&c| blank(c) || c.is_ascii_digit() || matches!(c, b'-' | b'+' | b':') || "→".as_bytes().contains(&c)).count();
    visit(n);
    matches!(before.iter().rev().nth(n), None | Some(b'\n' | 0))
}

/// Past blanks and line breaks, and past what a numbered view or a diff puts at the start of each of those lines.
fn lines(b: &[u8], mut at: usize) -> usize {
    loop {
        at = run(b, at, |c| matches!(c, b' ' | b'\t' | b'\r'));
        if b.get(at) != Some(&b'\n') {
            return at;
        }
        at = past_newline(b, at);
    }
}

/// Past the closing mark of a string in three quotes at `from` (Python, TOML); one that never closes takes all that follows.
fn triple_end(b: &[u8], from: usize) -> Option<usize> {
    let rest = b.get(from..)?;
    let mark = rest.get(..3).filter(|m| *m == b"\"\"\"" || *m == b"'''")?;
    let inner = rest.get(3..)?;
    let end = inner.windows(3).position(|w| w == mark).map_or(rest.len(), |p| p.saturating_add(6));
    visit(end);
    Some(from.saturating_add(end))
}

/// Whether the flag at `start` is an item of a list written with `[` and `,`.
fn listed(b: &[u8], start: usize) -> bool {
    let before = b.get(..start).unwrap_or_default();
    let blanks = before.iter().rev().take_while(|&&c| space(c)).count();
    visit(blanks);
    matches!(before.iter().rev().nth(blanks), Some(b'[' | b','))
}

/// The value of the name at `start..end`, its extent by how it is written: a shell word after `=`, a JSON value after a quoted name, to the
/// end of the line after `name:` (a block that YAML opens there whole), the next word after a flag.
/// `true` with it when a flag gave it, not `=` or `:`.
fn value_after(b: &[u8], start: usize, end: usize) -> Option<(Range<usize>, bool)> {
    // `**name**:` and `` `name`: `` of Markdown
    let closed = run(b, end, |c| matches!(c, b'*' | b'`'));
    let quoted = matches!(b.get(closed), Some(b'"' | b'\''));
    let at = closed.saturating_add(usize::from(quoted));
    let sep = gap(b, at);
    let next = sep.saturating_add(1);
    let json = |from: usize| {
        let from = lines(b, from);
        from..triple_end(b, from).unwrap_or_else(|| json_end(b, from))
    };
    let flag = b.get(start) == Some(&b'-');
    let mut of_flag = false;
    let value = match b.get(sep) {
        // ` ==` compares
        Some(b'=') if !(sep > at && b.get(next) == Some(&b'=')) => {
            let from = next.saturating_add(usize::from(b.get(next) == Some(&b'>')));
            if quoted {
                json(from)
            } else {
                let from = gap(b, from);
                from..triple_end(b, from).unwrap_or_else(|| word_end(b, from))
            }
        }
        // `::` is a path
        Some(b':') if b.get(next) != Some(&b':') => {
            let from = gap(b, next);
            if let Some(end) = block_end(b, start, from).or_else(|| triple_end(b, from)) {
                from..end
            } else if quoted {
                json(next)
            } else {
                // a value that opens with a quote may close on a later line
                let past = match b.get(from) {
                    Some(&q @ (b'"' | b'\'')) => past_quote(b, from, q).unwrap_or(from),
                    _ => from,
                };
                from..run(b, past, |c| !matches!(c, b'\r' | b'\n'))
            }
        }
        // a flag that is a string of its own, as in a list: `"--token", "x"`
        _ if quoted && flag && start.checked_sub(1).and_then(|at| b.get(at)) == b.get(closed) => {
            of_flag = true;
            let mut from = lines(b, at);
            if b.get(from) == Some(&b',') {
                from = lines(b, from.saturating_add(1));
            }
            let from = item(b, from);
            from..json_end(b, from)
        }
        // a flag alone on its line with its value on the next: a YAML list, the arguments of a process
        Some(b'\n' | b'\r' | 0) if !quoted && flag && closed == end && alone(b, start) => {
            of_flag = true;
            let from = item(b, lines(b, sep.saturating_add(usize::from(b.get(sep) == Some(&0)))));
            match b.get(from) {
                Some(b'"' | b'\'') => from..json_end(b, from),
                // two dashes: the next flag
                _ if b.get(from..).is_some_and(|rest| rest.starts_with(b"--")) => return None,
                _ => from..run(b, from, |c| !space(c) && c != 0),
            }
        }
        // `[--token, x]`: the same list with its strings bare
        Some(b',') if !quoted && flag && closed == end && listed(b, start) => {
            of_flag = true;
            let from = lines(b, next);
            from..json_end(b, from)
        }
        // `` `--token` flag `` speaks of the flag: after a closing mark of Markdown only a marked word is its value. A word that starts with
        // one `-` may be a token; with two it is the next flag.
        Some(&c) if flag && !matches!(c, b'=' | b':') && !(c == b'-' && b.get(next) == Some(&b'-')) && sep > end && (closed == end || c == b'`') => {
            of_flag = true;
            sep..word_end(b, sep)
        }
        _ => return None,
    };
    (!value.is_empty()).then_some((value, of_flag))
}

/// Where the block ends that `|` or `>` at `from` opens: the lines after it that are indented deeper than the line of the name at `start`.
fn block_end(b: &[u8], start: usize, from: usize) -> Option<usize> {
    if !matches!(b.get(from), Some(b'|' | b'>')) {
        return None;
    }
    let head = run(b, run(b, from.saturating_add(1), |c| matches!(c, b'+' | b'-' | b'0'..=b'9')), blank);
    if !matches!(b.get(head), None | Some(b'\r' | b'\n' | b'#')) {
        return None;
    }
    let before = b.get(..start).unwrap_or_default();
    let line = before.iter().rposition(|&c| c == b'\n').map_or(0, |n| n.saturating_add(1));
    visit(before.len().saturating_sub(line));
    let past = numbered(b, line, true);
    let line = sign(b, past);
    // in a diff the space before a line that did not change is its mark, not its indent
    let diff = line > past;
    let base = run(b, line, blank).saturating_sub(line);
    let mut at = run(b, head, |c| c != b'\n');
    let mut end = at;
    while at < b.len() {
        let past = numbered(b, at.saturating_add(1), grepped(b, at));
        let line = if diff && b.get(past) == Some(&b' ') { past.saturating_add(1) } else { sign(b, past) };
        let text = run(b, line, blank);
        at = run(b, text, |c| c != b'\n');
        // an empty line ends no block. A `\r` that ends no line is a character of the line.
        if matches!(b.get(text..).unwrap_or_default(), [] | [b'\n', ..] | [b'\r'] | [b'\r', b'\n', ..]) {
            continue;
        }
        if text.saturating_sub(line) <= base {
            break;
        }
        end = at;
    }
    Some(end)
}

/// After the closing quote of the string that opens before `from`; over line breaks only when `over_lines`.
fn closing(b: &[u8], from: usize, quote: u8, over_lines: bool) -> Option<usize> {
    let mut at = from;
    loop {
        at = run(b, at, |c| c != quote && c != b'\\' && (over_lines || c != b'\n'));
        match b.get(at) {
            Some(b'\\') => at = at.saturating_add(2),
            Some(&c) if c == quote => return Some(at.saturating_add(1)),
            _ => return None,
        }
    }
}

/// After the partner of the quote a value opens with at `from`. It is looked for over later lines only when the quotes of its kind before
/// it on its line pair up: else this one closes a string (`"/x?token=" + t`) and takes no more than its line. `None`: it takes its line.
///
/// The count reads the line once: whatever it says, the value then reaches the end of the line, and no name in it is read.
fn past_quote(b: &[u8], from: usize, quote: u8) -> Option<usize> {
    if let Some(end) = closing(b, from.saturating_add(1), quote, false) {
        return Some(end);
    }
    let before = b.get(..from).unwrap_or_default();
    let line = before.iter().rposition(|&c| c == b'\n').map_or(0, |n| n.saturating_add(1));
    visit(before.len().saturating_sub(line));
    let quotes = before.iter().skip(line).filter(|&&c| c == quote).count();
    if quotes % 2 == 0 { closing(b, from.saturating_add(1), quote, true) } else { None }
}

/// Where a shell word ends: at a space or a line break, and at nothing else. A quote with its partner on the line keeps its part whole, one
/// with none is a character like any other. A quote that opens the word is read by `past_quote`.
fn word_end(b: &[u8], from: usize) -> usize {
    let mut at = from;
    if let Some(&q @ (b'"' | b'\'')) = b.get(from) {
        match past_quote(b, from, q) {
            Some(end) => at = end,
            None => return run(b, from.saturating_add(1), |c| c != b'\n'),
        }
    }
    loop {
        at = run(b, at, |c| !space(c) && !matches!(c, b'"' | b'\'' | b'\\'));
        match b.get(at) {
            Some(b'\\') => at = at.saturating_add(if b.get(at.saturating_add(1)..at.saturating_add(3)) == Some(b"\r\n") { 3 } else { 2 }),
            Some(&q @ (b'"' | b'\'')) => at = closing(b, at.saturating_add(1), q, false).unwrap_or(at.saturating_add(1)),
            _ => return at.min(b.len()),
        }
    }
}

/// Where a JSON value ends: a string, an object or a list whole, else a word. One that never closes takes all that follows.
fn json_end(b: &[u8], from: usize) -> usize {
    match b.get(from) {
        Some(&q @ (b'"' | b'\'')) => closing(b, from.saturating_add(1), q, true).unwrap_or(b.len()),
        Some(b'{' | b'[') => {
            let (mut at, mut deep) = (from, 0usize);
            while let Some(&c) = b.get(at) {
                at = at.saturating_add(1);
                match c {
                    b'{' | b'[' => deep = deep.saturating_add(1),
                    b'}' | b']' => {
                        deep = deep.saturating_sub(1);
                        if deep == 0 {
                            visit(at.saturating_sub(from));
                            return at;
                        }
                    }
                    b'"' => at = closing(b, at, b'"', true).unwrap_or(b.len()),
                    _ => {}
                }
            }
            visit(b.len().saturating_sub(from));
            b.len()
        }
        _ => run(b, from, |c| !space(c) && !matches!(c, b',' | b'}' | b']')),
    }
}

/// A value of only digits, its quotes and the punctuation after it aside.
fn digits(value: &[u8]) -> bool {
    let mut inner = value.iter().filter(|c| !matches!(c, b'"' | b'\'' | b',' | b';' | b')' | b'}' | b']' | b' ' | b'\t')).peekable();
    inner.peek().is_some() && inner.all(u8::is_ascii_digit)
}

fn push_merged(out: &mut Vec<Range<usize>>, mut r: Range<usize>) {
    while let Some(last) = out.last()
        && last.end >= r.start
        && last.start <= r.end
    {
        r = r.start.min(last.start)..r.end.max(last.end);
        out.pop();
    }
    out.push(r);
}

/// Sorted, merged, and none empty.
fn merged(mut ranges: Vec<Range<usize>>) -> Vec<Range<usize>> {
    ranges.retain(|r| !r.is_empty());
    ranges.sort_unstable_by_key(|r| r.start);
    let mut out = Vec::with_capacity(ranges.len());
    for r in ranges {
        push_merged(&mut out, r);
    }
    out
}

/// What a terminal or a page does not show: no search reads it, and `shown` marks it.
pub(in crate::host) fn hidden(c: char) -> bool {
    (c.is_control() && !matches!(c, '\t' | '\n' | '\r'))
        || matches!(c, '\u{ad}' | '\u{34f}' | '\u{61c}' | '\u{180b}'..='\u{180f}' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2064}' | '\u{2066}'..='\u{206f}' | '\u{fe00}'..='\u{fe0f}' | '\u{feff}' | '\u{e0000}'..='\u{e007f}' | '\u{e0100}'..='\u{e01ef}')
}

/// A hidden character in the output is U+FFFD. Joiners and selectors stay, or emoji break.
fn shown(c: char) -> char {
    let kept = matches!(c, '\u{34f}' | '\u{180b}'..='\u{180d}' | '\u{180f}' | '\u{200c}' | '\u{200d}' | '\u{2060}' | '\u{fe00}'..='\u{fe0f}' | '\u{e0100}'..='\u{e01ef}');
    if hidden(c) && !kept { '\u{fffd}' } else { c }
}

/// The bytes of the hidden character of two bytes or more at the head of `b`, or none.
fn hidden_len(b: &[u8]) -> usize {
    let len = match b.first() {
        Some(0xc2..=0xdf) => 2,
        Some(0xe0..=0xef) => 3,
        Some(0xf0..=0xf4) => 4,
        _ => return 0,
    };
    let c = b.get(..len).and_then(|c| std::str::from_utf8(c).ok()).and_then(|c| c.chars().next());
    if c.is_some_and(hidden) { len } else { 0 }
}

fn cut(mut text: String, max: usize) -> Cut {
    if text.len() <= max {
        return Cut { text, left: 0, tail: None };
    }
    let head = text.floor_char_boundary(max / 2);
    let from = text.ceil_char_boundary(text.len().saturating_sub(max / 2)).max(head);
    let tail = text.get(from..).unwrap_or_default().to_string();
    text = text.get(..head).unwrap_or_default().to_string();
    Cut { text, left: from.saturating_sub(head), tail: Some(tail) }
}

#[derive(Clone, Copy)]
enum Step {
    Unescape,
    /// Without what a terminal does not show, a whole escape sequence with it.
    Strip,
    /// Without the unseen characters only, ESC one of them: what a sequence would swallow stays.
    Bare,
}

struct View<'a> {
    bytes: Cow<'a, [u8]>,
    /// The view this one is made from, and how.
    from: Option<(usize, Step)>,
}

/// At most nine: the text, its JSON escapes undone once and twice, and each of the three after each of `Strip` and `Bare`. A view equal to
/// an earlier one is left out.
fn views(text: &str) -> Vec<View<'_>> {
    fn add(views: &mut Vec<View<'_>>, from: usize, step: Step) -> Option<usize> {
        let mut bytes = Vec::new();
        run_step(step, &views.get(from)?.bytes, |piece, _| bytes.extend_from_slice(piece));
        if views.iter().any(|v| *v.bytes == *bytes) {
            return None;
        }
        views.push(View { bytes: Cow::Owned(bytes), from: Some((from, step)) });
        views.len().checked_sub(1)
    }
    let mut out = vec![View { bytes: Cow::Borrowed(text.as_bytes()), from: None }];
    let once = add(&mut out, 0, Step::Unescape);
    let twice = once.and_then(|at| add(&mut out, at, Step::Unescape));
    for base in [Some(0), once, twice].into_iter().flatten() {
        add(&mut out, base, Step::Strip);
        add(&mut out, base, Step::Bare);
    }
    out
}

/// Runs a step over `input`, giving each piece of the output with the range of the input it came from. A piece as long as its range is a copy.
fn run_step(step: Step, input: &[u8], emit: impl FnMut(&[u8], Range<usize>)) {
    match step {
        Step::Unescape => unescape(input, emit),
        Step::Strip => strip(input, true, emit),
        Step::Bare => strip(input, false, emit),
    }
}

/// Ranges of view `at`, sorted and merged, as ranges of the text. The step is run again, so no map is kept for a text where nothing is found.
fn to_text(views: &[View<'_>], mut at: usize, mut ranges: Vec<Range<usize>>) -> Vec<Range<usize>> {
    while let Some((from, step)) = views.get(at).and_then(|v| v.from)
        && !ranges.is_empty()
    {
        let Some(input) = views.get(from) else { break };
        // the first and the last byte of each range: never going down, since the ranges are merged
        let points: Vec<usize> = ranges.iter().flat_map(|r| [r.start, r.end.saturating_sub(1)]).collect();
        let mut mapped = Vec::with_capacity(points.len());
        let mut out_at = 0usize;
        run_step(step, &input.bytes, |piece, src| {
            let end = out_at.saturating_add(piece.len());
            while let Some(&p) = points.get(mapped.len()).filter(|&&p| p < end) {
                let start_point = mapped.len() % 2 == 0;
                mapped.push(if piece.len() == src.len() {
                    src.start.saturating_add(p.saturating_sub(out_at)).saturating_add(usize::from(!start_point))
                } else if start_point {
                    src.start
                } else {
                    src.end
                });
            }
            out_at = end;
        });
        ranges = merged(mapped.as_chunks::<2>().0.iter().map(|&[start, end]| start..end).collect());
        at = from;
    }
    ranges
}

/// The JSON escapes of a string undone. What is no escape stays; a lone surrogate is U+FFFD.
fn unescape(input: &[u8], mut emit: impl FnMut(&[u8], Range<usize>)) {
    visit(input.len());
    let (mut copied, mut at) = (0usize, 0usize);
    while let Some(rest) = input.get(at..)
        && let Some(found) = rest.iter().position(|&b| b == b'\\')
    {
        let slash = at.saturating_add(found);
        let Some((ch, len)) = input.get(slash..).and_then(escape) else {
            at = slash.saturating_add(1);
            continue;
        };
        if let Some(plain) = input.get(copied..slash).filter(|p| !p.is_empty()) {
            emit(plain, copied..slash);
        }
        at = slash.saturating_add(len);
        emit(ch.encode_utf8(&mut [0; 4]).as_bytes(), slash..at);
        copied = at;
    }
    if let Some(plain) = input.get(copied..).filter(|p| !p.is_empty()) {
        emit(plain, copied..input.len());
    }
}

/// The character an escape at the head of `b` stands for, and the escape's length.
fn escape(b: &[u8]) -> Option<(char, usize)> {
    let hex4 = |at: usize| std::str::from_utf8(b.get(at..at.checked_add(4)?)?).ok().filter(|h| h.bytes().all(|c| c.is_ascii_hexdigit())).and_then(|h| u32::from_str_radix(h, 16).ok());
    Some(match b.get(1)? {
        b'n' => ('\n', 2),
        b't' => ('\t', 2),
        b'r' => ('\r', 2),
        b'b' => ('\u{8}', 2),
        b'f' => ('\u{c}', 2),
        &c @ (b'"' | b'\\' | b'/') => (char::from(c), 2),
        b'u' => {
            let high = hex4(2)?;
            let low = (0xd800..0xdc00).contains(&high).then(|| b.get(6..8).filter(|p| *p == b"\\u").and_then(|_| hex4(8))).flatten().filter(|l| (0xdc00..0xe000).contains(l));
            match low {
                Some(low) => (char::from_u32(0x10000u32.saturating_add((high & 0x3ff) << 10).saturating_add(low & 0x3ff)).unwrap_or('\u{fffd}'), 12),
                None => (char::from_u32(high).unwrap_or('\u{fffd}'), 6),
            }
        }
        _ => return None,
    })
}

/// Without control characters and the other hidden ones (tab and line breaks stay), and with `ansi` without colour and other escape
/// sequences.
fn strip(input: &[u8], ansi: bool, mut emit: impl FnMut(&[u8], Range<usize>)) {
    visit(input.len());
    let (mut copied, mut at) = (0usize, 0usize);
    while let Some(&b) = input.get(at) {
        let len = match b {
            0x1b if ansi => ansi_len(input.get(at..).unwrap_or_default()),
            b'\t' | b'\n' | b'\r' => 0,
            0..0x20 | 0x7f => 1,
            0xc2.. => hidden_len(input.get(at..).unwrap_or_default()),
            _ => 0,
        };
        if len == 0 {
            at = at.saturating_add(1);
            continue;
        }
        if let Some(plain) = input.get(copied..at).filter(|p| !p.is_empty()) {
            emit(plain, copied..at);
        }
        at = at.saturating_add(len);
        copied = at;
    }
    if let Some(plain) = input.get(copied..).filter(|p| !p.is_empty()) {
        emit(plain, copied..input.len());
    }
}

/// The length of the ANSI sequence at the head of `b` (which starts with ESC).
fn ansi_len(b: &[u8]) -> usize {
    let many = |from: usize, keep: std::ops::Range<u8>| {
        let n = b.iter().skip(from).take_while(|c| keep.contains(c)).count();
        visit(n);
        from.saturating_add(n)
    };
    match b.get(1) {
        // CSI: parameters, intermediates, one final byte
        Some(b'[') => {
            let end = many(2, 0x20..0x40);
            end.saturating_add(usize::from(b.get(end).is_some_and(|c| (0x40..0x7f).contains(c))))
        }
        // OSC, DCS, SOS, PM, APC: to BEL or ESC \. The read stops at the next ESC, so no byte is read for two of them.
        Some(b']' | b'P' | b'X' | b'^' | b'_') => {
            let found = b.iter().skip(2).position(|&c| c == 7 || c == 0x1b);
            visit(found.unwrap_or(b.len()));
            match found {
                Some(p) if b.get(p.saturating_add(2)) == Some(&7) => p.saturating_add(3),
                Some(p) if b.get(p.saturating_add(3)) == Some(&b'\\') => p.saturating_add(4),
                _ => 2,
            }
        }
        // intermediates and one final byte: `ESC ( B`
        Some(c) if (0x20..0x30).contains(c) => {
            let end = many(1, 0x20..0x30);
            end.saturating_add(usize::from(b.get(end).is_some_and(|c| (0x30..0x7f).contains(c))))
        }
        Some(c) if (0x30..0x7f).contains(c) => 2,
        _ => 1,
    }
}

/// Which alphabet a run is of.
#[derive(Clone, Copy)]
enum Code {
    Base64,
    Hex,
}

/// Each run of `RUN_MIN` or more base64 characters, and each of hex characters, over line breaks and indents: its range, its code, and its
/// characters without them, the URL alphabet written as the standard one.
fn encoded_runs(bytes: &[u8], mut found: impl FnMut(Range<usize>, Code, &[u8])) {
    for code in [Code::Base64, Code::Hex] {
        visit(bytes.len());
        // `broken`: after a line break, where the indent of the next line is no part of the run and does not end it
        let (mut chars, mut start, mut end, mut broken) = (Vec::new(), 0usize, 0usize, false);
        for (at, &b) in bytes.iter().enumerate().chain([(bytes.len(), &0)]) {
            let c = match (code, b) {
                (_, b'\n' | b'\r') => {
                    broken = true;
                    continue;
                }
                (_, b' ' | b'\t') if broken => continue,
                (Code::Base64, b'-') => Some(b'+'),
                (Code::Base64, b'_') => Some(b'/'),
                (Code::Base64, _) => (b.is_ascii_alphanumeric() || b == b'+' || b == b'/').then_some(b),
                (Code::Hex, _) => b.is_ascii_hexdigit().then_some(b),
            };
            broken = false;
            match c {
                Some(c) => {
                    if chars.is_empty() {
                        start = at;
                    }
                    chars.push(c);
                    end = at.saturating_add(1);
                }
                None => {
                    if chars.len() >= RUN_MIN {
                        found(start..end, code, &chars);
                    }
                    chars.clear();
                }
            }
        }
    }
}

/// Whether any alignment of a run decoded (four for base64, two for hex), with the control characters taken out so that UTF-16 reads, is
/// what `found` looks for.
fn each_decoding(chars: &[u8], code: Code, out: &mut Vec<u8>, mut found: impl FnMut(&[u8]) -> bool) -> bool {
    let offsets = match code {
        Code::Base64 => 4,
        Code::Hex => 2,
    };
    (0..offsets).any(|offset| {
        let Some(part) = chars.get(offset..) else { return false };
        out.clear();
        match code {
            Code::Base64 => {
                // one character alone is no byte
                let whole = part.len().saturating_sub(usize::from(part.len() % 4 == 1));
                // the run is of the alphabet only, so this does not fail; if it did, the run goes
                if part.get(..whole).is_none_or(|p| ANY_B64.decode_vec(p, out).is_err()) {
                    return true;
                }
            }
            Code::Hex => {
                let digit = |c: u8| char::from(c).to_digit(16).unwrap_or_default() as u8;
                out.extend(part.as_chunks::<2>().0.iter().map(|&[high, low]| (digit(high) << 4) | digit(low)));
            }
        }
        out.retain(|&b| !(b < 0x20 && !matches!(b, b'\t' | b'\n' | b'\r')) && b != 0x7f);
        found(out)
    })
}

#[cfg(test)]
thread_local! {
    /// Tests only: the bytes the searches and the scans of this thread have read.
    static VISITED: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
    /// Tests only: reading past this stops the test, so that a scan that reads a byte again and again fails at once, not after hours.
    static BUDGET: std::cell::Cell<usize> = const { std::cell::Cell::new(usize::MAX) };
}

#[cfg_attr(not(test), allow(unused_variables))]
fn visit(bytes: usize) {
    #[cfg(test)]
    {
        VISITED.set(VISITED.get().saturating_add(bytes));
        assert!(VISITED.get() <= BUDGET.get(), "read too much");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::engine::general_purpose::{STANDARD, URL_SAFE};
    use serde_json::json;

    /// Seeded, so a failure comes back.
    struct Rng(u64);
    impl Rng {
        fn under(&mut self, n: usize) -> usize {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            (self.0 % n as u64) as usize
        }
        fn of(&mut self, alphabet: &str, len: usize) -> String {
            let a: Vec<char> = alphabet.chars().collect();
            (0..len).map(|_| a[self.under(a.len())]).collect()
        }
    }

    const LETTERS: &str = "BCDFGHJLMNQRSVXZbcdfghjlmnqrsvxz2456789";

    /// Put together at run time, so that no fixture looks like a key, and with no word of a shape or a name in it.
    fn random(seed: u64, len: usize) -> String {
        Rng(seed * 7919 + 1).of(LETTERS, len)
    }

    fn filter(values: &[String]) -> Filter {
        Filter::new(values).unwrap()
    }

    fn joined(parts: &[&str]) -> String {
        parts.concat()
    }

    /// `full` in every form of AC172 and of R1, each with what the filter leaves in its place when `full` is one known value.
    fn forms(full: &str) -> Vec<(&'static str, String, String)> {
        let broken = |s: String, at: &str| format!("{}{at}{}", &s[..s.len() / 2], &s[s.len() / 2..]);
        let hex: String = full.bytes().map(|b| format!("{b:02x}")).collect();
        let wide: Vec<u8> = full.encode_utf16().flat_map(u16::to_le_bytes).collect();
        let escaped = |slash: &str| full.encode_utf16().map(|u| format!("{slash}u{u:04x}")).collect::<String>();
        let after_each = |junk: &str| full.chars().map(|c| format!("{c}{junk}")).collect::<String>();
        let halved = |junk: &str| {
            let mid = full.floor_char_boundary(full.len() / 2);
            format!("{}{junk}{}", &full[..mid], &full[mid..])
        };
        // the padding is no part of a run
        let b64 = |form: String| {
            let pad = "=".repeat(form.len() - form.trim_end_matches('=').len());
            (form, format!("***{pad}"))
        };
        let all = |form: String| (form, GONE.to_string());
        // what follows the last letter is not part of the value
        let tail = |junk: &str, left: &str| (after_each(junk), format!("***{left}"));
        let wide_text = match String::from_utf8(wide.clone()) {
            Ok(text) => (text, "***\u{fffd}".to_string()),
            Err(_) => tail("\0", "\u{fffd}"),
        };
        [
            ("plain", all(full.to_string())),
            ("base64", b64(STANDARD.encode(full))),
            ("base64 broken", b64(broken(STANDARD.encode(full), "\n"))),
            ("base64url broken", b64(broken(URL_SAFE.encode(full), "\n"))),
            ("base64 indented", b64(broken(STANDARD.encode(full), "\r\n\t    "))),
            // the run does not start where the encoding does
            ("base64 after one letter", b64(format!("q{}", STANDARD.encode(full)))),
            ("base64 after two letters", b64(format!("qq{}", STANDARD.encode(full)))),
            ("base64 after three letters", b64(format!("qqq{}", STANDARD.encode(full)))),
            ("hex", all(hex.clone())),
            ("HEX", all(hex.to_uppercase())),
            ("hex at an odd offset", all(format!("7{hex}"))),
            ("hex indented", all(broken(hex.clone(), "\n        "))),
            ("escaped", all(escaped("\\"))),
            ("escaped twice", all(escaped("\\\\"))),
            ("colour after each", tail("\u{1b}[31m", "\u{fffd}[31m")),
            ("zero width after each", tail("\u{200b}", "\u{fffd}")),
            ("selector after each", tail("\u{fe0f}", "\u{fe0f}")),
            ("other unseen after each", tail("\u{34f}\u{61c}\u{180e}\u{206a}\u{e0041}\u{e0101}", "\u{34f}\u{fffd}\u{fffd}\u{fffd}\u{fffd}\u{e0101}")),
            ("NUL after each", tail("\0", "\u{fffd}")),
            ("UTF-16", wide_text),
            ("UTF-16 in base64", b64(STANDARD.encode(&wide))),
            ("colour around", (format!("\u{1b}[31m{full}\u{1b}[0m"), "\u{fffd}[31m***\u{fffd}[0m".into())),
            ("a character set inside", all(halved("\u{1b}(B"))),
            ("a device string inside", all(halved("\u{1b}P1$r\u{1b}\\"))),
            ("after a sequence with no end", (format!("\u{1b}]8;;{full}"), "\u{fffd}]8;;***".into())),
            // a view that takes the whole sequence loses the first letter; one that takes the unseen only does not
            ("after an unfinished colour", (format!("\u{1b}[{}", halved("\u{200b}")), "\u{fffd}[***".into())),
            ("a title with NULs", (format!("\u{1b}]0;{}\u{7}", after_each("\0")), "\u{fffd}]0;***\u{fffd}\u{fffd}".into())),
        ]
        .into_iter()
        .map(|(name, (form, left))| (name, form, left))
        .collect()
    }

    /// No six letters of `secret` in a row are left in `out`, whatever stands between them that a terminal does not show.
    fn no_piece(out: &str, secret: &str, what: &str) {
        let bare = |s: &str| s.chars().filter(char::is_ascii_alphanumeric).collect::<String>();
        let (left, secret) = (bare(out), bare(secret));
        for piece in secret.as_bytes().windows(6) {
            let piece = std::str::from_utf8(piece).unwrap();
            assert!(!left.contains(piece), "{what}: {piece} of {secret} is left in {out:?}");
        }
    }

    /// Each form of `full` among words: nothing of the form or of `secret` is left, and the words stay.
    fn gone_in_every_form(filter: &Filter, full: &str, secret: &str, what: &str) {
        for (form, x, _) in forms(full) {
            let what = format!("{what}, {form}");
            let text = format!("before {x}\n.after");
            let out = filter.clean(&text);
            // a key block whose first line the unfinished sequence swallows in one view takes what is before it too
            assert!((out.starts_with("before ") || out.starts_with(GONE) && form == "after an unfinished colour" && full.contains("PRIVATE")) && out.ends_with(".after") && out.contains(GONE), "{what}: {out:?}");
            no_piece(&out, secret, &what);
            // the form itself, for an encoded one (its letters are not the secret's)
            if form.contains("hex") || form.contains("HEX") || form.contains("base64") {
                no_piece(&out, &x, &what);
            }
        }
    }

    #[test]
    fn an_exact_value_goes_in_every_form() {
        let canaries = [("host token", random(1, 43)), ("tracker token", random(2, 40)), ("bot token", format!("{}.{}.{}", random(3, 24), random(4, 6), random(5, 27))), ("webhook secret", random(6, 32)), ("audit key", Rng(8).of("0123456789abcdef", 64)), ("hook credential", random(9, 48))];
        let f = filter(&canaries.iter().map(|c| c.1.clone()).collect::<Vec<_>>());
        for (what, value) in &canaries {
            gone_in_every_form(&f, value, value, what);
            // and to the byte what is taken: a range that is one short or one long shows
            for (form, x, left) in forms(value) {
                assert_eq!(f.clean(&format!("before {x}\n.after")), format!("before {left}\n.after"), "{what}, {form}");
            }
            // by its value alone: a filter that does not know it leaves it
            let text = format!("before {value}\n.after");
            assert_eq!(filter(&[]).clean(&text), text, "{what}");
        }
    }

    #[test]
    fn a_shape_goes_in_every_form_with_no_value_known() {
        let f = filter(&[]);
        let mut shapes: Vec<(String, String)> = ["gh p_", "gh o_", "gh u_", "gh s_", "gh r_", "github_ pat_", "sk- ant-", "xox b-", "xox p-", "xox c-", "ik t_", "ikt p_", "glp at-", "lin_ api_", "sntr ys_", "sntr yu_", "AT ATT"]
            .iter()
            .enumerate()
            .map(|(at, p)| {
                let full = format!("{}{}", p.replace(' ', ""), random(20 + at as u64, 30));
                (full.clone(), full)
            })
            .collect();
        for head in [["AK", "IA"], ["AS", "IA"]] {
            let full = format!("{}{}", joined(&head), Rng(40).of("BCDFGHJLMNQRSVXZ2456789", 16));
            shapes.push((full.clone(), full));
        }
        // a cookie written as in a URL
        let cookie = format!("{}{}%2F{}%3D", joined(&["xox", "d-"]), random(38, 20), random(39, 20));
        shapes.push((cookie.clone(), cookie));
        let jwt = format!("{}{}.{}.{}", joined(&["ey", "J"]), random(41, 20), random(42, 30), random(43, 43));
        shapes.push((jwt.clone(), jwt));
        let password = random(44, 24);
        shapes.push((format!("postgres://svc:{password}@db.local/x"), password));
        let bearer = random(45, 30);
        shapes.push((format!("{} {bearer}", joined(&["Bea", "rer"])), bearer));
        let body = format!("{}\n{}", random(46, 64), random(47, 40));
        shapes.push((format!("{}BEGIN RSA PRIVATE {}-----\n{body}\n-----END RSA PRIVATE KEY-----", "-----", "KEY"), body));
        for (full, secret) in &shapes {
            gone_in_every_form(&f, full, secret, full);
        }
    }

    #[test]
    fn a_value_under_a_name_goes_in_every_form_and_the_name_stays() {
        let f = filter(&[]);
        let names = ["client_secret", "GH_TOKEN", "password", "passwd", "DB_PWD", "credential", "OAUTH", "API_KEY", "apiKey", "private_key", "credentials", "tokens", "Authorization"];
        for (at, name) in names.iter().enumerate() {
            let value = random(60 + at as u64, 28);
            for (full, plain) in [(format!("{name}={value}"), format!("{name}=***")), (format!("{name}: {value}"), format!("{name}: ***")), (format!("\"{name}\": \"{value}\""), format!("\"{name}\": ***"))] {
                gone_in_every_form(&f, &full, &value, &full);
                assert_eq!(f.clean(&format!("a {full}\n.b")), format!("a {plain}\n.b"));
            }
        }
    }

    /// The token as the key store keeps a header: hex of the whole value.
    #[test]
    fn a_saved_header_is_matched_by_its_token_and_a_basic_one_by_its_decoded_part_too() {
        let (token, api) = (random(70, 30), random(71, 24));
        let basic = STANDARD.encode(format!("someone@example.com:{api}"));
        let saved = [format!("Bearer {token}"), format!("Basic {basic}")];
        let f = filter(&saved);
        for secret in [&token, &api, &basic] {
            gone_in_every_form(&f, secret, secret, secret);
        }
        for header in &saved {
            let hex: String = header.bytes().map(|b| format!("{b:02x}")).collect();
            for x in [hex.clone(), hex.to_uppercase(), format!("a{hex}")] {
                assert_eq!(f.clean(&format!("before {x} after")), "before *** after", "{header}");
                // the control: `Basic` has no shape, so only the value finds it (`Bearer` has one)
                if header.starts_with("Basic") {
                    assert_eq!(filter(&[]).clean(&x), x, "{header}");
                }
            }
        }
    }

    #[test]
    fn a_name_takes_as_much_as_the_way_it_is_written() {
        let f = filter(&[]);
        for (text, want) in [
            ("A_TOKEN=abc def", "A_TOKEN=*** def"),
            ("token='a b' c", "token=*** c"),
            ("token=a\\ b c", "token=*** c"),
            ("token=\"a b\"c d", "token=*** d"),
            ("token = abc d", "token = *** d"),
            ("token=abc; echo", "token=*** echo"),
            ("/x?access_token=abc&n=1", "/x?access_token=***"),
            ("token='never closed\nnext", "token=***\nnext"),
            ("{\"token\": \"a\\\"b\", \"n\": 1}", "{\"token\": ***, \"n\": 1}"),
            ("{\"auth\": {\"a\": \"}\", \"b\": [1]}, \"n\": 2}", "{\"auth\": ***, \"n\": 2}"),
            ("{\"secret\": [\n1,\n2\n], \"n\": 2}", "{\"secret\": ***, \"n\": 2}"),
            ("'password': 'p w', 'n': 2", "'password': ***, 'n': 2"),
            ("password: a b c\nnext", "password: ***\nnext"),
            ("run --token abc --name n", "run --token *** --name n"),
            ("run --no-token --verbose", "run --no-token --verbose"),
            ("key=>abc def", "key=>*** def"),
            ("PWD=/home/a b", "PWD=*** b"),
            ("authorisation: x y", "authorisation: ***"),
            ("see https://u:p@ss@h.io/p?q=1", "see https://***@h.io/p?q=1"),
            ("\"postgres://u:it's@h\"", "\"postgres://***@h\""),
            ("bearer abcdefgh123 ok", "bearer *** ok"),
            ("Authorization: Bearer abcdefgh123\nx", "Authorization: ***\nx"),
            // a value that ends in a word of a name does not hide the name's value
            ("zzzz1234token=abc", "zzzz1234token=***"),
        ] {
            assert_eq!(f.clean(text), want, "{text:?}");
        }
        assert_eq!(filter(&["zzzz1234token".to_string()]).clean("x zzzz1234token=abc y"), "x ***=*** y");
    }

    /// One row or more for each finding of the two reviews of R1.
    #[test]
    fn what_the_reviews_found_is_taken() {
        let f = filter(&[]);
        for (text, want) in [
            // a second URL right after one with no path
            ("nats://a:4222,nats://svc:PW@b", "nats://***@b"),
            ("['http://a','http://svc:PW@b']", "['http://a','http://***@b']"),
            ("[http://a](http://svc:PW@b)", "[http://***@b)"),
            // a password with `/` or `#`: what follows the first `:` is no port number
            ("postgres://svc:pa/x@db/n", "postgres://***@db/n"),
            ("amqp://svc:pa#x@db", "amqp://***@db"),
            ("http://h:8080/a@b", "http://h:8080/a@b"),
            // a count only under a plural of a word
            ("SMTP_AUTH_PASS=12345678", "SMTP_AUTH_PASS=***"),
            ("authpass: 12345678", "authpass: ***"),
            ("DB_PASSWORD_US=1234567890", "DB_PASSWORD_US=***"),
            ("API_KEYS=12", "API_KEYS=12"),
            // Markdown around a name
            ("**DB_PASSWORD**: x", "**DB_PASSWORD**: ***"),
            ("`DB_PASSWORD`: `x`", "`DB_PASSWORD`: ***"),
            ("`API_KEY` = `x`", "`API_KEY` = ***"),
            // only white space ends a word; a quote with no partner is a character
            ("token=ab&x y", "token=*** y"),
            ("DB_PASSWORD=Pa(ss)word;1", "DB_PASSWORD=***"),
            ("-e \"TOKEN=abc\" img:1 --rm", "-e \"TOKEN=*** img:1 --rm"),
            ("token=ab'cd e", "token=*** e"),
            ("token=a'b c'd e", "token=*** e"),
            ("token=ab'c\nd' keep", "token=***\nd' keep"),
            // a quote that opens the value: over lines when it opens a string, not when it closes one
            ("token=\"a\nb\" c", "token=*** c"),
            ("\"/x?token=\" + t;\nnext \"line\"", "\"/x?token=***\nnext \"line\""),
            ("password: \"a\nb\"\nkeep", "password: ***\nkeep"),
            ("--password \"a\nb\" c", "--password *** c"),
            // a block of YAML
            ("password: |\n  hunter22\n\n  more\nkeep", "password: ***\nkeep"),
            ("password: >-\n  hunter22\nkeep", "password: ***\nkeep"),
            ("password: |2\r\n  hunter22\r\nkeep", "password: ***\nkeep"),
            ("  - key: |\n      abc\n  other: 1", "  - key: ***\n  other: 1"),
            ("password: |x y\n  stays", "password: ***\n  stays"),
            // a place in a source file, and the rest of its line
            ("src/auth.rs:42:5 mismatched types", "src/auth.rs:42:5 mismatched types"),
            ("src/auth.rs:42: let token = \"abc\"", "src/auth.rs:42: let token = ***"),
            ("tls.key: abc", "tls.key: ***"),
            ("auth.json: abc", "auth.json: ***"),
            ("auth.rs: abc", "auth.rs: ***"),
            ("auth.rs:42abc", "auth.rs:***"),
            // a line carried on
            ("run --password \\\n    hunter22 --n", "run --password \\\n    *** --n"),
            ("token: \\\r\nabc", "token: \\\r\n***"),
            ("TOKEN=\\\n  abc d", "TOKEN=\\\n  *** d"),
            ("TOKEN=ab\\\r\ncd e", "TOKEN=*** e"),
            // a flag and its value as the strings of a list
            ("[\"--token\", \"hunter22\"]", "[\"--token\", ***]"),
            ("run('--password', 'x')", "run('--password', ***)"),
            ("[\"--token\",\r\n  \"hunter22\"]", "[\"--token\",\r\n  ***]"),
            ("Use the `--token` flag", "Use the `--token` flag"),
            ("[\"--auth-x\", \"--password\", \"hunter22\"]", "[\"--auth-x\", ***, ***]"),
            ("run --auth-x \"--password\" hunter22", "run --auth-x *** ***"),
            // strings in three quotes
            ("password = \"\"\"\nhunter22\n\"\"\"\nkeep", "password = ***\nkeep"),
            ("password: \'\'\'\nhunter22\n\'\'\'", "password: ***"),
            ("{\"password\": \"\"\"hunter22\"\"\"}", "{\"password\": ***}"),
            ("token=\"\"\"\nnever closed", "token=***"),
            // a list with bare strings, and not the prose that looks like one
            ("args: [--token, hunter22]", "args: [--token, ***]"),
            ("[run, --token,\n hunter22]", "[run, --token,\n ***]"),
            ("use --token, then go", "use --token, then go"),
            // a token may start with one `-`; a flag after a flag still has its own value
            ("run --token -hunter22xyz --n", "run --token *** --n"),
            ("run --auth-x --password hunter22", "run --auth-x --password ***"),
            ("run --auth-x -password hunter22", "run --auth-x *** ***"),
            // both marked
            ("`--token` `hunter22`", "`--token` ***"),
            // pinned: a quote inside a word whose partner is on a later line is a character like any other
            ("password=ab\"cd\nxyz\"", "password=***\nxyz\""),
            // a block of YAML as a numbered view of a file and a diff show it
            ("  12\tpassword: |\n  13\t  hunter22\n  14\t\n  15\t  more\n  16\tz", "  12\tpassword: ***\n  16\tz"),
            ("12→password: |\n13→  hunter22\n14→z", "12→password: ***\n14→z"),
            ("+password: |\n+  hunter22\n+z", "+password: ***\n+z"),
            ("-password: |\n-  hunter22\n-z", "-password: ***\n-z"),
            // a flag alone on its line
            ("- --token\n- hunter22\n- z", "- --token\n- ***\n- z"),
            ("  - \"--token\"\n  - \"hunter22\"", "  - \"--token\"\n  - ***"),
            ("node\0--token\0hunter22\0--n", "node\u{fffd}--token\u{fffd}***\u{fffd}--n"),
            ("--token\r\n'a b' c", "--token\r\n*** c"),
            ("--token\n--verbose", "--token\n--verbose"),
            ("--auth-x\n--password\nhunter22", "--auth-x\n--password\n***"),
            ("use --token\nthen go", "use --token\nthen go"),
            // `grep -n -A`
            ("12:password: |\n13-  hunter22\n14-z", "12:password: ***\n14-z"),
            // in a diff the unchanged lines around a block are read by their own indent
            ("+password: |\n+  hunter22\n other: 1\n+z", "+password: ***\n other: 1\n+z"),
            ("+password: |\n+  a1\n   hunter22\n c", "+password: ***\n c"),
            // a list with bare strings where a flag is the value of a flag
            ("[--auth-x, --password, hunter22]", "[--auth-x, ***, ***]"),
            // a JSON key or `=` with the value on a later line of a numbered view, and in three quotes
            ("  12\t\"password\":\n  13\t\"hunter22\"", "  12\t\"password\":\n  13\t***"),
            ("\"password\" = \"\"\"hunter22\"\"\"", "\"password\" = ***"),
            ("  12\trun --password \\\r\n  13\t  hunter22", "  12\trun --password \\\r\n  13\t  ***"),
            // the pair of `name` and `value`
            ("{\"name\":\"DB_PASSWORD\",\"value\":\"hunter22\"}", "{\"name\":\"DB_PASSWORD\",\"value\":***}"),
            ("- Name: DB_PASSWORD\n  Value: hunter22\n  x: 1", "- Name: DB_PASSWORD\n  Value: ***\n  x: 1"),
            ("name = \"db_password\"\n  value = \"hunter22\"", "name = \"db_password\"\n  value = ***"),
            ("--set name=TOKEN,value=hunter22 x", "--set name=TOKEN,value=*** x"),
            ("name: DB_PASSWORD\n  valueFrom: ref", "name: DB_PASSWORD\n  valueFrom: ref"),
            ("name: PATH\n  value: /usr", "name: PATH\n  value: /usr"),
            ("username: DB_PASSWORD\n  value: stays", "username: DB_PASSWORD\n  value: stays"),
            ("the password, value it", "the password, value it"),
            ("name: max_tokens\nvalue: 4096", "name: max_tokens\nvalue: 4096"),
            ("name=DB_PASSWORD value=hunter22 x", "name=DB_PASSWORD value=*** x"),
            ("name: DB_PASSWORD\n  values: [a]", "name: DB_PASSWORD\n  values: [a]"),
            ("  12\trun --password \\\n  13\t  hunter22", "  12\trun --password \\\n  13\t  ***"),
            // a numbered diff: the number, then the mark, or the space of a line that did not change
            ("  12\t+    password: |\n  13\t+      hunter22\n  14\t     z", "  12\t+    password: ***\n  14\t     z"),
            ("    12\t- password: |\n    13\t-   hunter22\n    14\t  z", "    12\t- password: ***\n    14\t  z"),
            // a grep context line as the head: its mark is not that of a diff
            ("12-  password: |\n13-   hunter22\n14-  z", "12-  password: ***\n14-  z"),
            // the old and the new value of a pair in a diff; a flag is left as a limit
            (" - name: DB_PASSWORD\n-  value: hunter22\n+  value: hunter33\n   z: 1", " - name: DB_PASSWORD\n-  value: ***\n+  value: ***\n   z: 1"),
            (" - name: PATH\n-  value: /a\n+  value: /b", " - name: PATH\n-  value: /a\n+  value: /b"),
            ("- --token\n-  - hunter22\n+  - hunter33", "- --token\n-  - ***\n+  - hunter33"),
            // a name that is a path; another key between, or two flags, are limits
            ("{\"Name\":\"/prod/db/password\",\"Value\":\"hunter22\"}", "{\"Name\":\"/prod/db/password\",\"Value\":***}"),
            ("{\"Name\":\"/prod/db/password\",\"Type\":\"s\",\"Value\":\"x22\"}", "{\"Name\":\"/prod/db/password\",\"Type\":\"s\",\"Value\":\"x22\"}"),
            ("--name=DB_PASSWORD --value=x22", "--name=DB_PASSWORD --value=x22"),
            // `1234-` and `8080:` begin a value unless the line before has the number of `grep -n` too
            ("--password\n1234-hunter22", "--password\n***"),
            ("--password\r\n8080:hunter22", "--password\r\n***"),
            ("run --password \\\n1234-hunter22", "run --password \\\n***"),
            ("12:--password\n13-hunter22", "12:--password\n13-***"),
            ("12:--password\n13-\n14-hunter22", "12:--password\n13-\n14-***"),
            // numbers of `→` and of `grep -n` before a pair and before a flag alone on its line
            ("12→- name: DB_PASSWORD\n13→  value: hunter22", "12→- name: DB_PASSWORD\n13→  value: ***"),
            ("12:- name: DB_PASSWORD\n13-  value: hunter22", "12:- name: DB_PASSWORD\n13-  value: ***"),
            ("12→- --token\n13→- hunter22", "12→- --token\n13→- ***"),
            ("12:- --token\n13-- hunter22", "12:- --token\n13-- ***"),
            // `user_name` and `first-name` are no `name`
            ("user_name: DB_PASSWORD\n  value: stays", "user_name: DB_PASSWORD\n  value: stays"),
            ("first-name: DB_PASSWORD\n  value: stays", "first-name: DB_PASSWORD\n  value: stays"),
        ] {
            assert_eq!(f.clean(text), want, "{text:?}");
        }
        // the pair in a tool input: the sibling keys of the object, in either order
        for (input, want) in [
            (json!({ "env": [{ "value": "hunter22", "name": "DB_PASSWORD" }] }), json!({ "env": [{ "value": "***", "name": "DB_PASSWORD" }] })),
            (json!({ "Key": "API_KEY", "Value": "hunter22" }), json!({ "Key": "***", "Value": "***" })),
            (json!({ "Name": "/prod/db/password", "Type": "SecureString", "Value": "hunter22" }), json!({ "Name": "/prod/db/password", "Type": "SecureString", "Value": "***" })),
            (json!({ "name": "DB_PASSWORD", "valueFrom": "ref" }), json!({ "name": "DB_PASSWORD", "valueFrom": "ref" })),
            (json!({ "name": "PATH", "value": "/usr" }), json!({ "name": "PATH", "value": "/usr" })),
            (json!({ "name": "the password field", "value": "stays" }), json!({ "name": "the password field", "value": "stays" })),
            (json!({ "name": "max_tokens", "value": 4096 }), json!({ "name": "max_tokens", "value": 4096 })),
        ] {
            let got: Value = serde_json::from_str(&f.input(&input, usize::MAX).text).unwrap();
            assert_eq!(got, want, "{input}");
        }
        // a plural is a count for the key of a tool input by the same rule
        assert_eq!(f.input(&json!({ "SMTP_AUTH_PASS": 12345678 }), 100).text, "{\"SMTP_AUTH_PASS\":\"***\"}");
        // two keys that clean to one text are both kept, beside one already written so
        let (one, two) = (random(130, 30), random(131, 30));
        let f = filter(&[one.clone(), two.clone()]);
        let got: Value = serde_json::from_str(&f.input(&json!({ one: 1, two: 2, "*** 2": 3 }), 100).text).unwrap();
        assert_eq!(got.as_object().map(|o| o.len()), Some(3), "{got}");
        let mut values: Vec<_> = got.as_object().unwrap().values().filter_map(Value::as_u64).collect();
        values.sort_unstable();
        assert_eq!(values, [1, 2, 3], "{got}");
        // what a terminal does not show is marked, but what joins or shapes an emoji stays
        assert_eq!(f.clean("❤\u{fe0f} 👩\u{200d}💻 ᠠ\u{180b} a\u{feff}b\u{e0001}c"), "❤\u{fe0f} 👩\u{200d}💻 ᠠ\u{180b} a\u{fffd}b\u{fffd}c");
    }

    #[test]
    fn what_is_no_secret_stays() {
        let f = filter(&[random(80, 30)]);
        for text in [
            "commit 3487e1980a1f4c5e9b2d7a6c8e0f1a2b3c4d5e6f",
            "id 550e8400-e29b-41d4-a716-446655440000",
            "author: Ike Ha",
            "authority: none",
            "authors=a,b",
            "tokens: 1200",
            "\"input_tokens\": 5, \"output_tokens\": 77",
            "max_tokens=4096",
            "\"keys\": \"12\",",
            "/Users/someone/Documents/project/src-tauri/src/host/runtime/claude/sandbox.rs",
            "Đã chạy xong, không có lỗi nào trong thư mục này.",
            "👩\u{200d}💻 works",
            "monkey see, monkey do",
            "use token::Kind;",
            "if token == other {",
            "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----",
            "see https://example.com:8080/a?b=c#d and mail me@example.com",
            "a bearer of news",
            "the AKIA prefix and the ghp_ prefix",
        ] {
            assert_eq!(f.clean(text), text);
        }
    }

    #[test]
    fn a_key_block_with_one_end_missing_takes_all_on_that_side() {
        let f = filter(&[]);
        let (begin, end) = (format!("-----BEGIN {} KEY-----", "OPENSSH PRIVATE"), format!("-----END {} KEY-----", "OPENSSH PRIVATE"));
        assert_eq!(f.clean(&format!("a\n{begin}\nbody\n{end}\nb")), "a\n***\nb");
        assert_eq!(f.clean(&format!("a\n{begin}\nbody\nmore")), "a\n***", "AC173: no end line");
        assert_eq!(f.clean(&format!("body\nmore\n{end}\nb")), "***\nb", "AC173: no first line");
        assert_eq!(f.clean(&format!("x\n{end}\ny\n{end}\nz\n{begin}\nq")), "***\nz\n***");
        let pgp = format!("-----BEGIN PGP {} KEY BLOCK-----", "PRIVATE");
        assert_eq!(f.clean(&format!("a {pgp} b")), "a ***");
    }

    #[test]
    fn a_tool_input_is_cleaned_string_by_string_with_its_keys_as_names() {
        let canary = random(90, 30);
        let f = filter(std::slice::from_ref(&canary));
        let input = json!({
            "password": 12345,
            "api_key": { "a": "b" },
            "auth": null,
            "tokens": 1200,
            "max_tokens": "4096",
            "note": format!("it is {canary}."),
            canary.clone(): 1,
            "args": ["--token", "short", "--name", "n", "--password=hunter22", "kept"],
            // no flag: it has spaces
            "lines": ["- the token", "kept"],
            "data": format!("{}\n{}", &STANDARD.encode(&canary)[..20], &STANDARD.encode(&canary)[20..]),
            "n": 7,
            "on": true,
        });
        let out = f.input(&input, usize::MAX);
        let got: Value = serde_json::from_str(&out.text).unwrap();
        assert_eq!(
            got,
            json!({ "password": "***", "api_key": "***", "auth": null, "tokens": 1200, "max_tokens": "4096", "note": "it is ***.", "***": 1,
                    "args": ["--token", "***", "--name", "n", "--password=***", "kept"], "lines": ["- the token", "kept"], "data": "***", "n": 7, "on": true })
        );
        no_piece(&out.text, &canary, "input");
        // a number that is a known value, a bare string, and a depth no parser gives
        assert_eq!(filter(&["90807060".to_string()]).input(&json!({ "pin": 90807060 }), 100).text, "{\"pin\":\"***\"}");
        assert_eq!(f.input(&json!(canary), 100).text, "\"***\"");
        let deep = (0..DEPTH + 50).fold(json!("x"), |v, _| json!([v]));
        assert!(f.input(&deep, usize::MAX).text.contains(GONE));
    }

    #[test]
    fn a_cut_is_made_after_the_filter_so_neither_side_keeps_a_piece() {
        let canary = random(100, 40);
        let f = filter(std::slice::from_ref(&canary));
        for max in [8usize, 16, 64] {
            for at in 0..2 * max {
                let text = format!("{}{canary}{}", "x".repeat(at), "y".repeat(max));
                let out = f.text(&text, max);
                no_piece(&format!("{}|{}", out.text, out.tail.unwrap_or_default()), &canary, &format!("{max} at {at}"));
            }
        }
        assert_eq!(f.text("short", 5), Cut { text: "short".into(), left: 0, tail: None });
        // whole characters: é is two bytes
        assert_eq!(f.text("ééééé", 6), Cut { text: "é".into(), left: 6, tail: Some("é".into()) });
        assert_eq!(f.text("abcdefgh", 4), Cut { text: "ab".into(), left: 4, tail: Some("gh".into()) });
    }

    #[test]
    fn control_and_direction_characters_are_shown_as_one_sign() {
        assert_eq!(filter(&[]).clean("a\u{7}b\u{202e}c\u{200f}d\u{85}e\tf\r\ng"), "a\u{fffd}b\u{fffd}c\u{fffd}d\u{fffd}e\tf\r\ng");
    }

    #[test]
    fn a_short_value_is_not_matched_and_over_a_thousand_secrets_give_no_filter() {
        assert_eq!(filter(&["abc".to_string(), "  ".to_string()]).clean("abc  abc"), "abc  abc");
        assert_eq!(filter(&["abcd".to_string()]).clean("xabcdx"), "x***x");
        let many: Vec<String> = (0..=SECRETS_MAX).map(|i| format!("value-{i}")).collect();
        assert!(Filter::new(&many[..SECRETS_MAX]).is_some() && Filter::new(&many).is_none());
    }

    #[test]
    fn a_value_that_lies_on_every_letter_is_one_range() {
        let f = filter(&["aaaa".to_string(), "aaaaaaaa".to_string()]);
        let mut out = Vec::new();
        f.values_in("a".repeat(100_000).as_bytes(), &mut out);
        assert_eq!(out, std::iter::once(0..100_000).collect::<Vec<_>>());
        // a long match ends after two short ones inside it: all three are one range
        let mut out = Vec::new();
        filter(&["bcdf".to_string(), "lmnq".to_string(), "bcdfghjlmnqr".to_string()]).values_in(b"bcdfghjlmnqr", &mut out);
        assert_eq!(out, std::iter::once(0..12).collect::<Vec<_>>());
    }

    /// The search against the plainest one there is, on small alphabets, where values overlap, share endings and differ only in case.
    #[test]
    fn every_match_is_taken_as_one_look_at_each_place_takes_it() {
        let mut r = Rng(12345);
        for round in 0..3000 {
            let mut values: Vec<String> = (0..1 + r.under(6)).map(|_| {
                let len = 4 + r.under(5);
                r.of("aAb", len)
            }).collect();
            let longer = format!("{}{}", r.of("aAb", 3), values[0]);
            values.extend([longer, values[0].to_uppercase()]);
            let len = r.under(120);
            let text = r.of("aaAbb ", len);
            let mut naive = Vec::new();
            for at in 0..text.len() {
                for v in &values {
                    if text.as_bytes()[at..].starts_with(v.as_bytes()) {
                        naive.push(at..at + v.len());
                    }
                }
            }
            let f = filter(&values);
            let mut got = Vec::new();
            f.values_in(text.as_bytes(), &mut got);
            // merged as they are found: a long match that ends later takes in all the ranges it covers
            assert!(got.windows(2).all(|w| w[0].end < w[1].start) && got.iter().all(|r| !r.is_empty()), "round {round}: {got:?}");
            let mask = |ranges: &[Range<usize>]| (0..text.len()).map(|at| ranges.iter().any(|r| r.contains(&at))).collect::<Vec<_>>();
            assert_eq!(mask(&got), mask(&naive), "round {round}: {values:?} in {text:?}");
            assert_eq!(f.holds(text.as_bytes()), !naive.is_empty(), "round {round}");
        }
    }

    /// Text of one to four byte characters, marks, lone surrogates and the words of every scan, with a canary at every place.
    #[test]
    fn no_text_stops_the_filter_and_the_canary_goes_wherever_it_stands() {
        let canary = random(110, 24);
        let f = filter(std::slice::from_ref(&canary));
        const PIECES: &[&str] = &["é", "€", "😀", "e\u{301}", "\u{200b}", "\u{1b}", "\u{1b}[", "\u{1b}]", "\0", "\\", "\\u", "\\ud800", "\\udc00", "\\u00e9", "\"", "'", "{", "}", "[", "]", "=", ":", " ", "\n", "-", ".", "@", "/", "://", "token", "key", "--token", "eyJ", "-----BEGIN ", "-----END ", "PRIVATE KEY", "-----", "ghp_", "AKIA", "bearer", "9f", "QUJD"];
        let base = "é€😀e\u{301} \\ud800 token=\"x\" 😀";
        // each text with the form of the canary that stands in it
        let mut texts: Vec<(String, String)> = Vec::new();
        for x in [canary.clone(), STANDARD.encode(&canary), canary.bytes().map(|b| format!("{b:02x}")).collect()] {
            for at in (0..=base.len()).filter(|&at| base.is_char_boundary(at)) {
                texts.push((x.clone(), format!("{}{x}{}", &base[..at], &base[at..])));
            }
        }
        let placed = texts.len();
        let mut r = Rng(77);
        for _ in 0..4000 {
            let n = r.under(24);
            texts.push((canary.clone(), (0..n).map(|_| PIECES[r.under(PIECES.len())]).collect()));
        }
        for (x, text) in &texts {
            let out = f.text(text, r.under(48));
            for side in [&out.text, out.tail.as_ref().unwrap_or(&out.text)] {
                no_piece(side, &canary, text);
                no_piece(side, x, text);
            }
            f.clean(text);
            f.input(&json!({ text.clone(): [text, "--token", text] }), 32);
        }
        for (x, text) in &texts[..placed] {
            let out = f.clean(text);
            no_piece(&out, &canary, text);
            no_piece(&out, x, text);
        }
    }

    /// 1 MiB is the most the filter is given. A scan that read a passed byte again for each anchor would read it thousands of times.
    #[test]
    fn a_hostile_input_is_read_a_bounded_number_of_times() {
        const SIZE: usize = 1 << 20;
        let value = random(120, 8 * 1024);
        let f = filter(std::slice::from_ref(&value));
        let run = Rng(121).of("abcdefABCDEF0123456789", SIZE);
        let units = ["=", "eyJ", "\\", "password", "-----BEGIN ", "-----END ", "token: ", "password=", "--token ", "token='", "\"auth\": {", "\"key\": \"", "ghp_", "AKIA", "eyJ.", "://", "://:@", "bearer", "bearer ", "key ", "a.key.", "\u{1b}]", "\u{1b}[", "\u{1b}P", "\u{1b}(", "://a:b", "://a:x,", "key: |\n ", "key \\\n", "token='\n", "token=\"\\\"\n", "x' key='", "auth.rs:4 ", "key=a\"", "key**`", "\"--key\",", "\"--key\", \"-", "'--key' '-key' ", "\"--key\", \"-key\", ", "key:\"-\"", "--key -key ", "[--key, -key, ", "- --key\n", "-key\n", "-key\0", "-key\n'", "name: key\nvalue: '", "\"name\":\"key\",\"value\":\"", "name=key,value=", "key,value: |\n ", "value", "value\0", "name:key\0value", "+key: |\n x\n", "1- ", "1:", "'-key", "-key\"", "key\"'-", "--key\"--key\"", "key: |\n\r", "password=\"\"\"", "password: \"\"\"\n", "'''", " \n--key, "];
        let texts = units.iter().map(|u| u.repeat(SIZE / u.len())).chain([run, value[..value.len() - 1].repeat(SIZE / value.len())]);
        for text in texts {
            // for each view: a search for values and one for shapes, two walks for runs, four lengths of base64 and hex decoded and each
            // searched twice, the steps that make the view and map it back: 15 lengths, and as much again for the scans behind anchors
            let bound = 30 * views(&text).len() * text.len();
            BUDGET.set(VISITED.get() + bound);
            f.clean(&text);
        }
    }

    /// The wrapper of the name: bare, in marks, as a JSON key, as a flag, or a flag in a list with its value.
    #[derive(Clone, Copy, PartialEq, Debug)]
    enum Wrap {
        Bare,
        Double,
        Single,
        Tick,
        Stars,
        JsonKey,
        Flag,
        Strings,
        Words,
        /// A flag and its value as two items of a YAML list, bare and quoted.
        Listed,
        ListedStrings,
        /// `name` and `value`, `Key` and `Value` in JSON; the two on lines of their own as YAML and HCL write them.
        Pair,
        KeyPair,
        Lines,
    }

    /// Where the cell stands: a text, a string or a list item of a tool's input, the items of a list whose flag is the item before (also
    /// after another flag), a numbered view of a file, a diff.
    #[derive(Clone, Copy, PartialEq, Debug)]
    enum Place {
        Text,
        Field,
        Item,
        NextItem,
        AfterFlag,
        Numbered,
        Diff,
        NumberedDiff,
    }

    #[derive(Debug)]
    struct Cell {
        name: &'static str,
        wrap: Wrap,
        sep: &'static str,
        value: &'static str,
        place: Place,
    }

    const NAMES: [&str; 5] = ["password", "API_KEY", "apiKey", "db.auth_token", "passwords"];
    const WRAPS: [Wrap; 14] = [Wrap::Bare, Wrap::Double, Wrap::Single, Wrap::Tick, Wrap::Stars, Wrap::JsonKey, Wrap::Flag, Wrap::Strings, Wrap::Words, Wrap::Listed, Wrap::ListedStrings, Wrap::Pair, Wrap::KeyPair, Wrap::Lines];
    const SEPS: [&str; 10] = ["=", " = ", ":", ": ", "=>", " ", ", ", "\n", "\0", ": |\n  "];
    /// Each with the letters of two random words where `a` and `b` stand.
    const VALUES: [&str; 6] = ["plain", "operators", "quotes inside", "one quote", "leading dash", "digits"];
    const PLACES: [Place; 8] = [Place::Text, Place::Field, Place::Item, Place::NextItem, Place::AfterFlag, Place::Numbered, Place::Diff, Place::NumberedDiff];

    /// The cells that are no way to write anything: the rule that leaves them out.
    fn makes_sense(wrap: Wrap, sep: &str, place: Place) -> bool {
        // the item before is a flag, and the list itself separates it from its value
        if matches!(place, Place::NextItem | Place::AfterFlag) {
            return wrap == Wrap::Flag && sep == " ";
        }
        // only the arguments of a process are parted by NUL
        if sep == "\0" {
            return wrap == Wrap::Flag;
        }
        match wrap {
            // JSON has no other separator, a flag takes `=` or a blank, the items of a list are parted by a comma with or without a break
            Wrap::JsonKey => matches!(sep, ":" | ": "),
            Wrap::Flag => matches!(sep, "=" | " " | "\n" | "\0"),
            Wrap::Strings | Wrap::Words => matches!(sep, ", " | "\n"),
            Wrap::Listed | Wrap::ListedStrings => sep == "\n",
            Wrap::Pair | Wrap::KeyPair => matches!(sep, ":" | ": "),
            Wrap::Lines => matches!(sep, ":" | ": " | "=" | " = "),
            _ => true,
        }
    }

    /// The value and the random words in it: it is lost when none of them is left.
    fn value_of(kind: &str) -> (String, Vec<String>) {
        let (a, b) = (random(201, 7), random(202, 7));
        match kind {
            "plain" => (format!("{a}{b}"), vec![a, b]),
            "operators" => (format!("{a}&({b});x"), vec![a, b]),
            "quotes inside" => (format!("{a}\"{b}\"x"), vec![a, b]),
            "one quote" => (format!("{a}'{b}"), vec![a, b]),
            "leading dash" => (format!("-{a}{b}"), vec![a, b]),
            _ => ("90817263".into(), vec!["90817263".into()]),
        }
    }

    /// What the filter leaves of the cell.
    fn left_of(f: &Filter, c: &Cell) -> String {
        let (value, _) = value_of(c.value);
        let string = |s: &str| serde_json::to_string(s).unwrap();
        let (name, sep) = (c.name, c.sep);
        let text = match c.wrap {
            Wrap::Bare => format!("{name}{sep}{value}"),
            Wrap::Double => format!("\"{name}\"{sep}{value}"),
            Wrap::Single => format!("'{name}'{sep}{value}"),
            Wrap::Tick => format!("`{name}`{sep}{value}"),
            Wrap::Stars => format!("**{name}**{sep}{value}"),
            Wrap::JsonKey => format!("{{\"{name}\"{sep}{}, \"n\": 1}}", string(&value)),
            Wrap::Flag => format!("--{name}{sep}{value}"),
            Wrap::Strings => format!("[\"--{name}\",{}{}]", &sep[sep.len() - 1..], string(&value)),
            Wrap::Words => format!("args: [--{name},{}{value}]", &sep[sep.len() - 1..]),
            Wrap::Listed => format!("  - --{name}{sep}  - {value}"),
            Wrap::ListedStrings => format!("  - \"--{name}\"{sep}  - {}", string(&value)),
            Wrap::Pair => format!("{{\"name\"{sep}\"{name}\", \"value\"{sep}{}, \"n\": 1}}", string(&value)),
            Wrap::KeyPair => format!("{{\"Key\"{sep}\"{name}\",\n \"Value\"{sep}{}}}", string(&value)),
            Wrap::Lines if sep.contains('=') => format!("name{sep}\"{name}\"\nvalue{sep}{}", string(&value)),
            Wrap::Lines => format!("- name{sep}{name}\n  value{sep}{value}"),
        };
        let input = |v: Value| f.input(&v, usize::MAX).text;
        let flag = format!("--{name}");
        match c.place {
            Place::Text => f.clean(&text),
            Place::Field => input(json!({ "note": text })),
            Place::Item => input(json!({ "args": ["x", text] })),
            Place::NextItem => input(json!({ "args": [flag, value] })),
            Place::AfterFlag => input(json!({ "args": ["--auth-x", flag, value] })),
            Place::Numbered => f.clean(&text.split('\n').enumerate().map(|(n, line)| format!("  {}\t{line}", 12 + n)).collect::<Vec<_>>().join("\n")),
            Place::Diff => f.clean(&text.split('\n').map(|line| format!("+{line}")).collect::<Vec<_>>().join("\n")),
            Place::NumberedDiff => f.clean(&text.split('\n').enumerate().map(|(n, line)| format!("  {}\t+    {line}", 12 + n)).collect::<Vec<_>>().join("\n")),
        }
    }

    fn cells() -> Vec<Cell> {
        let mut out = Vec::new();
        for name in NAMES {
            for wrap in WRAPS {
                for sep in SEPS {
                    for place in PLACES.into_iter().filter(|&place| makes_sense(wrap, sep, place)) {
                        out.extend(VALUES.map(|value| Cell { name, wrap, sep, value, place }));
                    }
                }
            }
        }
        out
    }
    /// A group of cells, by what they are.
    type Group = (&'static str, fn(&Cell) -> bool);

    /// What the filter does not read, pinned: every cell of a group keeps its value, and every other cell loses it.
    const LIMITS: [Group; 2] = [
        // prose, `.netrc`, a pair of arguments, a YAML value on the next line: no `=` or `:` says the word after the name is its value
        ("no `=` or `:` after a name that is no flag", |c| matches!(c.wrap, Wrap::Bare | Wrap::Double | Wrap::Single | Wrap::Tick | Wrap::Stars) && matches!(c.sep, " " | ", " | "\n")),
        // `tokens: 1200`; a block is read whole, digits or not
        ("digits under a plural name are a count", |c| c.value == "digits" && c.name == "passwords" && c.sep != ": |\n  "),
    ];

    /// Each review round found one more way of writing that was read, so the cells are made by a product, not thought of one by one.
    #[test]
    fn every_way_of_writing_a_name_and_its_value_loses_it_or_is_a_known_limit() {
        let f = filter(&[]);
        let all = cells();
        assert!(all.len() > 8000);
        let (mut wrong, mut met) = (Vec::new(), [0usize; LIMITS.len()]);
        for c in &all {
            let (_, words) = value_of(c.value);
            let left = left_of(&f, c);
            let kept = words.iter().any(|w| left.contains(w.as_str()));
            let mut known = false;
            for (n, (_, holds)) in met.iter_mut().zip(LIMITS) {
                if holds(c) {
                    (*n, known) = (*n + 1, true);
                }
            }
            if kept != known {
                wrong.push(format!("{} {c:?}: {left:?}", if kept { "read" } else { "lost, but pinned as a limit:" }));
            }
        }
        assert!(wrong.is_empty(), "{} of {} cells\n{}", wrong.len(), all.len(), wrong[..wrong.len().min(20)].join("\n"));
        assert!(met.iter().all(|&n| n > 0), "a limit with no cell: {met:?}");
        println!("GRID {} cells, limits {met:?}", all.len());
    }

    /// Units made at random from what the rules read, repeated: each quadratic scan was found with a unit nobody had thought of.
    #[test]
    fn no_unit_made_of_the_pieces_of_the_rules_is_read_past_the_bound() {
        const PIECES: &[&str] = &["key", "password", "-key", "--token", "name", "value", "\"", "'", "`", "**", "=", ":", ",", " ", "\t", "\n", "\r", "|", ">", "-", "- ", "+", "#", "\\", "{", "}", "[", "]", "\"\"\"", "12\t", "13-", "7:", "\0", "x", "9", "://", "@", "/", ".", "bearer ", "eyJ", "ghp_", "-----BEGIN ", "\u{1b}[", "\u{200b}", "name: key", "value: ", "value=", "\"value\":", "name: key\nvalue: x\n", "\n+  value: ", "/key", "\n13-"];
        const SIZE: usize = 2 << 10;
        let f = filter(&[]);
        let mut r = Rng(31);
        for _ in 0..UNITS {
            let unit: String = (0..1 + r.under(6)).map(|_| PIECES[r.under(PIECES.len())]).collect();
            let text = unit.repeat(SIZE / unit.len());
            let bound = 30 * views(&text).len() * text.len();
            let before = VISITED.get();
            f.clean(&text);
            assert!(VISITED.get() - before <= bound, "{unit:?}: {} bytes read for {}", VISITED.get() - before, text.len());
        }
    }
    const UNITS: usize = 2000;

    /// D2: what the lints do not see. A panic here would end every run and terminal of the host.
    #[test]
    fn the_sources_of_a_record_call_nothing_that_can_panic_unseen() {
        const WORDS: [&str; 7] = ["split_at", "split_off", "drain(", "truncate(", "replace_range", "copy_from_slice", "thread::spawn"];
        let found = |code: &str| WORDS.iter().filter(|w| code.contains(*w)).copied().collect::<Vec<_>>();
        // a checkout on Windows may end its lines with CR LF
        let source = include_str!("redact.rs").replace("\r\n", "\n");
        let code = source.split("\n#[cfg(test)]\nmod tests {").next().unwrap();
        assert!(code.len() < source.len() && code.contains("pub struct Filter"), "the part that ships was read");
        assert_eq!(found(code), Vec::<&str>::new());
        assert_eq!(found("a.truncate(1); std::thread::spawn(f)"), ["truncate(", "thread::spawn"], "the control");
    }

    #[test]
    fn a_cut_leaves_no_part_of_a_value_and_one_across_it_reads_as_hidden() {
        // put together here, so that no file holds it
        let value = ["zq", "canary", "cut", "91b7"].join("-");
        let filter = Filter::new(std::slice::from_ref(&value)).unwrap();
        let text = format!("before {value} after é end");
        let (at, end) = (7, 7 + value.len());
        for from in 0..=text.len() + 1 {
            let kept = filter.tail(&text, from);
            let whole = from.min(text.len());
            let expected = if whole <= at {
                format!("{}*** after é end", &text[whole..at])
            } else if whole < end {
                "*** after é end".to_string()
            } else {
                text[text.ceil_char_boundary(whole)..].to_string()
            };
            assert_eq!(kept, expected, "from {from}");
        }
    }
}
