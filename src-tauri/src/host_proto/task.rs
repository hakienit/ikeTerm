//! Task and Execution (Phase 1, docs/p1-agent-ops-spec.md section 4; Linear IKE-113).
//!
//! A Task is a piece of work; an Execution is one run of an agent for it, on one host session. Both are owned by the host
//! (`host/store.rs`). The commands that carry them come with W2.
use serde::{Deserialize, Serialize};

/// A closed set of words kept as text in the database and on the wire.
macro_rules! text_enum {
    ($(#[$m:meta])* $name:ident { $($v:ident = $s:literal),+ $(,)? }) => {
        $(#[$m])*
        #[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
        pub enum $name { $(#[serde(rename = $s)] $v),+ }
        impl $name {
            pub fn as_str(self) -> &'static str {
                match self { $(Self::$v => $s),+ }
            }
            pub fn parse(s: &str) -> Option<Self> {
                match s { $($s => Some(Self::$v),)+ _ => None }
            }
        }
    };
}

text_enum!(
    /// What the user wants of a Task.
    TaskDesired { Active = "active", Cancelled = "cancelled" }
);
text_enum!(
    /// Where a Task stands, derived from its Executions.
    TaskObserved { New = "new", Running = "running", Succeeded = "succeeded", Failed = "failed", Cancelled = "cancelled" }
);
text_enum!(
    /// What is wanted of an Execution.
    ExecutionDesired { Running = "running", Stopped = "stopped" }
);
text_enum!(
    /// Where an Execution stands. `lost`: the host restarted and its session was gone.
    ExecutionObserved { Starting = "starting", Running = "running", Exited = "exited", Lost = "lost" }
);

text_enum!(
    /// How an Execution runs (Phase 2): `terminal` is a host session with a PTY as in Phase 1; `headless` is a runtime's own structured
    /// process; `interactive` is a runtime's TUI in a PTY that reports its state through hooks.
    RunMode { Terminal = "terminal", Headless = "headless", Interactive = "interactive" }
);

text_enum!(
    /// How a run of a runtime ended (Phase 2). A terminal run has none: its exit code says.
    RunOutcome { Succeeded = "succeeded", Failed = "failed", Cancelled = "cancelled", LimitReached = "limit_reached" }
);
text_enum!(
    /// What a run of a runtime is doing, as the runtime says.
    RunPhase { Running = "running", Waiting = "waiting", Idle = "idle" }
);

// not derived: the `text_enum` macro does not mark a default variant
#[allow(clippy::derivable_impls)]
impl Default for RunMode {
    fn default() -> Self {
        RunMode::Terminal
    }
}

fn terminal_runtime() -> String {
    "terminal".into()
}

/// A link to what the Desktop keeps in its own files: an Agent Board card or a job. Nothing reads or changes that data.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct Legacy {
    /// `card` or `job`.
    pub kind: String,
    pub id: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: String,
    pub title: String,
    /// What the agent is asked to do. May hold private text: kept in the database only, never in the event log.
    pub prompt: String,
    pub cwd: String,
    pub repo: Option<String>,
    pub desired: TaskDesired,
    pub observed: TaskObserved,
    pub created_at: String,
    pub updated_at: String,
    pub legacy: Option<Legacy>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Execution {
    pub id: String,
    pub task_id: String,
    /// 1 for the first run of the Task, then 2, 3...
    pub attempt: u32,
    /// The host session this run is on.
    pub session: String,
    pub desired: ExecutionDesired,
    pub observed: ExecutionObserved,
    /// The Claude session id, for `--resume`, once known. Kept as Phase 1 wrote it; `runtime_session` is the general one.
    pub claude_session: Option<String>,
    pub started_at: String,
    pub ended_at: Option<String>,
    pub exit_code: Option<i32>,
    // Phase 2 (docs/p2-runtime-adapter-spec.md section 6). A host or a database from before has none of these: they read as `terminal`.
    /// Which runtime runs it: `terminal` (Phase 1), `claude`, `fake`.
    #[serde(default = "terminal_runtime")]
    pub runtime: String,
    #[serde(default)]
    pub mode: RunMode,
    /// The runtime's own session id, for resuming: `claude_session` of an older row is read into it.
    #[serde(default)]
    pub runtime_session: Option<String>,
    /// What the run cost, as the runtime estimates it (not a bill).
    #[serde(default)]
    pub cost_usd: Option<f64>,
    #[serde(default)]
    pub turns: Option<u32>,
    /// The final text of the run (at most 16 KiB). May be private: in the database, and in `task.get` only; never in the log, a list or a push.
    #[serde(default)]
    pub result: Option<String>,
    /// Names of tools the runtime refused because they were not allowed. Held like `result`.
    #[serde(default)]
    pub denied: Vec<String>,
    /// How the run ended, when it is a run of a runtime and it has ended.
    #[serde(default)]
    pub outcome: Option<RunOutcome>,
    /// Why it failed: one short sentence the adapter wrote itself (never the agent's text), at most 200 bytes. Public: pushes and the log have it.
    #[serde(default)]
    pub failure: Option<String>,
    /// The usage limit the runtime reported (`session`, `weekly`...) and when it resets, if it said.
    #[serde(default)]
    pub limit_kind: Option<String>,
    #[serde(default)]
    pub limit_resets_at: Option<String>,
    /// What the run is doing now, while it runs.
    #[serde(default)]
    pub run_phase: Option<RunPhase>,
}

/// What `task.create` takes.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NewTask {
    pub title: String,
    pub prompt: String,
    pub cwd: String,
    #[serde(default)]
    pub repo: Option<String>,
    #[serde(default)]
    pub legacy: Option<Legacy>,
}
