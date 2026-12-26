//! What waits for a terminal that is behind (IKE-419, docs/terminal-output-spec.md 10): one `Backlog` for each attach whose client
//! confirms marks (`Attach::window`). Such a client is sent at most `WINDOW` of text it has not confirmed. The rest waits here, and past
//! a limit the oldest is skipped: of it only the sequences that set how a terminal behaves, or ask it something, are kept. What waits
//! holds titles, links and the program's text: none of it goes into a log or an error.

use crate::host_proto::{Event, Frame, OUTPUT_CHUNK};
use std::collections::{BTreeMap, HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

/// How much text a client may hold unconfirmed.
pub const WINDOW: u64 = 1 << 20;
/// A mark follows each this much text, well inside the window.
const MARK_EVERY: u64 = 256 << 10;
/// The limits of the page's own skip (`src/lib/termFeed.ts`), here in bytes.
const SKIP_AT: usize = 16 << 20;
const KEEP: usize = 4 << 20;
const WAIT_MAX: usize = 32 << 20;
/// How much more must arrive before a skip that found no place to cut looks again.
const RETRY: usize = 1 << 20;
/// A mark with no answer for this long is said again.
const REPEAT: Duration = Duration::from_secs(5);
/// The state of a skip fits one frame however it is escaped.
const STATE_MAX: usize = OUTPUT_CHUNK;
const COLOURS_MAX: usize = 64;
const OTHERS_MAX: usize = 1000;
/// A longer CSI or string is not one that sets a mode, a colour or a title. In UTF-16 units, as the page counts.
const CSI_MAX: usize = 256;
const STRING_MAX: usize = 4096;
const OSC_KEPT: [&str; 12] = ["0", "1", "2", "4", "8", "10", "11", "12", "104", "110", "111", "112"];
/// Of these only the last one counts, whatever it says: the titles and the open link.
const OSC_ONE: [&str; 4] = ["0", "1", "2", "8"];

/// The numbers of marks come from one counter of the process, so an answer to an earlier attach means nothing to a new one.
static MARKS: AtomicU64 = AtomicU64::new(1);

#[derive(Default, Clone, Copy, PartialEq)]
enum At {
    #[default]
    Ground,
    Esc,
    /// After ESC and an intermediate.
    Inter,
    Csi,
    /// Inside a string sequence.
    Str,
}

/// Follows the escape sequences of a stream as xterm reads them, fed in any split. It is `skippedState` of `src/lib/termFeed.ts`;
/// `skip_fixtures.json` holds the two together.
#[derive(Default)]
struct Scanner {
    at: At,
    intro: char,
    /// What the open sequence has after its introducer.
    body: String,
    units: usize,
    long: bool,
    /// The sequence last read, put together; reused, so that reading many allocates nothing.
    seq: String,
}

impl Scanner {
    fn ground(&self) -> bool {
        self.at == At::Ground
    }

    /// Reads `text`; with `into`, the whole sequences that set something or ask something are kept there.
    fn read(&mut self, text: &str, mut into: Option<&mut Kept>) {
        let mut rest = text;
        loop {
            match self.at {
                At::Ground => match rest.find('\x1b') {
                    Some(i) => rest = &rest[i..],
                    None => return,
                },
                At::Str => {
                    let end = rest.find(|c: char| c < ' ' || ('\u{80}'..='\u{9f}').contains(&c)).unwrap_or(rest.len());
                    if into.is_some() {
                        self.add(&rest[..end], STRING_MAX);
                    }
                    rest = &rest[end..];
                }
                _ => {}
            }
            let mut chars = rest.chars();
            let Some(c) = chars.next() else { return };
            let one = &rest[..c.len_utf8()];
            rest = chars.as_str();
            match (self.at, c) {
                (at, '\x1b') => {
                    // xterm ends a string at any ESC, with success
                    if at == At::Str {
                        self.string(into.as_deref_mut());
                    }
                    self.at = At::Esc;
                    self.body.clear();
                    (self.units, self.long) = (0, false);
                }
                (_, '\x18' | '\x1a' | '\u{80}'..='\u{9f}') => self.at = At::Ground,
                (At::Str, '\x07') if self.intro == ']' => {
                    self.string(into.as_deref_mut());
                    self.at = At::Ground;
                }
                // other control codes are ignored in a string
                (At::Str, _) => {}
                (_, c) if c < ' ' || c == '\x7f' => {}
                (_, c) if !c.is_ascii() => self.at = At::Ground,
                (At::Csi, '@'..='~') => {
                    if !self.long
                        && let Some(kept) = into.as_deref_mut()
                    {
                        self.csi(c, kept);
                    }
                    self.at = At::Ground;
                }
                (At::Csi, _) => self.add(one, CSI_MAX),
                (At::Esc | At::Inter, ' '..='/') => {
                    self.add(one, CSI_MAX);
                    self.at = At::Inter;
                }
                (At::Inter, _) => {
                    if !self.long
                        && self.body.starts_with(['(', ')', '*', '+'])
                        && let Some(kept) = into.as_deref_mut()
                    {
                        self.escape(c, kept);
                    }
                    self.at = At::Ground;
                }
                (At::Esc, '[') => self.at = At::Csi,
                (At::Esc, ']' | 'P' | 'X' | '^' | '_') => {
                    self.intro = c;
                    self.at = At::Str;
                }
                (At::Esc, _) => {
                    if "=>c".contains(c)
                        && let Some(kept) = into.as_deref_mut()
                    {
                        self.escape(c, kept);
                    }
                    self.at = At::Ground;
                }
                (At::Ground, _) => {}
            }
        }
    }

    fn add(&mut self, text: &str, max: usize) {
        if self.long {
            return;
        }
        self.units += text.chars().map(char::len_utf16).sum::<usize>();
        if self.units > max {
            self.long = true;
        } else {
            self.body.push_str(text);
        }
    }

    fn put_together(&mut self, introducer: &str, end: &str) {
        self.seq.clear();
        for part in ["\x1b", introducer, &self.body, end] {
            self.seq.push_str(part);
        }
    }

    fn escape(&mut self, last: char, kept: &mut Kept) {
        let full_reset = self.body.is_empty() && last == 'c';
        self.put_together("", last.encode_utf8(&mut [0; 4]));
        if full_reset {
            kept.in_order(&self.seq);
        } else {
            kept.other(&self.seq, &self.seq);
        }
    }

    fn csi(&mut self, last: char, kept: &mut Kept) {
        self.put_together("[", last.encode_utf8(&mut [0; 4]));
        let body = self.body.as_str();
        let of = |extra: &[u8]| body.bytes().all(|b| b.is_ascii_digit() || extra.contains(&b));
        if last == 'm' && of(b";:") {
            let after_zeros = body.trim_start_matches('0');
            kept.colour(&self.seq, after_zeros.is_empty() || after_zeros.starts_with(';'));
        } else if last == 'r' && of(b";") {
            let mut numbers = body.split(';').map(|p| if p.is_empty() { 0 } else { p.parse().unwrap_or(u64::MAX) });
            let (top, bottom) = (numbers.next().unwrap_or(0), numbers.next().unwrap_or(0));
            // else xterm ignores it
            if bottom == 0 || bottom > top.max(1) {
                kept.in_order(&self.seq);
            }
        } else if "hlmrnc".contains(last) || (last == 'q' && body.ends_with(' ')) || (last == 'p' && body.ends_with(['!', '$'])) {
            if body == "!" || (matches!(last, 'h' | 'l') && moves_screens(body)) {
                kept.in_order(&self.seq);
            } else {
                kept.other(&self.seq, &self.seq);
            }
        }
    }

    /// The end of a string sequence.
    fn string(&mut self, into: Option<&mut Kept>) {
        let Some(kept) = into else { return };
        if self.long {
            return;
        }
        if self.intro == ']' {
            let number = self.body.split(';').next().unwrap_or_default();
            let Some(number) = OSC_KEPT.iter().copied().find(|n| *n == number) else { return };
            self.put_together("]", "\x07");
            if OSC_ONE.contains(&number) {
                kept.other(&format!("]{number}"), &self.seq);
            } else {
                kept.other(&self.seq, &self.seq);
            }
        } else if self.intro == 'P' && self.body.starts_with("$q") {
            self.put_together("P", "\x1b\\");
            kept.other(&self.seq, &self.seq);
        }
    }
}

/// Whether `CSI <body> h` or `l` goes to the other screen or back.
fn moves_screens(body: &str) -> bool {
    body.strip_prefix('?').is_some_and(|numbers| numbers.split(';').all(|n| n.bytes().all(|b| b.is_ascii_digit())) && numbers.split(';').any(|n| matches!(n, "47" | "1047" | "1049")))
}

/// The sequences kept of skipped text, each under the place of its last occurrence: of equal ones only the last stays. Those that move
/// between screens, set a region or reset stay in their order, since the page follows both screens through them: one of them goes only
/// when it is equal to the one before it among them.
/// ponytail: at most `COLOURS_MAX` colours, `OTHERS_MAX` others and `STATE_MAX` bytes, the newest; the oldest go, whole.
#[derive(Default)]
struct Kept {
    colours: BTreeMap<u64, String>,
    /// (key, sequence); no key for one kept in order.
    others: BTreeMap<u64, (String, String)>,
    places: HashMap<String, u64>,
    next: u64,
    last_in_order: u64,
    bytes: usize,
}

impl Kept {
    /// Whether `text` is what was kept last: keeping it again changes nothing, also for a colour reset.
    fn newest_is(&self, text: &str) -> bool {
        let Some(at) = self.next.checked_sub(1) else { return false };
        self.colours.get(&at).or_else(|| self.others.get(&at).map(|o| &o.1)).is_some_and(|t| t == text)
    }

    fn place(&mut self, key: &str, text: &str) -> u64 {
        let at = self.next;
        self.next += 1;
        self.bytes += text.len();
        if !key.is_empty() {
            self.places.insert(key.to_string(), at);
        }
        at
    }

    fn colour(&mut self, text: &str, reset: bool) {
        if self.newest_is(text) {
            return;
        }
        if reset {
            // what came before it no longer counts
            while !self.colours.is_empty() {
                self.drop_colour();
            }
        } else if let Some(at) = self.places.remove(text)
            && let Some(old) = self.colours.remove(&at)
        {
            self.bytes -= old.len();
        }
        let at = self.place(text, text);
        self.colours.insert(at, text.to_string());
        self.cap();
    }

    fn other(&mut self, key: &str, text: &str) {
        if self.newest_is(text) {
            return;
        }
        if let Some(at) = self.places.remove(key)
            && let Some((_, old)) = self.others.remove(&at)
        {
            self.bytes -= old.len();
        }
        let at = self.place(key, text);
        self.others.insert(at, (key.to_string(), text.to_string()));
        self.cap();
    }

    fn in_order(&mut self, text: &str) {
        if self.newest_is(text) {
            return;
        }
        if self.others.get(&self.last_in_order).is_some_and(|(key, t)| key.is_empty() && t == text) {
            self.others.remove(&self.last_in_order);
            self.bytes -= text.len();
        }
        let at = self.place("", text);
        self.last_in_order = at;
        self.others.insert(at, (String::new(), text.to_string()));
        self.cap();
    }

    fn drop_colour(&mut self) {
        if let Some((_, text)) = self.colours.pop_first() {
            self.bytes -= text.len();
            self.places.remove(&text);
        }
    }

    fn drop_other(&mut self) {
        if let Some((_, (key, text))) = self.others.pop_first() {
            self.bytes -= text.len();
            self.places.remove(&key);
        }
    }

    fn cap(&mut self) {
        while self.colours.len() > COLOURS_MAX {
            self.drop_colour();
        }
        while self.others.len() > OTHERS_MAX {
            self.drop_other();
        }
        while self.bytes > STATE_MAX {
            let first_colour = self.colours.first_key_value().map(|(at, _)| *at);
            match (first_colour, self.others.first_key_value().map(|(at, _)| *at)) {
                (Some(colour), Some(other)) if colour < other => self.drop_colour(),
                (Some(_), None) => self.drop_colour(),
                (_, Some(_)) => self.drop_other(),
                (None, None) => return,
            }
        }
    }

    fn state(&self) -> String {
        let mut all: Vec<(u64, &str)> = self.colours.iter().map(|(at, t)| (*at, t.as_str())).chain(self.others.iter().map(|(at, o)| (*at, o.1.as_str()))).collect();
        all.sort_unstable_by_key(|(at, _)| *at);
        all.into_iter().map(|(_, t)| t).collect()
    }
}

/// Text that waits: pieces that follow each other, joined up to `OUTPUT_CHUNK`.
struct Piece {
    seq: u64,
    end: u64,
    text: String,
    /// The last place in it with no sequence open, as far as the ends of the pieces show: (byte of `text`, `seq` there).
    clean: Option<(usize, u64)>,
}

impl Piece {
    fn ends_clean(&self) -> bool {
        self.clean.is_some_and(|(at, _)| at == self.text.len())
    }
}

/// Skipped text waiting to be told.
#[derive(Default)]
struct Gap {
    seq: Option<u64>,
    end: u64,
    bytes: u64,
    /// Whether it ends with no sequence open; else what arrives still belongs to it.
    clean: bool,
    scanner: Scanner,
    kept: Kept,
}

impl Gap {
    fn take(&mut self, seq: u64, end: u64, text: &str) {
        self.seq.get_or_insert(seq);
        self.end = end;
        self.bytes += text.len() as u64;
        self.scanner.read(text, Some(&mut self.kept));
    }

    /// Puts what a later gap holds after this one.
    fn merge(&mut self, later: Gap) {
        self.scanner = Scanner::default();
        self.scanner.read(&later.kept.state(), Some(&mut self.kept));
        // what follows goes on from where the later one stood
        self.scanner = later.scanner;
        (self.end, self.clean) = (later.end, later.clean);
        self.bytes += later.bytes;
    }
}

/// The entries a skip took out of the queue, not read yet: reading them needs no lock.
struct Skip(Vec<Item>);

impl Skip {
    /// One gap of them all, in their order.
    fn read(self) -> Box<Gap> {
        let mut gap: Box<Gap> = Box::default();
        for item in self.0 {
            match item {
                Item::Text(p) => {
                    gap.clean = p.ends_clean();
                    gap.take(p.seq, p.end, &p.text);
                }
                Item::Gap(old) if gap.seq.is_none() => gap = old,
                Item::Gap(old) => gap.merge(*old),
                Item::Other(_) => {}
            }
        }
        gap
    }
}

enum Item {
    Text(Piece),
    Gap(Box<Gap>),
    /// An exit or a state: no text, never skipped.
    Other(Box<Event>),
}

/// What became of the attach.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Fate {
    Live,
    /// Ended: it sends nothing more, and may leave the connection's list.
    Done,
    /// The connection is not the Desktop any more: the session is to be detached.
    Refused,
}

pub struct Backlog {
    session: String,
    out: mpsc::Sender<Frame>,
    proven: Arc<AtomicBool>,
    /// Where the stream stands after all that arrived.
    scanner: Scanner,
    queue: VecDeque<Item>,
    /// Bytes of text in `queue`.
    waiting: usize,
    next_skip: usize,
    /// A gap in `queue` still takes what arrives.
    open_gap: bool,
    /// Bytes of text handed to the writer, confirmed, and handed when the newest mark was made.
    sent: u64,
    confirmed: u64,
    marked: u64,
    /// Marks sent and not confirmed: (number, `sent` then).
    marks: VecDeque<(u64, u64)>,
    marked_at: Instant,
    /// Whether what was last handed over ended with no sequence open.
    sent_clean: bool,
    ended: bool,
}

impl Backlog {
    pub fn new(session: &str, out: mpsc::Sender<Frame>, proven: Arc<AtomicBool>, now: Instant) -> Backlog {
        Backlog {
            session: session.to_string(),
            out,
            proven,
            scanner: Scanner::default(),
            queue: VecDeque::new(),
            waiting: 0,
            next_skip: SKIP_AT,
            open_gap: false,
            sent: 0,
            confirmed: 0,
            marked: 0,
            marks: VecDeque::new(),
            marked_at: now,
            sent_clean: true,
            ended: false,
        }
    }

    /// Takes the next event of the session and hands on what the window lets through; for the attach's thread alone. The text of a skip
    /// is read with the lock let go, so a `Seen`, and with it the connection's loop, does not wait for that.
    pub fn feed(shared: &Mutex<Backlog>, event: Event, now: Instant) -> Fate {
        let (fate, skip) = shared.lock().unwrap().push(event, now);
        let Some(skip) = skip else { return fate };
        let read = skip.read();
        shared.lock().unwrap().put_back(read, now)
    }

    /// `feed` under the lock. A skip it returns is to be read and put back before the next event.
    fn push(&mut self, event: Event, now: Instant) -> (Fate, Option<Skip>) {
        if self.ended {
            return (Fate::Done, None);
        }
        if !self.proven.load(Ordering::SeqCst) {
            self.end();
            return (Fate::Refused, None);
        }
        let exit = matches!(event, Event::Exit { .. });
        let mut skip = None;
        match event {
            Event::Output { seq, end, text, .. } => skip = self.add(seq, end, text, now),
            other => {
                if exit {
                    // a stream that stopped inside a sequence: the gap takes no more
                    self.open_gap = false;
                    for item in &mut self.queue {
                        if let Item::Gap(gap) = item {
                            gap.clean = true;
                        }
                    }
                }
                self.queue.push_back(Item::Other(Box::new(other)));
            }
        }
        let fate = self.release(now);
        // the window is still shut: the newest mark, or its answer, may be lost
        if fate == Fate::Live
            && !self.window_open()
            && (exit || now.saturating_duration_since(self.marked_at) >= REPEAT)
            && let Some(&(n, _)) = self.marks.back()
        {
            self.send(Event::Mark { session: self.session.clone(), n });
            self.marked_at = now;
        }
        (fate, skip)
    }

    /// The skip has been read and takes its place. Nothing of it stays when the backlog ended meanwhile.
    fn put_back(&mut self, read: Box<Gap>, now: Instant) -> Fate {
        if let Some(place) = self.queue.iter_mut().find(|item| matches!(item, Item::Gap(_))) {
            *place = Item::Gap(read);
        }
        self.release(now)
    }

    /// The client has all that was sent before mark `n`. A number this backlog did not send, or has had confirmed, does nothing.
    pub fn seen(&mut self, n: u64, now: Instant) -> Fate {
        if let Some(i) = self.marks.iter().position(|(mark, _)| *mark == n)
            && let Some((_, sent)) = self.marks.drain(..=i).next_back()
        {
            self.confirmed = sent;
        }
        self.release(now)
    }

    /// Drops what waits; nothing is sent from here on.
    pub fn end(&mut self) {
        self.ended = true;
        self.queue = VecDeque::new();
        self.marks.clear();
        self.waiting = 0;
    }

    fn window_open(&self) -> bool {
        self.sent - self.confirmed < WINDOW
    }

    fn send(&mut self, event: Event) {
        // no writer: the connection is gone
        if self.out.send(Frame::Evt(event)).is_err() {
            self.end();
        }
    }

    /// `bytes` of text were handed over.
    fn count(&mut self, bytes: usize, now: Instant) {
        self.sent += bytes as u64;
        if self.sent - self.marked >= MARK_EVERY && !self.ended {
            let n = MARKS.fetch_add(1, Ordering::Relaxed);
            self.marked = self.sent;
            self.marks.push_back((n, self.sent));
            self.marked_at = now;
            self.send(Event::Mark { session: self.session.clone(), n });
        }
    }

    fn text(&mut self, seq: u64, end: u64, text: String, now: Instant) {
        let bytes = text.len();
        self.send(Event::Output { session: self.session.clone(), seq, end, text });
        self.count(bytes, now);
    }

    /// Hands over what waits while the window is open. The one way text leaves, so the key is asked about here.
    fn release(&mut self, now: Instant) -> Fate {
        loop {
            if !self.proven.load(Ordering::SeqCst) {
                self.end();
                return Fate::Refused;
            }
            match self.queue.front() {
                None => break,
                Some(Item::Text(_) | Item::Gap(_)) if !self.window_open() => break,
                Some(Item::Gap(gap)) if !gap.clean => break,
                Some(_) => {}
            }
            match self.queue.pop_front() {
                Some(Item::Text(p)) => {
                    self.waiting -= p.text.len();
                    self.sent_clean = p.ends_clean();
                    self.text(p.seq, p.end, p.text, now);
                }
                Some(Item::Gap(gap)) => {
                    // the page ends what its terminal has open before it writes the state
                    self.sent_clean = true;
                    let state = gap.kept.state();
                    let bytes = state.len();
                    self.send(Event::Skipped { session: self.session.clone(), seq: gap.seq.unwrap_or(gap.end), end: gap.end, bytes: gap.bytes, state });
                    self.count(bytes, now);
                }
                Some(Item::Other(event)) => self.send(*event),
                None => break,
            }
        }
        // not after an exit with all sent: a child left running may print on, and that needs its `Seen` as before
        if self.ended { Fate::Done } else { Fate::Live }
    }

    fn add(&mut self, seq: u64, end: u64, text: String, now: Instant) -> Option<Skip> {
        self.scanner.read(&text, None);
        let clean = self.scanner.ground();
        // nothing waits and the window is open: at once and alone, so typing is as fast as before
        if self.queue.is_empty() && self.window_open() {
            self.sent_clean = clean;
            self.text(seq, end, text, now);
            return None;
        }
        if self.open_gap
            && let Some(gap) = self.queue.iter_mut().find_map(|item| if let Item::Gap(gap) = item { Some(gap) } else { None })
        {
            gap.take(seq, end, &text);
            gap.clean = clean;
            self.open_gap = !clean;
            return None;
        }
        let len = text.len();
        self.waiting += len;
        match self.queue.back_mut() {
            Some(Item::Text(p)) if p.text.len() + len <= OUTPUT_CHUNK => {
                p.text.push_str(&text);
                p.end = end;
                if clean {
                    p.clean = Some((p.text.len(), end));
                }
            }
            _ => {
                let mut joined = String::with_capacity(len.max(OUTPUT_CHUNK));
                joined.push_str(&text);
                self.queue.push_back(Item::Text(Piece { seq, end, text: joined, clean: clean.then_some((len, end)) }));
            }
        }
        if self.waiting <= SKIP_AT {
            self.next_skip = SKIP_AT;
            return None;
        }
        if self.waiting <= self.next_skip && self.waiting <= WAIT_MAX {
            return None;
        }
        // with no clean place to cut and too much waiting: all of it goes, and what follows too, until a piece ends clean
        let cut = self.cut().filter(|&(from, to)| self.waiting - self.bytes_in(from, to) <= WAIT_MAX);
        let range = cut.or_else(|| (self.waiting > WAIT_MAX).then(|| (0, self.queue.len() - 1)));
        let skip = range.map(|(from, to)| self.take(from, to));
        self.next_skip = SKIP_AT.max(self.waiting + RETRY);
        skip
    }

    /// Splits the piece at `i` at its clean end, when text follows it there.
    fn split(&mut self, i: usize) {
        let Some(Item::Text(p)) = self.queue.get_mut(i) else { return };
        let Some((at, seq)) = p.clean.filter(|(at, _)| *at < p.text.len()) else { return };
        let rest = Piece { seq, end: p.end, text: p.text.split_off(at), clean: None };
        p.end = seq;
        self.queue.insert(i + 1, Item::Text(rest));
    }

    /// What to skip: from the waiting gap, or the first clean end, to the last clean end that still leaves `KEEP`.
    fn cut(&mut self) -> Option<(usize, usize)> {
        let from = match self.queue.iter().position(|item| matches!(item, Item::Gap(_))) {
            Some(gap) => gap,
            None if self.sent_clean => 0,
            None => {
                let first = self.queue.iter().position(|item| matches!(item, Item::Text(p) if p.clean.is_some()))?;
                self.split(first);
                first + 1
            }
        };
        let mut after = 0;
        for i in (from..self.queue.len()).rev() {
            let Item::Text(p) = &self.queue[i] else { continue };
            if p.clean.is_some_and(|(at, _)| after + p.text.len() - at >= KEEP) {
                self.split(i);
                return Some((from, i));
            }
            after += p.text.len();
        }
        None
    }

    fn bytes_in(&self, from: usize, to: usize) -> usize {
        self.queue.range(from..=to).map(|item| if let Item::Text(p) = item { p.text.len() } else { 0 }).sum()
    }

    /// Takes the entries `from` to `to` out, to be read as one gap. A gap with nothing in it holds their place, and nothing from there on
    /// is handed over until the read one is there. What is not text stays, after it.
    fn take(&mut self, from: usize, to: usize) -> Skip {
        self.waiting -= self.bytes_in(from, to);
        let (others, taken): (Vec<Item>, Vec<Item>) = self.queue.drain(from..=to).partition(|item| matches!(item, Item::Other(_)));
        self.open_gap = !match taken.last() {
            Some(Item::Text(p)) => p.ends_clean(),
            Some(Item::Gap(gap)) => gap.clean,
            _ => false,
        };
        for (i, item) in std::iter::once(Item::Gap(Box::default())).chain(others).enumerate() {
            self.queue.insert(from + i, item);
        }
        Skip(taken)
    }
}

/// The backlogs of one connection by session, shared by its loop and the threads of its attaches. The list's lock is never held while
/// a backlog's is taken.
#[derive(Default, Clone)]
pub struct Backlogs(Arc<Mutex<HashMap<String, Arc<Mutex<Backlog>>>>>);

impl Backlogs {
    /// The backlog of a new attach. The one of the attach before has been ended (`end`).
    pub fn open(&self, session: &str, out: mpsc::Sender<Frame>, proven: Arc<AtomicBool>) -> Arc<Mutex<Backlog>> {
        let backlog = Arc::new(Mutex::new(Backlog::new(session, out, proven, Instant::now())));
        self.0.lock().unwrap().insert(session.to_string(), backlog.clone());
        backlog
    }

    pub fn get(&self, session: &str) -> Option<Arc<Mutex<Backlog>>> {
        self.0.lock().unwrap().get(session).cloned()
    }

    /// Ends the session's backlog and takes it off the list.
    pub fn end(&self, session: &str) {
        let old = self.0.lock().unwrap().remove(session);
        if let Some(old) = old {
            old.lock().unwrap().end();
        }
    }

    /// Ends all of them; the sessions they were of.
    pub fn end_all(&self) -> Vec<String> {
        let all: Vec<_> = self.0.lock().unwrap().drain().collect();
        all.into_iter()
            .map(|(session, backlog)| {
                backlog.lock().unwrap().end();
                session
            })
            .collect()
    }

    /// Takes `own` off the list, not one that took its place.
    pub fn leave(&self, session: &str, own: &Arc<Mutex<Backlog>>) {
        let mut list = self.0.lock().unwrap();
        if list.get(session).is_some_and(|b| Arc::ptr_eq(b, own)) {
            list.remove(session);
        }
    }

    #[cfg(test)]
    pub fn count(&self) -> usize {
        self.0.lock().unwrap().len()
    }
}

#[cfg(test)]
#[path = "backlog_tests.rs"]
mod tests;
