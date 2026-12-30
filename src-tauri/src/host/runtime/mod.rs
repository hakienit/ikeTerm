//! The contract between the host and the agents it runs (Phase 2, docs/p2-runtime-adapter-spec.md section 4; Linear IKE-127).
//!
//! An adapter starts a run from a `RunRequest` and tells what happens through a `RunSink`, as `RunEvent`s. It knows nothing of Tasks, the
//! database or the protocol: `host/tasks.rs` joins what it says to an Execution. The contract is not shaped by Claude: the adapter for
//! Claude Code (W3, W4) and the fake one (`fake`, for tests) both fit it.
//!
//! The rule every adapter gets for free: **exactly one `Finished`, and it is the last event.** `Registry::start` hands the adapter a sink
//! that drops what comes after the first `Finished`, and that says `Failed` for it when the adapter lets go of the sink without having said
//! how the run ended (a thread that died, a process that vanished).
use crate::host_proto::{Observed, RunMode, Spawn};
use std::collections::BTreeMap;
use std::fmt;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

pub mod claude;
#[cfg(any(test, debug_assertions))]
pub mod fake;
#[cfg(test)]
mod tests;

/// The final text of a run is kept to this much (cut with a mark).
pub const RESULT_MAX: usize = 16 * 1024;

/// `text` cut to at most `max` bytes at a character, with a mark when something was cut.
pub fn cut_text(text: &str, max: usize) -> String {
    if text.len() <= max {
        return text.to_string();
    }
    let mut end = max.saturating_sub(CUT_MARK.len());
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}{CUT_MARK}", &text[..end])
}

/// The mark `cut_text` ends a text with.
pub const CUT_MARK: &str = "… [cut]";
/// The mark of a skill that was too long (`cut_more`), around the number of characters left out.
const MORE_OPEN: &str = "\n[cut: ";
const MORE_CLOSE: &str = " more characters not shown]";

/// `shown` with the mark that says `left` more characters were left out.
pub fn cut_more(shown: &str, left: usize) -> String {
    format!("{shown}{MORE_OPEN}{left}{MORE_CLOSE}")
}

/// `text` without the word before each mark of a cut: a cut can leave the first half of a saved value there, which no filter knows. A
/// mark that was itself cut leaves its `…` behind, so what stands before such a one goes too.
pub fn drop_cut_words(text: &str) -> String {
    let mut marks: Vec<(usize, usize)> = text.match_indices(CUT_MARK).map(|(at, mark)| (at, at + mark.len())).collect();
    marks.extend(text.match_indices(MORE_OPEN).filter_map(|(at, open)| {
        let rest = &text[at + open.len()..];
        let digits = rest.len() - rest.trim_start_matches(|c: char| c.is_ascii_digit()).len();
        (digits > 0 && rest[digits..].starts_with(MORE_CLOSE)).then(|| (at, at + open.len() + digits + MORE_CLOSE.len()))
    }));
    marks.sort_unstable();
    let mut out = String::with_capacity(text.len());
    let mut from = 0;
    for (start, end) in marks {
        out.push_str(&text[from..start]);
        loop {
            let kept = out.trim_end_matches(|c: char| !c.is_whitespace()).len();
            out.truncate(kept);
            let back = out.trim_end();
            if !back.ends_with('…') {
                break;
            }
            out.truncate(back.len() - '…'.len_utf8());
        }
        out.push_str(&text[start..end]);
        from = end;
    }
    out.push_str(&text[from..]);
    out
}

/// Opens the block an agent ends its answer with to propose sub-tasks (`host/subtasks.rs`).
pub const SUBTASKS_FENCE: &str = "```iketerm-subtasks";
/// Opens the block of notes it proposes for the repo (IKE-242).
pub const NOTES_FENCE: &str = "```iketerm-notes";
/// A proposal block bigger than this is not kept when an answer is cut.
const SUBTASKS_BLOCK_MAX: usize = 8 * 1024;

/// A run's final text cut to `RESULT_MAX`. When it ends with proposal blocks (sub-tasks, notes), the head is cut and the blocks kept: they
/// are what the host reads from the end of the answer.
pub fn cut_result(text: &str) -> String {
    if text.len() > RESULT_MAX
        && let Some(at) = [SUBTASKS_FENCE, NOTES_FENCE].iter().filter_map(|f| text.rfind(f)).filter(|at| text.len() - at <= SUBTASKS_BLOCK_MAX).min()
    {
        let block = &text[at..];
        return format!("{}\n{block}", cut_text(&text[..at], RESULT_MAX - block.len() - 1));
    }
    cut_text(text, RESULT_MAX)
}

/// A session id as a runtime gives it (a UUID for Claude): letters, digits, `-` and `_`, not starting with `-`, up to 128. What a hook or
/// a run says about its session is checked with this, so a later `--resume <id>` cannot be given a flag.
pub fn plain_id(s: &str) -> bool {
    !s.is_empty() && s.len() <= 128 && !s.starts_with('-') && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// What the run may do with tools, as the Task set it before the run.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Permissions {
    /// The runtime's own permission mode (Claude: `default`, `acceptEdits`, `plan`...).
    pub mode: Option<String>,
    pub allow: Vec<String>,
    pub deny: Vec<String>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Limits {
    pub max_turns: Option<u32>,
    pub max_budget_usd: Option<f64>,
    /// The wall-clock time a run may take; none given, the adapter holds it to its own default (Claude: two hours).
    pub max_seconds: Option<u64>,
}

#[derive(Debug, Clone)]
pub struct RunRequest {
    /// The Execution this run is for: the adapter uses it to name things, never to look anything up.
    pub execution: String,
    pub cwd: String,
    pub prompt: String,
    pub mode: RunMode,
    pub model: Option<String>,
    /// How hard the runtime thinks (Claude: `--effort`).
    pub effort: Option<String>,
    pub permissions: Permissions,
    /// The runtime's session id of an earlier run to go on from.
    pub resume: Option<String>,
    /// The folder of the runtime's own configuration for the account to use (Claude: `CLAUDE_CONFIG_DIR`).
    pub account: Option<String>,
    pub limits: Limits,
    /// The environment the Desktop built (the same changes `spawn` takes), for what the adapter starts.
    pub env: BTreeMap<String, String>,
    pub env_remove: Vec<String>,
    /// For `interactive`: the terminal to start, as `spawn` takes it.
    pub interactive: Option<Spawn>,
    /// A JSON Schema the final answer must fit (Claude: `--json-schema`). The answer still comes as text; whoever asked checks it.
    pub json_schema: Option<String>,
    /// The run may use exactly the tools of its allow list and no MCP server (Claude: `--tools`, `--strict-mcp-config`). A proposal runs so:
    /// `--allowedTools` only pre-approves, so without this the tools the user's settings or hooks approve would be there too.
    pub tools_only: bool,
    /// A repo agent to work as (Claude: `--agent <name>`).
    pub agent: Option<String>,
    /// MCP servers the run has, and none else (Claude: `--mcp-config <json>` and `--strict-mcp-config`).
    pub mcp_config: Option<String>,
    /// Words the host adds to the runtime's own instructions (Claude: `--append-system-prompt`): how to propose sub-tasks.
    pub append_system_prompt: Option<String>,
    /// The notes the user keeps for the run's repo (IKE-242). Private like the prompt: Claude gets them after the prompt, on stdin.
    pub notes: Option<String>,
    /// The common git folder of a linked worktree, from the host's own record of the Task's repo (IKE-274): read by a fenced run. Set only by
    /// the host, never from a field of the Desktop or a grant.
    pub git_common: Option<String>,
    /// The run is a step of a Role that has a definition (V2-2, 14.1 decision 11): a repo agent that the host cannot read is refused, not left to
    /// the command line tool to find by name. Set only by the host's own start path.
    pub pinned: bool,
    /// The run must be fenced (V3-4, D7: a stored start that was asked behind a fence). The adapter refuses it when it reads no fence, and asks
    /// the runtime to refuse shell commands where the sandbox does not start. Set only by the host's own start path.
    pub must_fence: bool,
    /// The processes of this run are followed, so that `gone` can answer for it. Set only by the host's own start path.
    #[allow(dead_code)] // nothing sets it until a step can be tried again
    pub track: bool,
}

impl RunRequest {
    /// A request with nothing but what every run needs.
    pub fn new(execution: &str, cwd: &str, prompt: &str, mode: RunMode) -> RunRequest {
        RunRequest {
            execution: execution.into(),
            cwd: cwd.into(),
            prompt: prompt.into(),
            mode,
            model: None,
            effort: None,
            permissions: Permissions::default(),
            resume: None,
            account: None,
            limits: Limits::default(),
            must_fence: false,
            track: false,
            env: BTreeMap::new(),
            env_remove: vec![],
            interactive: None,
            json_schema: None,
            tools_only: false,
            agent: None,
            mcp_config: None,
            append_system_prompt: None,
            notes: None,
            git_common: None,
            pinned: false,
        }
    }
}

/// What the runtime is doing, as far as it can tell.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RunState {
    Running,
    /// Waiting for the user: a permission to give, a question to answer.
    Waiting,
    Idle,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Outcome {
    Succeeded,
    /// The reason is a short sentence for people; it holds nothing private.
    Failed(String),
    Cancelled,
    /// The runtime said the usage limit is reached.
    LimitReached,
}

#[derive(Debug, Clone, PartialEq)]
pub enum RunEvent {
    /// The run is going. The runtime's session id (to resume from) and its version, when it says them.
    Started { runtime_session: Option<String>, version: Option<String> },
    /// The names (never the values) of the host's environment variables the run was not given (IKE-272). Said once, after the process has started.
    EnvDropped { names: Vec<String> },
    /// Whether a fence holds this run, from the one reading its fence was built from. Said once by each start.
    Fence { held: bool },
    State(RunState),
    /// A tool call was refused because it was not allowed. The name only: the arguments may hold secrets.
    ToolDenied { tool: String },
    /// What the run cost so far, as the runtime estimates it (not a bill), and its turns.
    Usage { cost_usd: f64, turns: u32 },
    /// The runtime reports a usage limit (`session`, `weekly`, `credits`...), and when it resets, if it says.
    Limit { kind: String, resets_at: Option<String> },
    /// A block of the conversation of a headless run (V3-6, IKE-386), in the order said.
    Said(Said),
    /// The last event, once. `result` is the final text (cut to `RESULT_MAX`, see `cut_result`).
    Finished { outcome: Outcome, result: Option<String>, exit_code: Option<i32> },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SaidKind {
    /// Words of the agent.
    Text,
    /// A tool call: `tool`, `call` and `input`.
    Call,
    /// What a call answered: `call`, `text` and `error`.
    Result,
    /// Pictures, which are not carried: `count` of them.
    Picture,
    /// A line of the runtime's output too long to be read: what it said is lost.
    LongLine,
}

/// One block of the conversation, as the runtime said it: nothing of it is filtered yet. It holds the agent's words and what its tools
/// read, so `Debug` prints the kind and the size only.
#[derive(Clone, PartialEq)]
pub struct Said {
    pub kind: SaidKind,
    pub text: String,
    /// The arguments of a call, as the value the runtime wrote.
    pub input: Option<serde_json::Value>,
    pub tool: Option<String>,
    /// Joins a result to its call.
    pub call: Option<String>,
    /// The call that started the sub-agent that said it.
    pub sub: Option<String>,
    pub error: bool,
    /// The pictures a `Picture` stands for.
    pub count: usize,
}

impl Said {
    pub fn new(kind: SaidKind) -> Said {
        Said { kind, text: String::new(), input: None, tool: None, call: None, sub: None, error: false, count: 0 }
    }

    /// The bytes of decoded text it holds.
    pub fn size(&self) -> usize {
        // a value of the input is at least one byte, so a long list of empty ones counts too; the parser bounds the depth
        fn of(v: &serde_json::Value) -> usize {
            use serde_json::Value;
            1 + match v {
                Value::String(s) => s.len(),
                Value::Array(list) => list.iter().map(of).sum(),
                Value::Object(map) => map.iter().map(|(k, v)| k.len() + of(v)).sum(),
                Value::Null | Value::Bool(_) | Value::Number(_) => 8,
            }
        }
        let words = [&self.tool, &self.call, &self.sub].into_iter().flatten().map(String::len).sum::<usize>();
        self.text.len() + self.input.as_ref().map_or(0, of) + words
    }
}

impl fmt::Debug for Said {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Said({:?}, {} bytes)", self.kind, self.size())
    }
}

/// Where an adapter says what happens. Called from the adapter's own threads, in order; it must not call back into the `Registry`.
pub trait RunSink: Send + Sync {
    fn event(&self, e: RunEvent);
}

/// A run that is going. `cancel` is a request: the end comes as `Finished`.
pub trait RunHandle: Send + Sync {
    fn cancel(&self);
}

#[derive(Debug, Clone, PartialEq)]
pub enum RuntimeError {
    /// The request cannot be served as it is (a mode the runtime does not have, a script that is not one).
    Invalid(String),
    /// The runtime is not there (not installed, not signed in).
    Unavailable(String),
    /// The runtime could not be started.
    Spawn(String),
}

impl fmt::Display for RuntimeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            RuntimeError::Invalid(m) | RuntimeError::Unavailable(m) | RuntimeError::Spawn(m) => f.write_str(m),
        }
    }
}

/// What an adapter can do, so the host can refuse a request it cannot serve before it starts anything.
#[derive(Debug, Clone, PartialEq)]
pub struct AdapterCaps {
    pub modes: Vec<RunMode>,
    /// Can go on from `resume`.
    pub resume: bool,
    /// Says `Usage` (cost and turns).
    pub structured_usage: bool,
    /// Takes allow and deny lists for tools.
    pub permission_rules: bool,
    /// Says the conversation of a headless run (`Said`).
    pub transcript: bool,
}

/// What a hook of a runtime tells (see `RuntimeEventArgs`).
#[derive(Debug, Clone, PartialEq)]
pub struct HookEvent {
    pub event: String,
    pub session_id: Option<String>,
    pub notification_type: Option<String>,
}

/// The host's terminals, as an adapter that runs a runtime in one needs them. `Host` is the one that matters; tests have another.
pub trait SessionHost: Send + Sync {
    fn spawn(&self, spawn: &Spawn) -> Result<(), String>;
    /// Asks the session to stop (as `kill` does).
    fn kill(&self, session: &str);
    /// The session's state and exit code; `None` when the host has no such session.
    fn state(&self, session: &str) -> Option<(Observed, Option<i32>)>;
}

impl SessionHost for super::Host {
    fn spawn(&self, spawn: &Spawn) -> Result<(), String> {
        super::Host::spawn(self, spawn).map(|_| ()).map_err(|e| e.message)
    }
    fn kill(&self, session: &str) {
        let _ = super::Host::kill(self, session);
    }
    fn state(&self, session: &str) -> Option<(Observed, Option<i32>)> {
        self.list().into_iter().find(|s| s.session == session).map(|s| (s.observed, s.exit_code))
    }
}

/// What a host gives the adapters it builds.
#[derive(Default)]
pub struct RegistryOptions {
    /// Where the Claude adapter keeps a note of each process it starts (see `claude`).
    pub state_dir: Option<std::path::PathBuf>,
    /// The terminals of the host, for runs in `interactive` mode.
    pub sessions: Option<Arc<dyn SessionHost>>,
    /// The data folder of the host: a hook in a terminal finds the host there.
    pub data_dir: Option<std::path::PathBuf>,
}

/// What an adapter knows of the processes of a run that has ended. `Yes` says that everything that descends from it has ended, and no
/// more: work it handed to a program that ran before is outside.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Gone {
    Yes,
    /// `other`: the number of one process that blocks the answer and is not known to be the run's, when there is one.
    NotYet { other: Option<u32> },
    NotSure,
}

pub trait RuntimeAdapter: Send + Sync {
    /// `claude`, `fake`: the word `execution.start` names it by.
    fn kind(&self) -> &'static str;
    fn caps(&self) -> AdapterCaps;
    /// Starts the run and returns at once; what happens is told to `sink`. An `Err` means nothing started and nothing will be said.
    fn start(&self, req: RunRequest, sink: Arc<dyn RunSink>) -> Result<Arc<dyn RunHandle>, RuntimeError>;
    /// A hook of the runtime says something about a run of this adapter (`runtime.event`). False when this adapter has no such run.
    fn hook(&self, _execution: &str, _event: &HookEvent) -> bool {
        false
    }
    /// The execution whose hook credential this is (IKE-277); `None` when no run of this adapter holds it, or it holds none.
    fn hook_owner(&self, _credential: &str) -> Option<String> {
        None
    }
    /// The secrets this adapter holds in memory now (hook credentials), for the filter of a run's record.
    fn secrets(&self) -> Vec<String> {
        Vec::new()
    }
    /// Whether anything that a host before this one started is still there (12.4). Looking may end what is known to be its. Asked
    /// again every 10 s while it answers `true`.
    fn left_behind(&self) -> bool {
        false
    }
    /// Whether all that descends from a run started with `track`, which has ended, has ended too. Asking looks again and ends what is
    /// known to be the run's.
    #[allow(dead_code)] // the engine asks once a step can be tried again
    fn gone(&self, _execution: &str) -> Gone {
        Gone::NotSure
    }
    /// Whether this system can give a `Yes` at all. Settled once for the process, before the host listens.
    #[allow(dead_code)]
    fn confirms_ends(&self) -> bool {
        false
    }
}

/// The sink an adapter is given: it keeps the rule of one last `Finished` (see the module).
struct Guard {
    to: Arc<dyn RunSink>,
    /// Held while an event is passed on, so two threads cannot both be the one that finishes.
    finished: Mutex<bool>,
    /// Set when `start` failed: the adapter was refused, nothing is said for it.
    disarmed: AtomicBool,
}

impl RunSink for Guard {
    fn event(&self, e: RunEvent) {
        let mut done = self.finished.lock().unwrap();
        if *done {
            return;
        }
        let e = match e {
            RunEvent::Finished { outcome, result, exit_code } => {
                *done = true;
                RunEvent::Finished { outcome, result: result.map(|r| cut_result(&r)), exit_code }
            }
            other => other,
        };
        self.to.event(e);
    }
}

impl Drop for Guard {
    fn drop(&mut self) {
        if self.disarmed.load(Ordering::Relaxed) || *self.finished.lock().unwrap() {
            return;
        }
        self.to.event(RunEvent::Finished { outcome: Outcome::Failed("the runtime ended without saying how the run ended".into()), result: None, exit_code: None });
    }
}

/// The adapters the host has, by kind.
#[derive(Default)]
pub struct Registry {
    adapters: BTreeMap<&'static str, Arc<dyn RuntimeAdapter>>,
    /// What a test says `confirms_ends` answers, so that what depends on it is tested on every system.
    #[cfg(test)]
    confirms: Mutex<Option<bool>>,
}

impl Registry {
    pub fn new() -> Registry {
        Registry::default()
    }

    /// What a host has: Claude Code, and the fake runtime in a debug build (for tests). `state_dir` is where the Claude adapter keeps a note
    /// of each process it starts, so a host that starts again can end the ones a host that died left behind.
    pub fn standard(options: RegistryOptions) -> Registry {
        let mut r = Registry::new();
        r.register(Arc::new(claude::ClaudeAdapter::system(options)));
        #[cfg(any(test, debug_assertions))]
        r.register(Arc::new(fake::FakeAdapter));
        r
    }

    pub fn register(&mut self, a: Arc<dyn RuntimeAdapter>) {
        self.adapters.insert(a.kind(), a);
    }

    /// The kinds that can be asked for, in order.
    pub fn kinds(&self) -> Vec<&'static str> {
        self.adapters.keys().copied().collect()
    }

    /// Hands a hook's event to the adapter of `kind`.
    pub fn hook(&self, kind: &str, execution: &str, event: &HookEvent) -> bool {
        self.adapters.get(kind).is_some_and(|a| a.hook(execution, event))
    }

    /// The execution a hook credential belongs to, over every adapter (IKE-277).
    pub fn hook_owner(&self, credential: &str) -> Option<String> {
        self.adapters.values().find_map(|a| a.hook_owner(credential))
    }

    /// Whether an adapter still has something of an earlier host; each is asked, so that each looks after its own.
    pub fn left_behind(&self) -> bool {
        let mut left = false;
        for a in self.adapters.values() {
            left |= a.left_behind();
        }
        left
    }

    /// Every secret the adapters hold in memory now.
    pub fn secrets(&self) -> Vec<String> {
        self.adapters.values().flat_map(|a| a.secrets()).collect()
    }

    /// `RuntimeAdapter::gone` of `kind`; a kind the host does not have is not sure.
    #[allow(dead_code)]
    pub fn gone(&self, kind: &str, execution: &str) -> Gone {
        self.adapters.get(kind).map_or(Gone::NotSure, |a| a.gone(execution))
    }

    /// `RuntimeAdapter::confirms_ends` of `kind`.
    #[allow(dead_code)]
    pub fn confirms_ends(&self, kind: &str) -> bool {
        #[cfg(test)]
        if let Some(said) = *self.confirms.lock().unwrap_or_else(|e| e.into_inner()) {
            return said;
        }
        // the stand-in's switch (debug builds): a host that says it can confirm nothing, so it offers no retry and tries nothing again
        #[cfg(debug_assertions)]
        if std::env::var_os("IKETERM_TEST_NO_RETRIES").is_some() {
            return false;
        }
        self.adapters.get(kind).is_some_and(|a| a.confirms_ends())
    }

    #[cfg(test)]
    pub fn set_confirms_ends(&self, yes: bool) {
        *self.confirms.lock().unwrap_or_else(|e| e.into_inner()) = Some(yes);
    }

    pub fn caps(&self, kind: &str) -> Option<AdapterCaps> {
        self.adapters.get(kind).map(|a| a.caps())
    }

    /// Starts a run on the adapter of `kind`. The request is checked against what the adapter says it can do; `sink` hears the run through the
    /// guard of the module, so it gets exactly one `Finished`, last.
    pub fn start(&self, kind: &str, req: RunRequest, sink: Arc<dyn RunSink>) -> Result<Arc<dyn RunHandle>, RuntimeError> {
        let adapter = self.adapters.get(kind).ok_or_else(|| RuntimeError::Unavailable(format!("no runtime {kind}")))?;
        let caps = adapter.caps();
        if !caps.modes.contains(&req.mode) {
            return Err(RuntimeError::Invalid(format!("the {kind} runtime does not run in {} mode", req.mode.as_str())));
        }
        if req.resume.is_some() && !caps.resume {
            return Err(RuntimeError::Invalid(format!("the {kind} runtime cannot go on from an earlier session")));
        }
        let guard = Arc::new(Guard { to: sink, finished: Mutex::new(false), disarmed: AtomicBool::new(false) });
        match adapter.start(req, guard.clone()) {
            Ok(handle) => Ok(handle),
            Err(e) => {
                guard.disarmed.store(true, Ordering::Relaxed);
                Err(e)
            }
        }
    }
}
