//! The contract, tested on the fake adapter and on adapters that break its rules (docs/p2-runtime-adapter-spec.md section 4).
use super::*;
use std::time::{Duration, Instant};

/// Keeps what an adapter says, and lets a test wait for the end.
#[derive(Default)]
struct Collect {
    events: Mutex<Vec<RunEvent>>,
    /// What each `Fence` said, apart from the events of the script.
    fences: Mutex<Vec<bool>>,
}

impl RunSink for Collect {
    fn event(&self, e: RunEvent) {
        if let RunEvent::Fence { held } = e {
            return self.fences.lock().unwrap().push(held);
        }
        self.events.lock().unwrap().push(e);
    }
}

impl Collect {
    fn all(&self) -> Vec<RunEvent> {
        self.events.lock().unwrap().clone()
    }

    fn finished(&self) -> usize {
        self.all().iter().filter(|e| matches!(e, RunEvent::Finished { .. })).count()
    }

    fn wait_finished(&self) -> Vec<RunEvent> {
        let end = Instant::now() + Duration::from_secs(60);
        while self.finished() == 0 && Instant::now() < end {
            std::thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(self.finished(), 1, "the run did not end: {:?}", self.all());
        self.all()
    }
}

fn run(script: &str) -> (Arc<Collect>, Result<Arc<dyn RunHandle>, RuntimeError>) {
    let sink = Arc::new(Collect::default());
    let started = Registry::standard(RegistryOptions::default()).start("fake", RunRequest::new("ex-1", "/tmp", script, RunMode::Headless), sink.clone());
    (sink, started)
}

fn last_is_the_only_finished(events: &[RunEvent]) {
    assert!(matches!(events.last(), Some(RunEvent::Finished { .. })), "the last event ends the run: {events:?}");
    assert_eq!(events.iter().filter(|e| matches!(e, RunEvent::Finished { .. })).count(), 1);
}

#[test]
fn a_run_that_succeeds_says_what_happened_in_order_and_ends_once() {
    let (sink, started) = run(r#"[
        {"event":"started","runtime_session":"s-1","version":"9.9"},
        {"after_ms":20,"event":"state","to":"running"},
        {"event":"usage","cost_usd":0.25,"turns":3},
        {"event":"finished","outcome":"succeeded","result":"done","exit_code":0}
    ]"#);
    assert!(started.is_ok());
    let events = sink.wait_finished();
    assert_eq!(
        events,
        [
            RunEvent::Started { runtime_session: Some("s-1".into()), version: Some("9.9".into()) },
            RunEvent::State(RunState::Running),
            RunEvent::Usage { cost_usd: 0.25, turns: 3 },
            RunEvent::Finished { outcome: Outcome::Succeeded, result: Some("done".into()), exit_code: Some(0) },
        ]
    );
}

#[test]
fn every_way_a_run_can_end_is_one_outcome() {
    for (script, want) in [
        (r#"[{"event":"finished","outcome":"failed","reason":"it broke"}]"#, Outcome::Failed("it broke".into())),
        (r#"[{"event":"limit","kind":"session","resets_at":"3:45pm"},{"event":"finished","outcome":"limit_reached"}]"#, Outcome::LimitReached),
        (r#"[{"event":"finished","outcome":"cancelled"}]"#, Outcome::Cancelled),
    ] {
        let (sink, started) = run(script);
        assert!(started.is_ok());
        let events = sink.wait_finished();
        last_is_the_only_finished(&events);
        assert!(matches!(events.last(), Some(RunEvent::Finished { outcome, .. }) if *outcome == want), "{script}: {events:?}");
    }
}

#[test]
fn a_limit_and_a_refused_tool_are_told_as_they_are_without_their_arguments() {
    let (sink, _) = run(r#"[{"event":"tool_denied","tool":"Bash"},{"event":"limit","kind":"weekly"},{"event":"finished","outcome":"limit_reached"}]"#);
    let events = sink.wait_finished();
    assert_eq!(events[0], RunEvent::ToolDenied { tool: "Bash".into() });
    assert_eq!(events[1], RunEvent::Limit { kind: "weekly".into(), resets_at: None });
}

#[test]
fn a_run_cancelled_while_it_hangs_ends_cancelled_and_a_second_cancel_changes_nothing() {
    let (sink, started) = run(r#"[{"event":"started"},{"event":"hang"}]"#);
    let handle = started.unwrap();
    std::thread::sleep(Duration::from_millis(100));
    assert_eq!(sink.finished(), 0, "it is still going");
    handle.cancel();
    handle.cancel();
    let events = sink.wait_finished();
    last_is_the_only_finished(&events);
    assert!(matches!(events.last(), Some(RunEvent::Finished { outcome: Outcome::Cancelled, .. })));
    std::thread::sleep(Duration::from_millis(100));
    assert_eq!(sink.finished(), 1, "nothing more after the end");
}

#[test]
fn a_cancel_in_the_middle_of_a_delay_does_not_wait_for_the_delay() {
    let (sink, started) = run(r#"[{"after_ms":30000,"event":"finished","outcome":"succeeded"}]"#);
    let begun = Instant::now();
    started.unwrap().cancel();
    let events = sink.wait_finished();
    assert!(begun.elapsed() < Duration::from_secs(3));
    assert!(matches!(events.last(), Some(RunEvent::Finished { outcome: Outcome::Cancelled, .. })));
}

#[test]
fn a_cancel_after_the_end_is_ignored() {
    let (sink, started) = run(r#"[{"event":"finished","outcome":"succeeded"}]"#);
    sink.wait_finished();
    started.unwrap().cancel();
    std::thread::sleep(Duration::from_millis(100));
    let events = sink.all();
    assert_eq!(events.len(), 1);
    assert!(matches!(events[0], RunEvent::Finished { outcome: Outcome::Succeeded, .. }));
}

#[test]
fn a_run_that_vanishes_without_saying_how_it_ended_is_told_as_failed() {
    // a script that stops, and one that dies half way: neither said `finished`
    for script in [r#"[{"event":"started"}]"#, r#"[{"event":"started"},{"event":"die"},{"event":"finished","outcome":"succeeded"}]"#] {
        let (sink, started) = run(script);
        assert!(started.is_ok());
        let events = sink.wait_finished();
        last_is_the_only_finished(&events);
        assert!(matches!(events.last(), Some(RunEvent::Finished { outcome: Outcome::Failed(_), .. })), "{script}: {events:?}");
    }
}

#[test]
fn what_comes_after_the_first_end_is_dropped() {
    let (sink, _) = run(r#"[{"event":"finished","outcome":"failed","reason":"first"},{"event":"state","to":"idle"},{"event":"finished","outcome":"succeeded"}]"#);
    sink.wait_finished();
    std::thread::sleep(Duration::from_millis(150));
    let events = sink.all();
    assert_eq!(events.len(), 1, "{events:?}");
    assert!(matches!(&events[0], RunEvent::Finished { outcome: Outcome::Failed(r), .. } if r == "first"));
}

#[test]
fn the_final_text_is_cut_to_what_one_answer_can_carry() {
    let big = "é".repeat(RESULT_MAX);
    let (sink, _) = run(&format!(r#"[{{"event":"finished","outcome":"succeeded","result":"{big}"}}]"#));
    let events = sink.wait_finished();
    let Some(RunEvent::Finished { result: Some(text), .. }) = events.last() else { panic!("{events:?}") };
    assert!(text.len() <= RESULT_MAX && text.ends_with("[cut]"), "{} bytes", text.len());
    // short text is left alone, and a cut is made at a character
    assert_eq!(cut_text("short", 100), "short");
    assert!(cut_text(&"ก".repeat(100), 50).is_char_boundary(cut_text(&"ก".repeat(100), 50).len()));
}

#[test]
fn a_long_answer_that_ends_with_proposed_sub_tasks_keeps_them_and_cuts_its_head() {
    let block = format!("{SUBTASKS_FENCE}\n[{{\"title\":\"t\",\"prompt\":\"p\"}}]\n```");
    let text = format!("{}\n{block}", "x".repeat(RESULT_MAX * 2));
    let cut = cut_result(&text);
    assert!(cut.len() <= RESULT_MAX && cut.ends_with(&block) && cut.contains("[cut]"), "{} bytes", cut.len());
    // a block too big to be a list of five is not kept, and a short answer is left alone
    let huge = format!("{}\n{SUBTASKS_FENCE}\n{}", "x".repeat(RESULT_MAX), "y".repeat(RESULT_MAX));
    assert!(!cut_result(&huge).contains(SUBTASKS_FENCE));
    assert_eq!(cut_result(&block), block);
}

#[test]
fn a_request_the_runtime_cannot_serve_is_refused_before_anything_starts_and_says_nothing() {
    let sink = Arc::new(Collect::default());
    let registry = Registry::standard(RegistryOptions::default());
    // a script that is not one
    for bad in ["not json", r#"{"a":1}"#, r#"[{"event":"nope"}]"#, r#"[{"event":"state","to":"asleep"}]"#, r#"[{"after_ms":999999,"event":"hang"}]"#, r#"[{"event":"usage"}]"#] {
        let r = registry.start("fake", RunRequest::new("ex", "/", bad, RunMode::Headless), sink.clone());
        assert!(matches!(r, Err(RuntimeError::Invalid(_))), "{bad}");
    }
    // a runtime that is not there; a mode it does not have
    assert!(matches!(registry.start("nothing", RunRequest::new("ex", "/", "[]", RunMode::Headless), sink.clone()), Err(RuntimeError::Unavailable(_))));
    assert!(matches!(registry.start("fake", RunRequest::new("ex", "/", "[]", RunMode::Terminal), sink.clone()), Err(RuntimeError::Invalid(_))));
    std::thread::sleep(Duration::from_millis(100));
    assert!(sink.all().is_empty(), "a refused run says nothing, not even that it failed: {:?}", sink.all());
}

/// An adapter that breaks the rules the module keeps for it: two ends, and an end from another thread after it let go.
struct Careless;

impl RuntimeAdapter for Careless {
    fn kind(&self) -> &'static str {
        "careless"
    }
    fn caps(&self) -> AdapterCaps {
        AdapterCaps { modes: vec![RunMode::Headless], resume: false, structured_usage: false, permission_rules: false, transcript: false }
    }
    fn start(&self, _req: RunRequest, sink: Arc<dyn RunSink>) -> Result<Arc<dyn RunHandle>, RuntimeError> {
        sink.event(RunEvent::Finished { outcome: Outcome::Succeeded, result: None, exit_code: None });
        sink.event(RunEvent::Finished { outcome: Outcome::Failed("twice".into()), result: None, exit_code: None });
        struct Nothing;
        impl RunHandle for Nothing {
            fn cancel(&self) {}
        }
        Ok(Arc::new(Nothing))
    }
}

#[test]
fn an_adapter_that_ends_a_run_twice_is_heard_once_and_the_registry_keeps_the_kinds_apart() {
    let mut registry = Registry::standard(RegistryOptions::default());
    registry.register(Arc::new(Careless));
    let sink = Arc::new(Collect::default());
    registry.start("careless", RunRequest::new("ex", "/", "", RunMode::Headless), sink.clone()).unwrap();
    assert_eq!(sink.all().len(), 1);
    assert!(matches!(sink.all()[0], RunEvent::Finished { outcome: Outcome::Succeeded, .. }));
    assert!(registry.kinds().contains(&"careless") && registry.kinds().contains(&"fake"));
    // an adapter cannot be resumed unless it says it can
    let mut req = RunRequest::new("ex", "/", "", RunMode::Headless);
    req.resume = Some("s".into());
    assert!(matches!(registry.start("careless", req, sink), Err(RuntimeError::Invalid(_))));
}

#[test]
fn what_is_said_is_passed_on_in_order_and_never_printed() {
    let script = r#"[
        {"event":"said","kind":"text","text":"secretword"},
        {"event":"said","kind":"call","tool":"Toolword","call":"callword","input":{"keyword":["valueword",1,null]}},
        {"event":"said","kind":"result","call":"callword","sub":"subword","text":"answerword","error":true},
        {"event":"said","kind":"picture"},
        {"event":"said","kind":"long"},
        {"event":"finished","outcome":"succeeded"}
    ]"#;
    let (sink, started) = run(script);
    started.unwrap();
    let events = sink.wait_finished();
    let said: Vec<&Said> = events.iter().filter_map(|e| if let RunEvent::Said(said) = e { Some(said) } else { None }).collect();
    assert_eq!(said.iter().map(|s| s.kind).collect::<Vec<_>>(), [SaidKind::Text, SaidKind::Call, SaidKind::Result, SaidKind::Picture, SaidKind::LongLine]);
    assert!(said[2].error && said[2].sub.as_deref() == Some("subword") && said[1].input.is_some());
    assert_eq!((said[3].count, said[0].count), (1, 0));
    let printed = format!("{events:?}");
    assert!(printed.contains("Said(Text, 10 bytes)") && !printed.contains("word"), "{printed}");
    // the input: 1 for each value, the bytes of the key and the string, 8 for a number or null
    assert_eq!(said[1].size(), "Toolword".len() + "callword".len() + 1 + "keyword".len() + 1 + (1 + "valueword".len()) + 9 + 9);
    assert!(Registry::standard(RegistryOptions::default()).adapters.values().all(|a| a.caps().transcript));
    // a kind that is none is no script
    let (_, refused) = run(r#"[{"event":"said","kind":"thought","text":"x"}]"#);
    assert!(matches!(refused, Err(RuntimeError::Invalid(m)) if m.contains("said kind")));
}

/// AC66: what was cut before the filter looks leaves no part of a saved value, at either mark and wherever a second cut fell.
#[test]
fn no_part_of_a_word_before_a_mark_stays() {
    let key = ["zq9K", "canary", "7hT2"].join("-");
    let once = cut_text(&format!("say {key} and more words than fit"), 4 + 6 + CUT_MARK.len());
    assert_eq!(once, format!("say {}{CUT_MARK}", &key[..6]));
    assert_eq!(drop_cut_words(&once), format!("say {CUT_MARK}"));
    // cut again at each place of that mark, with and without white space after what is left of it
    let head = &once[..once.len() - CUT_MARK.len()];
    for (at, _) in CUT_MARK.char_indices() {
        for space in ["", " ", "\n"] {
            // white space only after the `…`: a cut leaves no other between a mark it went through and its own
            if !space.is_empty() && !CUT_MARK[..at].trim_end().ends_with('…') {
                continue;
            }
            let left = drop_cut_words(&format!("{head}{}{space}{CUT_MARK}", &CUT_MARK[..at]));
            assert!(left.starts_with("say ") && left.ends_with(CUT_MARK) && !left.contains(&key[..3]), "cut at byte {at} of the mark, then {space:?}");
        }
    }
    // the mark of a skill, with a number of one digit and of five
    for more in [7, 12345] {
        let cut = cut_more(&format!("use {}", &key[..6]), more);
        assert_eq!(drop_cut_words(&format!("{cut}\n\nnext")), format!("{}\n\nnext", cut_more("use ", more)));
    }
    // marks in the middle of a text, each with its own word
    assert_eq!(drop_cut_words(&format!("a bb{CUT_MARK}\ncc dd{CUT_MARK} ee")), format!("a {CUT_MARK}\ncc {CUT_MARK} ee"));
    // no mark, nothing goes
    let whole = "a … b [cut] c\n[cut: x more characters not shown]";
    assert_eq!(drop_cut_words(whole), whole);
}

/// `gone` speaks only for a run that was given with `track` and has ended; the fake's script sets what it answers.
#[test]
fn what_gone_answers_for_a_run_of_the_fake_adapter() {
    let registry = Registry::standard(RegistryOptions::default());
    let run = |id: &str, track: bool, script: &str| {
        let sink = Arc::new(Collect::default());
        let mut req = RunRequest::new(id, "/", script, RunMode::Headless);
        req.track = track;
        let handle = registry.start("fake", req, sink.clone()).unwrap();
        (sink, handle)
    };
    let done = r#"{"event":"finished","outcome":"failed"}"#;
    for (id, line, answers) in [
        ("gone-yes", "", vec![Gone::Yes]),
        ("gone-later", r#"{"event":"gone","answer":"notyet","n":2},"#, vec![Gone::NotYet { other: None }, Gone::NotYet { other: None }, Gone::Yes]),
        ("gone-never", r#"{"event":"gone","answer":"never"},"#, vec![Gone::NotYet { other: None }; 3]),
        ("gone-other", r#"{"event":"gone","answer":"other","n":4711},"#, vec![Gone::NotYet { other: Some(4711) }; 2]),
        ("gone-unsure", r#"{"event":"gone","answer":"notsure"},"#, vec![Gone::NotSure]),
    ] {
        run(id, true, &format!("[{line}{done}]")).0.wait_finished();
        let got: Vec<Gone> = answers.iter().map(|_| registry.gone("fake", id)).collect();
        assert_eq!(got, answers, "{id}");
    }
    run("gone-untracked", false, &format!("[{done}]")).0.wait_finished();
    let (sink, handle) = run("gone-running", true, r#"[{"event":"hang"}]"#);
    for id in ["gone-untracked", "gone-running", "gone-nobody"] {
        assert_eq!(registry.gone("fake", id), Gone::NotSure, "{id}");
    }
    handle.cancel();
    sink.wait_finished();
    assert_eq!(registry.gone("fake", "gone-running"), Gone::Yes);
    run("gone-died", true, r#"[{"event":"die"}]"#).0.wait_finished();
    assert_eq!(registry.gone("fake", "gone-died"), Gone::NotSure, "it ended without a word");
    // a kind the host does not have
    assert_eq!(registry.gone("nothing", "gone-yes"), Gone::NotSure);
    assert!(!registry.confirms_ends("nothing"));
    assert!(registry.confirms_ends("fake"));
    registry.set_confirms_ends(false);
    assert!(!registry.confirms_ends("fake") && !registry.confirms_ends("claude"));
}

#[test]
fn a_start_says_its_fence_once() {
    for (script, held) in [(r#"[{"event":"finished","outcome":"succeeded"}]"#, false), (r#"[{"event":"fence","held":true},{"event":"finished","outcome":"succeeded"}]"#, true)] {
        let (sink, _handle) = run(script);
        sink.wait_finished();
        assert_eq!(*sink.fences.lock().unwrap(), [held]);
    }
    assert!(matches!(run(r#"[{"event":"fence"}]"#).1, Err(RuntimeError::Invalid(_))), "a line that says nothing is refused");
}
