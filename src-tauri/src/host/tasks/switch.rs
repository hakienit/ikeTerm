//! The kill switch's check (IKE-318, docs/v1-7-kill-switch-spec.md 12.3): while the host is stopped it starts nothing by itself. One function,
//! `Tasks::refuse_stopped`, is the check; it runs first inside `refuse_unattended` and early in the paths that would otherwise consume
//! something or say the wrong reason. What the owner presses at the computer (`sandbox::by_hand`) is never refused and never reads the store.
use super::*;
use crate::host::runtime::claude::sandbox::by_hand;
use crate::lang::tr;

/// The owner's one sentence for a refused start.
pub(in crate::host) fn stopped_text() -> String {
    tr(
        "Host đang dừng việc tự chạy: nó không tự bắt đầu việc gì; bật lại ở ikeTerm trên máy tính",
        "the host is stopped: it starts nothing by itself; turn it back on in ikeTerm on the computer",
    )
}

/// When the state cannot be read: a separate sentence, since it is not known that the host is stopped.
pub(in crate::host) fn unread_text() -> String {
    tr(
        "Host chưa đọc được trạng thái dừng nên không tự bắt đầu việc gì; thử lại sau",
        "the host could not read whether it is stopped, so it starts nothing by itself; try again later",
    )
}

/// Whether an error text is one of the two above, as a store write or a start gives it back.
pub(super) fn is_stop_text(message: &str) -> bool {
    message == stopped_text() || message == unread_text()
}

// Tests: where a stop lands inside `phone_decide_request`. 0: nowhere; 1: after its early checks, before the proposal is moved to `approved`;
// 2: after the move, before the run starts. The phone's late refusals (the store's guard and the move back) are tested through it.
#[cfg(test)]
thread_local! {
    pub(super) static LATE_STOP: std::cell::Cell<u8> = const { std::cell::Cell::new(0) };
}

impl Tasks {
    #[cfg(test)]
    pub(super) fn late_stop_at(&self, point: u8) {
        if LATE_STOP.get() == point {
            self.store.set_stopped_for_tests(true);
        }
    }

    /// The kill switch's one check. `by_hand(by)` is evaluated first and returns `Ok` without reading the store. Otherwise, while the host is
    /// stopped: one `unattended.refused` event {by, what, reason: "stopped"}, `Forbidden` with `stopped_text()`, before anything is made or
    /// consumed. A state that cannot be read refuses too (fail closed), with `unread_text()` and the event `automatic.read_failed`.
    pub(super) fn refuse_stopped(&self, by: &str, what: &str) -> Result<(), ErrorBody> {
        if by_hand(by) {
            return Ok(());
        }
        match self.store.guard_stopped() {
            Ok(false) => Ok(()),
            Ok(true) => {
                let _ = self.log.append(None, "unattended.refused", json!({ "by": by, "what": what, "reason": "stopped" }));
                Err(err(ErrorCode::Forbidden, stopped_text()))
            }
            Err(_) => {
                let _ = self.log.append(None, "automatic.read_failed", json!({}));
                Err(err(ErrorCode::Forbidden, unread_text()))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::eventlog::EventLog;
    use crate::host::store::{Decider, Store};
    use crate::host::{Host, NoObserver, RING_BYTES};
    use std::path::Path;

    fn rig(name: &str) -> (Arc<Tasks>, Arc<EventLog>, std::path::PathBuf) {
        let d = std::env::temp_dir().join(format!("iketerm-switch-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let log = EventLog::open(&d.join("events"), 1).unwrap();
        let t = Tasks::new(Store::open(&d).unwrap(), log.clone(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
        (t, log, d)
    }

    fn events(log: &EventLog, kind: &str) -> Vec<Value> {
        log.tail(0, 1000).into_iter().filter(|e| e["type"] == kind).map(|e| e["data"].clone()).collect()
    }

    #[test]
    fn the_check_refuses_what_is_not_by_hand_while_stopped_and_logs_the_by_and_a_reason_word_only() {
        let (t, log, d) = rig("check");
        for by in ["rule:hm-1", "extension:x", "phone:ph-1", "discord", "bot", "", "Desktop", "PLAN:x", "plan"] {
            assert!(t.refuse_stopped(by, "run").is_ok(), "running: {by:?}");
        }
        t.store.set_stopped_for_tests(true);
        for by in ["rule:hm-1", "extension:x", "phone:ph-1", "discord", "bot", "", "Desktop", "PLAN:x", "plan"] {
            let e = t.refuse_stopped(by, "run").unwrap_err();
            assert_eq!((e.code, e.message), (ErrorCode::Forbidden, stopped_text()), "{by:?}");
        }
        for by in ["desktop", "plan:pl-1"] {
            assert!(t.refuse_stopped(by, "run").is_ok(), "by hand: {by}");
        }
        let said = events(&log, "unattended.refused");
        assert_eq!(said.len(), 9, "one event for each refusal, none for what is by hand");
        assert_eq!(said[0], json!({ "by": "rule:hm-1", "what": "run", "reason": "stopped" }));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_state_that_cannot_be_read_refuses_with_its_own_sentence_and_by_hand_work_never_reads_it() {
        let (t, log, d) = rig("unread");
        t.store.conn_for_tests().execute_batch("DROP TABLE host_guard;").unwrap();
        let e = t.refuse_stopped("rule:hm-1", "rule").unwrap_err();
        assert_eq!((e.code, e.message.as_str()), (ErrorCode::Forbidden, unread_text().as_str()));
        assert_ne!(unread_text(), stopped_text(), "not known to be stopped: another sentence");
        assert!(!unread_text().contains(&stopped_text()) && unread_text().starts_with("Host "));
        assert_eq!(events(&log, "automatic.read_failed").len(), 1);
        assert!(events(&log, "unattended.refused").is_empty(), "it is not a stop refusal");
        // the Desktop's own work and a Plan's step never touch the row
        assert!(t.refuse_stopped("desktop", "run").is_ok() && t.refuse_stopped("plan:pl-1", "run").is_ok());
        assert!(t.refuse_unattended("desktop", "run").is_ok());
        let _ = std::fs::remove_dir_all(&d);
    }

    /// The stop comes before the fence's early return: an owner who allowed unfenced runs, and a machine that fences, still stop.
    #[test]
    fn the_stop_holds_where_the_fence_would_have_allowed_the_start() {
        let (t, _log, d) = rig("fence");
        crate::host::runtime::claude::sandbox::allow_unfenced_for_tests(&d);
        assert!(t.refuse_unattended("rule:hm-1", "run").is_ok(), "allowed unfenced and running: the fence lets it through");
        t.store.set_stopped_for_tests(true);
        assert_eq!(t.refuse_unattended("rule:hm-1", "run").unwrap_err().message, stopped_text());
        assert_eq!(t.refuse_unattended("bot", "ask").unwrap_err().message, stopped_text());
        assert!(t.refuse_unattended("desktop", "run").is_ok());
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC8 (e), AC10: a gate approved by a phone while stopped stays pending; its rejection and the Desktop's approval work.
    #[test]
    fn while_stopped_a_phone_cannot_approve_a_gate_and_every_rejection_and_the_desktop_can() {
        let (t, _log, d) = rig("gate");
        crate::host::runtime::claude::sandbox::allow_unfenced_for_tests(&d);
        let root = t.store.task_create(&NewTask { title: "root".into(), prompt: "p".into(), cwd: d.to_string_lossy().into(), repo: None, legacy: None, grant: None }, &Decider::desktop()).unwrap();
        let gates: Vec<Gate> = (1..=4).map(|i| t.store.gate_ensure_stage(&root.id, &format!("wr-{i}"), "s1", "Review", None).unwrap().0).collect();
        let ask = |g: &Gate, approve: bool| GateDecide { id: g.id.clone(), approve, ..Default::default() };
        let state = |g: &Gate| t.store.gate_get(&g.id).unwrap().unwrap().state;
        t.store.set_stopped_for_tests(true);
        let e = t.gate_decide_by(&ask(&gates[0], true), "phone:Pixel").unwrap_err();
        assert_eq!((e.code, e.message), (ErrorCode::Forbidden, stopped_text()));
        assert_eq!(state(&gates[0]), GateState::Pending);
        assert_eq!(t.gate_decide_by(&ask(&gates[1], false), "phone:Pixel").unwrap().state, GateState::Rejected);
        assert_eq!(t.gate_decide(&ask(&gates[2], true), CLIENT_DESKTOP).unwrap().state, GateState::Approved);
        assert_eq!(t.gate_decide(&ask(&gates[3], false), CLIENT_DESKTOP).unwrap().state, GateState::Rejected);
        t.store.set_stopped_for_tests(false);
        assert_eq!(t.gate_decide_by(&ask(&gates[0], true), "phone:Pixel").unwrap().state, GateState::Approved);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC8 (g, as far as R1a-1 goes), AC10: a start by a blocked `by` while stopped makes no Task and no run; the Desktop's start works.
    #[test]
    fn while_stopped_a_run_started_by_a_blocked_decider_makes_no_task_and_no_run_and_the_desktops_start_works() {
        let (t, _log, d) = rig("start");
        crate::host::runtime::claude::sandbox::allow_unfenced_for_tests(&d);
        t.role_save(&Role { id: "qa".into(), name: "QA".into(), instruction: "You test.".into(), ..Default::default() }).unwrap();
        let step = WorkflowStep { id: "a".into(), role: "qa".into(), task: "[{\"event\":\"started\"},{\"event\":\"hang\"}]".into() };
        let stage = Stage { id: "s1".into(), name: "S1".into(), arrangement: Arrangement::Sequence, mode: StageMode::Auto, steps: vec![step], fix_loop: None, gate: String::new(), push: false };
        t.workflow_save(&Workflow { id: "wf-fix".into(), name: "Fix".into(), description: String::new(), stages: vec![stage], builtin: None }).unwrap();
        let start = WfRunStart { workflow: "wf-fix".into(), task: "t".into(), cwd: d.to_string_lossy().into(), runtime: Some("fake".into()), ..Default::default() };
        t.store.set_stopped_for_tests(true);
        for by in ["rule:hm-1", "extension:x", "phone:ph-1", "discord"] {
            let e = t.wfrun_start_by(&start, &Decider::by(by.to_string())).unwrap_err();
            assert_eq!((e.code, e.message), (ErrorCode::Forbidden, stopped_text()), "{by}");
        }
        assert!(t.store.task_list(None, 50, None).unwrap().is_empty(), "no Task");
        assert!(t.wfrun_list(&WfRunList::default()).unwrap().is_empty(), "no run");
        let run = t.wfrun_start(&start, CLIENT_DESKTOP).expect("what the owner presses at the computer runs");
        assert_eq!(run.decided_by, "desktop");
        t.wfrun_cancel(&run.id).unwrap();
        let _ = std::fs::remove_dir_all(&d);
    }

    // ---- AC34: the scan of the callers (the source of the crate, read as text) ----
    /// Every `.rs` file of the crate with its path under `src/`, but the files of tests.
    fn sources() -> Vec<(String, String)> {
        fn walk(dir: &Path, root: &Path, out: &mut Vec<(String, String)>) {
            for e in std::fs::read_dir(dir).unwrap().flatten() {
                let p = e.path();
                if p.is_dir() {
                    walk(&p, root, out);
                    continue;
                }
                let name = p.file_name().unwrap().to_string_lossy().into_owned();
                if !name.ends_with(".rs") || name == "tests.rs" || name.ends_with("_tests.rs") {
                    continue;
                }
                let rel = p.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/");
                out.push((rel, std::fs::read_to_string(&p).unwrap()));
            }
        }
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let mut out = vec![];
        walk(&root, &root, &mut out);
        out
    }

    /// The source with the inside of every comment, string and char literal blanked (line breaks kept), so a brace in one is not counted.
    fn masked(src: &str) -> String {
        let c: Vec<char> = src.chars().collect();
        let blank = |ch: char| if ch == '\n' { '\n' } else { ' ' };
        let (mut out, mut i) = (String::with_capacity(src.len()), 0);
        while i < c.len() {
            if c[i] == '/' && c.get(i + 1) == Some(&'/') {
                while i < c.len() && c[i] != '\n' {
                    out.push(' ');
                    i += 1;
                }
                continue;
            }
            if c[i] == 'r' && (i == 0 || !(c[i - 1].is_alphanumeric() || c[i - 1] == '_')) {
                let hashes = c[i + 1..].iter().take_while(|x| **x == '#').count();
                if c.get(i + 1 + hashes) == Some(&'"') {
                    // r#"..."#: to the closing quote followed by as many hashes
                    let close: Vec<char> = std::iter::once('"').chain(std::iter::repeat_n('#', hashes)).collect();
                    out.extend(std::iter::repeat_n(' ', hashes + 2));
                    i += hashes + 2;
                    while i < c.len() && !c[i..].starts_with(&close) {
                        out.push(blank(c[i]));
                        i += 1;
                    }
                    let end = (i + close.len()).min(c.len());
                    out.extend(std::iter::repeat_n(' ', end - i));
                    i = end;
                    continue;
                }
            }
            if c[i] == '"' {
                out.push(' ');
                i += 1;
                while i < c.len() && c[i] != '"' {
                    if c[i] == '\\' {
                        out.push(' ');
                        i += 1;
                    }
                    if i < c.len() {
                        out.push(blank(c[i]));
                        i += 1;
                    }
                }
                if i < c.len() {
                    out.push(' ');
                    i += 1;
                }
                continue;
            }
            if c[i] == '\'' {
                // a char literal ('x' or an escape); a lifetime is left as it is
                let end = if c.get(i + 1) == Some(&'\\') { c[i + 2..].iter().take(12).position(|x| *x == '\'').map(|p| i + 3 + p) } else if c.get(i + 2) == Some(&'\'') { Some(i + 3) } else { None };
                if let Some(end) = end {
                    out.extend(std::iter::repeat_n(' ', end - i));
                    i = end;
                    continue;
                }
            }
            out.push(c[i]);
            i += 1;
        }
        out
    }

    /// The text of a file without its test items: every item under `#[cfg(test)]` is removed (a `mod tests { ... }` by brace count, a `mod x;`
    /// or a `use` by its `;`), never the rest of the file at the first one (that would drop real code), and without comment lines.
    fn without_tests(src: &str) -> String {
        let lines: Vec<&str> = src.lines().collect();
        let mask = masked(src);
        let code: Vec<&str> = mask.lines().collect();
        let (mut out, mut i) = (String::new(), 0);
        while i < lines.len() {
            if lines[i].trim_start().starts_with("#[cfg(test)]") || lines[i].trim_start().starts_with("#[cfg(all(test") {
                let mut j = i + 1;
                while j < lines.len() && (lines[j].trim_start().starts_with("#[") || lines[j].trim_start().starts_with("//")) {
                    j += 1;
                }
                let (mut depth, mut opened) = (0i32, false);
                while j < lines.len() {
                    let mut ended = false;
                    for ch in code[j].chars() {
                        match ch {
                            '{' => (depth, opened) = (depth + 1, true),
                            '}' => depth -= 1,
                            ';' if !opened => ended = true,
                            _ => {}
                        }
                    }
                    j += 1;
                    if ended || (opened && depth <= 0) {
                        break;
                    }
                }
                i = j;
                continue;
            }
            if !lines[i].trim_start().starts_with("//") {
                out.push_str(lines[i]);
                out.push('\n');
            }
            i += 1;
        }
        out
    }

    fn prod_sources() -> Vec<(String, String)> {
        sources()
            .into_iter()
            .map(|(p, s)| {
                let cut = without_tests(&s);
                assert!(!cut.contains("#[test]") && !cut.contains("mod tests"), "{p}: a test is left after the cut");
                (p, cut)
            })
            .collect()
    }

    /// The files that hold `pat` as a call (a definition `fn name(` is not one) and how often.
    fn calls(files: &[(String, String)], name: &str) -> Vec<(String, usize)> {
        let pat = format!("{name}(");
        files
            .iter()
            .filter_map(|(p, s)| {
                let n = s.matches(&pat).count() - s.matches(&format!("fn {pat}")).count();
                (n > 0).then(|| (p.clone(), n))
            })
            .collect()
    }


    /// The text of function `name` in a production source: from its line to the closing brace at the same indent.
    fn body_of(files: &[(String, String)], file: &str, name: &str) -> String {
        let src = &files.iter().find(|(p, _)| p == file).unwrap_or_else(|| panic!("{file} was not found")).1;
        let lines: Vec<&str> = src.lines().collect();
        let from = lines.iter().position(|l| l.contains(&format!("fn {name}("))).unwrap_or_else(|| panic!("no fn {name} in {file}"));
        let indent = lines[from].len() - lines[from].trim_start().len();
        let close = format!("{}}}", " ".repeat(indent));
        let to = (from + 1..lines.len()).find(|j| lines[*j] == close).unwrap_or_else(|| panic!("fn {name} does not end"));
        lines[from..=to].join("\n")
    }

    /// V1-7 (AC34): every start that is not by hand is on a path that asks the stop check, and a new caller fails here until it is added on
    /// purpose (V1-8 and V3 will). The files of the table of docs/v1-7-kill-switch-spec.md 2.4.
    #[test]
    fn the_callers_that_start_work_are_the_files_of_the_table_and_each_one_that_is_not_by_hand_asks_the_stop_check() {
        let files: Vec<(String, String)> = prod_sources().into_iter().filter(|(p, _)| p.starts_with("host/") && p != "host/runtime/mod.rs").collect();
        assert!(files.iter().any(|(p, s)| p == "host/tasks/switch.rs" && s.contains("fn refuse_stopped")), "the cut kept the real code");
        // every caller of a start, by file and how many times: a new caller (V1-8, V3), in a listed file or not, fails here until it is added on
        // purpose together with the stop check on its path. `host/runtime/mod.rs` is left out: its one `.start(` is the registry handing a
        // started run to its adapter, below the check (`registry.start(` in tasks.rs is the caller that counts).
        let at = |list: &[(&str, usize)]| list.iter().map(|(p, n)| (p.to_string(), *n)).collect::<Vec<_>>();
        let pinned: [(&str, Vec<(String, usize)>); 8] = [
            ("wfrun_start_by", at(&[("host/tasks/api.rs", 1), ("host/tasks/engine.rs", 1), ("host/tasks/phone_ops.rs", 1)])),
            ("wfrun_start_with", at(&[("host/tasks/engine.rs", 1), ("host/tasks/monitors.rs", 1), ("host/tasks/reactions.rs", 1)])),
            ("wfrun_start_in", at(&[("host/tasks/engine.rs", 2)])),
            ("wfrun_start_item", at(&[("host/server.rs", 1)])),
            ("start_run", at(&[("host/tasks.rs", 2), ("host/tasks/engine.rs", 1), ("host/tasks/subtask.rs", 1)])),
            (".start", at(&[("host/server.rs", 1), ("host/tasks.rs", 1), ("host/tasks/orchestrator.rs", 1)])),
            ("registry.start", at(&[("host/tasks.rs", 1)])),
            ("claude_reply", at(&[("host/tasks/phone.rs", 1)])),
        ];
        for (name, want) in pinned {
            let mut got = calls(&files, name);
            got.sort();
            assert_eq!(got, want, "the callers of {name}( changed: update this list and the table of 2.4 on purpose, with the stop check on the new path");
        }
        // the check: its callers and where they are
        let total: usize = calls(&files, "refuse_stopped").iter().map(|(_, n)| n).sum();
        assert_eq!(total, 5, "refuse_stopped( has five callers: {:?}", calls(&files, "refuse_stopped"));
        for (file, name) in [("host/tasks.rs", "refuse_unattended"), ("host/tasks/monitors.rs", "rule_start"), ("host/tasks/reactions.rs", "reaction_run"), ("host/tasks/reactions.rs", "ops_for"), ("host/tasks/phone_ops.rs", "phone_decide_request")] {
            assert!(body_of(&files, file, name).contains("refuse_stopped("), "fn {name} asks the stop check");
        }
        // the first thing the fence's check does, before its early return
        let unattended = body_of(&files, "host/tasks.rs", "refuse_unattended");
        let first = unattended.lines().skip(1).map(str::trim).find(|l| !l.is_empty()).unwrap();
        assert_eq!(first, "self.refuse_stopped(by, what)?;");
        // by hand never reads the store: the by-hand test comes before the read
        let check = body_of(&files, "host/tasks/switch.rs", "refuse_stopped");
        assert!(check.find("by_hand(").unwrap() < check.find("guard_stopped(").unwrap());
        // the phone's late refusal and the stores' own
        assert_eq!(calls(&files, "api_request_approve_unless_stopped"), [("host/tasks/phone_ops.rs".to_string(), 1)]);
        for (name, file) in [("wfrun_create_linked", "host/store.rs"), ("gate_decide", "host/store.rs"), ("gate_decide_push", "host/store.rs")] {
            assert!(body_of(&files, file, name).contains("switch::refuse_in("), "fn {name} refuses a blocked by inside its transaction");
        }
        assert!(body_of(&files, "host/store/switch.rs", "refuse_in").contains("by_hand("));
        assert!(body_of(&files, "host/store/switch.rs", "api_request_approve_unless_stopped").contains("by_hand("));
        // the one call of the bot's chat sits after the fence's and stop's check, in the same closure
        let world = body_of(&files, "host/tasks/phone.rs", "phone_world_real");
        assert_eq!(world.matches("claude_reply(").count(), 1);
        assert!(world.find("refuse_unattended(").unwrap() < world.find("claude_reply(").unwrap());
    }
}
