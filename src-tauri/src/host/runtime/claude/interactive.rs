//! The Claude Code adapter, interactive mode (Phase 2 W4, docs/p2-runtime-adapter-spec.md section 5.2 and 12; Linear IKE-130): Claude runs in a
//! terminal session of the host, as in a tab, and the adapter follows it through Claude's hooks.
//!
//! The adapter adds one `--settings` JSON to the command, with five hooks (`SessionStart`, `UserPromptSubmit`, `PermissionRequest`,
//! `Notification`, `Stop`), each `"<iketerm>" --adapter-hook <execution> <event>`. That process reads the hook's input, keeps two fields of
//! it and tells the host with `runtime.event` (see `crate::adapter_hook`). `hook` below turns the event into the phase of the run. The
//! end of the run is the end of the session: exit code 0 is `succeeded`, anything else `failed`, a cancel `cancelled`.
use super::*;
use crate::host_proto::Spawn;
use std::collections::HashMap;
use std::sync::atomic::AtomicBool;

/// The first argument of the hook process (`iketerm --adapter-hook <execution> <event>`).
pub const HOOK_FLAG: &str = "--adapter-hook";
/// The hook events the adapter listens to. Few on purpose: each one is a process Claude starts.
pub const HOOK_EVENTS: [&str; 5] = ["SessionStart", "UserPromptSubmit", "PermissionRequest", "Notification", "Stop"];
/// The folder of the host, in the environment of the session: the hook finds the host there.
pub const HOST_DIR_ENV: &str = "IKETERM_HOST_DIR";

/// `word` as one word of the shell Claude runs a hook with. Unix: in single quotes, where nothing expands (a quote in it is closed, escaped
/// and opened again). Windows: in double quotes, which a path cannot contain, and which `cmd` and a POSIX shell both read.
fn shell_word(word: &str) -> String {
    if cfg!(windows) {
        format!("\"{word}\"")
    } else {
        format!("'{}'", word.replace('\'', "'\\''"))
    }
}

/// `argv` with the hooks of `execution` added to its `--settings`: merged into one that is JSON, added at the end when there is none, and a
/// settings file is refused (it cannot be merged without reading it, and the hooks must not replace the user's).
pub fn with_hooks(argv: &[String], exe: &Path, execution: &str) -> Result<Vec<String>, RuntimeError> {
    let hooks: Value = HOOK_EVENTS
        .iter()
        .map(|event| {
            let command = format!("{} {HOOK_FLAG} {execution} {event}", shell_word(&exe.to_string_lossy()));
            (event.to_string(), serde_json::json!([{ "hooks": [{ "type": "command", "command": command, "async": true }] }]))
        })
        .collect::<serde_json::Map<_, _>>()
        .into();
    let mut out = argv.to_vec();
    let at = out.iter().position(|a| a == "--settings" || a.starts_with("--settings="));
    let mut settings = serde_json::json!({});
    if let Some(i) = at {
        let (inline, value) = match out[i].strip_prefix("--settings=") {
            Some(v) => (true, v.to_string()),
            None => (false, out.get(i + 1).cloned().unwrap_or_default()),
        };
        settings = match serde_json::from_str::<Value>(value.trim()) {
            Ok(v) if v.is_object() => v,
            _ => return Err(RuntimeError::Invalid("--settings holds a file or something that is not JSON: give it as a JSON object, so the hooks can be added".into())),
        };
        merge(&mut settings, &hooks)?;
        let json = settings.to_string();
        if inline {
            out[i] = format!("--settings={json}");
        } else {
            out[i + 1] = json;
        }
        return Ok(out);
    }
    merge(&mut settings, &hooks)?;
    out.extend(["--settings".to_string(), settings.to_string()]);
    Ok(out)
}

/// Adds `hooks` (event to list) to the `hooks` of `settings`, after the ones already there.
fn merge(settings: &mut Value, hooks: &Value) -> Result<(), RuntimeError> {
    let bad = || RuntimeError::Invalid("the hooks of --settings are not an object of lists".into());
    let slot = settings.as_object_mut().ok_or_else(bad)?.entry("hooks").or_insert_with(|| serde_json::json!({}));
    let slot = slot.as_object_mut().ok_or_else(bad)?;
    for (event, list) in hooks.as_object().into_iter().flatten() {
        let existing = slot.entry(event.clone()).or_insert_with(|| serde_json::json!([]));
        existing.as_array_mut().ok_or_else(bad)?.extend(list.as_array().cloned().unwrap_or_default());
    }
    Ok(())
}

/// One run that goes on in a host session.
struct Run {
    sink: Arc<dyn RunSink>,
    /// The phase last told, so a hook that repeats it says nothing.
    phase: Mutex<Option<RunState>>,
}

impl Run {
    fn phase(&self, to: RunState) {
        let mut last = self.phase.lock().unwrap();
        if *last != Some(to) {
            *last = Some(to);
            self.sink.event(RunEvent::State(to));
        }
    }
}

/// The interactive runs of an adapter, by Execution, for the hooks that name one.
#[derive(Default)]
pub struct Runs(Mutex<HashMap<String, Arc<Run>>>);

impl Runs {
    /// What a hook says about the run of `execution`; false when there is no such run (it ended, or it never was).
    pub fn hook(&self, execution: &str, e: &HookEvent) -> bool {
        let Some(run) = self.0.lock().unwrap().get(execution).cloned() else { return false };
        match (e.event.as_str(), e.notification_type.as_deref()) {
            ("SessionStart", _) => {
                *run.phase.lock().unwrap() = Some(RunState::Running);
                run.sink.event(RunEvent::Started { runtime_session: e.session_id.clone(), version: None });
            }
            ("UserPromptSubmit", _) => run.phase(RunState::Running),
            ("PermissionRequest", _) | ("Notification", Some("permission_prompt")) => run.phase(RunState::Waiting),
            ("Stop", _) | ("Notification", Some("idle_prompt")) => run.phase(RunState::Idle),
            _ => {}
        }
        true
    }
}

struct Handle {
    sessions: Arc<dyn SessionHost>,
    session: String,
    cancelled: Arc<AtomicBool>,
}

impl RunHandle for Handle {
    fn cancel(&self) {
        self.cancelled.store(true, Ordering::Relaxed);
        self.sessions.kill(&self.session);
    }
}

/// How the end of the session is told.
fn outcome(cancelled: bool, code: Option<i32>) -> Outcome {
    match (cancelled, code) {
        (true, _) => Outcome::Cancelled,
        (false, Some(0)) => Outcome::Succeeded,
        (false, Some(n)) => Outcome::Failed(format!("claude exited with code {n}")),
        (false, None) => Outcome::Failed("claude was stopped".into()),
    }
}

/// Starts the session and follows it until it ends.
pub fn start(adapter: &ClaudeAdapter, req: RunRequest, sink: Arc<dyn RunSink>) -> Result<Arc<dyn RunHandle>, RuntimeError> {
    let sessions = adapter.sessions.clone().ok_or_else(|| RuntimeError::Unavailable("this host has no terminals to run Claude in".into()))?;
    let mut spawn: Spawn = req.interactive.clone().ok_or_else(|| RuntimeError::Invalid("an interactive run needs the terminal to start".into()))?;
    let exe = match &adapter.hook_exe {
        Some(e) => e.clone(),
        None => std::env::current_exe().map_err(|e| RuntimeError::Spawn(format!("the hook program is not found: {e}")))?,
    };
    spawn.argv = with_hooks(&spawn.argv, &exe, &req.execution)?;
    // an empty environment and the allowlist, as a headless run has (IKE-272); a terminal tab is not started here and keeps its own
    let extra = adapter.data_dir.as_deref().map(|d| super::sandbox::load(d).env_extra.unwrap_or_default()).unwrap_or_default();
    let dropped = super::envallow::clean_env(std::env::vars_os(), &extra, cfg!(windows)).dropped;
    spawn.allow_env = Some(extra);
    if let Some(dir) = &adapter.data_dir {
        spawn.env.insert(HOST_DIR_ENV.into(), dir.to_string_lossy().into_owned());
        // fenced from the host's files (IKE-202); the hooks, which tell the host what the run does, run outside the sandbox
        super::sandbox::into_argv(&mut spawn.argv, &super::sandbox::settings(dir)).map_err(RuntimeError::Invalid)?;
    }
    // Windows: the settings go by file, as for a headless run
    let spilled = adapter.state_dir.as_deref().filter(|_| cfg!(windows) && adapter.data_dir.is_some()).map(|runs| super::settings_path(runs, &req.execution));
    if let Some(f) = &spilled {
        super::sandbox::spill(&mut spawn.argv, f).map_err(RuntimeError::Spawn)?;
    }
    if let Some(account) = &req.account {
        plain(account, "the account folder", 4096)?;
        spawn.env.entry("CLAUDE_CONFIG_DIR".into()).or_insert_with(|| account.clone());
    }
    let run = Arc::new(Run { sink: sink.clone(), phase: Mutex::new(None) });
    // Known before the session starts: a hook may come before `spawn` returns.
    adapter.runs.0.lock().unwrap().insert(req.execution.clone(), run);
    if let Err(e) = sessions.spawn(&spawn) {
        adapter.runs.0.lock().unwrap().remove(&req.execution);
        if let Some(f) = &spilled {
            let _ = std::fs::remove_file(f);
        }
        return Err(RuntimeError::Spawn(format!("claude could not be started: {e}")));
    }
    let cancelled = Arc::new(AtomicBool::new(false));
    let (flag, session, execution, runs, host, step) = (cancelled.clone(), spawn.session.clone(), req.execution.clone(), adapter.runs.clone(), sessions.clone(), adapter.timing.step);
    let poll = step.min(Duration::from_millis(200));
    std::thread::Builder::new()
        .name(format!("claude-session-{execution}"))
        .spawn(move || {
            // the session has started: the names of the host's variables it was not given
            sink.event(RunEvent::EnvDropped { names: dropped });
            let (end, code) = loop {
                match host.state(&session) {
                    Some((crate::host_proto::Observed::Exited, code)) => break (outcome(flag.load(Ordering::Relaxed), code), code),
                    None if flag.load(Ordering::Relaxed) => break (Outcome::Cancelled, None),
                    None => break (Outcome::Failed("the terminal of the run is gone".into()), None),
                    Some(_) => std::thread::sleep(poll),
                }
            };
            runs.0.lock().unwrap().remove(&execution);
            if let Some(f) = &spilled {
                let _ = std::fs::remove_file(f);
            }
            sink.event(RunEvent::Finished { outcome: end, result: None, exit_code: code });
        })
        .map_err(|e| RuntimeError::Spawn(e.to_string()))?;
    Ok(Arc::new(Handle { sessions, session: spawn.session, cancelled }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host_proto::Observed;

    fn args(a: &[&str]) -> Vec<String> {
        a.iter().map(|s| s.to_string()).collect()
    }

    fn settings_of(argv: &[String]) -> Value {
        let i = argv.iter().position(|a| a == "--settings").expect("a --settings");
        serde_json::from_str(&argv[i + 1]).expect("JSON")
    }

    #[test]
    fn the_five_hooks_are_added_at_the_end_when_there_are_no_settings() {
        let out = with_hooks(&args(&["claude", "--model", "x"]), Path::new("/bin/ike term"), "ex-1").unwrap();
        assert_eq!(out[..3], args(&["claude", "--model", "x"])[..], "what was there stays where it was");
        let hooks = settings_of(&out)["hooks"].clone();
        for event in HOOK_EVENTS {
            let h = &hooks[event][0]["hooks"][0];
            assert_eq!(h["type"], "command");
            assert_eq!(h["async"], true, "a hook never holds Claude up");
            let quoted = if cfg!(windows) { "\"/bin/ike term\"" } else { "'/bin/ike term'" };
            assert_eq!(h["command"], format!("{quoted} --adapter-hook ex-1 {event}"));
        }
        assert_eq!(hooks.as_object().unwrap().len(), HOOK_EVENTS.len());
    }

    #[cfg(unix)]
    #[test]
    fn a_path_with_what_a_shell_expands_is_one_word_for_the_shell() {
        let path = "/tmp/it's $HOME `x` \"y\"/iketerm";
        let command = with_hooks(&args(&["claude"]), Path::new(path), "ex-q").map(|a| settings_of(&a)["hooks"]["Stop"][0]["hooks"][0]["command"].as_str().unwrap().to_string()).unwrap();
        // the shell reads it back as the path and the three arguments
        let out = std::process::Command::new("sh").arg("-c").arg(format!("printf '%s\\n' {}", command.replace("--adapter-hook", "'--adapter-hook'"))).output().unwrap();
        assert_eq!(String::from_utf8_lossy(&out.stdout), format!("{path}\n--adapter-hook\nex-q\nStop\n"));
    }

    #[test]
    fn hooks_are_merged_into_settings_that_are_json_in_both_spellings_and_the_users_hooks_stay() {
        let mine = r#"{"model":"opus","hooks":{"PreToolUse":[{"matcher":"Bash","hooks":[{"type":"command","command":"keep"}]}],"Stop":[{"hooks":[{"type":"command","command":"mine"}]}]}}"#;
        for argv in [args(&["claude", "--settings", mine, "tail"]), args(&["claude", &format!("--settings={mine}"), "tail"])] {
            let out = with_hooks(&argv, Path::new("/x"), "ex-2").unwrap();
            assert_eq!(out.len(), argv.len(), "no second --settings: {out:?}");
            assert_eq!(out.last().unwrap(), "tail");
            let text = out.iter().find_map(|a| a.strip_prefix("--settings=")).map(String::from).unwrap_or_else(|| out[2].clone());
            let v: Value = serde_json::from_str(&text).unwrap();
            assert_eq!(v["model"], "opus");
            assert_eq!(v["hooks"]["PreToolUse"][0]["hooks"][0]["command"], "keep");
            let stop = v["hooks"]["Stop"].as_array().unwrap();
            assert_eq!(stop.len(), 2, "the user's Stop hook and ours");
            assert_eq!(stop[0]["hooks"][0]["command"], "mine");
            assert!(stop[1]["hooks"][0]["command"].as_str().unwrap().contains("--adapter-hook ex-2 Stop"));
        }
    }

    #[test]
    fn settings_that_are_a_file_or_not_an_object_are_refused() {
        for bad in ["/home/me/settings.json", "[1]", "{\"hooks\":[]}", "{\"hooks\":{\"Stop\":1}}", ""] {
            let r = with_hooks(&args(&["claude", "--settings", bad]), Path::new("/x"), "ex");
            assert!(matches!(r, Err(RuntimeError::Invalid(_))), "{bad:?}: {r:?}");
        }
        // a `--settings` with nothing after it is refused too, and does not panic
        assert!(with_hooks(&args(&["claude", "--settings"]), Path::new("/x"), "ex").is_err());
    }

    /// Terminals that a test drives by hand.
    #[derive(Default)]
    struct Terminals {
        table: Mutex<HashMap<String, (Observed, Option<i32>)>>,
        spawned: Mutex<Vec<Spawn>>,
        killed: Mutex<Vec<String>>,
        refuse: bool,
    }

    impl Terminals {
        fn end(&self, session: &str, code: Option<i32>) {
            self.table.lock().unwrap().insert(session.into(), (Observed::Exited, code));
        }
    }

    impl SessionHost for Terminals {
        fn spawn(&self, spawn: &Spawn) -> Result<(), String> {
            if self.refuse {
                return Err("no pty".into());
            }
            self.spawned.lock().unwrap().push(spawn.clone());
            self.table.lock().unwrap().insert(spawn.session.clone(), (Observed::Running, None));
            Ok(())
        }
        fn kill(&self, session: &str) {
            self.killed.lock().unwrap().push(session.into());
            self.end(session, Some(143));
        }
        fn state(&self, session: &str) -> Option<(Observed, Option<i32>)> {
            self.table.lock().unwrap().get(session).copied()
        }
    }

    /// The events of a run, and apart from them the names of the variables it was not given (`EnvDropped`).
    #[derive(Default)]
    struct Collect(Mutex<Vec<RunEvent>>, Mutex<Option<Vec<String>>>);

    impl RunSink for Collect {
        fn event(&self, e: RunEvent) {
            if let RunEvent::EnvDropped { names } = e {
                *self.1.lock().unwrap() = Some(names);
                return;
            }
            self.0.lock().unwrap().push(e);
        }
    }

    impl Collect {
        fn all(&self) -> Vec<RunEvent> {
            self.0.lock().unwrap().clone()
        }
        fn wait_finished(&self) -> Vec<RunEvent> {
            let end = Instant::now() + Duration::from_secs(60);
            while !self.all().iter().any(|e| matches!(e, RunEvent::Finished { .. })) && Instant::now() < end {
                std::thread::sleep(Duration::from_millis(5));
            }
            let all = self.all();
            assert!(matches!(all.last(), Some(RunEvent::Finished { .. })), "the run did not end: {all:?}");
            all
        }
    }

    fn adapter(t: &Arc<Terminals>) -> ClaudeAdapter {
        let launcher = Launcher { program: "claude".into(), lead: vec![] };
        let timing = Timing { exit_grace: Duration::from_millis(50), step: Duration::from_millis(20) };
        ClaudeAdapter::with_launcher(launcher, None).with_timing(timing).with_sessions(t.clone(), Some("/data".into()), Some("/bin/iketerm".into()))
    }

    fn request(session: &str) -> RunRequest {
        let mut r = RunRequest::new("ex-9", "/tmp", "", RunMode::Interactive);
        r.interactive = Some(Spawn { session: session.into(), cols: 80, rows: 24, argv: args(&["claude"]), cwd: Some("/tmp".into()), env: Default::default(), env_remove: vec![], allow_env: None });
        r
    }

    fn hook(event: &str, notification: Option<&str>) -> HookEvent {
        HookEvent { event: event.into(), session_id: Some("sid-1".into()), notification_type: notification.map(String::from) }
    }

    #[test]
    fn the_session_is_started_with_the_hooks_and_the_folder_of_the_host() {
        let t = Arc::new(Terminals::default());
        let a = adapter(&t);
        let mut req = request("tab-1");
        req.account = Some("/accounts/a".into());
        a.start(req, Arc::new(Collect::default())).unwrap();
        let spawned = t.spawned.lock().unwrap()[0].clone();
        assert_eq!(spawned.session, "tab-1");
        assert_eq!(spawned.env.get(HOST_DIR_ENV).map(String::as_str), Some("/data"));
        assert_eq!(spawned.env.get("CLAUDE_CONFIG_DIR").map(String::as_str), Some("/accounts/a"));
        assert!(settings_of(&spawned.argv)["hooks"]["Stop"][0]["hooks"][0]["command"].as_str().unwrap().contains("--adapter-hook ex-9 Stop"));
        // fenced from the host's files (IKE-202)
        let set = settings_of(&spawned.argv);
        assert_eq!((set["sandbox"]["enabled"].as_bool(), set["sandbox"]["filesystem"]["denyRead"][0].as_str()), (Some(true), Some("/data")));
    }

    /// IKE-273: a session of a run is given no forge login, whatever `gh` on the machine would print.
    #[cfg(unix)]
    #[test]
    fn an_interactive_run_is_given_no_forge_login_when_gh_would_print_a_token() {
        super::super::envallow::tests::stub_gh_on_path();
        let t = Arc::new(Terminals::default());
        adapter(&t).start(request("tab-gh"), Arc::new(Collect::default())).unwrap();
        let spawned = t.spawned.lock().unwrap()[0].clone();
        assert!(super::super::envallow::tests::forge_names(spawned.env.keys().map(String::as_str)).is_empty(), "{:?}", spawned.env.keys());
        assert!(spawned.env.values().all(|v| !v.contains("STUBTOKEN")));
    }

    #[test]
    fn an_interactive_run_starts_from_the_allowed_environment_and_says_what_it_was_not_given() {
        let t = Arc::new(Terminals::default());
        let a = adapter(&t);
        let sink = Arc::new(Collect::default());
        a.start(request("tab-1"), sink.clone()).unwrap();
        // the session is asked to start from an empty environment (a terminal tab is not: its spawn has no such field)
        assert_eq!(t.spawned.lock().unwrap()[0].allow_env, Some(vec![]));
        let end = Instant::now() + Duration::from_secs(5);
        while sink.1.lock().unwrap().is_none() && Instant::now() < end {
            std::thread::sleep(Duration::from_millis(20));
        }
        let dropped = sink.1.lock().unwrap().clone().expect("the names are said once the session has started");
        assert!(!dropped.iter().any(|n| n == "PATH" || n == "HOME"));
        // a session that could not start says nothing
        let t = Arc::new(Terminals { refuse: true, ..Default::default() });
        let sink = Arc::new(Collect::default());
        assert!(adapter(&t).start(request("tab-2"), sink.clone()).is_err());
        assert!(sink.1.lock().unwrap().is_none());
    }

    #[test]
    fn what_the_hooks_say_becomes_the_phase_of_the_run_and_a_repeat_says_nothing() {
        let t = Arc::new(Terminals::default());
        let a = adapter(&t);
        let sink = Arc::new(Collect::default());
        a.start(request("tab-2"), sink.clone()).unwrap();
        for (event, notification) in [
            ("SessionStart", None),
            ("UserPromptSubmit", None),
            ("PermissionRequest", None),
            ("Notification", Some("permission_prompt")),
            ("Notification", Some("auth_success")),
            ("Stop", None),
            ("Notification", Some("idle_prompt")),
            ("UserPromptSubmit", None),
            ("PreToolUse", None),
        ] {
            assert!(a.hook("ex-9", &hook(event, notification)), "{event}");
        }
        assert_eq!(
            sink.all(),
            [
                RunEvent::Started { runtime_session: Some("sid-1".into()), version: None },
                RunEvent::State(RunState::Waiting),
                RunEvent::State(RunState::Idle),
                RunEvent::State(RunState::Running),
            ]
        );
        assert!(!a.hook("another", &hook("Stop", None)), "a hook of a run this adapter does not have is not taken");
    }

    #[test]
    fn the_run_ends_with_the_session_by_its_exit_code() {
        for (code, want) in [(Some(0), Outcome::Succeeded), (Some(2), Outcome::Failed("claude exited with code 2".into())), (None, Outcome::Failed("claude was stopped".into()))] {
            let t = Arc::new(Terminals::default());
            let a = adapter(&t);
            let sink = Arc::new(Collect::default());
            a.start(request("tab-3"), sink.clone()).unwrap();
            t.end("tab-3", code);
            let events = sink.wait_finished();
            assert_eq!(events, [RunEvent::Finished { outcome: want, result: None, exit_code: code }]);
            assert!(!a.hook("ex-9", &hook("Stop", None)), "a run that ended takes no more hooks");
        }
    }

    #[test]
    fn a_cancel_kills_the_session_and_the_run_ends_cancelled_whatever_the_exit_code() {
        let t = Arc::new(Terminals::default());
        let a = adapter(&t);
        let sink = Arc::new(Collect::default());
        let handle = a.start(request("tab-4"), sink.clone()).unwrap();
        handle.cancel();
        handle.cancel();
        let events = sink.wait_finished();
        assert!(matches!(events.last(), Some(RunEvent::Finished { outcome: Outcome::Cancelled, .. })), "{events:?}");
        assert!(t.killed.lock().unwrap().iter().all(|s| s == "tab-4"));
    }

    #[test]
    fn a_session_the_host_lost_after_a_cancel_ends_the_run_cancelled() {
        let t = Arc::new(Terminals::default());
        let a = adapter(&t);
        let sink = Arc::new(Collect::default());
        let handle = a.start(request("tab-7"), sink.clone()).unwrap();
        t.table.lock().unwrap().clear();
        handle.cancel();
        // either the poll saw the session gone before or after the cancel: a cancel that came is a cancel
        let ended = sink.wait_finished();
        assert!(matches!(ended.last(), Some(RunEvent::Finished { outcome: Outcome::Cancelled | Outcome::Failed(_), .. })));
    }

    #[test]
    fn a_session_the_host_lost_ends_the_run_failed() {
        let t = Arc::new(Terminals::default());
        let a = adapter(&t);
        let sink = Arc::new(Collect::default());
        a.start(request("tab-5"), sink.clone()).unwrap();
        t.table.lock().unwrap().clear();
        assert!(matches!(sink.wait_finished().last(), Some(RunEvent::Finished { outcome: Outcome::Failed(_), .. })));
    }

    #[test]
    fn a_request_the_adapter_cannot_serve_is_refused_and_leaves_nothing_behind() {
        let t = Arc::new(Terminals { refuse: true, ..Default::default() });
        let a = adapter(&t);
        let sink = Arc::new(Collect::default());
        assert!(matches!(a.start(request("tab-6"), sink.clone()), Err(RuntimeError::Spawn(_))));
        assert!(!a.hook("ex-9", &hook("Stop", None)), "a run that did not start takes no hooks");
        let mut no_terminal = request("tab-6");
        no_terminal.interactive = None;
        assert!(matches!(adapter(&Arc::new(Terminals::default())).start(no_terminal, sink.clone()), Err(RuntimeError::Invalid(_))));
        let launcher = Launcher { program: "claude".into(), lead: vec![] };
        assert!(matches!(ClaudeAdapter::with_launcher(launcher, None).start(request("tab-6"), sink.clone()), Err(RuntimeError::Unavailable(_))));
        let mut file = request("tab-6");
        file.interactive.as_mut().unwrap().argv = args(&["claude", "--settings", "/a/file.json"]);
        assert!(matches!(adapter(&Arc::new(Terminals::default())).start(file, sink.clone()), Err(RuntimeError::Invalid(_))));
        assert!(sink.all().is_empty(), "a refused run says nothing");
    }
}
