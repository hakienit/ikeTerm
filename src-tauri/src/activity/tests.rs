use super::*;
use std::io::Write;

#[test]
fn transcript_digest_reads_again_only_when_the_file_changes() {
    let dir = std::env::temp_dir().join(format!("iketerm-digest-{}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    let file = dir.join("s.jsonl");
    let turn = |text: &str| format!("{{\"type\":\"user\",\"message\":{{\"role\":\"user\",\"content\":\"{text}\"}}}}\n");
    fs::write(&file, turn("first")).unwrap();
    assert_eq!(transcript_digest(&file).unwrap().0.messages.len(), 1);
    // the cache answers while the file is unchanged: drop the cached digest's turns and ask again
    DIGESTS.lock().unwrap().as_mut().unwrap().get_mut(&file).unwrap().2.messages.clear();
    assert!(transcript_digest(&file).unwrap().0.messages.is_empty());
    // a new turn changes the size: the file is read again
    fs::OpenOptions::new().append(true).open(&file).unwrap().write_all(turn("second").as_bytes()).unwrap();
    assert_eq!(transcript_digest(&file).unwrap().0.messages.len(), 2);
    fs::remove_dir_all(&dir).unwrap();
}

fn temp(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("iketerm-activity-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn digest_splits_the_transcript_into_runs_one_per_prompt() {
    let lines = [
        r#"{"type":"user","uuid":"u1","timestamp":"2026-11-21T10:00:00Z","message":{"role":"user","content":"fix the build"}}"#,
        r#"{"type":"assistant","timestamp":"2026-11-21T10:00:05Z","message":{"id":"m1","usage":{"input_tokens":10,"cache_read_input_tokens":90,"output_tokens":5},"content":[{"type":"text","text":"ok"}]}}"#,
        r#"{"type":"assistant","timestamp":"2026-11-21T10:00:06Z","message":{"id":"m1","usage":{"input_tokens":10,"cache_read_input_tokens":90,"output_tokens":5},"content":[{"type":"tool_use","name":"Bash","input":{"command":"npm test"}}]}}"#,
        r#"{"type":"user","uuid":"t1","timestamp":"2026-11-21T10:00:07Z","message":{"role":"user","content":[{"type":"tool_result","content":"ok"}]}}"#,
        r#"{"type":"assistant","timestamp":"2026-11-21T10:00:09Z","message":{"id":"m2","usage":{"input_tokens":1,"output_tokens":7},"content":[{"type":"text","text":"done"}]}}"#,
        r#"{"type":"user","uuid":"u2","timestamp":"2026-11-21T10:05:00Z","message":{"role":"user","content":[{"type":"text","text":"now the docs"}]}}"#,
    ]
    .join("\n");
    let runs = digest(&lines).runs;
    assert_eq!(runs.len(), 2, "a tool result is not a new run");
    assert_eq!((runs[0].id.as_str(), runs[0].prompt.as_str()), ("u1", "fix the build"));
    assert_eq!(runs[0].output_tokens, 12, "a reply split over two lines counts once");
    assert_eq!(runs[0].input_tokens, 101);
    assert_eq!(runs[0].tools, 1);
    assert_eq!((runs[0].started.as_str(), runs[0].last.as_str()), ("2026-11-21T10:00:00Z", "2026-11-21T10:00:09Z"));
    assert_eq!((runs[1].prompt.as_str(), runs[1].output_tokens), ("now the docs", 0));
}

#[test]
fn lsof_names_belong_to_the_pid_before_them() {
    let text = "p10\nf1\nn/tmp/a.output\np20\nn*:5173\nn[::1]:5173\n";
    assert_eq!(parse_lsof(text), [(10, "/tmp/a.output".into()), (20, "*:5173".into()), (20, "[::1]:5173".into())]);
}

#[test]
fn ps_rows_keep_the_short_command() {
    assert_eq!(parse_ps("  1   0 /sbin/launchd\n 42  1 node\nbad\n"), [(1, 0, "launchd".into()), (42, 1, "node".into())]);
}

#[test]
fn a_task_is_only_the_processes_holding_its_output_file() {
    let ps = parse_ps("10 1 zsh\n11 10 claude\n12 11 zsh\n13 12 node\n14 11 mcp-server\n30 1 zsh\n");
    let open = vec![(12, "/tmp/claude-501/p/s/tasks/b1.output".to_string()), (14, "/tmp/x/b2.output".into()), (30, "/tmp/y/b1.output".into()), (11, "/tmp/z/b1.output".into())];
    assert_eq!(task_pids(11, "b1", &ps, &open), vec![12], "not the MCP server, not another tab, not claude itself");
    assert!(task_pids(11, "b9", &ps, &open).is_empty());
}

#[test]
#[cfg(unix)]
fn task_stop_ends_the_command_and_leaves_its_parent() {
    let dir = temp("taskstop");
    let out = dir.join("t1.output");
    // The parent stands in for claude; its child holds t1.output open like a background Bash command.
    let mut parent = std::process::Command::new("/bin/sh").arg("-c").arg(format!("(exec 3>'{}'; sleep 30) & sleep 30", out.display())).spawn().unwrap();
    let ok = (0..50).any(|_| {
        std::thread::sleep(std::time::Duration::from_millis(100));
        out.exists() && !task_pids(parent.id(), "t1", &parse_ps(&run("ps", &["-Ao", "pid=,ppid=,comm="])), &lsof_of(trees(&[parent.id()], &parse_ps(&run("ps", &["-Ao", "pid=,ppid=,comm="]))).into_keys(), &[])).is_empty()
    });
    assert!(ok, "the child never opened its output file");
    assert!(task_stop(parent.id(), "t1".into()).unwrap() >= 1);
    std::thread::sleep(std::time::Duration::from_millis(300));
    assert!(parent.try_wait().unwrap().is_none(), "the parent keeps running");
    assert_eq!(task_stop(parent.id(), "t1".into()).unwrap(), 0, "nothing left to stop");
    parent.kill().unwrap();
    let _ = parent.wait();
    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn trees_map_children_to_their_root() {
    let ps = parse_ps("10 1 zsh\n11 10 claude\n12 11 node\n20 1 zsh\n");
    let owner = trees(&[10, 20], &ps);
    assert_eq!((owner[&12], owner[&20]), (10, 20));
    assert!(!owner.contains_key(&1));
}

#[test]
fn subagents_read_meta_and_skip_bad_files() {
    let dir = temp("sub");
    let sub = dir.join("subagents");
    fs::create_dir_all(&sub).unwrap();
    fs::write(sub.join("agent-a1.meta.json"), r#"{"agentType":"Explore","description":"Map","requestShape":"background","finished":true,"new":1}"#).unwrap();
    fs::write(sub.join("agent-a2.meta.json"), "not json").unwrap();
    let got = subagents(&dir);
    assert_eq!(got.len(), 1);
    assert_eq!((got[0].id.as_str(), got[0].agent_type.as_str(), got[0].background, got[0].finished), ("a1", "Explore", true, true));
    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn subagent_without_finished_flag_counts_as_done_once_quiet() {
    let dir = temp("sub-quiet");
    let sub = dir.join("subagents");
    fs::create_dir_all(&sub).unwrap();
    // A crashed or killed session leaves no "finished" flag. Fresh: running. Untouched for an hour: done.
    fs::write(sub.join("agent-new.meta.json"), r#"{"agentType":"Explore"}"#).unwrap();
    fs::write(sub.join("agent-new.jsonl"), "{}\n").unwrap();
    fs::write(sub.join("agent-old.meta.json"), r#"{"agentType":"Explore"}"#).unwrap();
    let hour_ago = std::time::SystemTime::now() - std::time::Duration::from_secs(3600);
    for name in ["agent-old.meta.json", "agent-old.jsonl"] {
        let path = sub.join(name);
        if name.ends_with(".jsonl") {
            fs::write(&path, "{}\n").unwrap();
        }
        fs::File::options().write(true).open(&path).unwrap().set_modified(hour_ago).unwrap();
    }
    let got: HashMap<String, bool> = subagents(&dir).into_iter().map(|s| (s.id, s.finished)).collect();
    assert_eq!(got, HashMap::from([("new".to_string(), false), ("old".to_string(), true)]));
    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn tasks_skip_subagent_links_and_mark_open_files_running() {
    let dir = temp("tasks");
    fs::write(dir.join("b1.output"), "one\n\ntwo\nthree\nfour\n").unwrap();
    fs::write(dir.join("b2.output"), "").unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(dir.join("b1.output"), dir.join("a9.output")).unwrap();
    let mut got = tasks(&dir, &HashSet::from(["b1.output".to_string()]), &dir.join("none.jsonl"));
    got.sort_by(|a, b| a.id.cmp(&b.id));
    assert_eq!(got.iter().map(|t| (t.id.as_str(), t.running)).collect::<Vec<_>>(), [("b1", true), ("b2", false)]);
    assert_eq!(got[0].tail, "two\nthree\nfour");
    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn task_labels_read_appended_lines_only() {
    let dir = temp("labels");
    let path = dir.join("s.jsonl");
    let call = |id: &str, input: &str| format!(r#"{{"type":"assistant","message":{{"content":[{{"type":"tool_use","id":"{id}","name":"Bash","input":{input}}}]}}}}"#);
    let result = |id: &str, task: &str| format!(r#"{{"type":"user","message":{{"content":[{{"type":"tool_result","tool_use_id":"{id}"}}]}},"toolUseResult":{{"backgroundTaskId":"{task}"}}}}"#);
    let first = [call("t1", r#"{"command":"npm run dev","description":"Start the dev app","run_in_background":true}"#), result("t1", "b1")].join("\n");
    fs::write(&path, first + "\n").unwrap();
    assert_eq!(task_labels(&path), HashMap::from([("b1".to_string(), "Start the dev app".to_string())]));
    let more = [call("t2", r#"{"command":"cargo test\nmore","run_in_background":true}"#), result("t2", "b2")].join("\n");
    fs::OpenOptions::new().append(true).open(&path).unwrap().write_all((more + "\n").as_bytes()).unwrap();
    assert_eq!(task_labels(&path)["b2"], "cargo test");
    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn digest_keeps_turns_tools_model_and_context() {
    let lines = [
        r#"{"type":"user","message":{"role":"user","content":"Fix the tests"}}"#,
        r#"{"type":"assistant","message":{"model":"claude-opus-5-5","usage":{"input_tokens":2,"cache_creation_input_tokens":100,"cache_read_input_tokens":900,"output_tokens":5},"content":[{"type":"thinking","thinking":"x"},{"type":"tool_use","name":"Bash","input":{"command":"npm test\nmore"}}]}}"#,
        r#"{"type":"user","message":{"content":[{"type":"tool_result","content":"ok"}]}}"#,
        "not json",
        r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Done."}]}}"#,
        r#"{"type":"user","message":{"content":"<command-name>/clear</command-name>"}}"#,
    ]
    .join("
");
    let d = digest(&lines);
    assert_eq!(d.model.as_deref(), Some("claude-opus-5-5"));
    assert_eq!(d.effort, None, "no per-turn effort in these lines");
    let e = digest(r#"{"type":"assistant","effort":"low","perTurnEffort":"high","message":{"content":[]}}"#);
    assert_eq!(e.effort.as_deref(), Some("high"));
    let s = serde_json::json!({"effortLevel": "low", "modelSettings": {"claude-opus-5-5": {"effortLevel": "medium"}}});
    assert_eq!(setting_effort(&s, Some("claude-opus-5-5[1m]")).as_deref(), Some("medium"));
    assert_eq!(setting_effort(&s, Some("claude-haiku-5-5")).as_deref(), Some("low"));
    assert_eq!(d.context_used, Some(1002));
    let got: Vec<(&str, &str)> = d.messages.iter().map(|m| (m.role, m.text.as_str())).collect();
    assert_eq!(got, [("user", "Fix the tests"), ("tool", "Bash(npm test)"), ("agent", "Done.")]);
}

#[test]
fn digest_keeps_small_pictures_with_the_user_text_and_drops_big_or_odd_ones() {
    let big = "A".repeat(200_001);
    let lines = [
        r#"{"type":"user","message":{"content":[{"type":"image","source":{"type":"base64","media_type":"image/png","data":"iVBOR"}},{"type":"image","source":{"type":"base64","media_type":"image/svg+xml","data":"PHN2Zz4="}},{"type":"text","text":"Look at this"}]}}"#.to_string(),
        format!(r#"{{"type":"user","message":{{"content":[{{"type":"image","source":{{"type":"base64","media_type":"image/jpeg","data":"{big}"}}}},{{"type":"text","text":"Too big"}}]}}}}"#),
        r#"{"type":"user","message":{"content":[{"type":"image","source":{"type":"url","url":"https://x/y.png"}}]}}"#.to_string(),
        r#"{"type":"user","message":{"content":[{"type":"image","source":{"type":"base64","media_type":"image/webp","data":"UklGR"}}]}}"#.to_string(),
    ]
    .join("\n");
    let d = digest(&lines);
    let got: Vec<(&str, &str, Vec<&str>)> = d.messages.iter().map(|m| (m.role, m.text.as_str(), m.images.iter().map(|i| i.as_str()).collect())).collect();
    assert_eq!(
        got,
        [
            ("user", "Look at this", vec!["data:image/png;base64,iVBOR"]),
            ("user", "Too big", vec![]),
            ("user", "", vec!["data:image/webp;base64,UklGR"]),
        ],
        "a small known picture rides with its text; a big one, an svg and a linked one are dropped; a picture alone still shows"
    );
}

#[test]
fn session_files_are_pid_json_only() {
    assert!(is_session_file("49990.json"));
    assert!(!is_session_file("49990.abc.key"));
    assert!(!is_session_file("x.json"));
    assert!(!is_session_file(".json"));
}

#[test]
fn script_phases_reads_the_meta_titles_only() {
    let script = "export const meta = {\n  name: 'x',\n  phases: [\n    { title: \"Plan\", detail: \"a\" },\n    { title: 'Deliver' },\n    { title: `Verify` },\n  ],\n}\nphase('Plan')\nagent({ title: 'not a phase' })\n";
    assert_eq!(workflows::script_phases(script), ["Plan", "Deliver", "Verify"]);
    assert!(workflows::script_phases("no meta").is_empty());
}

#[test]
fn finished_run_lists_phases_in_order_and_maps_agent_states() {
    let v: serde_json::Value = serde_json::from_str(
        r#"{"runId":"wf_1","workflowName":"demo-run","status":"killed","summary":"s",
        "phases":[{"title":"Plan"},{"title":"Deliver"}],
        "workflowProgress":[
          {"type":"workflow_phase","index":1,"title":"Plan"},
          {"type":"workflow_phase","index":3,"title":"▸ demo-deliver","kind":"child"},
          {"type":"workflow_agent","agentId":"a1","label":"build","agentType":"demo-frontend-engineer","phaseTitle":"▸ demo-deliver","state":"done","attempt":2,"tokens":10,"toolCalls":2,"durationMs":5,"lastToolSummary":"Edit x"},
          {"type":"workflow_agent","agentId":"a2","label":"qa","phaseTitle":"▸ demo-deliver","state":"progress"},
          {"type":"workflow_agent","agentId":"a3","label":"review","phaseTitle":"Review","state":"error"}]}"#,
    )
    .unwrap();
    let run = workflows::finished_run(&v);
    assert_eq!(run.phases, ["Plan", "Deliver", "▸ demo-deliver", "Review"]);
    let states: Vec<&str> = run.agents.iter().map(|a| a.state.as_str()).collect();
    // the run was killed, so the agent still in progress stopped with it
    assert_eq!(states, ["done", "stopped", "failed"]);
    assert_eq!(run.agents[0].last_tool.as_deref(), Some("Edit x"));
    assert_eq!(run.agents[0].tokens, Some(10));
    assert_eq!(run.agents[0].attempt, Some(2));
}

#[test]
fn workflow_runs_read_a_live_run_from_its_journal_and_a_finished_one_from_its_file() {
    let dir = temp("workflows");
    let live = dir.join("subagents/workflows/wf_live");
    fs::create_dir_all(&live).unwrap();
    fs::create_dir_all(dir.join("workflows/scripts")).unwrap();
    fs::write(dir.join("workflows/scripts/les-squad-wf_live.js"), "export const meta = {\n  phases: [{ title: 'Plan' }, { title: 'Verify' }],\n}\n").unwrap();
    fs::write(live.join("agent-a1.meta.json"), r#"{"agentType":"les-architecture","pickedEffortModel":"claude-opus-5-5"}"#).unwrap();
    fs::write(live.join("agent-a2.meta.json"), r#"{"agentType":"les-qa"}"#).unwrap();
    fs::write(
        live.join("agent-a2.jsonl"),
        r#"{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Bash","input":{"command":"npm test"}}]}}"#,
    )
    .unwrap();
    fs::write(
        live.join("journal.jsonl"),
        [
            r#"{"type":"launched"}"#,
            r#"{"type":"started","agentId":"a1","label":"plan","phase":"Plan"}"#,
            r#"{"type":"result","agentId":"a1","result":"ok"}"#,
            r#"{"type":"started","agentId":"a2","label":"qa","phase":"Verify"}"#,
        ]
        .join("\n"),
    )
    .unwrap();
    fs::write(dir.join("workflows/wf_old.json"), r#"{"runId":"wf_old","workflowName":"les-squad","status":"completed","phases":[{"title":"Plan"}]}"#).unwrap();
    let runs = workflows::workflow_runs(&dir);
    assert_eq!(runs.len(), 2);
    let run = runs.iter().find(|r| r.id == "wf_live").unwrap();
    assert_eq!((run.name.as_str(), run.status.as_str()), ("les-squad", "running"));
    assert_eq!(run.phases, ["Plan", "Verify"]);
    assert_eq!(run.agents.iter().map(|a| (a.agent_type.as_str(), a.state.as_str())).collect::<Vec<_>>(), [("les-architecture", "done"), ("les-qa", "running")]);
    assert_eq!(run.agents[0].model.as_deref(), Some("claude-opus-5-5"));
    assert_eq!(run.agents[1].last_tool.as_deref(), Some("Bash(npm test)"));
    assert_eq!(runs.iter().find(|r| r.id == "wf_old").unwrap().status, "completed");
    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn digest_runs_keep_the_ids_of_their_agent_calls() {
    let lines = [
        r#"{"type":"user","uuid":"u1","message":{"role":"user","content":"review it"}}"#,
        r#"{"type":"assistant","message":{"id":"m1","content":[{"type":"tool_use","id":"toolu_a","name":"Agent","input":{}},{"type":"tool_use","id":"toolu_b","name":"Bash","input":{}}]}}"#,
    ]
    .join("\n");
    let runs = digest(&lines).runs;
    assert_eq!(runs[0].agent_calls, ["toolu_a"]);
    assert_eq!(runs[0].tools, 2);
}

#[test]
fn digest_runs_mark_monitor_prompts_and_keep_send_message_calls() {
    let lines = [
        r#"{"type":"user","uuid":"u1","message":{"role":"user","content":"CI failed\n<monitor-event>\n- pipeline 12\n</monitor-event>"}}"#,
        r#"{"type":"assistant","message":{"id":"m1","content":[{"type":"tool_use","id":"t1","name":"SendMessage","input":{"to":"apam","message":"need the staging token"}}]}}"#,
        r#"{"type":"user","uuid":"u2","message":{"role":"user","content":"thanks"}}"#,
    ]
    .join("\n");
    let runs = digest(&lines).runs;
    assert!(runs[0].monitor);
    assert!(!runs[1].monitor);
    assert_eq!(runs[0].sent, [SentMessage { to: "apam".into(), text: "need the staging token".into() }]);
}

#[test]
fn agents_json_keeps_background_rows_with_their_short_id() {
    let out = r#"[{"id":"5ebabc99","cwd":"/w/figeca","kind":"background","startedAt":1795572320605,"sessionId":"5ebabc99-9990","name":"Review","state":"working","pid":7,"status":"busy"},
                  {"pid":51344,"cwd":"/r","kind":"interactive","startedAt":1,"sessionId":"25bbc474","name":"tab","status":"busy"}]"#;
    let rows = parse_agents_json(out).unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!((rows[0].id.as_deref(), rows[0].pid, rows[0].session_id.as_deref()), (Some("5ebabc99"), Some(7), Some("5ebabc99-9990")));
    assert!(parse_agents_json("[]").unwrap().is_empty());
    // an older claude that does not know the flag prints text: the caller falls back to the files
    assert!(parse_agents_json("error: unknown option '--json'").is_none());
}

#[test]
fn session_stamp_changes_when_a_session_file_or_the_roster_changes() {
    let dir = temp("stamp");
    let sessions = dir.join("sessions");
    fs::create_dir_all(&sessions).unwrap();
    let empty = session_stamp(&dir);
    fs::write(sessions.join("7.json"), "{}").unwrap();
    let one = session_stamp(&dir);
    assert_ne!(empty, one);
    fs::write(sessions.join("7.abc.key"), "").unwrap();
    assert_eq!(session_stamp(&dir), one, "key files are not sessions");
    fs::create_dir_all(dir.join("daemon")).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(5));
    fs::write(dir.join("daemon").join("roster.json"), "{}").unwrap();
    assert_ne!(session_stamp(&dir), one);
    fs::remove_dir_all(&dir).unwrap();
}

/// Needs a real `claude` (2.1.x with agent view). Run: `cargo test real_claude_agents_json -- --ignored`.
#[test]
#[ignore]
fn real_claude_agents_json_answers_and_is_cached() {
    let claude = PathBuf::from(std::env::var("HOME").unwrap()).join(".claude");
    let started = std::time::Instant::now();
    assert!(agents_json(&claude, false).is_some(), "claude agents --json did not answer");
    let first = started.elapsed();
    let again = std::time::Instant::now();
    assert!(agents_json(&claude, false).is_some());
    assert!(again.elapsed() < first / 4, "the second call should come from the cache");
}

#[test]
fn a_json_row_without_a_pid_is_live_while_working_or_blocked() {
    // as `claude agents --json` printed a running `claude --bg --exec` job: id and state, no pid
    let rows = parse_agents_json(
        r#"[{"id":"75d84dc0","cwd":"/r","kind":"background","sessionId":"s-exec","name":"probe","state":"working"},
            {"id":"aa11","cwd":"/r","kind":"background","sessionId":"s-ask","state":"blocked"},
            {"id":"5ebabc99","cwd":"/w","kind":"background","sessionId":"s-done","state":"done"},
            {"id":"bb22","cwd":"/r","kind":"background","sessionId":"s-pid","state":"done","pid":7,"status":"idle"},
            {"id":"cc33","cwd":"/r","kind":"background","sessionId":"s-gone","state":"working","pid":8,"status":"busy"}]"#,
    )
    .unwrap();
    let live = live_sessions(rows, &HashSet::from([7]));
    let got: Vec<_> = live.iter().map(|s| (s.session_id.as_str(), s.id.as_deref(), s.pid, s.status.as_deref())).collect();
    assert_eq!(
        got,
        [
            ("s-exec", Some("75d84dc0"), None, Some("busy")),
            ("s-ask", Some("aa11"), None, Some("waiting")),
            ("s-pid", Some("bb22"), Some(7), Some("idle")),
        ]
    );
}

/// Needs a real `claude` and a live `claude --bg --exec 'sleep 120'` started in the account of CLAUDE_CONFIG_DIR.
/// Run: `cargo test real_claude_bg_exec -- --ignored`. Stops that session.
#[test]
#[ignore]
fn real_claude_bg_exec_is_listed_by_id_and_stopped() {
    let claude = PathBuf::from(std::env::var("CLAUDE_CONFIG_DIR").unwrap());
    let live = live_sessions(agents_json(&claude, true).unwrap(), &HashSet::new());
    let probe = live.iter().find(|s| s.name.as_deref() == Some("iketerm-json-probe")).expect("the probe session is listed");
    assert_eq!((probe.pid, probe.status.as_deref()), (None, Some("busy")));
    let id = probe.id.clone().unwrap();
    assert!(crate::claude::claude_output(&["stop", &id], Some(&claude), std::time::Duration::from_secs(15)).is_some());
}

#[test]
fn a_finished_run_keeps_its_result_trimmed_so_a_gate_can_be_read_from_it() {
    let long = "x".repeat(9000);
    let many: Vec<u32> = (0..200).collect();
    let v: serde_json::Value = serde_json::json!({
        "runId": "wf_1", "workflowName": "demo-run", "status": "completed",
        "result": { "stage": "gate1", "status": "GATE1", "plan": { "title": "CSV", "text": long, "build": many, "deep": { "a": { "b": { "c": { "d": { "e": { "f": { "g": { "h": 1 } } } } } } } } } }
    });
    let run = workflows::finished_run(&v);
    let r = run.result.unwrap();
    assert_eq!((r["stage"].as_str(), r["status"].as_str(), r["plan"]["title"].as_str()), (Some("gate1"), Some("GATE1"), Some("CSV")), "short values are kept as they are");
    assert_eq!(r["plan"]["text"].as_str().unwrap().chars().count(), 4000, "a long string is cut");
    assert_eq!(r["plan"]["build"].as_array().unwrap().len(), 50, "a long array is cut");
    assert!(r["plan"]["deep"]["a"]["b"]["c"]["d"]["e"]["f"]["g"].is_null(), "very deep values are dropped");
    // a failed run has no result
    let failed = workflows::finished_run(&serde_json::json!({ "runId": "wf_2", "status": "failed", "result": null }));
    assert!(failed.result.is_none());
    // a run saved without one
    assert!(workflows::finished_run(&serde_json::json!({ "runId": "wf_3" })).result.is_none());
}

/// A record Claude Code 2.1.332 wrote for a stage ikeTerm generated and a real haiku ran (2026-12-01), script and progress cut down.
#[test]
fn a_real_stage_run_record_reads_back_as_a_gate() {
    let v: serde_json::Value = serde_json::json!({
        "runId": "wf_7798ebce-f08", "workflowName": "ike-qa1-1", "status": "completed",
        "phases": [{ "title": "Say hi", "detail": "Developer" }],
        "workflowProgress": [{ "type": "workflow_phase", "title": "Say hi" }, { "type": "workflow_agent", "agentId": "a1", "label": "Developer", "phaseTitle": "Say hi", "state": "done", "model": "claude-haiku-5-5" }],
        "result": { "ikeJob": "qa1", "ikeStage": "s1", "stage": "Say hi", "status": "GATE", "gate": "GATE1", "rounds": 0, "blockingLeft": 0, "trace": {}, "results": [{ "role": "Developer", "summary": "pong.", "findings": [] }] }
    });
    let run = workflows::finished_run(&v);
    assert_eq!(run.name, "ike-qa1-1", "the name the job looks the stage up by");
    let r = run.result.unwrap();
    assert_eq!((r["status"].as_str(), r["gate"].as_str(), r["results"][0]["summary"].as_str()), (Some("GATE"), Some("GATE1"), Some("pong.")));
    assert_eq!(run.agents.len(), 1);
}

#[test]
fn digest_leaves_out_claude_codes_own_meta_lines() {
    // Claude Code writes a pasted picture's source as a separate user line marked isMeta: it is not a message the user sent,
    // nor a new prompt.
    let lines = [
        r#"{"type":"user","uuid":"u1","timestamp":"2026-11-27T10:00:00Z","message":{"role":"user","content":[{"type":"text","text":"bug UI"},{"type":"image","source":{"type":"base64","media_type":"image/png","data":"iVBORw0KGgo="}}]}}"#,
        r#"{"type":"user","uuid":"u2","isMeta":true,"timestamp":"2026-11-27T10:00:00Z","message":{"role":"user","content":[{"type":"text","text":"[Image: source: /Users/me/.iketerm/paste/clipboard-1.png]"}]}}"#,
        r#"{"type":"assistant","timestamp":"2026-11-27T10:00:05Z","message":{"id":"m1","content":[{"type":"text","text":"fixed"}]}}"#,
    ]
    .join("\n");
    let d = digest(&lines);
    let texts: Vec<(&str, &str, usize)> = d.messages.iter().map(|m| (m.role, m.text.as_str(), m.images.len())).collect();
    assert_eq!(texts, [("user", "bug UI", 1), ("agent", "fixed", 0)]);
    assert_eq!(d.runs.len(), 1, "the meta line starts no run");
}

#[test]
fn older_messages_come_page_by_page_from_the_whole_transcript() {
    let lines: Vec<String> = (0..150)
        .flat_map(|i| {
            [
                format!(r#"{{"type":"user","timestamp":"t","message":{{"role":"user","content":"ask {i}"}}}}"#),
                format!(r#"{{"type":"assistant","timestamp":"t","message":{{"id":"m{i}","content":[{{"type":"text","text":"reply {i}"}}]}}}}"#),
            ]
        })
        .collect();
    let all = messages_of(&lines.join("\n"));
    assert_eq!(all.len(), 300, "every message, not only the tail");
    // the 40 the digest shows are the last 40; older pages go back from there
    let (page, more) = page_before(all.clone(), 40, 100);
    assert_eq!((page.first().unwrap().text.as_str(), page.last().unwrap().text.as_str(), page.len(), more), ("ask 80", "reply 129", 100, true));
    let (page, more) = page_before(all.clone(), 240, 100);
    assert_eq!((page.first().unwrap().text.as_str(), page.len(), more), ("ask 0", 60, false));
    assert!(page_before(all, 400, 100).0.is_empty());
    // the digest's tail is the end of the same list
    let d = digest(&lines.join("\n"));
    assert_eq!(d.messages.first().unwrap().text, "ask 130");
}
