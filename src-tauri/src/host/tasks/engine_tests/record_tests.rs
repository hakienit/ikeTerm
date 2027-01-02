//! What runs say and store, recorded: eight runs compared with `record_tests.json`, so that a change in how the engine finds the order of
//! steps cannot change what a client reads. The record is never made again to let a change pass.
//!
//! There is one order every time: no step ends and nothing is decided before the line the test waits for has been pushed, and no step of
//! a parallel stage ends before the one before it was read as succeeded.

use super::*;
use crate::git::review::tests::Repo;
use crate::host::audit::{KeySource, MemKeys};
use std::path::Path;
use std::sync::mpsc::Receiver;

const TASK: &str = "Ship the login fix";

/// The prompt of a start and where its end is told.
type Start = (String, Arc<dyn RunSink>);

/// Holds every start until the test ends it.
#[derive(Clone, Default)]
struct Gated(Arc<Mutex<Vec<Start>>>);

impl RuntimeAdapter for Gated {
    fn kind(&self) -> &'static str {
        "fake"
    }
    fn caps(&self) -> AdapterCaps {
        AdapterCaps { modes: vec![RunMode::Headless], resume: false, structured_usage: false, permission_rules: true, transcript: false }
    }
    fn start(&self, req: RunRequest, sink: Arc<dyn RunSink>) -> Result<Arc<dyn RunHandle>, RuntimeError> {
        sink.event(RunEvent::Started { runtime_session: None, version: None });
        self.0.lock().unwrap().push((req.prompt, sink));
        Ok(Arc::new(Done))
    }
}

/// A host over the store in `d`. The audit key is kept in memory, so the audit rows are the same on every system.
fn hosted(d: &Path, events: &str, held: &Gated, keys: &Arc<MemKeys>) -> Arc<Tasks> {
    let mut registry = Registry::new();
    registry.register(Arc::new(held.clone()));
    let t = Tasks::with_registry(Store::open(d).unwrap(), EventLog::open(&d.join(events), 1).unwrap(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)), registry);
    t.audit_source_for_tests(KeySource::Mem(keys.clone()));
    for (id, name, words) in [("dev", "Dev", "You build."), ("qa", "QA", "You test."), ("rev", "Reviewer", "You review."), ("fx", "Fixer", "You are FIXER.")] {
        t.role_save(&Role { id: id.into(), name: name.into(), instruction: words.into(), ..Default::default() }).unwrap();
    }
    t
}

fn folder(name: &str) -> std::path::PathBuf {
    let d = std::env::temp_dir().join(format!("iketerm-engine-record-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

/// What is read from one run as it goes.
struct Rec {
    t: Arc<Tasks>,
    watched: Receiver<Event>,
    /// The `wfrun.*` and `gate.*` lines of a host that stopped.
    before: Vec<Value>,
    pushes: Vec<Value>,
    /// The line the next wait starts at.
    from: usize,
    gets: Vec<Value>,
    run: String,
}

impl Rec {
    /// `begin` runs after the watch is set, so no push is missed.
    fn new(t: &Arc<Tasks>, begin: impl FnOnce() -> WorkflowRun) -> Rec {
        let watched = t.watch();
        let run = begin().id;
        Rec { t: t.clone(), watched, before: vec![], pushes: vec![], from: 0, gets: vec![], run }
    }

    fn lines(&self) -> Vec<Value> {
        let now = self.t.log.tail(0, 5000).into_iter().filter(|l| l["type"].as_str().is_some_and(|k| k.starts_with("wfrun.") || k.starts_with("gate.")));
        self.before.iter().cloned().chain(now.map(|l| json!({ "type": l["type"], "data": l["data"] }))).collect()
    }

    fn keep(&mut self, event: Event) {
        let value = serde_json::to_value(&event).unwrap();
        // `wfrun.updated` is left out: how often it comes depends on the clock
        if value["kind"].as_str().is_some_and(|k| (k.starts_with("wfrun.") || k.starts_with("gate.")) && k != "wfrun.updated") {
            self.pushes.push(value);
        }
    }

    /// Reads pushes until a line after the last one waited for is `wanted` and has been pushed.
    fn until(&mut self, what: &str, wanted: impl Fn(&Value) -> bool) {
        loop {
            let lines = self.lines();
            let pushed = self.pushes.len().min(lines.len());
            if let Some(k) = lines[self.from.min(pushed)..pushed].iter().position(&wanted) {
                self.from += k + 1;
                return;
            }
            let event = self.watched.recv_timeout(Duration::from_secs(60)).unwrap_or_else(|_| panic!("gave up waiting for {what}: {lines:#?}"));
            self.keep(event);
        }
    }

    fn line(&mut self, kind: &str) {
        self.until(kind, |l| l["type"] == kind);
    }

    fn step(&mut self, stage: &str, step: Option<&str>, state: &str) {
        self.until(&format!("{stage} {step:?} {state}"), |l| l["type"] == "wfrun.step" && l["data"]["stage"] == stage && l["data"]["step"] == json!(step) && l["data"]["at"] == state);
    }

    /// Ends the pass of the engine that is going, if one is.
    fn settle(&self) {
        drop(self.t.sched.lock().unwrap_or_else(|e| e.into_inner()));
    }

    /// `wfrun.get` where the run waits.
    fn get(&mut self) {
        self.settle();
        self.gets.push(serde_json::to_value(self.t.wfrun_get(&self.run).unwrap()).unwrap());
    }

    /// The gate the stage waits at, decided from the Desktop.
    fn decide(&mut self, stage: &str, approve: bool) {
        let gate = self.t.store.gate_stage_get(&self.run, stage).unwrap().unwrap();
        self.t.gate_decide(&GateDecide { id: gate.id, approve, ..Default::default() }, "desktop").unwrap();
    }

    /// All that was read, with the run, the gate and the folder's ids and times masked. `apart`: the gate lines and pushes are lists
    /// of their own, for a run where a push thread writes too.
    fn record(mut self, d: &Path, apart: bool) -> Value {
        self.get();
        while let Ok(event) = self.watched.try_recv() {
            self.keep(event);
        }
        let lines = self.lines();
        assert_eq!(self.pushes.len(), lines.len(), "a push for each line: {lines:#?} {:#?}", self.pushes);
        let mut out = json!({
            "get": self.gets,
            "list": self.t.wfrun_list(&Default::default()).unwrap(),
            "gates": self.t.gate_list(&GateList::default()).unwrap(),
            "audit": self.t.store.audit_rows().unwrap().into_iter().map(|r| r.kind).collect::<Vec<_>>(),
        });
        for (name, all, key) in [("lines", lines, "type"), ("pushes", std::mem::take(&mut self.pushes), "kind")] {
            if apart {
                let (gate, run): (Vec<Value>, Vec<Value>) = all.into_iter().partition(|v| v[key].as_str().is_some_and(|k| k.starts_with("gate.")));
                out[name] = json!(run);
                out[format!("gate {name}")] = json!(gate);
            } else {
                out[name] = json!(all);
            }
        }
        let mut out = masked(&out, d);
        unbound(&mut out);
        out
    }
}

/// What `masked` does not know: the ids of check rows. Of a push gate `push` is left out: its content is `git/review.rs`'s.
fn unbound(v: &mut Value) {
    match v {
        Value::Object(m) => {
            if m.get("push").is_some_and(Value::is_object) {
                m.remove("push");
            }
            m.values_mut().for_each(unbound);
        }
        Value::Array(a) => a.iter_mut().for_each(unbound),
        Value::String(s) if s.strip_prefix("ck-").is_some_and(|hex| hex.len() >= 8 && hex.bytes().all(|b| b.is_ascii_hexdigit())) => *s = "<ck>".into(),
        _ => {}
    }
}

fn recorded(name: &str, got: Value) {
    let all: Value = serde_json::from_str(include_str!("record_tests.json")).unwrap();
    assert_eq!(got, all[name], "{name}, read now:\n{got}");
}

impl Gated {
    /// Waits for the step or fixer whose prompt holds `who`.
    fn wait(&self, who: &str) {
        wait_for(who, || self.0.lock().unwrap().iter().any(|(prompt, _)| prompt.contains(who)));
    }

    fn end(&self, rec: &Rec, who: &str, outcome: Outcome, findings: &[(&str, &str)], trace: Value) {
        self.wait(who);
        rec.settle();
        let sink = {
            let mut held = self.0.lock().unwrap();
            let i = held.iter().position(|(prompt, _)| prompt.contains(who)).unwrap();
            held.remove(i).1
        };
        let result = (outcome == Outcome::Succeeded).then(|| answer("done", findings, trace));
        sink.event(RunEvent::Finished { outcome, result, exit_code: None });
    }

    fn ok(&self, rec: &Rec, who: &str) {
        self.end(rec, who, Outcome::Succeeded, &[], json!({}));
    }
}

/// A run of one workflow over a folder of its own.
struct Run {
    d: std::path::PathBuf,
    held: Gated,
    keys: Arc<MemKeys>,
    t: Arc<Tasks>,
}

impl Run {
    fn new(name: &str) -> Run {
        let (d, held, keys) = (folder(name), Gated::default(), MemKeys::new());
        let t = hosted(&d, "events", &held, &keys);
        Run { d, held, keys, t }
    }

    fn start(&self, stages: Vec<Stage>) -> Rec {
        save(&self.t, "wf", stages);
        Rec::new(&self.t, || begin(&self.t, &self.d, "wf"))
    }

    fn done(self, rec: Rec, name: &str) {
        recorded(name, rec.record(&self.d, false));
        self.t.cancel_all_runs();
        let _ = std::fs::remove_dir_all(&self.d);
    }
}

fn one(id: &str, step: &str) -> Stage {
    stage(id, Arrangement::Sequence, &[(step, "dev", &format!("TASK-{step}"))])
}

fn gated(mut s: Stage) -> Stage {
    s.gate = "Go on?".into();
    s
}

fn looping(mut s: Stage, max: u32) -> Stage {
    s.fix_loop = Some(FixLoop { fixer: "fx".into(), max });
    s
}

/// `trace.branch` stands from the fix loop on: a round that goes to the fixer keeps what its steps said of branch and commit.
#[test]
fn record_a_sequence_a_parallel_stage_a_fix_loop_with_a_gate_and_a_manual_stage() {
    let r = Run::new("order");
    let mut manual = one("s4", "m");
    manual.mode = StageMode::Manual;
    let mut rec = r.start(vec![
        stage("s1", Arrangement::Sequence, &[("a", "dev", "TASK-a"), ("b", "dev", "TASK-b")]),
        stage("s2", Arrangement::Parallel, &[("c", "dev", "TASK-c"), ("d", "qa", "TASK-d")]),
        gated(looping(stage("s3", Arrangement::Sequence, &[("e", "rev", "TASK-e")]), 2)),
        manual,
    ]);
    for p in ["a", "b"] {
        rec.step("s1", Some(p), "running");
        rec.get();
        r.held.ok(&rec, &format!("TASK-{p}"));
    }
    rec.step("s2", Some("d"), "running");
    r.held.wait("TASK-c");
    r.held.wait("TASK-d");
    rec.get();
    r.held.ok(&rec, "TASK-c");
    rec.step("s2", Some("c"), "succeeded");
    rec.get();
    r.held.ok(&rec, "TASK-d");
    rec.step("s3", Some("e"), "running");
    rec.get();
    r.held.end(&rec, "TASK-e", Outcome::Succeeded, &[("high", "a bug"), ("low", "a nit")], json!({ "branch": "fix/order" }));
    r.held.wait("You are FIXER");
    rec.get();
    // the run keeps the fixer's trace, and never the one of the round that had findings
    r.held.end(&rec, "You are FIXER", Outcome::Succeeded, &[], json!({ "commit": "the-fix" }));
    rec.step("s3", Some("e"), "running");
    rec.get();
    r.held.ok(&rec, "TASK-e");
    rec.line("gate.created");
    rec.get();
    rec.decide("s3", true);
    rec.step("s4", None, "running");
    rec.get();
    r.t.wfrun_stage_done(&WfStageDone { id: rec.run.clone(), stage: "s4".into(), ok: true, note: Some("checked by hand".into()) }, "desktop").unwrap();
    rec.line("wfrun.done");
    r.done(rec, "order");
}

#[test]
fn record_a_failed_step_a_resume_and_a_later_gate_rejected() {
    let r = Run::new("resume");
    let mut rec = r.start(vec![one("s1", "a"), stage("s2", Arrangement::Sequence, &[("b", "dev", "TASK-b"), ("c", "dev", "TASK-c")]), gated(one("s3", "d"))]);
    rec.step("s1", Some("a"), "running");
    r.held.ok(&rec, "TASK-a");
    rec.step("s2", Some("b"), "running");
    r.held.end(&rec, "TASK-b", Outcome::Failed("asked to".into()), &[], json!({}));
    rec.line("wfrun.failed");
    rec.get();
    r.t.wfrun_resume(&rec.run, "desktop").unwrap();
    for (stage, p) in [("s2", "b"), ("s2", "c"), ("s3", "d")] {
        rec.step(stage, Some(p), "running");
        rec.get();
        r.held.ok(&rec, &format!("TASK-{p}"));
    }
    rec.line("gate.created");
    rec.get();
    rec.decide("s3", false);
    rec.line("wfrun.failed");
    r.done(rec, "resume");
}

#[test]
fn record_a_restart_while_a_stage_gate_waits() {
    let r = Run::new("restart");
    let mut rec = r.start(vec![gated(one("s1", "a")), one("s2", "b")]);
    rec.step("s1", Some("a"), "running");
    r.held.ok(&rec, "TASK-a");
    rec.line("gate.created");
    rec.get();
    while let Ok(event) = rec.watched.try_recv() {
        rec.keep(event);
    }
    // the next host: the same store, no memory of how the steps ran
    rec.before = rec.lines();
    host_ended(&r.t);
    let next = hosted(&r.d, "events2", &r.held, &r.keys);
    rec.watched = next.watch();
    rec.t = next.clone();
    assert_eq!(next.reconcile(), 0, "no step was going");
    rec.line("wfrun.failed");
    r.done(rec, "restart");
}

#[test]
fn record_a_cancel_at_a_stage_gate_and_a_resume_that_asks_it_again() {
    let r = Run::new("cancel");
    let mut rec = r.start(vec![gated(one("s1", "a")), one("s2", "b")]);
    rec.step("s1", Some("a"), "running");
    r.held.ok(&rec, "TASK-a");
    rec.line("gate.created");
    rec.get();
    r.t.wfrun_cancel(&rec.run).unwrap();
    rec.line("wfrun.cancelled");
    rec.get();
    r.t.wfrun_resume(&rec.run, "desktop").unwrap();
    rec.line("gate.created");
    rec.get();
    rec.decide("s1", true);
    rec.step("s2", Some("b"), "running");
    rec.get();
    r.held.ok(&rec, "TASK-b");
    rec.line("wfrun.done");
    r.done(rec, "cancel");
}

#[test]
fn record_findings_left_after_the_last_round() {
    let r = Run::new("left");
    let mut rec = r.start(vec![looping(stage("s1", Arrangement::Sequence, &[("a", "rev", "TASK-a")]), 1), one("s2", "b")]);
    rec.step("s1", Some("a"), "running");
    r.held.end(&rec, "TASK-a", Outcome::Succeeded, &[("high", "a bug")], json!({}));
    r.held.ok(&rec, "You are FIXER");
    rec.step("s1", Some("a"), "running");
    rec.get();
    r.held.end(&rec, "TASK-a", Outcome::Succeeded, &[("high", "a bug")], json!({}));
    rec.line("wfrun.failed");
    r.done(rec, "defects left");
}

/// A stage with `push` over the repository of the tests of `git/review.rs`.
fn push_run(repo: &Repo, stages: &[(&str, &str, bool)]) -> (Gated, Arc<Tasks>, Rec) {
    let held = Gated::default();
    let t = hosted(&repo.data, "events", &held, &MemKeys::new());
    let stages = stages.iter().map(|(id, p, push)| Stage { push: *push, ..one(id, p) }).collect();
    save(&t, "wf", stages);
    let a = WfRunStart { workflow: "wf".into(), task: TASK.into(), ticket: "IKE-9".into(), cwd: repo.work.clone(), runtime: Some("fake".into()), ..Default::default() };
    let rec = Rec::new(&t, || t.wfrun_start(&a, "desktop").unwrap());
    (held, t, rec)
}

#[test]
fn record_a_push_stage_with_nothing_to_push() {
    let repo = Repo::new("record-nothing");
    let (held, t, mut rec) = push_run(&repo, &[("s1", "a", true)]);
    rec.step("s1", Some("a"), "running");
    rec.get();
    held.ok(&rec, "TASK-a");
    rec.line("wfrun.done");
    recorded("nothing to push", rec.record(&repo.root, true));
    t.cancel_all_runs();
}

#[cfg(unix)]
#[test]
fn record_a_rejected_push_gate() {
    let repo = Repo::new("record-reject");
    repo.stub_gh();
    std::fs::write(repo.path().join("c.txt"), "new\n").unwrap();
    let (held, t, mut rec) = push_run(&repo, &[("s1", "a", true), ("s2", "b", false)]);
    rec.step("s1", Some("a"), "running");
    held.ok(&rec, "TASK-a");
    rec.line("gate.created");
    rec.get();
    rec.decide("s1", false);
    rec.step("s2", Some("b"), "running");
    rec.get();
    held.ok(&rec, "TASK-b");
    rec.line("wfrun.done");
    recorded("push rejected", rec.record(&repo.root, true));
    t.cancel_all_runs();
}

#[test]
fn record_a_check_that_fails_is_fixed_and_passes_before_the_gate() {
    let c = checked("record", &["test"], false);
    // the rig's own roles name skills, and whether those are on the machine is not the engine's
    c.t.role_save(&Role { id: "rec".into(), name: "Recorded".into(), instruction: "You build.".into(), ..Default::default() }).unwrap();
    // a prompt with these words is held by the adapter of the checked rig
    let s = gated(looping(stage("s1", Arrangement::Sequence, &[("a", "rec", "an owner's own work")]), 1));
    let s = Stage { condition: None, checks: vec!["test".into()], fix_loop: Some(FixLoop { fixer: "fixer".into(), max: 1 }), ..s };
    c.t.store.wf_apply(&[], &[Workflow { id: "wf".into(), name: "Flow wf".into(), description: String::new(), stages: vec![s], builtin: None }]).unwrap();
    c.codes.lock().unwrap().push_back(1);
    c.hold_fixer.store(true, Ordering::SeqCst);
    let mut rec = Rec::new(&c.t, || c.begin("wf", "desktop"));
    let end_held = |rec: &Rec| {
        rec.settle();
        let sink = c.held.lock().unwrap().remove(0);
        sink.event(RunEvent::Finished { outcome: Outcome::Succeeded, result: Some(answer("done", &[], json!({}))), exit_code: None });
    };
    rec.step("s1", Some("a"), "running");
    wait_for("the step", || c.held.lock().unwrap().len() == 1);
    rec.get();
    end_held(&rec);
    wait_for("the check fixer", || c.held.lock().unwrap().len() == 1);
    rec.get();
    end_held(&rec);
    rec.line("gate.created");
    rec.get();
    rec.decide("s1", true);
    rec.line("wfrun.done");
    recorded("checks", rec.record(&c.d, false));
}

#[test]
fn record_a_stage_with_no_steps_and_a_gate() {
    let r = Run::new("empty");
    let s = gated(stage("s1", Arrangement::Sequence, &[]));
    r.t.store.wf_apply(&[], &[Workflow { id: "wf".into(), name: "Flow wf".into(), description: String::new(), stages: vec![s], builtin: None }]).unwrap();
    let mut rec = Rec::new(&r.t, || begin(&r.t, &r.d, "wf"));
    rec.line("gate.created");
    rec.get();
    rec.decide("s1", true);
    rec.line("wfrun.done");
    r.done(rec, "no steps");
}

/// AC11 and AC12 beside the recording: a line with no push names its node too, what a reaction is given names none, and no word of an
/// instruction or of an answer is in the log or in a push.
#[test]
fn a_node_is_named_in_the_log_and_the_push_and_not_to_a_reaction() {
    let (t, log, d) = rig("node-key");
    let mark = |what: &str| [what, "canary", "53"].join("-");
    let skills = Some(vec![SkillRef { scope: "iketerm".into(), name: "ghost".into() }]);
    t.role_save(&Role { id: "told".into(), name: "Told".into(), instruction: mark("instruction"), skills, ..Default::default() }).unwrap();
    let said = ok(&mark("answer"), json!({ "report": mark("trace") }));
    let mut hand = stage("s2", Arrangement::Sequence, &[("m", "dev", "by hand")]);
    hand.mode = StageMode::Manual;
    save(&t, "wf-k", vec![stage("s1", Arrangement::Sequence, &[("a", "told", &said)]), hand]);
    let watched = t.watch();
    let run = t.wfrun_start(&WfRunStart { workflow: "wf-k".into(), task: format!("{}\n{}", mark("task"), mark("second")), cwd: d.to_string_lossy().into(), runtime: Some("fake".into()), ..Default::default() }, "desktop").unwrap();
    let lines = || log.tail(0, 5000).into_iter().filter(|l| l["type"].as_str().is_some_and(|k| k.starts_with("wfrun."))).collect::<Vec<Value>>();
    wait_for("the manual stage", || lines().iter().any(|l| l["data"]["stage"] == "s2" && l["data"]["at"] == "running"));
    t.wfrun_stage_done(&WfStageDone { id: run.id.clone(), stage: "s2".into(), ok: true, note: None }, "desktop").unwrap();
    let mut pushes: Vec<Value> = vec![];
    while !pushes.iter().any(|p| p["kind"] == "wfrun.done") {
        pushes.push(serde_json::to_value(watched.recv_timeout(Duration::from_secs(60)).expect("the run ends")).unwrap());
    }
    let named: Vec<(String, Option<String>)> = lines().iter().map(|l| (l["type"].as_str().unwrap().to_owned(), l["data"]["node"].as_str().map(str::to_owned))).collect();
    for (kind, node) in [("wfrun.skills_missing", "s1:a"), ("wfrun.step", "s1:a"), ("wfrun.step", "s2:.wait")] {
        assert!(named.contains(&(kind.into(), Some(node.into()))), "{kind} {node}: {named:?}");
    }
    assert!(named.iter().all(|(kind, node)| node.is_none() || kind == "wfrun.step" || kind == "wfrun.skills_missing"), "{named:?}");
    assert!(lines().iter().all(|l| l["data"]["node"].is_null() != l["data"]["step"].is_string()), "a line of a step names its node, one of a stage or a run none");
    assert!(pushes.iter().any(|p| p["run"]["node"] == "s1:a") && pushes.iter().any(|p| p["run"]["node"] == "s2:.wait"));
    // the push of an end goes out before what a reaction is given
    wait_for("the end to reach the reaction", || t.reactor.seen.lock().unwrap().iter().any(|e| e["kind"] == "wfrun.done"));
    let given = t.reactor.seen.lock().unwrap().clone();
    assert!(given.iter().any(|e| e["kind"] == "wfrun.step" && e["step"] == "a") && given.iter().any(|e| e["kind"] == "wfrun.done"), "{given:?}");
    assert!(given.iter().all(|e| e.get("node").is_none()), "{given:?}");
    let logged: String = std::fs::read_dir(d.join("events")).unwrap().map(|f| std::fs::read_to_string(f.unwrap().path()).unwrap_or_default()).collect();
    assert!(logged.contains("wfrun.done"), "the files of the log were read");
    let sent = serde_json::to_string(&pushes).unwrap();
    for what in ["instruction", "answer", "trace"] {
        assert!(!logged.contains(&mark(what)), "{what} is in the log");
    }
    // the root Task's title is the first line of the run's task: it is pushed, no line of the log holds it, and the rest of the task neither
    assert!(!serde_json::to_string(&lines()).unwrap().contains(&mark("task")), "the task is in a line of the run");
    assert!(!logged.contains(&mark("task")) && sent.contains(&mark("task")), "the title is pushed and is not in the log");
    assert!(!logged.contains(&mark("second")), "line two is in the log");
    for what in ["instruction", "answer", "trace", "second"] {
        assert!(!sent.contains(&mark(what)), "{what} is in a push");
    }
    let _ = std::fs::remove_dir_all(&d);
}
