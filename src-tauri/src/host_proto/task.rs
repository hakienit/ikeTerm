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
    /// The Claude session id, for `--resume`, once known.
    pub claude_session: Option<String>,
    pub started_at: String,
    pub ended_at: Option<String>,
    pub exit_code: Option<i32>,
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
