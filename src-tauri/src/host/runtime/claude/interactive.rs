//! The Claude Code adapter, interactive mode (Phase 2 W4, docs/p2-runtime-adapter-spec.md section 5.2 and 12; Linear IKE-130): Claude runs in a
//! terminal session of the host, as in a tab, and the adapter follows it through Claude's hooks.
//!
//! The adapter adds one `--settings` JSON to the command, with five hooks (`SessionStart`, `UserPromptSubmit`, `PermissionRequest`,
//! `Notification`, `Stop`), each `"<iketerm>" --adapter-hook <execution> <event>`. That process reads the hook's input, keeps two fields of
//! it and tells the host with `runtime.event` (see `crate::adapter_hook`). `hook` below turns the event into the phase of the run. The
//! end of the run is the end of the session: exit code 0 is `succeeded`, anything else `failed`, a cancel `cancelled`.
use super::*;
use crate::host_proto::msg::SandboxState;
use crate::host_proto::Spawn;
use crate::lang::tr;
use std::collections::HashMap;
use std::sync::atomic::AtomicBool;

/// The first argument of the hook process (`iketerm --adapter-hook <execution> <event>`).
pub const HOOK_FLAG: &str = "--adapter-hook";
/// The hook events the adapter listens to. Few on purpose: each one is a process Claude starts.
pub const HOOK_EVENTS: [&str; 5] = ["SessionStart", "UserPromptSubmit", "PermissionRequest", "Notification", "Stop"];
/// The folder of the host, in the environment of the session: the hook finds the host there.
pub const HOST_DIR_ENV: &str = "IKETERM_HOST_DIR";
/// The credential of one interactive run (IKE-277): the only thing the hook shows the host. In the environment of the session only: never in
/// an argument, a settings file, a log or an answer. A request cannot set it: the host sets it last.
pub const HOOK_CREDENTIAL_ENV: &str = "IKETERM_HOOK_CREDENTIAL";

/// Takes both variables of the hook out of `env`, whatever the case of their names (Windows has none): what a request put there is never the
/// value the session gets.
pub fn strip_own_env(env: &mut std::collections::BTreeMap<String, String>) {
    env.retain(|k, _| !(k.eq_ignore_ascii_case(HOOK_CREDENTIAL_ENV) || k.eq_ignore_ascii_case(HOST_DIR_ENV)));
}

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
    let mut settings = serde_json::json!({});
    if out.iter().any(|a| a == "--settings" || a.starts_with("--settings=")) {
        let (i, inline, value) = super::sandbox::settings_at(&out).map_err(RuntimeError::Invalid)?;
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
    /// The credential of the run (IKE-277), in memory only and alive as long as this entry of `Runs`. None: the run has no hook to trust.
    credential: Option<String>,
    /// Whether a runtime session id was told: the first one stays, a later `SessionStart` (a forged one too) does not replace it.
    told: Mutex<bool>,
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
                let mut told = run.told.lock().unwrap();
                // the first id stays; and a repeat that tells nothing new (no id, already Running) is not logged
                if *told || (e.session_id.is_none() && *run.phase.lock().unwrap() == Some(RunState::Running)) {
                    run.phase(RunState::Running);
                } else {
                    *told = e.session_id.is_some();
                    *run.phase.lock().unwrap() = Some(RunState::Running);
                    run.sink.event(RunEvent::Started { runtime_session: e.session_id.clone(), version: None });
                }
            }
            ("UserPromptSubmit", _) => run.phase(RunState::Running),
            ("PermissionRequest", _) | ("Notification", Some("permission_prompt")) => run.phase(RunState::Waiting),
            ("Stop", _) | ("Notification", Some("idle_prompt")) => run.phase(RunState::Idle),
            _ => {}
        }
        true
    }

    /// The execution whose credential this is. Every run is compared, so the time says nothing about which one matched (IKE-277).
    pub fn hook_owner(&self, credential: &str) -> Option<String> {
        if credential.is_empty() {
            return None;
        }
        let mut found = None;
        for (execution, run) in self.0.lock().unwrap().iter() {
            if run.credential.as_deref().is_some_and(|c| crate::host_proto::auth::token_eq(c, credential)) {
                found = Some(execution.clone());
            }
        }
        found
    }

    /// The hook credentials of the runs that go on.
    pub fn secrets(&self) -> Vec<String> {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).values().filter_map(|run| run.credential.clone()).collect()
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
/// What an interactive run's command may hold after `claude` (IKE-274): an allowlist, so the host's fence is the one patched and nothing
/// adds settings, folders, MCP servers, plugins, agents or a subcommand. The flags that take one value, the ones whose value may be left
/// out, the ones that take several, and the ones that take none.
const ONE_VALUE: &[&str] = &["--session-id", "--name", "--model", "--fallback-model", "--effort", "--permission-mode", "--append-system-prompt", "--settings"];
const MAYBE_VALUE: &[&str] = &["--resume"];
const VALUES: &[&str] = &["--allowed-tools", "--allowedTools", "--disallowed-tools", "--disallowedTools"];
const NO_VALUE: &[&str] = &["--continue", "--fork-session", "--dangerously-skip-permissions", "--allow-dangerously-skip-permissions", "--verbose"];
/// The keys the command's own `--settings` may set, and of `permissions`; the host adds its hooks and fence after the check.
const SETTINGS_KEYS: &[&str] = &["model", "permissions", "outputStyle", "alwaysThinkingEnabled"];
const PERMISSION_KEYS: &[&str] = &["allow", "deny", "ask", "defaultMode"];

/// The arguments after the program of an interactive run's command, checked; Err: why not, in the app's language. The program is `claude`
/// as the Desktop builds it (on Windows behind `cmd.exe /d /c`); the host starts its own `claude` in its place.
/// Returns the arguments without the command's own `--settings`, and its JSON: the host adds one `--settings` of its own, last, with it.
fn claude_args(argv: &[String]) -> Result<(Vec<String>, Option<String>), String> {
    let stem = |a: &str| a.rsplit(['/', '\\']).next().unwrap_or(a).split('.').next().unwrap_or("").to_ascii_lowercase();
    let mut i = 0;
    if argv.first().is_some_and(|a| stem(a) == "cmd") {
        i = 1;
        while argv.get(i).is_some_and(|a| a.len() == 2 && a.starts_with('/')) {
            i += 1;
        }
    }
    if argv.get(i).is_none_or(|p| stem(p) != "claude") {
        return Err(tr("Lần chạy tương tác chỉ chạy lệnh claude", "an interactive run runs only the claude command"));
    }
    let args = &argv[i + 1..];
    let no = |a: &str| {
        let a: String = a.chars().take(64).collect();
        tr(format!("Lần chạy tương tác không nhận {a}"), format!("an interactive run does not take {a}"))
    };
    let (mut j, mut settings, mut kept) = (0, None, vec![]);
    while j < args.len() {
        let from = j;
        let (name, inline) = match args[j].split_once('=') {
            Some((n, v)) if n.starts_with("--") => (n, Some(v.to_string())),
            _ => (args[j].as_str(), None),
        };
        let value = |k: usize| args.get(k).filter(|v| !v.starts_with('-')).cloned();
        let value = if NO_VALUE.contains(&name) && inline.is_none() {
            j += 1;
            None
        } else if ONE_VALUE.contains(&name) {
            // a value that looks like a flag is refused: `--name --settings={}` would hide a `--settings` from this check, not from claude
            let v = inline.clone().or_else(|| args.get(j + 1).cloned()).filter(|v| !v.starts_with('-')).ok_or_else(|| no(name))?;
            j += if inline.is_some() { 1 } else { 2 };
            Some(v)
        } else if MAYBE_VALUE.contains(&name) {
            j += if inline.is_some() || value(j + 1).is_none() { 1 } else { 2 };
            None
        } else if VALUES.contains(&name) {
            j += 1;
            if inline.is_none() {
                if value(j).is_none() {
                    return Err(no(name));
                }
                while value(j).is_some() {
                    j += 1;
                }
            }
            None
        } else {
            return Err(no(name));
        };
        if name == "--settings" {
            if settings.is_some() {
                return Err(tr("Lần chạy tương tác chỉ nhận một --settings", "an interactive run takes one --settings"));
            }
            settings_ok(value.as_deref().unwrap_or(""))?;
            settings = value;
        } else {
            kept.extend_from_slice(&args[from..j]);
        }
    }
    Ok((kept, settings))
}

/// Whether cmd.exe reads the command line: it runs first (`pty_argv` puts it before a `claude.cmd`), or a batch file is in it.
fn is_batch(argv: &[String]) -> bool {
    let ext = |a: &str, e: &str| a.len() > e.len() && a.is_char_boundary(a.len() - e.len()) && a[a.len() - e.len()..].eq_ignore_ascii_case(e);
    let stem = |a: &str| a.rsplit(['/', '\\']).next().unwrap_or(a).to_ascii_lowercase();
    argv.first().is_some_and(|a| ["cmd", "cmd.exe"].contains(&stem(a).as_str())) || argv.iter().any(|a| ext(a, ".cmd") || ext(a, ".bat"))
}

/// A command cmd.exe reads holds none of what cmd.exe reads inside or around quotes (`"%^&|<>!`) nor a control character: the terminal
/// quotes an argument for programs, not for cmd.exe, and `--name 'a" & calc & "'` would run a command. The settings are in a file by then.
fn batch_safe(argv: &[String]) -> Result<(), String> {
    let batch = is_batch(argv);
    match argv.iter().find(|a| batch && a.chars().any(|c| "\"%^&|<>!".contains(c) || c.is_control())) {
        None => Ok(()),
        Some(a) => {
            let a: String = a.chars().take(64).collect();
            Err(tr(format!("Lần chạy tương tác qua claude.cmd không nhận ký tự \" % ^ & | < > ! trong: {a}"), format!("an interactive run through claude.cmd does not take \" % ^ & | < > ! in: {a}")))
        }
    }
}

/// The command's own `--settings`: a JSON object of `SETTINGS_KEYS` only; the first other key is named.
fn settings_ok(raw: &str) -> Result<(), String> {
    let v: Value = serde_json::from_str(raw.trim()).ok().filter(Value::is_object).ok_or_else(|| tr("--settings của lần chạy tương tác phải là một đối tượng JSON", "the --settings of an interactive run is a JSON object"))?;
    let mut bad = v.as_object().into_iter().flatten().map(|(k, _)| k.clone()).filter(|k| !SETTINGS_KEYS.contains(&k.as_str())).collect::<Vec<_>>();
    match &v["permissions"] {
        Value::Null => {}
        Value::Object(o) => bad.extend(o.keys().filter(|k| !PERMISSION_KEYS.contains(&k.as_str())).map(|k| format!("permissions.{k}"))),
        _ => bad.push("permissions".into()),
    }
    match bad.first() {
        None => Ok(()),
        Some(k) => {
            let k: String = k.chars().take(64).collect();
            Err(tr(format!("--settings của lần chạy tương tác không được có {k}"), format!("the --settings of an interactive run may not set {k}")))
        }
    }
}

pub fn start(adapter: &ClaudeAdapter, req: RunRequest, sink: Arc<dyn RunSink>, fence: Option<&SandboxState>) -> Result<Arc<dyn RunHandle>, RuntimeError> {
    let sessions = adapter.sessions.clone().ok_or_else(|| RuntimeError::Unavailable("this host has no terminals to run Claude in".into()))?;
    let mut spawn: Spawn = req.interactive.clone().ok_or_else(|| RuntimeError::Invalid("an interactive run needs the terminal to start".into()))?;
    let exe = match &adapter.hook_exe {
        Some(e) => e.clone(),
        None => std::env::current_exe().map_err(|e| RuntimeError::Spawn(format!("the hook program is not found: {e}")))?,
    };
    // the host starts its own `claude`, with the checked arguments
    let (args, own) = claude_args(&spawn.argv).map_err(RuntimeError::Invalid)?;
    let cwd = spawn.cwd.clone().unwrap_or_else(|| req.cwd.clone());
    let launcher = match &adapter.launcher {
        Some(l) => l.clone(),
        None => Launcher { program: find_claude(Path::new(&cwd)).ok_or_else(|| RuntimeError::Unavailable("claude is not installed, or not on the PATH of the user's login shell".into()))?, lead: vec![] },
    };
    let settings = ["--settings".to_string(), own.unwrap_or_else(|| "{}".into())];
    let command: Vec<String> = std::iter::once(launcher.program.to_string_lossy().into_owned()).chain(launcher.lead).chain(args).chain(settings).collect();
    spawn.argv = with_hooks(&crate::platform::pty_argv(&command), &exe, &req.execution)?;
    // an empty environment and the allowlist, as a headless run has (IKE-272); a terminal tab is not started here and keeps its own
    let extra = fence.and_then(|f| f.set.env_extra.clone()).unwrap_or_default();
    let dropped = super::envallow::clean_env(std::env::vars_os(), &extra, cfg!(windows)).dropped;
    spawn.allow_env = Some(extra);
    if let Some(account) = &req.account {
        plain(account, "the account folder", 4096)?;
        spawn.env.entry("CLAUDE_CONFIG_DIR".into()).or_insert_with(|| account.clone());
    }
    // a request never chooses the hook's variables (IKE-277): they are set below, last, or the session has none
    strip_own_env(&mut spawn.env);
    // the run's `PATH`, the request's or the user's, as a headless run's. Here and not in the session, which the user's own tabs share
    if !spawn.env.keys().any(|name| super::is_path(name))
        && let Some(path) = super::users_path()
    {
        spawn.env.insert("PATH".into(), path);
    }
    super::clean_run_path(&mut spawn.env, Path::new(&cwd));
    let mut go: Option<PathBuf> = None;
    let mut credential = None;
    if let (Some(dir), Some(st)) = (&adapter.data_dir, fence) {
        super::sandbox::pin_home(&mut spawn.env);
        // one per run, 128 bits from the operating system; `insert`, never `or_insert`, and after `pin_home`
        let token = crate::host_proto::auth::new_token().map_err(|e| RuntimeError::Spawn(format!("no random credential for the hook: {e}")))?;
        spawn.env.insert(HOST_DIR_ENV.into(), dir.to_string_lossy().into_owned());
        spawn.env.insert(HOOK_CREDENTIAL_ENV.into(), token.clone());
        credential = Some(token);
        // as a headless run (IKE-274): git without the global config, the host's identity, the Desktop's own values first
        for (k, v) in super::sandbox::git_env(super::sandbox::fences(st), Path::new(&cwd), req.git_common.as_deref().map(Path::new)) {
            spawn.env.entry(k).or_insert(v);
        }
        // fenced from the host's files (IKE-202) and from home (IKE-274), for the account the session gets; the hooks, which tell the host
        // what the run does, run outside the sandbox
        go = super::sandbox::go_cache(super::sandbox::fences(st), &req.execution);
        if let Some(g) = &go {
            spawn.env.entry("GOCACHE".into()).or_insert_with(|| g.to_string_lossy().into_owned());
        }
        let mut run = super::sandbox::RunFolders::of(&cwd, req.git_common.as_deref(), &spawn.env);
        run.go_cache = go.clone();
        let guard = super::sandbox::settings(dir, &run, st).map_err(|e| {
            super::drop_go(&go);
            RuntimeError::Unavailable(e)
        })?;
        super::sandbox::log_skipped(&req.execution, &run, &guard);
        super::sandbox::into_argv(&mut spawn.argv, &guard).map_err(|e| {
            super::drop_go(&go);
            RuntimeError::Invalid(e)
        })?;
    }
    // Windows, or settings over 64 KiB (the rules of every ikeTerm folder): the settings go by file, as for a headless run
    let spilled = adapter.state_dir.as_deref().filter(|_| super::sandbox::needs_file(&spawn.argv) && adapter.data_dir.is_some()).map(|runs| super::settings_path(runs, &req.execution));
    if let Some(f) = &spilled {
        super::sandbox::spill(&mut spawn.argv, f).map_err(|e| {
            super::drop_go(&go);
            RuntimeError::Spawn(e)
        })?;
    }
    // Windows: a `claude.cmd` reads its arguments through cmd.exe, whose quoting the terminal's does not follow
    if let Err(why) = batch_safe(&spawn.argv) {
        if let Some(f) = &spilled {
            let _ = std::fs::remove_file(f);
        }
        super::drop_go(&go);
        return Err(RuntimeError::Invalid(why));
    }
    let run = Arc::new(Run { sink: sink.clone(), phase: Mutex::new(None), credential, told: Mutex::new(false) });
    // Known before the session starts: a hook may come before `spawn` returns.
    adapter.runs.0.lock().unwrap().insert(req.execution.clone(), run);
    if let Err(e) = sessions.spawn(&spawn) {
        adapter.runs.0.lock().unwrap().remove(&req.execution);
        if let Some(f) = &spilled {
            let _ = std::fs::remove_file(f);
        }
        super::drop_go(&go);
        return Err(RuntimeError::Spawn(format!("claude could not be started: {e}")));
    }
    let cancelled = Arc::new(AtomicBool::new(false));
    let (flag, session, execution, runs, host, step) = (cancelled.clone(), spawn.session.clone(), req.execution.clone(), adapter.runs.clone(), sessions.clone(), adapter.timing.step);
    let poll = step.min(Duration::from_millis(200));
    let (spilled_t, go_t) = (spilled.clone(), go.clone());
    let held = fence.is_some_and(sandbox::fences);
    std::thread::Builder::new()
        .name(format!("claude-session-{execution}"))
        .spawn(move || {
            // the session has started: the names of the host's variables it was not given
            sink.event(RunEvent::Fence { held });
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
            if let Some(f) = &spilled_t {
                let _ = std::fs::remove_file(f);
            }
            super::drop_go(&go_t);
            sink.event(RunEvent::Finished { outcome: end, result: None, exit_code: code });
        })
        .map_err(|e| {
            // the session is running and its supervisor is not: stop it, and drop what the run made
            adapter.runs.0.lock().unwrap().remove(&req.execution);
            sessions.kill(&spawn.session);
            if let Some(f) = &spilled {
                let _ = std::fs::remove_file(f);
            }
            super::drop_go(&go);
            RuntimeError::Spawn(e.to_string())
        })?;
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
            // no run of these tests has a data folder, so no fence: said once, and apart
            if let RunEvent::Fence { held } = e {
                assert!(!held);
                return;
            }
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

    /// A data folder whose sandbox is off: these tests are not about the fence (that is `an_interactive_run_gets_the_fence_...`), and a
    /// fenced run needs a home this machine may not have.
    fn data_off() -> PathBuf {
        let d = std::env::temp_dir().join(format!("ikint-off-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        // written whole or not at all: tests run at once and read this file while another asks for the folder
        let f = d.join("sandbox.json");
        if !f.exists() {
            let tmp = d.join(format!("sandbox.{:?}.tmp", std::thread::current().id()));
            std::fs::write(&tmp, r#"{"off":true,"domains":[]}"#).unwrap();
            let _ = std::fs::rename(&tmp, &f);
            let _ = std::fs::remove_file(&tmp);
        }
        d
    }

    fn adapter(t: &Arc<Terminals>) -> ClaudeAdapter {
        let launcher = Launcher { program: "claude".into(), lead: vec![] };
        let timing = Timing { exit_grace: Duration::from_millis(50), step: Duration::from_millis(20) };
        ClaudeAdapter::with_launcher(launcher, None).with_timing(timing).with_sessions(t.clone(), Some(data_off()), Some("/bin/iketerm".into()))
    }

    fn request(session: &str) -> RunRequest {
        let mut r = RunRequest::new("ex-9", "/tmp", "", RunMode::Interactive);
        r.interactive = Some(Spawn { session: session.into(), cols: 80, rows: 24, argv: args(&["claude"]), cwd: Some("/tmp".into()), env: Default::default(), env_remove: vec![], allow_env: None });
        r
    }

    fn hook(event: &str, notification: Option<&str>) -> HookEvent {
        HookEvent { event: event.into(), session_id: Some("sid-1".into()), notification_type: notification.map(String::from) }
    }

    #[cfg(unix)]
    #[test]
    fn an_interactive_run_gets_no_path_entry_that_leads_into_its_folder() {
        let repo = std::env::temp_dir().join(format!("iketerm-tabpath-{}", std::process::id()));
        std::fs::create_dir_all(repo.join("tools")).unwrap();
        let t = Arc::new(Terminals::default());
        let mut req = request("tab-path");
        req.cwd = repo.to_string_lossy().into_owned();
        req.interactive.as_mut().unwrap().cwd = Some(req.cwd.clone());
        let raw = format!(".:tools:{}:/usr/bin", repo.join("tools").display());
        crate::pty::test_login::with(raw, || adapter(&t).start(req, Arc::new(Collect::default()))).unwrap();
        assert_eq!(t.spawned.lock().unwrap()[0].env.get("PATH").map(String::as_str), Some("/usr/bin"));
        std::fs::remove_dir_all(&repo).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_path_the_request_brings_wins_over_the_login_one() {
        let t = Arc::new(Terminals::default());
        let mut req = request("tab-own-path");
        req.interactive.as_mut().unwrap().env.insert("PATH".into(), "rel:/asked/bin:/usr/bin".into());
        crate::pty::test_login::with("/login/bin:/usr/bin".into(), || adapter(&t).start(req, Arc::new(Collect::default()))).unwrap();
        assert_eq!(t.spawned.lock().unwrap()[0].env.get("PATH").map(String::as_str), Some("/asked/bin:/usr/bin"));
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
        assert_eq!(spawned.env.get(HOST_DIR_ENV), Some(&data_off().to_string_lossy().into_owned()));
        assert_eq!(spawned.env.get("CLAUDE_CONFIG_DIR").map(String::as_str), Some("/accounts/a"));
        assert!(settings_of(&spawned.argv)["hooks"]["Stop"][0]["hooks"][0]["command"].as_str().unwrap().contains("--adapter-hook ex-9 Stop"));
        // the tools' rules of the host's files stay with the sandbox off (IKE-202); the fence itself is the test below
        let set = settings_of(&spawned.argv);
        assert!(set.get("sandbox").is_none() && set["permissions"]["deny"].to_string().contains("host.json"), "{set}");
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

    /// IKE-274 (AC11), IKE-335 (AC7, AC10): a session's `--settings` hold the fence a headless run of the same folder and account gets, the
    /// layer B rules of the account the session gets, the rules of every ikeTerm folder of home, and the same git variables; none of a headless
    /// run's allow rules or extra-folder rules of the account's settings (Q2), and the mode of the command is not changed. A temporary home
    /// and account, through the seam: the real home is not read.
    #[test]
    fn an_interactive_run_gets_the_fence_and_the_git_variables_of_a_headless_run() {
        let d = std::env::temp_dir().join(format!("ikint-fence-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        for f in ["data", "work", "home/.iketerm-dev", "extra", "acct"] {
            std::fs::create_dir_all(d.join(f)).unwrap();
        }
        let d = std::fs::canonicalize(&d).unwrap();
        let (data, work, acct, home) = (d.join("data"), d.join("work"), d.join("acct"), d.join("home"));
        std::fs::write(acct.join("settings.json"), serde_json::json!({ "permissions": { "additionalDirectories": [d.join("extra")] } }).to_string()).unwrap();
        super::super::sandbox::home_for_tests(&data, Some(home.clone()));
        let t = Arc::new(Terminals::default());
        let launcher = Launcher { program: "claude".into(), lead: vec![] };
        let a = ClaudeAdapter::with_launcher(launcher, None).with_sessions(t.clone(), Some(data.clone()), Some("/bin/iketerm".into()));
        let mut req = request("tab-f");
        req.account = Some(acct.to_string_lossy().into_owned());
        let spawn = req.interactive.as_mut().unwrap();
        spawn.cwd = Some(work.to_string_lossy().into_owned());
        // AC18 (B2): a HOME the request sets does not reach the session
        spawn.env.insert("HOME".into(), "/".into());
        spawn.env.insert("XDG_CONFIG_HOME".into(), "/".into());
        let started = a.start(req, Arc::new(Collect::default()));
        let env: std::collections::BTreeMap<String, String> = [("CLAUDE_CONFIG_DIR".to_string(), acct.to_string_lossy().into_owned())].into();
        let st = super::super::sandbox::run_state(&data);
        let mut of = super::super::sandbox::RunFolders::of(&work.to_string_lossy(), None, &env);
        // the run's own Go cache is new each run: the one the session got
        of.go_cache = t.spawned.lock().unwrap().first().and_then(|s| s.env.get("GOCACHE")).map(PathBuf::from);
        let want = super::super::sandbox::settings(&data, &of, &st).unwrap();
        assert!(started.is_ok(), "{:?}", started.err());
        let spawned = t.spawned.lock().unwrap()[0].clone();
        let mut pinned = std::collections::BTreeMap::new();
        super::super::sandbox::pin_home(&mut pinned);
        assert_eq!(spawned.env.get("HOME"), pinned.get("HOME"), "the host's home, not the request's");
        assert!(!spawned.env.contains_key("XDG_CONFIG_HOME"));
        let got = settings_of(&spawned.argv);
        assert_eq!(got["sandbox"], want["sandbox"]);
        // a fenced run builds Go into its own cache (the session here never ends: removed by hand)
        assert_eq!(spawned.env.get("GOCACHE"), of.go_cache.as_ref().map(|g| g.to_string_lossy().into_owned()).as_ref());
        if let Some(g) = &of.go_cache {
            let _ = std::fs::remove_dir_all(g);
        }
        let deny = got["permissions"]["deny"].as_array().unwrap();
        assert!(want["permissions"]["deny"].as_array().unwrap().iter().all(|r| deny.contains(r)));
        assert!(deny.iter().any(|r| r.as_str().is_some_and(|r| r.starts_with("Read(") && r.contains("acct/.credentials.json"))), "the session's account");
        // AC7: the other channel's folder of home is denied by name
        assert!(deny.iter().any(|r| r.as_str().is_some_and(|r| r.starts_with("Read(") && r.contains(".iketerm-dev/host.json"))), "an ikeTerm folder of home");
        // AC10: the owner's extra folder is not denied, no allow rule is added, and the command's mode is its own
        assert!(!deny.iter().any(|r| r.as_str().is_some_and(|r| r.contains("/extra"))), "no rule for the account's extra folder: {deny:?}");
        assert!(got["permissions"].get("allow").is_none(), "{got}");
        assert!(!spawned.argv.iter().any(|a| a == "--permission-mode" || a == "dontAsk"), "{:?}", spawned.argv);
        for (k, v) in super::super::sandbox::git_env(super::super::sandbox::fences(&st), &work, None) {
            assert_eq!(spawned.env.get(&k), Some(&v), "{k}");
        }
        super::super::sandbox::home_for_tests(&data, None);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// IKE-335 AC15, interactive: rules over 64 KiB (a thousand files in the data folder, a temporary home) put the session's `--settings` in a
    /// file of the run, named in the argv; with fewer, nothing is spilled off Windows.
    #[test]
    fn an_interactive_runs_settings_over_64_kib_go_by_file() {
        let d = std::env::temp_dir().join(format!("ikint-big-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        for f in ["data", "work", "home"] {
            std::fs::create_dir_all(d.join(f)).unwrap();
        }
        let d = std::fs::canonicalize(&d).unwrap();
        let (data, work, home, runs) = (d.join("data"), d.join("work"), d.join("home"), d.join("data").join("runs"));
        for i in 0..1000 {
            std::fs::write(data.join(format!("file-with-a-long-name-so-the-rules-are-many-{i}")), "x").unwrap();
        }
        super::super::sandbox::home_for_tests(&data, Some(home));
        let t = Arc::new(Terminals::default());
        let launcher = Launcher { program: "claude".into(), lead: vec![] };
        let a = ClaudeAdapter::with_launcher(launcher, Some(runs.clone())).with_sessions(t.clone(), Some(data.clone()), Some("/bin/iketerm".into()));
        let mut req = request("tab-big");
        req.interactive.as_mut().unwrap().cwd = Some(work.to_string_lossy().into_owned());
        a.start(req, Arc::new(Collect::default())).unwrap();
        let spawned = t.spawned.lock().unwrap()[0].clone();
        if let Some(g) = spawned.env.get("GOCACHE") {
            let _ = std::fs::remove_dir_all(g);
        }
        let (_, _, value) = super::super::sandbox::settings_at(&spawned.argv).unwrap();
        let file = super::super::settings_path(&runs, "ex-9");
        assert_eq!(Path::new(&value), file, "named by its file");
        let v: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        assert!(v["permissions"]["deny"].as_array().is_some_and(|d| d.len() > 1000), "the file holds the rules");
        super::super::sandbox::home_for_tests(&data, None);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// IKE-335 delta review: a spill that fails (a folder stands where the file goes) is an error of the start, and the run's Go cache is gone.
    #[test]
    fn an_interactive_run_whose_settings_file_cannot_be_made_leaves_nothing_behind() {
        let d = std::env::temp_dir().join(format!("ikint-spillfail-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        for f in ["data", "work", "home"] {
            std::fs::create_dir_all(d.join(f)).unwrap();
        }
        let d = std::fs::canonicalize(&d).unwrap();
        let (data, work, home, runs) = (d.join("data"), d.join("work"), d.join("home"), d.join("data").join("runs"));
        for i in 0..1000 {
            std::fs::write(data.join(format!("file-with-a-long-name-so-the-rules-are-many-{i}")), "x").unwrap();
        }
        super::super::sandbox::home_for_tests(&data, Some(home));
        super::super::sandbox::reading_for_tests(&data, Some(None), false);
        std::fs::create_dir_all(super::super::settings_path(&runs, "ex-spillfail")).unwrap();
        let t = Arc::new(Terminals::default());
        let a = ClaudeAdapter::with_launcher(Launcher { program: "claude".into(), lead: vec![] }, Some(runs)).with_sessions(t.clone(), Some(data.clone()), Some("/bin/iketerm".into()));
        let mut req = request("tab-sf");
        req.execution = "ex-spillfail".into();
        req.interactive.as_mut().unwrap().cwd = Some(work.to_string_lossy().into_owned());
        assert!(matches!(a.start(req, Arc::new(Collect::default())), Err(RuntimeError::Spawn(_))));
        assert!(t.spawned.lock().unwrap().is_empty(), "no session was started");
        let left: Vec<_> = std::fs::read_dir(std::env::temp_dir()).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().ends_with("-ex-spillfail")).collect();
        assert!(left.is_empty(), "the Go cache of the run is gone: {left:?}");
        super::super::sandbox::reading_for_tests(&data, None, false);
        super::super::sandbox::home_for_tests(&data, None);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// IKE-274 (review): a command for `claude.cmd` holds nothing cmd.exe would read as its own; other programs take any text.
    #[test]
    fn a_command_through_a_batch_file_holds_nothing_cmd_reads_as_its_own() {
        for bad in ["a\" & calc & \"", "100%", "a^b", "a|b", "<x", "x>", "hi!", "a\nb", "a\u{7}"] {
            for argv in [&["cmd.exe", "/d", "/c", "claude", "--name", bad][..], &[r"C:\Windows\System32\CMD.EXE", "/c", "x", "--name", bad], &[r"C:\npm\claude.CMD", "--name", bad], &["sh", "x.bat", bad]] {
                assert!(batch_safe(&args(argv)).is_err_and(|e| e.contains("claude.cmd")), "{argv:?}");
            }
            assert!(batch_safe(&args(&["/usr/bin/claude", "--name", bad])).is_ok(), "no cmd.exe: {bad:?}");
        }
        assert!(batch_safe(&args(&["cmd.exe", "/d", "/c", r"C:\npm\claude.cmd", "--settings", r"C:\data\runs\ex-1.settings.json", "--name", "a b"])).is_ok());
    }

    /// IKE-274 (AC22, review): the command of an interactive run is `claude` with allowed flags only, and the host starts its own `claude`;
    /// any other program, flag, subcommand or `--settings` key is refused, named; the host's own hooks and fence still go in.
    #[test]
    fn an_interactive_command_is_claude_with_allowed_flags_only() {
        let refused: &[&[&str]] = &[
            &["sh", "-c", "claude --add-dir /"],
            &["claude", "--settings", "{}", "--settings", "{}"],
            &["claude", "--settings={}", "--settings", "{}"],
            &["claude", "--setting-sources", "project"],
            &["claude", "--setting-sources=user"],
            &["claude", "--add-dir", "/"],
            &["claude", "--add-dir=/x"],
            &["claude", "--mcp-config", "{}"],
            &["claude", "--plugin-dir", "/p"],
            &["claude", "--plugin-url", "https://x"],
            &["claude", "--agents", "{}"],
            &["claude", "mcp", "add", "x"],
            &["claude", "--model"],
            &["claude", "--allowedTools"],
            &["claude", "--settings", r#"{"hooks":{}}"#],
            &["claude", "--settings", r#"{"disableAllHooks":true}"#],
            &["claude", "--settings", r#"{"apiKeyHelper":"x"}"#],
            &["claude", r#"--settings={"env":{"HOME":"/"}}"#],
            &["claude", "--settings", r#"{"permissions":{"additionalDirectories":["/"]}}"#],
            &["claude", "--settings", r#"{"permissions":[]}"#],
            &["claude", "--settings", "/a/file.json"],
        ];
        for argv in refused {
            let t = Arc::new(Terminals::default());
            let mut req = request("tab-s");
            req.interactive.as_mut().unwrap().argv = args(argv);
            assert!(matches!(adapter(&t).start(req, Arc::new(Collect::default())), Err(RuntimeError::Invalid(_))), "{argv:?}");
            assert!(t.spawned.lock().unwrap().is_empty());
        }
        assert!(claude_args(&args(&["claude", "--plugin-url", "x"])).unwrap_err().contains("--plugin-url"), "the flag is named");
        // a value that is a flag would hide a `--settings` from the check (and the host's fence would land in that value): refused
        for hide in [&["claude", "--name", "--settings={}"][..], &["claude", "--name=--settings={}"], &["claude", "--model", "--settings", r#"{"hooks":{}}"#]] {
            assert!(claude_args(&args(hide)).is_err(), "{hide:?}");
        }
        // the command's own `--settings`, either form, is taken out and given back once: the host adds it last, with its fence
        for own in [&["claude", "--settings", r#"{"model":"m"}"#, "--name", "n"][..], &["claude", r#"--settings={"model":"m"}"#, "--name=n"]] {
            let (rest, settings) = claude_args(&args(own)).unwrap();
            assert_eq!((rest.iter().any(|a| a.starts_with("--settings")), settings.as_deref()), (false, Some(r#"{"model":"m"}"#)), "{own:?}");
        }
        let t = Arc::new(Terminals::default());
        let mut req = request("tab-last");
        req.interactive.as_mut().unwrap().argv = args(&["claude", "--name", "n", "--settings", r#"{"model":"m"}"#, "--continue"]);
        adapter(&t).start(req, Arc::new(Collect::default())).unwrap();
        let argv = t.spawned.lock().unwrap()[0].argv.clone();
        assert_eq!(argv.iter().filter(|a| a.starts_with("--settings")).count(), 1, "{argv:?}");
        assert_eq!(argv[argv.len() - 2], "--settings");
        let v: Value = serde_json::from_str(&argv[argv.len() - 1]).unwrap();
        assert!(v["model"] == "m" && v["hooks"]["Stop"].is_array() && v["permissions"]["deny"].is_array(), "{v}");
        assert_eq!(&argv[1..4], &args(&["--name", "n", "--continue"])[..]);
        assert!(claude_args(&args(&["claude", "--settings", r#"{"disableAllHooks":true}"#])).unwrap_err().contains("disableAllHooks"));
        let ok: &[&[&str]] = &[
            &["claude"],
            &["/usr/local/bin/claude", "--model", "x", "--resume", "--continue"],
            &["claude", "--resume", "abc", "--fork-session", "--name", "n", "--effort", "high", "--permission-mode=plan", "--verbose"],
            &["claude", "--allowedTools", "Read", "Bash(git *)", "--disallowed-tools=Write", "--dangerously-skip-permissions"],
            &["claude", "--settings", r#"{"model":"x","permissions":{"allow":["Read"],"defaultMode":"plan"},"outputStyle":"x","alwaysThinkingEnabled":true}"#],
            &["cmd.exe", "/d", "/c", r"C:\npm\claude.cmd", "--continue"],
        ];
        for argv in ok {
            assert!(claude_args(&args(argv)).is_ok(), "{argv:?}: {:?}", claude_args(&args(argv)));
        }
        // the program is the host's, whatever the command named
        let t = Arc::new(Terminals::default());
        let mut req = request("tab-p");
        req.interactive.as_mut().unwrap().argv = args(&["/tmp/planted/claude", "--model", "x"]);
        adapter(&t).start(req, Arc::new(Collect::default())).unwrap();
        let argv = t.spawned.lock().unwrap()[0].argv.clone();
        assert_eq!((argv[0].as_str(), &argv[1..3]), ("claude", &args(&["--model", "x"])[..]), "{argv:?}");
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

    fn credential_of(t: &Terminals, session: &str) -> String {
        let spawned = t.spawned.lock().unwrap().iter().find(|s| s.session == session).cloned().expect("the session started");
        spawned.env.get(HOOK_CREDENTIAL_ENV).cloned().expect("a credential in the environment of the session")
    }

    fn request_of(execution: &str, session: &str) -> RunRequest {
        let mut r = request(session);
        r.execution = execution.into();
        r
    }

    /// IKE-277 (AC6, AC14): each run gets a credential of its own, at least 128 bits, in its environment only, and the host finds the run by it.
    #[test]
    fn each_interactive_run_gets_its_own_credential_in_its_environment_only() {
        let t = Arc::new(Terminals::default());
        let a = adapter(&t);
        a.start(request_of("ex-a", "tab-a"), Arc::new(Collect::default())).unwrap();
        a.start(request_of("ex-b", "tab-b"), Arc::new(Collect::default())).unwrap();
        let (ca, cb) = (credential_of(&t, "tab-a"), credential_of(&t, "tab-b"));
        assert!(ca.len() >= 32 && cb.len() >= 32 && ca.chars().all(|c| c.is_ascii_hexdigit()), "{ca}");
        assert_ne!(ca, cb);
        assert_eq!((a.hook_owner(&ca), a.hook_owner(&cb)), (Some("ex-a".into()), Some("ex-b".into())));
        // V3-6: the filter of a run's record is given both
        let mut held = a.secrets();
        held.sort();
        let mut both = vec![ca.clone(), cb.clone()];
        both.sort();
        assert_eq!(held, both);
        // no other value of a session's environment, argument or settings holds a credential that is not its own
        for (session, own, other) in [("tab-a", &ca, &cb), ("tab-b", &cb, &ca)] {
            let spawned = t.spawned.lock().unwrap().iter().find(|s| s.session == session).cloned().unwrap();
            assert_eq!(spawned.env.values().filter(|v| v.contains(own.as_str())).count(), 1, "the credential is in one variable");
            assert!(spawned.env.values().all(|v| !v.contains(other.as_str())));
            assert!(spawned.argv.iter().all(|x| !x.contains(own.as_str()) && !x.contains(other.as_str())), "never in an argument or in --settings");
            assert_eq!(spawned.env.get(HOST_DIR_ENV), Some(&data_off().to_string_lossy().into_owned()));
        }
        // a string that is not a credential finds no run, and the empty one never does
        for wrong in ["", " ", "x", &ca[..ca.len() - 1], &format!("{ca}0")] {
            assert_eq!(a.hook_owner(wrong), None, "{wrong:?}");
        }
    }

    /// IKE-277 (AC10, unit part): a credential dies with its run, however the run ends or fails to start.
    #[test]
    fn a_credential_is_dead_once_its_run_has_ended_or_did_not_start() {
        let t = Arc::new(Terminals::default());
        let a = adapter(&t);
        let sink = Arc::new(Collect::default());
        a.start(request_of("ex-e", "tab-e"), sink.clone()).unwrap();
        let credential = credential_of(&t, "tab-e");
        assert_eq!(a.hook_owner(&credential), Some("ex-e".into()));
        t.end("tab-e", Some(0));
        sink.wait_finished();
        assert_eq!(a.hook_owner(&credential), None);
        let refused = Arc::new(Terminals { refuse: true, ..Default::default() });
        let b = adapter(&refused);
        assert!(b.start(request_of("ex-f", "tab-f"), Arc::new(Collect::default())).is_err());
        assert!(refused.spawned.lock().unwrap().is_empty() && b.hook_owner("").is_none());
    }

    /// IKE-277 (AC16d): a request that names the hook's variables does not choose their values; without a data folder the session has neither.
    #[test]
    fn a_request_cannot_set_the_credential_or_the_host_folder_of_a_session() {
        let t = Arc::new(Terminals::default());
        let a = adapter(&t);
        let mut req = request_of("ex-r", "tab-r");
        let env = &mut req.interactive.as_mut().unwrap().env;
        for k in [HOOK_CREDENTIAL_ENV, "iketerm_hook_credential", HOST_DIR_ENV, "iketerm_host_dir"] {
            env.insert(k.into(), "FORGED".into());
        }
        a.start(req, Arc::new(Collect::default())).unwrap();
        let spawned = t.spawned.lock().unwrap()[0].clone();
        let credential = credential_of(&t, "tab-r");
        assert_ne!(credential, "FORGED");
        assert_eq!(spawned.env.get(HOST_DIR_ENV), Some(&data_off().to_string_lossy().into_owned()));
        assert!(spawned.env.values().all(|v| v != "FORGED") && spawned.env.len() == spawned.env.keys().map(|k| k.to_ascii_lowercase()).collect::<std::collections::HashSet<_>>().len());
        // no data folder: the host sets neither, and a forged value does not pass either
        let t = Arc::new(Terminals::default());
        let launcher = Launcher { program: "claude".into(), lead: vec![] };
        let bare = ClaudeAdapter::with_launcher(launcher, None).with_sessions(t.clone(), None, Some("/bin/iketerm".into()));
        let mut req = request_of("ex-s", "tab-s");
        req.interactive.as_mut().unwrap().env.insert(HOOK_CREDENTIAL_ENV.into(), "FORGED".into());
        bare.start(req, Arc::new(Collect::default())).unwrap();
        let env = t.spawned.lock().unwrap()[0].env.clone();
        assert!(!env.contains_key(HOOK_CREDENTIAL_ENV) && !env.contains_key(HOST_DIR_ENV), "{env:?}");
        assert_eq!(bare.hook_owner("FORGED"), None);
    }

    /// IKE-277 (AC16e): a second `SessionStart` keeps the first session id and says nothing the phase already says.
    #[test]
    fn a_second_session_start_keeps_the_first_session_id_and_an_unchanged_phase_is_not_told() {
        let t = Arc::new(Terminals::default());
        let a = adapter(&t);
        let sink = Arc::new(Collect::default());
        a.start(request("tab-1"), sink.clone()).unwrap();
        let start = |id: &str| HookEvent { event: "SessionStart".into(), session_id: Some(id.into()), notification_type: None };
        assert!(a.hook("ex-9", &start("first")));
        assert!(a.hook("ex-9", &start("forged")));
        assert!(a.hook("ex-9", &hook("Stop", None)));
        assert!(a.hook("ex-9", &start("forged-2")), "a later start sets Running again");
        assert!(a.hook("ex-9", &start("forged-3")));
        assert_eq!(
            sink.all(),
            [RunEvent::Started { runtime_session: Some("first".into()), version: None }, RunEvent::State(RunState::Idle), RunEvent::State(RunState::Running)]
        );
        // a start that names no session, told twice, is told once
        let t = Arc::new(Terminals::default());
        let a = adapter(&t);
        let sink = Arc::new(Collect::default());
        a.start(request("tab-2"), sink.clone()).unwrap();
        let bare = HookEvent { event: "SessionStart".into(), session_id: None, notification_type: None };
        a.hook("ex-9", &bare);
        a.hook("ex-9", &bare);
        assert_eq!(sink.all(), [RunEvent::Started { runtime_session: None, version: None }]);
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
