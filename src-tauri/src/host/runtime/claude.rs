//! The Claude Code adapter, headless mode (Phase 2 W3, docs/p2-runtime-adapter-spec.md section 5.1; Linear IKE-129): a run is one
//! `claude -p --output-format stream-json` process. The prompt goes in on stdin (not in the argument list, where any process of the
//! machine can read it), what Claude says comes back as one JSON object per line, and the adapter turns it into `RunEvent`s.
//!
//! It runs the user's own `claude` with the user's own login, as a tab does: it never reads or keeps a credential, never uses `--bare`
//! (which does not read the login) and never an API key (`ANTHROPIC_API_KEY` is taken out of the environment unless the request puts it
//! back). Permissions are set before the run: `default` when the request says nothing, and `bypassPermissions` is refused.
//!
//! Interactive mode, where Claude runs in a terminal of the host, is `interactive`.
//!
//! Three parts, each tested alone: `build` (the command), `Parser` (the lines, tolerant of what it does not know), and the process
//! supervisor (`run_process`: start, feed, read, cancel in steps, time limit, the end).
use super::*;
use crate::host::ceiling::Word;
use crate::host::command_run::Left;
use serde_json::Value;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

/// The longest line of Claude's output that is read (a line is one JSON message, which holds a whole tool output at most).
const LINE_MAX: usize = 8 * 1024 * 1024;

/// A run that takes longer than this is stopped, unless the request says another time.
pub const DEFAULT_MAX_SECONDS: u64 = 2 * 60 * 60;

/// After a process that did not answer has ended, the longest the reader of its stderr is waited for.
const STDERR_WAIT: Duration = Duration::from_secs(2);

/// The waits of the supervisor; tests make them short.
#[derive(Debug, Clone, Copy)]
pub struct Timing {
    /// After Claude has answered, how long the process may take to exit before it is stopped.
    pub exit_grace: Duration,
    /// How long a stop gives each step: interrupt, terminate, then kill.
    pub step: Duration,
}

impl Default for Timing {
    fn default() -> Self {
        Timing { exit_grace: Duration::from_secs(15), step: Duration::from_secs(3) }
    }
}

/// How a `claude` is started: the program, and arguments that come before the ones the adapter builds (a test starts `sh -c script claude`
/// to stand for it).
#[derive(Debug, Clone)]
pub struct Launcher {
    pub program: PathBuf,
    pub lead: Vec<String>,
}

pub struct ClaudeAdapter {
    /// Where `claude` is: asked for at each start (it may be installed meanwhile); a test gives a fixed one.
    launcher: Option<Launcher>,
    /// Where a note of each started process is kept, to end the ones a dead host left behind.
    state_dir: Option<PathBuf>,
    timing: Timing,
    /// For `interactive`: the host's terminals, its folder (the hook finds the host there) and the program the hooks run (a test gives one).
    sessions: Option<Arc<dyn SessionHost>>,
    data_dir: Option<PathBuf>,
    hook_exe: Option<PathBuf>,
    runs: Arc<interactive::Runs>,
    /// What runs of a host that died left and is not gone yet.
    left: std::sync::Mutex<Option<Left>>,
    kept: Arc<Kept>,
    /// What a test says the check at the start found, so that it does not rest on how busy the machine is.
    #[cfg(test)]
    checked: Option<bool>,
}

/// The followed runs that failed, by execution, until `gone` says `Yes` or nobody has asked for `KEPT`.
/// Each behind a lock of its own: a look takes a `ps`, and the runs that end meanwhile do not wait for it.
type Kept = Mutex<HashMap<String, (Instant, Arc<Mutex<ends::Agent>>)>>;
const KEPT: Duration = Duration::from_secs(5 * 60);

fn keep(kept: &Kept, execution: String, agent: ends::Agent) {
    let mut all = kept.lock().unwrap_or_else(|e| e.into_inner());
    all.retain(|_, (asked, _)| asked.elapsed() < KEPT);
    all.insert(execution, (Instant::now(), Arc::new(Mutex::new(agent))));
}

impl ClaudeAdapter {
    /// The adapter of a host: the `claude` found on the user's PATH.
    pub fn system(options: RegistryOptions) -> ClaudeAdapter {
        let left = options.state_dir.as_deref().and_then(old_runs);
        // settled when the host starts, before it listens
        ends::confirms();
        ClaudeAdapter { launcher: None, state_dir: options.state_dir, timing: Timing::default(), sessions: options.sessions, data_dir: options.data_dir, hook_exe: None, runs: Default::default(), left: left.into(), kept: Default::default(), #[cfg(test)] checked: None }
    }

    /// The adapter with a given way to start `claude` (tests).
    pub fn with_launcher(launcher: Launcher, state_dir: Option<PathBuf>) -> ClaudeAdapter {
        ClaudeAdapter { launcher: Some(launcher), state_dir, timing: Timing::default(), sessions: None, data_dir: None, hook_exe: None, runs: Default::default(), left: Default::default(), kept: Default::default(), #[cfg(test)] checked: None }
    }

    /// The terminals of a host and the folder the hooks find it in, for `interactive` runs (tests); `hook_exe` is the program the hooks run.
    pub fn with_sessions(mut self, sessions: Arc<dyn SessionHost>, data_dir: Option<PathBuf>, hook_exe: Option<PathBuf>) -> ClaudeAdapter {
        self.sessions = Some(sessions);
        self.data_dir = data_dir;
        self.hook_exe = hook_exe;
        self
    }

    pub fn with_timing(mut self, timing: Timing) -> ClaudeAdapter {
        self.timing = timing;
        self
    }

    #[cfg(test)]
    fn with_check(mut self, said: bool) -> ClaudeAdapter {
        self.checked = Some(said);
        self
    }

    /// Whether the check at the start of the host passed.
    fn checked(&self) -> bool {
        #[cfg(test)]
        if let Some(said) = self.checked {
            return said;
        }
        ends::confirms()
    }

    #[cfg(test)]
    pub fn with_data_dir(mut self, dir: PathBuf) -> ClaudeAdapter {
        self.data_dir = Some(dir);
        self
    }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Finding `claude`

/// The file called `name` (with the extensions a program has on this system) in the folders of `path`.
fn find_in(path: &str, name: &str) -> Option<PathBuf> {
    // Windows: never the bare name (an npm install leaves a shell script called `claude` beside `claude.cmd`, which cannot be started).
    let exts: &[&str] = if cfg!(windows) { &[".exe", ".cmd", ".bat"] } else { &[""] };
    for dir in std::env::split_paths(path) {
        for ext in exts {
            let f = dir.join(format!("{name}{ext}"));
            if crate::git::hardened::can_start(&f) {
                return Some(f);
            }
        }
    }
    None
}

/// The login shell's `PATH`, else the host's own.
fn users_path() -> Option<String> {
    crate::pty::login_path().map(String::from).or_else(|| std::env::var("PATH").ok())
}

/// Windows takes a variable's name in any case.
fn is_path(name: &str) -> bool {
    name == "PATH" || (cfg!(windows) && name.eq_ignore_ascii_case("PATH"))
}

/// Cleans the `PATH` of a run's environment for the folder the run works in (`path_for`): the run finds programs by their names there.
fn clean_run_path(env: &mut BTreeMap<String, String>, folder: &Path) {
    for (_, value) in env.iter_mut().filter(|(name, _)| is_path(name)) {
        let kept = std::env::join_paths(crate::git::hardened::path_for(value.as_ref(), folder));
        *value = kept.ok().and_then(|p| p.into_string().ok()).unwrap_or_else(|| crate::git::hardened::SYSTEM_PATH.into());
    }
}

/// `claude` on the user's PATH: the one their login shell has (a host started by the app has a bare PATH), then the host's own, then the
/// places Claude Code installs itself.
/// Never in `folder`, where it is about to be started (`path_for`).
pub(crate) fn find_claude(folder: &Path) -> Option<PathBuf> {
    let mut candidates: Vec<String> = vec![];
    if let Some(p) = crate::pty::login_path() {
        candidates.push(p.to_string());
    }
    if let Ok(p) = std::env::var("PATH") {
        candidates.push(p);
    }
    if let Some(home) = sandbox::host_home() {
        let extra = [home.join(".local").join("bin"), home.join(".claude").join("local"), home.join(".npm-global").join("bin")];
        candidates.push(std::env::join_paths(extra).map(|p| p.to_string_lossy().into_owned()).unwrap_or_default());
    }
    candidates.iter().find_map(|p| {
        let kept = std::env::join_paths(crate::git::hardened::path_for(p.as_ref(), folder)).ok()?;
        find_in(kept.to_str()?, "claude")
    })
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The command

/// What `claude` is started with.
#[derive(Debug, Clone, PartialEq)]
pub struct CommandSpec {
    pub program: PathBuf,
    pub args: Vec<String>,
    /// Set in the environment of the process, on top of the host's; and taken out of it.
    pub env: BTreeMap<String, String>,
    pub env_remove: Vec<String>,
    /// Names of the host's variables the run is given beside the built-in list (`envallow`), from the Settings.
    pub env_extra: Vec<String>,
    pub cwd: String,
    /// What goes to its stdin: the prompt.
    pub stdin: String,
}

const PERMISSION_MODES: [&str; 6] = ["default", "acceptEdits", "plan", "auto", "dontAsk", "manual"];

fn plain_ok(s: &str, max: usize) -> bool {
    !(s.is_empty() || s.len() > max || s.starts_with('-') || s.chars().any(|c| c.is_control()))
}

fn plain(s: &str, what: &str, max: usize) -> Result<(), RuntimeError> {
    if !plain_ok(s, max) {
        return Err(RuntimeError::Invalid(format!("{what} is not valid")));
    }
    Ok(())
}

/// What `check_request` refused. `build` words its own error from it (`CheckError::text`); a start words a fixed text that names no word.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Fault {
    Model,
    Bypass,
    Auto,
    UnknownMode,
    ToolName,
    /// An allow rule for this write tool names a path outside the run's folder.
    EditOutside(&'static str),
    NotOneRule,
}

/// A request the words of which Claude Code cannot be given (V2-2, docs/v2-agent-definitions-spec.md 14.1 decision 12): the fault, the bound path
/// of an agent's ceiling it is about (`ceiling.model`, `ceiling.permissionModes`, `ceiling.allow`, `ceiling.deny`), and the word and its place in its list (from 1)
/// where there is one. The word travels in a `Word`, which cannot be printed.
#[derive(Debug)]
pub struct CheckError {
    pub fault: Fault,
    pub path: &'static str,
    pub word: Option<Word>,
    pub pos: Option<usize>,
}

impl CheckError {
    /// The text `build` fails a run with. The process that builds is the owner's, and the text goes to the run's own failure, so it is the one
    /// that was written there before the check was shared. Private on purpose: a start words a fixed text, a save the owner's text.
    fn text(&self) -> String {
        let word = self.word.as_ref().map(Word::as_str).unwrap_or("");
        match self.fault {
            Fault::Model => "the model is not valid".into(),
            Fault::Bypass => "a run does not bypass permissions".into(),
            Fault::Auto => crate::lang::tr("lần chạy không dùng chế độ tự duyệt", "a run does not use the automatic approval mode"),
            Fault::UnknownMode => format!("permission mode {word:?} is not one Claude Code has"),
            Fault::ToolName => "a tool name is not valid".into(),
            Fault::EditOutside(tool) => crate::lang::tr(format!("một quy tắc cho phép {tool} có đường dẫn ngoài thư mục lần chạy"), format!("an allow rule for {tool} names a path outside the run's folder")),
            Fault::NotOneRule => sandbox::not_one_rule_text(word),
        }
    }
}

/// The one check of the words of a request: the model's characters, the permission mode (`auto` and `bypassPermissions` are never run, and a mode
/// Claude Code does not have is refused), then each allow word and each deny word (`plain`; an allow word is one rule, and an `Edit` allow rule with a path is
/// inside the folder). `folder` is the run's folder as written and as a real path; with none, the `Edit` rule is not judged (a save has no
/// folder). Pure: it reads no disk. The first fault wins, in the order the words are listed.
pub fn check_request(model: Option<&str>, mode: Option<&str>, allow: &[String], deny: &[String], folder: Option<(&Path, &Path)>) -> Result<(), CheckError> {
    let fault = |fault, path, word: &str, pos| CheckError { fault, path, word: Some(Word::new(word)), pos };
    if let Some(m) = model
        && (m.is_empty() || m.len() > 100 || !m.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '-' | '[' | ']')) || m.starts_with('-'))
    {
        return Err(fault(Fault::Model, "ceiling.model", m, None));
    }
    if let Some(m) = mode {
        let found = match m {
            "bypassPermissions" => Some(Fault::Bypass),
            "auto" => Some(Fault::Auto),
            m if !PERMISSION_MODES.contains(&m) => Some(Fault::UnknownMode),
            _ => None,
        };
        if let Some(f) = found {
            return Err(fault(f, "ceiling.permissionModes", m, None));
        }
    }
    for (i, t) in allow.iter().enumerate() {
        let at = |f| fault(f, "ceiling.allow", t, Some(i + 1));
        if !plain_ok(t, 200) {
            return Err(at(Fault::ToolName));
        }
        // Claude Code takes each of these flags as a comma or space separated list: an entry with a separator outside its parentheses could
        // carry a second rule (`Bash(ls),Read(//x/**)`, `Edit Read`) past the cut of the reads. A grant word and an extension's command pattern
        // pass `plain`, so the refusal is here, for every entry, whatever its level.
        // measured (IKE-335): an `Edit` allow rule with a path opens Read, Grep and Glob of that path; refused, like a Read allow rule, unless
        // the path is inside the run's folder. A bare `Edit` carries no path and stays.
        if let Some((written, real)) = folder
            && let Some(tool) = sandbox::outside_edit_rule(t, &[written, real])
        {
            return Err(at(Fault::EditOutside(tool)));
        }
        // an allow entry that is not one rule could carry a second (`Bash(a(b),Read(//x/**),c)`); a split deny only adds denies, so deny is not checked
        if !sandbox::one_rule(t) {
            return Err(at(Fault::NotOneRule));
        }
    }
    for (i, t) in deny.iter().enumerate() {
        if !plain_ok(t, 200) {
            return Err(fault(Fault::ToolName, "ceiling.deny", t, Some(i + 1)));
        }
    }
    Ok(())
}

/// A version 4 UUID, for `--session-id` (Claude takes only a UUID there).
fn new_uuid() -> Result<String, RuntimeError> {
    let mut b = [0u8; 16];
    getrandom::fill(&mut b).map_err(|e| RuntimeError::Spawn(format!("no random id: {e}")))?;
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let h: String = b.iter().map(|x| format!("{x:02x}")).collect();
    Ok(format!("{}-{}-{}-{}-{}", &h[0..8], &h[8..12], &h[12..16], &h[16..20], &h[20..32]))
}

/// Around the notes of the repo after the prompt.
const NOTES_START: &str = "\n\n--- host: notes the user keeps for this repository (approved by the user) ---\n";
const NOTES_END: &str = "\n--- host: end of the notes ---\n";

/// The command for a request. Nothing is started; an invalid request is refused here.
pub fn build(launcher: &Launcher, req: &RunRequest) -> Result<CommandSpec, RuntimeError> {
    if req.mode != RunMode::Headless {
        return Err(RuntimeError::Invalid("this adapter runs headless".into()));
    }
    if !Path::new(&req.cwd).is_dir() {
        return Err(RuntimeError::Invalid(format!("the folder {} does not exist", req.cwd)));
    }
    let mut args: Vec<String> = launcher.lead.clone();
    args.extend(["-p".into(), "--output-format".into(), "stream-json".into(), "--verbose".into()]);
    // `-p` skips the trust dialog of the folder, so the settings of the repo (hooks, allowed tools, env) would apply with no one having
    // trusted them: only the user's own settings are read (docs/p2-runtime-adapter-spec.md section 15).
    args.extend(["--setting-sources".into(), "user".into()]);
    match &req.resume {
        Some(id) => {
            if id.len() < 8 || id.len() > 64 || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
                return Err(RuntimeError::Invalid("the session to go on from is not valid".into()));
            }
            args.extend(["--resume".into(), id.clone()]);
        }
        None => args.extend(["--session-id".into(), new_uuid()?]),
    }
    // The words of the permissions, the model and the mode are checked once, by the check the save of an agent's ceiling and the start of a run
    // share (V2-2, 14.1 decision 12). The folder is passed as both paths: `canonicalize` reads the disk, which a pure check does not.
    // The refusals keep their order of before: the model, then the effort, then the mode and the tools.
    let cwd = (PathBuf::from(&req.cwd), std::fs::canonicalize(&req.cwd).unwrap_or_else(|_| PathBuf::from(&req.cwd)));
    let checked = check_request(req.model.as_deref(), req.permissions.mode.as_deref(), &req.permissions.allow, &req.permissions.deny, Some((&cwd.0, &cwd.1)));
    if let Err(e) = &checked
        && e.fault == Fault::Model
    {
        return Err(RuntimeError::Invalid(e.text()));
    }
    if let Some(e) = &req.effort
        && (e.is_empty() || e.len() > 20 || !e.chars().all(|c| c.is_ascii_alphanumeric()))
    {
        return Err(RuntimeError::Invalid("the effort is not valid".into()));
    }
    checked.map_err(|e| RuntimeError::Invalid(e.text()))?;
    if let Some(m) = &req.model {
        args.extend(["--model".into(), m.clone()]);
    }
    if let Some(e) = &req.effort {
        args.extend(["--effort".into(), e.clone()]);
    }
    // Permissions are set before the run. Nothing said is `default`: what needs approval is refused, and told.
    // IKE-335: `dontAsk` for what is unset or `default`, so Claude Code itself refuses a read no rule names (the read-only level and a child's
    // default ceiling); `auto` is refused: there a classifier, not a rule, decides an outside read (measured: reached)
    let mode = match req.permissions.mode.as_deref() {
        None | Some("default") => "dontAsk",
        Some(m) => m,
    };
    args.extend(["--permission-mode".into(), mode.into()]);
    // IKE-335: no Read, Grep or Glob allow rule, bare or with a path, at any level: a bare name has no path. What a run reads outside its
    // folder is named by path rules in the host's `--settings` (`sandbox::headless`). `req.permissions.allow` itself is kept (`--tools`).
    let allowed: Vec<String> = req.permissions.allow.iter().filter(|t| sandbox::read_tool(t).is_none()).cloned().collect();
    for (flag, tools) in [("--allowedTools", &allowed), ("--disallowedTools", &req.permissions.deny)] {
        if tools.is_empty() {
            continue;
        }
        args.push(flag.into());
        args.extend(tools.iter().cloned());
    }
    if let Some(schema) = &req.json_schema {
        if schema.len() > 16 * 1024 || serde_json::from_str::<Value>(schema).is_err() {
            return Err(RuntimeError::Invalid("the schema is not JSON, or is over 16 KiB".into()));
        }
        args.extend(["--json-schema".into(), schema.clone()]);
    }
    if let Some(agent) = &req.agent {
        plain(agent, "an agent name", 100)?;
        // the repo's own agent file is read by the host (see `agentfile`): `--agent` alone would not find it under `--setting-sources user`
        match if req.pinned { agentfile::inline_pinned(&req.cwd, agent) } else { agentfile::inline(&req.cwd, agent) } {
            Some(json) => args.extend(["--agents".into(), json]),
            // a step of a Role with a definition never runs an agent no layer saw (14.1 decision 11): the file may have been deleted after the start
            None if req.pinned => return Err(RuntimeError::Invalid(crate::lang::tr("agent của repo gắn với Role này không đọc được tệp; lần chạy không bắt đầu", "the repo agent bound to this Role cannot be read from its file; the run does not start"))),
            None => {}
        }
        args.extend(["--agent".into(), agent.clone()]);
    }
    if let Some(text) = &req.append_system_prompt {
        args.extend(["--append-system-prompt".into(), text.clone()]);
    }
    if req.tools_only {
        args.push("--tools".into());
        args.extend(req.permissions.allow.iter().cloned());
    } else if let Some(cfg) = &req.mcp_config {
        if cfg.len() > 64 * 1024 || serde_json::from_str::<Value>(cfg).is_err() {
            return Err(RuntimeError::Invalid("the MCP configuration is not JSON, or over 64 KiB".into()));
        }
        args.extend(["--mcp-config".into(), cfg.clone()]);
    }
    // IKE-335: once, for every run: only the servers the request names (a step's, through `--mcp-config`), never the owner's own
    args.push("--strict-mcp-config".into());
    if let Some(n) = req.limits.max_turns {
        args.extend(["--max-turns".into(), n.to_string()]);
    }
    if let Some(x) = req.limits.max_budget_usd {
        if !x.is_finite() || x <= 0.0 {
            return Err(RuntimeError::Invalid("the budget is a number above zero".into()));
        }
        args.extend(["--max-budget-usd".into(), x.to_string()]);
    }
    // The environment: as a tab's (no API key, not a Claude Code inside Claude Code), the account's configuration folder, no background
    // update that could replace the binary under a run; then what the Desktop asked for.
    let mut env: BTreeMap<String, String> = BTreeMap::new();
    let mut env_remove: Vec<String> = ["ANTHROPIC_API_KEY", "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT"].map(String::from).to_vec();
    env.insert("DISABLE_AUTOUPDATER".into(), "1".into());
    // The host may have been started by the app from Finder, with a bare PATH: `claude` (a script run by node) and the tools it runs need the
    // user's login PATH, as a tab has it. A request can still set its own.
    if let Some(path) = users_path() {
        env.insert("PATH".into(), path);
    }
    if let Some(dir) = &req.account {
        plain(dir, "the account folder", 4096)?;
        env.insert("CLAUDE_CONFIG_DIR".into(), dir.clone());
    }
    for (k, v) in &req.env {
        env_remove.retain(|r| r != k);
        env.insert(k.clone(), v.clone());
    }
    env_remove.extend(req.env_remove.iter().cloned());
    // a `PATH` the request brought too
    clean_run_path(&mut env, Path::new(&req.cwd));
    // the repo's notes follow the prompt on stdin, framed, never in the arguments (IKE-242)
    let stdin = match &req.notes {
        Some(notes) => format!("{}{NOTES_START}{notes}{NOTES_END}", req.prompt),
        None => req.prompt.clone(),
    };
    Ok(CommandSpec { program: launcher.program.clone(), args, env, env_remove, env_extra: vec![], cwd: req.cwd.clone(), stdin })
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The lines

/// What a line made of: events to tell, and, when it is the `result`, how the run ended.
#[derive(Debug, Default, PartialEq)]
pub struct Parsed {
    pub events: Vec<RunEvent>,
    pub ended: Option<(Outcome, Option<String>)>,
    /// The end is the `error_during_execution` that `claude` also writes when it is interrupted.
    pub error_during_execution: bool,
}

/// Reads the lines `claude -p --output-format stream-json` writes. It is tolerant: a line that is not JSON, a type it does not know and a
/// field that is not there are passed over, and never end the run (the format is only partly documented, docs/p2-runtime-adapter-research.md).
#[derive(Default)]
pub struct Parser {
    denied: Vec<String>,
    limit_told: bool,
}

fn word(v: &Value, key: &str) -> Option<String> {
    v.get(key).and_then(Value::as_str).filter(|s| !s.is_empty()).map(String::from)
}

/// The longest id of a call that is read. A longer one counts as none: an id is copied for the blocks of its line.
const ID_MAX: usize = 256;

fn id(v: &Value, key: &str) -> Option<String> {
    v.get(key).and_then(Value::as_str).filter(|s| !s.is_empty() && s.len() <= ID_MAX).map(String::from)
}

/// The blocks of an `assistant` or `user` line as `Said`, moved out of `v`. A `user` line says results only: its text is a prompt. A
/// block of any other type, a thought among them, is passed over with no mark.
fn conversation(v: &mut Value, agent: bool, out: &mut Vec<RunEvent>) {
    let sub = id(v, "parent_tool_use_id");
    let said = |kind| Said { sub: sub.clone(), ..Said::new(kind) };
    let taken = |v: &mut Value, key| match v.get_mut(key).map(Value::take) {
        Some(Value::String(s)) => s,
        _ => String::new(),
    };
    // the pictures of one result, and of the line, are one mark with their number
    let picture = |call: Option<String>, count: usize| RunEvent::Said(Said { call, count, ..said(SaidKind::Picture) });
    let Some(Value::Array(blocks)) = v.pointer_mut("/message/content").map(Value::take) else { return };
    let mut shown = 0;
    for mut block in blocks {
        match block.get("type").and_then(Value::as_str) {
            Some("text") if agent => {
                let text = taken(&mut block, "text");
                if !text.is_empty() {
                    out.push(RunEvent::Said(Said { text, ..said(SaidKind::Text) }));
                }
            }
            Some("tool_use") if agent => {
                let (tool, call) = (word(&block, "name"), id(&block, "id"));
                let input = block.get_mut("input").map(Value::take);
                out.push(RunEvent::Said(Said { tool, call, input, ..said(SaidKind::Call) }));
            }
            Some("image") if agent => shown += 1,
            Some("tool_result") if !agent => {
                let call = id(&block, "tool_use_id");
                let error = block.get("is_error").and_then(Value::as_bool).unwrap_or(false);
                // a string, or a list of texts and pictures: the texts are one answer, and the mark of the pictures follows it
                let (mut texts, mut pictures) = (Vec::new(), 0);
                match block.get_mut("content").map(Value::take) {
                    Some(Value::String(s)) => texts.push(s),
                    Some(Value::Array(parts)) => {
                        for mut part in parts {
                            match part.get("type").and_then(Value::as_str) {
                                Some("text") => texts.push(taken(&mut part, "text")),
                                Some("image") => pictures += 1,
                                _ => {}
                            }
                        }
                    }
                    _ => {}
                }
                out.push(RunEvent::Said(Said { call: call.clone(), error, text: texts.join("\n"), ..said(SaidKind::Result) }));
                if pictures > 0 {
                    out.push(picture(call, pictures));
                }
            }
            _ => {}
        }
    }
    if shown > 0 {
        out.push(picture(None, shown));
    }
}

/// The failure of a run whose sign-in has ended. The page knows this exact text and says it in its own words.
const SIGN_IN_ENDED: &str = "claude: the sign-in has ended";
const NOT_SIGNED_IN: &str = "claude is not signed in";
const TURNS: &str = "reached the maximum number of turns";
const BUDGET: &str = "reached the maximum budget";
const TOO_LONG: &str = "the run took longer than the maximum time";

/// Whether a run that failed with `failure` may be tried again. Not one that reached a limit of its own (turns, money, time) or has no
/// sign-in; a text that is not known here may.
#[allow(dead_code)] // the engine asks once a step can be tried again
pub fn again_helps(failure: &str) -> bool {
    !(failure == SIGN_IN_ENDED || failure == TURNS || failure == BUDGET || failure.starts_with(TOO_LONG) || failure.starts_with(NOT_SIGNED_IN))
}

/// The message of Claude Code when the sign-in has ended and it cannot renew it, at the start of the answer of a run.
fn sign_in_ended(text: &str) -> bool {
    let t = text.trim_start();
    t.starts_with("Failed to authenticate: OAuth session expired") || t.starts_with("Failed to authenticate: this login reached its time limit")
}

/// The usage-limit message of Claude Code ("You've hit your session limit · resets 3:45pm"): the kind and when it resets.
fn limit_message(text: &str) -> Option<(String, Option<String>)> {
    let t = text.trim_start();
    let lower = t.to_ascii_lowercase();
    if !(lower.starts_with("you've hit your") || lower.starts_with("you\u{2019}ve hit your")) || !lower.contains("limit") {
        return None;
    }
    let kind = if lower.contains("weekly") || lower.contains("week") {
        "weekly"
    } else if lower.contains("opus") || lower.contains("sonnet") {
        "model"
    } else {
        "session"
    };
    // The time is the agent's own text: short and plain, as it goes to the log.
    let resets = lower
        .find("resets")
        .map(|i| t[i + "resets".len()..].trim().trim_matches(|c: char| c == '.' || c == ')').chars().filter(|c| !c.is_control()).take(40).collect::<String>())
        .filter(|s| !s.is_empty());
    Some((kind.into(), resets))
}

impl Parser {
    pub fn line(&mut self, line: &str) -> Parsed {
        let mut out = Parsed::default();
        let Ok(mut v) = serde_json::from_str::<Value>(line.trim()) else { return out };
        match v.get("type").and_then(Value::as_str) {
            Some(by @ ("assistant" | "user")) => {
                let agent = by == "assistant";
                conversation(&mut v, agent, &mut out.events);
            }
            Some("system") => match v.get("subtype").and_then(Value::as_str) {
                Some("init") => out.events.push(RunEvent::Started { runtime_session: word(&v, "session_id").filter(|s| crate::host::runtime::plain_id(s)), version: word(&v, "claude_code_version").or_else(|| word(&v, "version")) }),
                Some(s) if s.contains("permission_denied") => {
                    if let Some(tool) = word(&v, "tool_name").or_else(|| word(&v, "tool")) {
                        self.deny(&mut out, tool);
                    }
                }
                _ => {}
            },
            Some("rate_limit_event") => {
                let info = v.get("rate_limit_info").unwrap_or(&v);
                if info.get("status").and_then(Value::as_str) == Some("rejected") {
                    let kind = word(info, "rateLimitType").or_else(|| word(info, "limit_type")).unwrap_or_else(|| "limit".into());
                    let resets = info.get("resetsAt").map(|r| r.as_str().map(String::from).unwrap_or_else(|| r.to_string())).filter(|s| s != "null");
                    self.limit_told = true;
                    out.events.push(RunEvent::Limit { kind, resets_at: resets });
                }
            }
            Some("result") => self.result(&v, &mut out),
            _ => {}
        }
        out
    }

    fn deny(&mut self, out: &mut Parsed, tool: String) {
        // as many as the Execution keeps, of the length it keeps
        let tool = cut_text(&tool, 128);
        if !self.denied.contains(&tool) && self.denied.len() < 64 {
            self.denied.push(tool.clone());
            out.events.push(RunEvent::ToolDenied { tool });
        }
    }

    fn result(&mut self, v: &Value, out: &mut Parsed) {
        let cost = v.get("total_cost_usd").and_then(Value::as_f64);
        let turns = v.get("num_turns").and_then(Value::as_u64);
        if cost.is_some() || turns.is_some() {
            out.events.push(RunEvent::Usage { cost_usd: cost.unwrap_or(0.0), turns: turns.unwrap_or(0) as u32 });
        }
        if let Some(list) = v.get("permission_denials").and_then(Value::as_array) {
            for d in list {
                if let Some(tool) = word(d, "tool_name") {
                    self.deny(out, tool);
                }
            }
        }
        let text = word(v, "result");
        let failed = v.get("is_error").and_then(Value::as_bool).unwrap_or(false);
        let subtype = word(v, "subtype").unwrap_or_default();
        // Only an answer that is an error says either of these: a good answer may quote the message.
        let error = text.as_deref().filter(|_| failed || subtype != "success");
        // before the limit: no time brings an ended sign-in back, even when a limit was told earlier in the run
        let outcome = if error.is_some_and(sign_in_ended) {
            Outcome::Failed(SIGN_IN_ENDED.into())
        } else if let Some((kind, resets)) = error.and_then(limit_message) {
            if !self.limit_told {
                out.events.push(RunEvent::Limit { kind, resets_at: resets });
            }
            Outcome::LimitReached
        } else if self.limit_told && failed {
            Outcome::LimitReached
        } else {
            match subtype.as_str() {
                "success" if !failed => Outcome::Succeeded,
                "success" => Outcome::Failed("claude answered with an error".into()),
                "error_max_turns" => Outcome::Failed(TURNS.into()),
                "error_max_budget_usd" => Outcome::Failed(BUDGET.into()),
                "error_during_execution" => Outcome::Failed("claude stopped on an error".into()),
                "" => Outcome::Failed("claude reported an error".into()),
                other => Outcome::Failed(format!("claude reported {}", other.chars().take(60).collect::<String>())),
            }
        };
        out.error_during_execution = subtype == "error_during_execution" && matches!(outcome, Outcome::Failed(_));
        out.ended = Some((outcome, text));
    }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The process

#[derive(Clone, Copy, PartialEq)]
enum Stopping {
    No,
    Cancel,
    Timeout,
}

struct Handle {
    cancelled: Arc<AtomicBool>,
}

impl RunHandle for Handle {
    fn cancel(&self) {
        self.cancelled.store(true, Ordering::Relaxed);
    }
}

#[cfg(unix)]
fn signal_group(pid: u32, sig: i32) {
    // The process leads its own group (see `start_process`): the signal reaches whatever it started too.
    unsafe {
        libc::kill(-(pid as i32), sig);
    }
}

#[cfg(all(unix, test))]
fn alive(pid: u32) -> bool {
    unsafe { libc::kill(pid as i32, 0) == 0 }
}

/// Ends the process and its children: `step` 0 asks (interrupt), 1 ends (terminate), 2 forces (kill).
#[cfg(unix)]
fn stop_step(pid: u32, step: u8) {
    signal_group(pid, [libc::SIGINT, libc::SIGTERM, libc::SIGKILL][step.min(2) as usize]);
}

#[cfg(windows)]
fn stop_step(pid: u32, step: u8) {
    // `taskkill /T` takes the children with it; without /F it asks, with it it forces.
    let mut cmd = Command::new("taskkill");
    cmd.args(["/PID", &pid.to_string(), "/T"]);
    if step >= 1 {
        cmd.arg("/F");
    }
    crate::platform::hide_window(&mut cmd);
    let _ = cmd.output();
}

/// A note of a started process, so a host that starts again can end the ones a host that died left. Unix; Windows has the job object.
fn note_path(dir: &Path, execution: &str) -> PathBuf {
    dir.join(format!("{execution}.json"))
}

/// Where the `--settings` of a run are written when they go by file (`sandbox::needs_file`: Windows, or over 64 KiB); gone when the run ends.
fn settings_path(dir: &Path, execution: &str) -> PathBuf {
    dir.join(format!("{execution}.settings.json"))
}

#[cfg(unix)]
fn started_at(pid: u32) -> Option<String> {
    let out = Command::new("ps").args(["-o", "lstart=", "-p", &pid.to_string()]).output().ok()?;
    let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (!s.is_empty()).then_some(s)
}

/// What runs of a host that died left behind, after a first look that ends what is known to be theirs (12.4). Their settings are
/// cleared. On Windows the job object ended the processes with that host.
fn old_runs(dir: &Path) -> Option<Left> {
    for f in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        if f.file_name().to_string_lossy().ends_with(".settings.json") {
            let _ = std::fs::remove_file(f.path());
        }
    }
    #[cfg(unix)]
    {
        let mut left = Left::find_runs(dir, started_at);
        (!left.look(Instant::now())).then_some(left)
    }
    #[cfg(not(unix))]
    None
}

/// Starts the process with an empty environment, then the host's variables `envallow` lets through, then what the request sets (IKE-272).
fn start_process(spec: &CommandSpec, host_env: Vec<(std::ffi::OsString, std::ffi::OsString)>, track: bool) -> std::io::Result<ends::Agent> {
    let mut cmd = Command::new(&spec.program);
    cmd.args(&spec.args).current_dir(&spec.cwd).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    cmd.env_clear().envs(host_env);
    for k in &spec.env_remove {
        cmd.env_remove(k);
    }
    cmd.envs(&spec.env);
    ends::start(cmd, track)
}

enum Msg {
    Line(String),
    /// A line over `LINE_MAX` began: it is dropped.
    Long,
    /// The output has ended (its reader is done).
    Eof,
}

/// The run, on its own thread: starts the process, feeds it the prompt, reads what it says, and ends the run exactly as it ended.
#[allow(clippy::too_many_arguments)]
fn run_process(spec: CommandSpec, execution: String, max: Duration, timing: Timing, state_dir: Option<PathBuf>, sink: Arc<dyn RunSink>, cancelled: Arc<AtomicBool>, mut agent: ends::Agent, kept: Arc<Kept>) {
    if let Some(dir) = &state_dir {
        let _ = std::fs::create_dir_all(dir);
        crate::host::owner_only::dir(dir);
        #[cfg(unix)]
        crate::host::command_run::write_run_note(&note_path(dir, &execution), agent.number(), &execution);
    }
    let prompt = spec.stdin;
    if let Some(mut stdin) = agent.child().stdin.take() {
        // On its own thread: a prompt larger than the pipe waits for the process to read it.
        std::thread::spawn(move || {
            let _ = stdin.write_all(prompt.as_bytes());
        });
    }
    let (tx, rx) = mpsc::channel::<Msg>();
    if let Some(out) = agent.child().stdout.take() {
        let tx = tx.clone();
        std::thread::spawn(move || {
            // Bytes, not `lines()`: one line that is not UTF-8 must not end the reading (the pipe would fill and Claude block).
            // A line is read up to `LINE_MAX` bytes: what is longer is dropped to its end, so one without a newline cannot fill the memory.
            let mut reader = BufReader::new(out);
            let mut buf = Vec::new();
            let mut skipping = false;
            loop {
                buf.clear();
                match (&mut reader).take(LINE_MAX as u64).read_until(b'\n', &mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {
                        let whole = buf.last() == Some(&b'\n');
                        if !skipping && whole {
                            let line = String::from_utf8_lossy(&buf).trim_end_matches(['\n', '\r']).to_string();
                            if tx.send(Msg::Line(line)).is_err() {
                                return;
                            }
                        }
                        // told once; a last line with no newline under the limit is a cut-off output, not a long line
                        if !skipping && !whole && buf.len() >= LINE_MAX && tx.send(Msg::Long).is_err() {
                            return;
                        }
                        // not whole: the line goes on past the limit, and what is left of it is dropped (`skipping` until its newline)
                        skipping = !whole;
                    }
                }
            }
            let _ = tx.send(Msg::Eof);
        });
    }
    // What it wrote on stderr is read so that it never fills the pipe, and the end of it kept to tell an exit apart; it is not shown.
    let stderr_tail = Arc::new(Mutex::new(String::new()));
    let stderr_reader = agent.child().stderr.take().map(|mut err| {
        let tail = stderr_tail.clone();
        std::thread::spawn(move || {
            let mut buf = [0u8; 2048];
            while let Ok(n) = err.read(&mut buf) {
                if n == 0 {
                    break;
                }
                let mut t = tail.lock().unwrap();
                t.push_str(&String::from_utf8_lossy(&buf[..n]));
                let len = t.len();
                if len > 4096 {
                    let mut cut = len - 4096;
                    while !t.is_char_boundary(cut) {
                        cut += 1;
                    }
                    t.drain(..cut);
                }
            }
        })
    });
    drop(tx);

    let begun = Instant::now();
    let mut parser = Parser::default();
    let mut ended: Option<(Outcome, Option<String>)> = None;
    let mut ended_at: Option<Instant> = None;
    let mut stopping = Stopping::No;
    let mut stop_started = Instant::now();
    let mut step: u8 = 0;
    let mut exited_at: Option<Instant> = None;
    let mut exit: Option<Option<i32>> = None;
    let mut eof = false;
    loop {
        match rx.recv_timeout(Duration::from_millis(50)) {
            Ok(Msg::Line(l)) => {
                let p = parser.line(&l);
                // Written after the run was told to stop, that error is the stop's own doing: why it was stopped is how it ended.
                let last = p.ended.is_some() && ended.is_none() && !(p.error_during_execution && stopping != Stopping::No);
                if last {
                    // its last line: what it has started is still below it, and it is looked at before anyone hears the line
                    agent.look(true);
                }
                for e in p.events {
                    sink.event(e);
                }
                if last {
                    ended = p.ended;
                    ended_at = Some(Instant::now());
                }
            }
            Ok(Msg::Long) => sink.event(RunEvent::Said(Said::new(SaidKind::LongLine))),
            Ok(Msg::Eof) | Err(mpsc::RecvTimeoutError::Disconnected) => eof = true,
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }
        if exit.is_none() {
            exit = agent.ended();
            if exit.is_some() {
                exited_at = Some(Instant::now());
                // What the process started and left (a child that ignores an interrupt, a server a tool began) goes with it: the group is ended.
                // At once, while its number cannot be anyone else's yet. Windows has `taskkill /T` for a stop, and the job object for a dead host.
                #[cfg(unix)]
                agent.stop(2);
            }
        }
        if exit.is_some() && eof {
            break;
        }
        // an exited process whose output does not end (a child of it holds the pipe) is not waited for for ever
        if exited_at.is_some_and(|t| t.elapsed() > Duration::from_secs(3)) {
            break;
        }
        if exit.is_none() {
            agent.look(false);
            // why the process has to be stopped, if it does
            if stopping == Stopping::No {
                if cancelled.load(Ordering::Relaxed) {
                    stopping = Stopping::Cancel;
                } else if begun.elapsed() > max {
                    stopping = Stopping::Timeout;
                } else if ended_at.is_some_and(|t| t.elapsed() > timing.exit_grace) {
                    // it answered and did not go: it is ended, and the answer stands
                    stopping = Stopping::Cancel;
                }
                if stopping != Stopping::No {
                    stop_started = Instant::now();
                    agent.stop(0);
                }
            } else if stop_started.elapsed() > timing.step * (step as u32 + 1) && step < 2 {
                step += 1;
                agent.stop(step);
            }
        }
    }
    if exit.is_none() {
        agent.stop(2);
        exit = agent.wait();
    }
    if let Some(dir) = &state_dir {
        let _ = std::fs::remove_file(note_path(dir, &execution));
        let _ = std::fs::remove_file(settings_path(dir, &execution));
    }
    let code = exit.flatten();
    // The end is what Claude said when it said it of the run; otherwise why the process ended.
    let (outcome, result) = match (ended, stopping) {
        (Some(done), _) => done,
        (None, Stopping::Cancel) => (Outcome::Cancelled, None),
        (None, Stopping::Timeout) => (Outcome::Failed(format!("{TOO_LONG} ({} seconds)", max.as_secs())), None),
        (None, Stopping::No) => {
            // the exit and the end of stdout do not say that stderr is read, and it is what tells why. A child may hold that pipe: not for ever
            let until = Instant::now() + STDERR_WAIT;
            while stderr_reader.as_ref().is_some_and(|r| !r.is_finished()) && Instant::now() < until && !cancelled.load(Ordering::Relaxed) {
                std::thread::sleep(Duration::from_millis(10));
            }
            let said = stderr_tail.lock().unwrap().to_ascii_lowercase();
            let why = match code {
                Some(c) if said.contains("not logged in") || said.contains("please run /login") || said.contains("invalid api key") => format!("{NOT_SIGNED_IN} (exit code {c})"),
                Some(c) => format!("claude exited with code {c} before it answered"),
                None => "claude was stopped before it answered".to_string(),
            };
            (Outcome::Failed(why), None)
        }
    };
    // before the end is said, so that `gone` can be asked as soon as it is
    if agent.over(matches!(outcome, Outcome::Failed(_)), &|| cancelled.load(Ordering::Relaxed)) {
        keep(&kept, execution, agent);
    }
    sink.event(RunEvent::Finished { outcome, result, exit_code: code });
}

impl RuntimeAdapter for ClaudeAdapter {
    fn kind(&self) -> &'static str {
        "claude"
    }

    fn caps(&self) -> AdapterCaps {
        AdapterCaps { modes: vec![RunMode::Headless, RunMode::Interactive], resume: true, structured_usage: true, permission_rules: true, transcript: true }
    }

    fn hook(&self, execution: &str, event: &HookEvent) -> bool {
        self.runs.hook(execution, event)
    }

    fn hook_owner(&self, credential: &str) -> Option<String> {
        self.runs.hook_owner(credential)
    }

    fn secrets(&self) -> Vec<String> {
        self.runs.secrets()
    }

    fn confirms_ends(&self) -> bool {
        self.checked()
    }

    fn gone(&self, execution: &str) -> Gone {
        if !self.checked() {
            return Gone::NotSure;
        }
        let agent = {
            let mut all = self.kept.lock().unwrap_or_else(|e| e.into_inner());
            all.retain(|_, (asked, _)| asked.elapsed() < KEPT);
            let Some((asked, agent)) = all.get_mut(execution) else { return Gone::NotSure };
            *asked = Instant::now();
            agent.clone()
        };
        let said = agent.lock().unwrap_or_else(|e| e.into_inner()).gone();
        if said == Gone::Yes {
            self.kept.lock().unwrap_or_else(|e| e.into_inner()).remove(execution);
        }
        said
    }

    fn left_behind(&self) -> bool {
        let mut left = self.left.lock().unwrap_or_else(|e| e.into_inner());
        if left.as_mut().is_some_and(|l| l.look(Instant::now())) {
            *left = None;
        }
        left.is_some()
    }

    fn start(&self, req: RunRequest, sink: Arc<dyn RunSink>) -> Result<Arc<dyn RunHandle>, RuntimeError> {
        // the user's choice (IKE-227): no run, headless or interactive, that would not be fenced
        // read once for this start (IKE-274): the refusal, the git variables and the fence come from the same reading
        let fence = self.data_dir.as_deref().map(sandbox::run_state);
        if let Some(why) = fence.as_ref().and_then(sandbox::refusal) {
            return Err(RuntimeError::Unavailable(why));
        }
        // V3-4, D7: a stored start that was asked behind a fence does not run without one
        if req.must_fence && !fence.as_ref().is_some_and(sandbox::fences) {
            return Err(RuntimeError::Unavailable(crate::lang::tr("lần chạy này cần hàng rào mà máy này chưa dựng được", "this run needs a fence, and this machine has none now")));
        }
        let held = fence.as_ref().is_some_and(sandbox::fences);
        if req.mode == RunMode::Interactive {
            return interactive::start(self, req, sink, fence.as_ref());
        }
        let launcher = match &self.launcher {
            Some(l) => l.clone(),
            None => Launcher {
                program: find_claude(Path::new(&req.cwd)).ok_or_else(|| RuntimeError::Unavailable("claude is not installed, or not on the PATH of the user's login shell".into()))?,
                lead: vec![],
            },
        };
        let mut spec = build(&launcher, &req)?;
        // a headless run has no hook: neither variable of an interactive run comes from a request (IKE-277)
        interactive::strip_own_env(&mut spec.env);
        spec.env_extra = self.data_dir.as_deref().map(|d| sandbox::load(d).env_extra.unwrap_or_default()).unwrap_or_default();
        // fenced from the host's files (IKE-202) and from the home folder (IKE-274): the last --settings, after anything of the request's
        let mut go: Option<PathBuf> = None;
        if let (Some(dir), Some(st)) = (&self.data_dir, &fence) {
            sandbox::pin_home(&mut spec.env);
            // git reads no global config inside the fence and takes the host's identity; the request's own values win
            for (k, v) in sandbox::git_env(sandbox::fences(st), Path::new(&spec.cwd), req.git_common.as_deref().map(Path::new)) {
                spec.env.entry(k).or_insert(v);
            }
            go = sandbox::go_cache(sandbox::fences(st), &req.execution);
            if let Some(g) = &go {
                spec.env.entry("GOCACHE".into()).or_insert_with(|| g.to_string_lossy().into_owned());
            }
            let mut run = sandbox::RunFolders::of(&spec.cwd, req.git_common.as_deref(), &spec.env);
            run.go_cache = go.clone();
            let mut guard = sandbox::headless(dir, &run, st).map_err(|e| {
                drop_go(&go);
                RuntimeError::Unavailable(e)
            })?;
            sandbox::log_skipped(&req.execution, &run, &guard);
            // asked, not measured with a real `claude` (AC135); the user's "fenced runs only" is not touched, so no account is refused for it
            if req.must_fence {
                guard["sandbox"]["failIfUnavailable"] = true.into();
            }
            spec.args.extend(["--settings".into(), guard.to_string()]);
            if sandbox::needs_file(&spec.args)
                && let Some(runs) = &self.state_dir
            {
                sandbox::spill(&mut spec.args, &settings_path(runs, &req.execution)).map_err(|e| {
                    drop_start(Some(runs), &req.execution, &go);
                    RuntimeError::Spawn(e)
                })?;
            }
        }
        let max = Duration::from_secs(req.limits.max_seconds.filter(|s| *s > 0).unwrap_or(DEFAULT_MAX_SECONDS));
        let cancelled = Arc::new(AtomicBool::new(false));
        let (flag, dir, execution, timing, go_left) = (cancelled.clone(), self.state_dir.clone(), req.execution.clone(), self.timing, go.clone());
        let (track, kept) = (req.track, self.kept.clone());
        // The process is started on the thread that supervises it, not on the caller's: on Linux `PDEATHSIG` fires when the thread that started
        // the process ends, and the caller is a connection of a Desktop that may close while the run goes on.
        let (ready, started) = mpsc::channel::<Result<(), String>>();
        std::thread::Builder::new()
            .name(format!("claude-run-{execution}"))
            .spawn(move || {
                // `vars_os`, not `vars`: a name or a value that is not UTF-8 must not panic the host
                let built = envallow::clean_env(std::env::vars_os(), &spec.env_extra, cfg!(windows));
                match start_process(&spec, built.env, track) {
                Ok(agent) => {
                    let _ = ready.send(Ok(()));
                    sink.event(RunEvent::Fence { held });
                    sink.event(RunEvent::EnvDropped { names: built.dropped });
                    run_process(spec, execution, max, timing, dir, sink, flag, agent, kept);
                    drop_go(&go_left);
                }
                Err(e) => {
                    drop_go(&go_left);
                    let _ = ready.send(Err(e.to_string()));
                }
                }
            })
            .map_err(|e| {
                drop_start(self.state_dir.as_deref(), &req.execution, &go);
                RuntimeError::Spawn(e.to_string())
            })?;
        match started.recv() {
            Ok(Ok(())) => Ok(Arc::new(Handle { cancelled })),
            Ok(Err(e)) => {
                drop_start(self.state_dir.as_deref(), &req.execution, &go);
                Err(RuntimeError::Spawn(format!("claude could not be started: {e}")))
            }
            Err(_) => {
                drop_start(self.state_dir.as_deref(), &req.execution, &go);
                Err(RuntimeError::Spawn("claude could not be started".into()))
            }
        }
    }
}

/// A start that failed after the run's files were made: its `--settings` file and its Go cache are removed.
fn drop_start(state_dir: Option<&Path>, execution: &str, go: &Option<PathBuf>) {
    if let Some(dir) = state_dir {
        let _ = std::fs::remove_file(settings_path(dir, execution));
    }
    drop_go(go);
}

/// The run's own Go build cache, gone with the run.
fn drop_go(go: &Option<PathBuf>) {
    if let Some(g) = go {
        let _ = std::fs::remove_dir_all(g);
    }
}

mod ends;
pub(crate) use ends::reap_run;
/// The word of a command line that runs the process a followed run is held by (Linux).
pub(crate) const REAP_RUN: &str = "--reap-run";
pub mod interactive;
pub mod agentfile;
pub mod envallow;
pub mod sandbox;
#[cfg(test)]
mod tests;

/// A `claude` installed as npm installs it: on Windows a `claude.cmd` that hands `%*` to node, elsewhere a script that hands `"$@"`. Node
/// writes the arguments it got, as a JSON list, to the second path. A Windows batch file takes its arguments through cmd's own parsing, so
/// this is where a JSON schema or an empty argument could be changed on the way (IKE-196).
#[cfg(test)]
pub(crate) fn npm_style_claude(dir: &Path) -> (PathBuf, PathBuf) {
    let (js, out) = (dir.join("argv.js"), dir.join("argv.json"));
    // the arguments, and beside them a copy of the settings: where they go by a file it is gone when the run ends
    std::fs::write(&js, "const fs=require('fs'),a=process.argv.slice(3);fs.writeFileSync(process.argv[2],JSON.stringify(a));const i=a.lastIndexOf('--settings');if(i>=0){const v=a[i+1];fs.writeFileSync(process.argv[2]+'.settings',v.startsWith('{')?v:fs.readFileSync(v))}").unwrap();
    #[cfg(windows)]
    let program = {
        let p = dir.join("claude.cmd");
        std::fs::write(&p, format!("@node \"{}\" \"{}\" %*\r\n", js.display(), out.display())).unwrap();
        p
    };
    #[cfg(not(windows))]
    let program = {
        use std::os::unix::fs::PermissionsExt;
        let p = dir.join("claude");
        std::fs::write(&p, format!("#!/bin/sh\nexec node '{}' '{}' \"$@\"\n", js.display(), out.display())).unwrap();
        std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
        p
    };
    (program, out)
}

/// The tests of `check_request`, beside it (the file of the adapter's other tests belongs to the step that captured them).
#[cfg(test)]
mod check_tests {
    use super::*;

    fn words(w: &[&str]) -> Vec<String> {
        w.iter().map(|x| x.to_string()).collect()
    }

    fn request(prompt: &str) -> RunRequest {
        RunRequest::new("ex-1", &std::env::temp_dir().to_string_lossy(), prompt, RunMode::Headless)
    }

    fn launcher() -> Launcher {
        Launcher { program: "claude".into(), lead: vec![] }
    }

    #[cfg(unix)]
    #[test]
    fn claude_is_not_looked_for_in_the_folder_it_is_started_in() {
        let root = std::env::temp_dir().join(format!("iketerm-findpath-{}", std::process::id()));
        let (repo, bin) = (root.join("repo"), root.join("bin"));
        // one that cannot be started comes first of those outside
        let plain = root.join("plain");
        for (dir, mode) in [(repo.join("tools"), 0o755), (plain.clone(), 0o644), (bin.clone(), 0o755)] {
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(dir.join("claude"), "").unwrap();
            std::fs::set_permissions(dir.join("claude"), std::os::unix::fs::PermissionsExt::from_mode(mode)).unwrap();
        }
        let login = format!("{}:{}:{}", repo.join("tools").display(), plain.display(), bin.display());
        assert_eq!(crate::pty::test_login::with(login, || find_claude(&repo)), Some(bin.join("claude")));
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_run_gets_no_path_entry_that_leads_into_its_folder() {
        let repo = std::env::temp_dir().join(format!("iketerm-runpath-{}", std::process::id()));
        std::fs::create_dir_all(repo.join("tools")).unwrap();
        let mut req = request("x");
        req.cwd = repo.to_string_lossy().into_owned();
        let raw = format!(".:tools:{}:/usr/bin", repo.join("tools").display());
        let got = |req: &RunRequest| build(&launcher(), req).unwrap().env.remove("PATH").unwrap();
        // the login PATH, and one the request brings
        assert_eq!(crate::pty::test_login::with(raw.clone(), || got(&req)), "/usr/bin");
        req.env.insert("PATH".into(), raw);
        assert_eq!(got(&req), "/usr/bin");
        // nothing of it left: the system's folders, never an empty `PATH`
        req.env.insert("PATH".into(), ".:tools".into());
        assert_eq!(got(&req), "/usr/bin:/bin");
        std::fs::remove_dir_all(&repo).unwrap();
    }

    /// IKE-338 A1: `check_request` is the one check `build`, the save of an agent's ceiling and the start of a run share: a typed error with the path,
    /// the word and its place, a word that cannot be printed, the `Edit` rule judged only with a folder, and nothing for what is fine.
    #[test]
    fn check_request_returns_a_typed_error_with_the_path_the_word_and_its_place_and_never_prints_the_word() {
        let cwd = std::env::temp_dir();
        let inside = Some((cwd.as_path(), cwd.as_path()));
        assert!(check_request(Some("claude-haiku-5-5"), Some("acceptEdits"), &words(&["Edit", "Bash(ls:*)"]), &words(&["WebFetch"]), inside).is_ok());
        assert!(check_request(None, None, &[], &[], None).is_ok(), "nothing asked is nothing to refuse");
        let of = |e: CheckError| (e.fault, e.path, e.word.map(|w| w.as_str().to_string()), e.pos);
        assert_eq!(of(check_request(Some("bad model"), None, &[], &[], None).unwrap_err()), (Fault::Model, "ceiling.model", Some("bad model".into()), None));
        assert_eq!(of(check_request(None, Some("auto"), &[], &[], None).unwrap_err()).0, Fault::Auto);
        assert_eq!(of(check_request(None, Some("bypassPermissions"), &[], &[], None).unwrap_err()).0, Fault::Bypass);
        assert_eq!(of(check_request(None, Some("nothing"), &[], &[], None).unwrap_err()), (Fault::UnknownMode, "ceiling.permissionModes", Some("nothing".into()), None));
        assert_eq!(of(check_request(None, None, &words(&["Edit", "Bash(a),x"]), &[], None).unwrap_err()), (Fault::NotOneRule, "ceiling.allow", Some("Bash(a),x".into()), Some(2)));
        assert_eq!(of(check_request(None, None, &words(&["Edit", "Read(\u{7})"]), &[], None).unwrap_err()), (Fault::ToolName, "ceiling.allow", Some("Read(\u{7})".into()), Some(2)));
        assert_eq!(of(check_request(None, None, &[], &words(&["WebFetch", "-x"]), None).unwrap_err()), (Fault::ToolName, "ceiling.deny", Some("-x".into()), Some(2)));
        // the `Edit` rule with a path is judged only when a folder is given
        let rule = words(&["Bash(ls:*)", "Edit(//other-secret/**)"]);
        assert!(check_request(None, None, &rule, &[], None).is_ok(), "a save has no folder");
        assert_eq!(of(check_request(None, None, &rule, &[], inside).unwrap_err()), (Fault::EditOutside("Edit"), "ceiling.allow", Some("Edit(//other-secret/**)".into()), Some(2)));
        // nothing prints the word: not the error, not its text of the kinds that name no word
        let e = check_request(None, None, &words(&["Bash(CANARY-WORD),x"]), &[], None).unwrap_err();
        assert!(!format!("{e:?}").contains("CANARY"), "{e:?}");
        assert!(!e.text().contains("CANARY") && e.text().contains("Bash"));
        // the text `build` gives is the text of the error
        let mut req = request("p");
        req.permissions.allow = words(&["Bash(CANARY-WORD),x"]);
        assert_eq!(build(&launcher(), &req).unwrap_err(), RuntimeError::Invalid(e.text()));
    }
}
