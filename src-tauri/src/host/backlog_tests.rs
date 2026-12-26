//! `Backlog` alone, with a list as its output. The time is given: no test waits for a clock.

use super::*;

const MB: usize = 1 << 20;

struct Alone {
    backlog: Backlog,
    out: mpsc::Receiver<Frame>,
    proven: Arc<AtomicBool>,
    now: Instant,
    seq: u64,
    given: u64,
    /// The longest a push or a put back held the backlog.
    held: Duration,
}

impl Alone {
    fn new() -> Alone {
        let (tx, out) = mpsc::channel();
        let proven = Arc::new(AtomicBool::new(true));
        let now = Instant::now();
        Alone { backlog: Backlog::new("s", tx, proven.clone(), now), out, proven, now, seq: 0, given: 0, held: Duration::ZERO }
    }

    /// As `Backlog::feed`, with the time under the lock measured.
    fn push(&mut self, event: Event) -> Fate {
        let start = Instant::now();
        let (fate, skip) = self.backlog.push(event, self.now);
        self.held = self.held.max(start.elapsed());
        let Some(skip) = skip else { return fate };
        let read = skip.read();
        let start = Instant::now();
        let fate = self.backlog.put_back(read, self.now);
        self.held = self.held.max(start.elapsed());
        fate
    }

    fn put(&mut self, text: impl Into<String>) -> Fate {
        let text = text.into();
        let (seq, len) = (self.seq, text.len() as u64);
        (self.seq, self.given) = (seq + len, self.given + len);
        self.push(Event::Output { session: "s".into(), seq, end: seq + len, text })
    }

    /// One window's worth, so that what follows waits.
    fn shut() -> Alone {
        let mut a = Alone::new();
        a.put("x".repeat(MB));
        a
    }

    fn exit(&mut self) -> Fate {
        self.push(Event::Exit { session: "s".into(), code: Some(0), signal: None })
    }

    fn got(&self) -> Vec<Event> {
        self.out
            .try_iter()
            .map(|frame| match frame {
                Frame::Evt(event) => event,
                _ => panic!("only events"),
            })
            .collect()
    }

    /// Confirms every mark until nothing more comes; everything that was handed over.
    fn drain(&mut self) -> Vec<Event> {
        let mut all = Vec::new();
        loop {
            let got = self.got();
            if got.is_empty() {
                return all;
            }
            for event in &got {
                if let Event::Mark { n, .. } = event {
                    self.backlog.seen(*n, self.now);
                }
            }
            all.extend(got);
        }
    }

    fn entries(&self) -> usize {
        self.backlog.queue.len()
    }

    fn gaps(&self) -> usize {
        self.backlog.queue.iter().filter(|i| matches!(i, Item::Gap(_))).count()
    }
}

/// (bytes of text handed over, bytes told as skipped)
fn sum(events: &[Event]) -> (u64, u64) {
    events.iter().fold((0, 0), |(sent, skipped), e| match e {
        Event::Output { text, .. } => (sent + text.len() as u64, skipped),
        Event::Skipped { bytes, .. } => (sent, skipped + bytes),
        _ => (sent, skipped),
    })
}

/// Every event starts where the one before ended.
fn in_order(events: &[Event]) {
    let mut at = 0;
    for e in events {
        if let Event::Output { seq, end, .. } | Event::Skipped { seq, end, .. } = e {
            assert_eq!(*seq, at);
            at = *end;
        }
    }
}

fn line(len: usize) -> String {
    format!("{}\n", "a".repeat(len - 1))
}

fn states(events: &[Event]) -> Vec<&str> {
    events.iter().filter_map(|e| if let Event::Skipped { state, .. } = e { Some(state.as_str()) } else { None }).collect()
}

#[test]
fn a_piece_goes_at_once_while_the_window_is_open_and_what_waits_is_joined() {
    let mut a = Alone::new();
    a.put("one");
    assert_eq!(a.got(), [Event::Output { session: "s".into(), seq: 0, end: 3, text: "one".into() }]);
    a.put("x".repeat(MB));
    for _ in 0..1000 {
        a.put(line(1000));
    }
    assert_eq!(a.entries(), 8, "joined up to the size of one event");
    let mut all = a.got();
    let (sent, skipped) = sum(&all);
    assert!(sent <= WINDOW + OUTPUT_CHUNK as u64 && skipped == 0, "{sent}");
    for n in marks(&all) {
        a.backlog.seen(n, a.now);
    }
    all.extend(a.drain());
    // the first piece was taken above
    assert_eq!(sum(&all).0 + 3, a.given);
    assert_eq!((a.entries(), a.backlog.waiting), (0, 0));
}

#[test]
fn nothing_is_skipped_at_16_mb_and_the_oldest_goes_above_it() {
    let mut a = Alone::shut();
    for _ in 0..16 * 1024 {
        a.put(line(1024));
    }
    assert_eq!((a.backlog.waiting, a.gaps()), (16 * MB, 0));
    a.put(line(1024));
    assert_eq!(a.gaps(), 1);
    assert!((4 * MB..=4 * MB + OUTPUT_CHUNK).contains(&a.backlog.waiting), "{}", a.backlog.waiting);
    // a second skip before the gap leaves extends it
    for _ in 0..24 * 1024 {
        a.put(line(1024));
        assert!(a.backlog.waiting <= WAIT_MAX);
    }
    assert_eq!(a.gaps(), 1);
    a.exit();
    let all = a.drain();
    let (sent, skipped) = sum(&all);
    assert!(skipped > 0);
    assert_eq!(sent + skipped, a.given, "nothing is lost without a word");
    in_order(&all);
    assert!(matches!(all.iter().rev().find(|e| !matches!(e, Event::Mark { .. })), Some(Event::Exit { .. })), "the exit comes last");
    // the exit does not end it: a child left running may print on, and needs its `Seen` as before
    assert_eq!(a.backlog.release(a.now), Fate::Live);
    let mut more = Vec::new();
    for _ in 0..3 * 1024 {
        assert_eq!(a.put(line(1024)), Fate::Live);
        more.extend(a.drain());
    }
    assert_eq!(sum(&more), (3 * MB as u64, 0));
}

/// A state told halfway through a flood stays, once, behind what is skipped.
#[test]
fn a_state_in_a_flood_comes_once_after_the_skip() {
    let mut a = Alone::shut();
    for _ in 0..8 * 1024 {
        a.put(line(1024));
    }
    a.push(Event::State { session: "s".into(), desired: crate::host_proto::Desired::Running, observed: crate::host_proto::Observed::Running });
    for _ in 0..24 * 1024 {
        a.put(line(1024));
    }
    let all = a.drain();
    let at = |f: fn(&Event) -> bool| all.iter().position(f);
    let state = |e: &Event| matches!(e, Event::State { .. });
    assert_eq!(all.iter().filter(|e| state(e)).count(), 1);
    assert!(at(state).unwrap() > at(|e| matches!(e, Event::Skipped { .. })).expect("skipped"));
}

/// The skip waits behind text that was not cut off it; then 32 MB with no clean end take that text and the skip together.
#[test]
fn a_waiting_gap_behind_unsent_text_is_merged_when_all_of_it_goes() {
    let mut a = Alone::new();
    a.put(format!("{}\x1b[3", "x".repeat(MB)));
    a.put("1m\n");
    a.put("\x1b[?1004h\n");
    for i in 0..20 * 1024 {
        a.put(if i == 512 { "\x1b[?2004h\n".to_string() } else { line(1024) });
    }
    assert!(a.gaps() == 1 && matches!(a.backlog.queue.front(), Some(Item::Text(_))), "text in front of the gap");
    a.put("\x1b]0;");
    for _ in 0..34 * 1024 {
        a.put("y".repeat(1024));
    }
    assert!(a.gaps() == 1 && matches!(a.backlog.queue.front(), Some(Item::Gap(_))), "one gap of both");
    a.put("\x07after\n");
    let all = a.drain();
    assert_eq!(sum(&all).0 + sum(&all).1, a.given);
    in_order(&all);
    let told = states(&all);
    let (first, second) = (told[0].find("\x1b[?1004h").expect("of the text in front"), told[0].find("\x1b[?2004h").expect("of the gap"));
    assert!(first < second, "{:?}", told[0]);
}

#[test]
fn a_cut_is_made_only_where_no_sequence_is_open() {
    // what was sent ends inside a sequence: the skip starts after the first clean end too
    let mut a = Alone::new();
    a.put(format!("{}\x1b[3", "x".repeat(MB)));
    a.put("1m\n");
    for i in 0..20 * 1024 {
        a.put(format!("{}\x1b[3", "b".repeat(1024)));
        a.put(format!("{}m\n", 1 + i % 7));
    }
    let all = a.drain();
    let at = all.iter().position(|e| matches!(e, Event::Skipped { .. })).expect("skipped");
    let text = |events: &[Event]| events.iter().filter_map(|e| if let Event::Output { text, .. } = e { Some(text.as_str()) } else { None }).collect::<String>();
    let (before, after) = (text(&all[..at]), text(&all[at..]));
    assert!(before.ends_with('\n') && after.starts_with('b'), "{:?} {:?}", &before[before.len() - 9..], &after[..9]);
    assert!(states(&all)[0].contains("\x1b[31m"));
    in_order(&all);
}

#[test]
fn with_no_place_to_cut_all_goes_at_32_mb_until_a_piece_ends_clean() {
    let mut a = Alone::new();
    a.put("\x1b]1337;File=:");
    for _ in 0..40 * 1024 {
        a.put("y".repeat(1024));
        assert!(a.backlog.waiting <= WAIT_MAX);
    }
    // the window opens, and the gap still waits: its sequence is open
    let early = a.drain();
    assert!(states(&early).is_empty());
    a.put("\x07after\n");
    a.put("then");
    let mut all = early;
    all.extend(a.drain());
    let (sent, skipped) = sum(&all);
    assert_eq!(sent + skipped, a.given);
    assert!(matches!(all.iter().rev().find(|e| !matches!(e, Event::Mark { .. })), Some(Event::Output { text, .. }) if text == "then"));
    in_order(&all);
}

#[test]
fn an_exit_closes_a_gap_that_was_still_taking_pieces() {
    let mut a = Alone::new();
    a.put("\x1b]0;");
    for _ in 0..34 * 1024 {
        a.put("y".repeat(1024));
    }
    a.exit();
    let all = a.drain();
    let (sent, skipped) = sum(&all);
    assert_eq!(sent + skipped, a.given);
    assert!(matches!(all.iter().rev().find(|e| !matches!(e, Event::Mark { .. })), Some(Event::Exit { .. })));
}

#[test]
fn a_picture_counts_by_the_text_sent_not_by_its_place() {
    let mut a = Alone::shut();
    for _ in 0..20 {
        let text = format!("\x1b_G{}\x1b\\", "A".repeat(MB));
        let len = text.len() as u64;
        a.given += len;
        a.push(Event::Output { session: "s".into(), seq: a.seq, end: a.seq, text });
    }
    let all = a.drain();
    let skipped = all.iter().find_map(|e| if let Event::Skipped { seq, end, bytes, state, .. } = e { Some((*seq, *end, *bytes, state.clone())) } else { None }).expect("skipped");
    assert!(skipped.1 == skipped.0 && skipped.2 > 0 && skipped.3.is_empty(), "{skipped:?}");
    assert_eq!(sum(&all).0 + sum(&all).1, a.given);
}

/// The marks among `events`, in order.
fn marks(events: &[Event]) -> Vec<u64> {
    events.iter().filter_map(|e| if let Event::Mark { n, .. } = e { Some(*n) } else { None }).collect()
}

/// A window shut with text waiting behind it, and the marks sent for it.
fn behind() -> (Alone, Vec<u64>) {
    let mut a = Alone::new();
    for _ in 0..3000 {
        a.put(line(1024));
    }
    let n = marks(&a.got());
    assert_eq!(n.len(), 4, "one each 256 KiB of the window");
    (a, n)
}

#[test]
fn a_later_answer_makes_good_a_lost_one_and_a_wrong_number_does_nothing() {
    let (mut a, n) = behind();
    let (_, others) = behind();
    // of another backlog, and one not sent yet
    for wrong in [others[0], others[3], u64::MAX] {
        a.backlog.seen(wrong, a.now);
        assert!(a.got().is_empty(), "{wrong}");
    }
    // the first answer is lost; the second confirms both
    a.backlog.seen(n[1], a.now);
    let more = a.got();
    assert_eq!(sum(&more).0, 2 * MARK_EVERY);
    for again in [n[0], n[1]] {
        a.backlog.seen(again, a.now);
        assert!(a.got().is_empty(), "{again}: already confirmed");
    }
    assert_eq!(marks(&more).len(), 2);
}

#[test]
fn with_every_answer_lost_the_newest_mark_is_said_again_after_5_s_and_at_the_exit() {
    let (mut a, n) = behind();
    let start = a.now;
    a.now = start + REPEAT - Duration::from_millis(1);
    a.put("a");
    assert!(a.got().is_empty());
    a.now = start + REPEAT;
    a.put("a");
    assert_eq!(marks(&a.got()), [n[3]]);
    a.now += Duration::from_millis(1);
    a.put("a");
    assert!(a.got().is_empty(), "one repeat at a time");
    a.exit();
    assert_eq!(marks(&a.got()), [n[3]]);
    // only the answer opens the window: all of it comes, the exit last
    a.backlog.seen(n[3], a.now);
    let all = a.drain();
    assert!(matches!(all.iter().rev().find(|e| !matches!(e, Event::Mark { .. })), Some(Event::Exit { .. })));
}

#[test]
fn a_removed_key_hands_nothing_more_over_and_a_gone_writer_ends_it() {
    let (mut a, n) = behind();
    a.proven.store(false, Ordering::SeqCst);
    assert_eq!(a.backlog.seen(n[3], a.now), Fate::Refused);
    assert!(a.got().is_empty() && a.entries() == 0);
    assert_eq!(a.put("more"), Fate::Done, "an ended one never starts again");
    let (mut b, _) = behind();
    b.proven.store(false, Ordering::SeqCst);
    assert_eq!(b.put("more"), Fate::Refused);
    assert!(b.got().is_empty() && b.entries() == 0);
    let mut c = Alone::new();
    let (tx, rx) = mpsc::channel();
    c.backlog.out = tx;
    drop(rx);
    assert_eq!(c.put("x"), Fate::Done);
}

#[test]
fn the_list_is_left_by_the_one_that_is_in_it() {
    let (list, (tx, _rx)) = (Backlogs::default(), mpsc::channel());
    let proven = Arc::new(AtomicBool::new(true));
    let first = list.open("s", tx.clone(), proven.clone());
    list.end("s");
    let over = &mut first.lock().unwrap();
    assert_eq!(Backlog::push(over, Event::Exit { session: "s".into(), code: None, signal: None }, Instant::now()).0, Fate::Done);
    assert_eq!(over.seen(1, Instant::now()), Fate::Done);
    let second = list.open("s", tx, proven);
    list.leave("s", &first);
    assert_eq!(list.count(), 1, "another took its place");
    list.leave("s", &second);
    assert_eq!(list.count(), 0);
    list.end("s");
    assert!(list.end_all().is_empty());
}

/// Holds the number of entries, the time of the whole and the longest the backlog was held.
fn flood(pieces: usize, piece: &str) -> Alone {
    let mut a = Alone::shut();
    let all = Instant::now();
    for _ in 0..pieces {
        a.put(piece);
        assert!(a.entries() <= 200, "{}", a.entries());
    }
    // generous: a debug build on a slow machine. What a `Seen` waits for is `held`, not the reading of a skip
    assert!(all.elapsed() < Duration::from_secs(120), "{:?}", all.elapsed());
    assert!(a.held < Duration::from_secs(1), "{:?}", a.held);
    a
}

#[test]
fn megabytes_in_pieces_of_one_byte_stay_few_entries() {
    // 4 MB prove the joining as 16 would, in a quarter of the time of a debug build
    let a = flood(4 * MB, "a");
    assert_eq!((a.backlog.waiting, a.gaps()), (4 * MB, 0));
}

/// One short sequence over and over, and a colour with its reset, as coloured output has them: the second is the dearer to read.
#[test]
fn sixteen_mb_of_short_sequences_are_skipped_without_holding_the_backlog() {
    for sequences in ["\x1b[m", "\x1b[31m\x1b[m"] {
        let piece = sequences.repeat(1024 / sequences.len());
        let a = flood(16 * MB / piece.len() + 2, &piece);
        assert_eq!(a.gaps(), 1);
    }
}

/// Between taking the text of a skip and putting it back, the backlog is free for a `Seen` and an end.
#[test]
fn while_a_skip_is_read_nothing_past_it_leaves_and_an_end_drops_it() {
    for ends in [false, true] {
        let mut a = Alone::shut();
        for _ in 0..16 * 1024 {
            a.put(line(1024));
        }
        let n = marks(&a.got());
        let over = line(1024);
        let len = over.len() as u64;
        let (fate, skip) = a.backlog.push(Event::Output { session: "s".into(), seq: a.seq, end: a.seq + len, text: over }, a.now);
        assert_eq!(fate, Fate::Live);
        let skip = skip.expect("above 16 MB");
        // the window opens, but the place of the skip is not filled yet
        a.backlog.seen(*n.last().unwrap(), a.now);
        assert!(a.got().is_empty());
        if ends {
            a.backlog.end();
        }
        let fate = a.backlog.put_back(skip.read(), a.now);
        let got = a.got();
        assert_eq!(fate, if ends { Fate::Done } else { Fate::Live });
        assert_eq!(got.iter().any(|e| matches!(e, Event::Skipped { .. })), !ends);
        assert!(!ends || got.is_empty());
    }
}

#[test]
fn the_state_never_passes_one_event_and_the_newest_stay() {
    let mut scanner = Scanner::default();
    let mut kept = Kept::default();
    let long = "t".repeat(2000);
    for i in 0..1000 {
        scanner.read(&format!("\x1b]0;{long}{i}\x07\x1b]8;;http://{long}{i}\x07\x1b]4;{i};{long}\x07\x1b[38;5;{}m", i % 200), Some(&mut kept));
        assert!(kept.bytes <= STATE_MAX && kept.state().len() == kept.bytes, "{i}");
    }
    let state = kept.state();
    assert!(state.contains(";999;") && state.contains(&format!("{long}999")) && !state.contains("\x1b]4;0;"));
    assert!(kept.colours.len() <= COLOURS_MAX);
    for i in 0..3000 {
        scanner.read(&format!("\x1b[?{i}h"), Some(&mut kept));
    }
    assert_eq!(kept.others.len(), OTHERS_MAX);
    // a sequence longer than one that sets anything is not kept at all
    let before = kept.state();
    scanner.read(&format!("\x1b]0;{}\x07\x1b[{}m", "x".repeat(STRING_MAX), "1;".repeat(CSI_MAX)), Some(&mut kept));
    assert_eq!(kept.state(), before);
    // and a backlog whose state went over goes on as before
    let mut a = Alone::shut();
    for i in 0..20 * 1024 {
        a.put(format!("\x1b]4;{i};{}\x07\n", "c".repeat(1000)));
    }
    let all = a.drain();
    let told = states(&all);
    assert!(!told.is_empty() && told.iter().all(|s| !s.is_empty() && s.len() <= STATE_MAX));
    assert_eq!(sum(&all).0 + sum(&all).1, a.given);
}

/// The host's half of the fixture both readers share, with each input cut at every character.
#[test]
fn what_is_kept_of_each_case_of_the_fixture_is_its_state_however_it_is_split() {
    #[derive(serde::Deserialize)]
    struct Case {
        name: String,
        input: String,
        state: String,
    }
    let cases: Vec<Case> = serde_json::from_str(include_str!("skip_fixtures.json")).unwrap();
    assert!(cases.len() >= 12);
    for case in cases {
        for (at, _) in case.input.char_indices().chain([(case.input.len(), ' ')]) {
            let (mut scanner, mut kept) = (Scanner::default(), Kept::default());
            scanner.read(&case.input[..at], Some(&mut kept));
            scanner.read(&case.input[at..], Some(&mut kept));
            assert_eq!(kept.state(), case.state, "{} cut at {at}", case.name);
        }
    }
}
