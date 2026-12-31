//! The contract between the ikeTerm Host and its clients (P0, docs/p0-host-spec.md sections 5 and 8; Linear IKE-88).
//!
//! No sockets or processes here: only what both sides must agree on, so the host, the Desktop and the tests share one definition.
//! `msg` holds the messages, `frame` the length-prefixed JSON framing, `auth` the token, `host.json` and the `hello` check.
pub mod agent_def;
pub mod api;
pub mod audit;
pub mod auth;
pub mod bot;
pub mod check;
pub mod column_rule;
pub mod frame;
pub mod graph;
pub mod item;
pub mod msg;
pub mod phone;
pub mod places;
pub mod proof;
pub mod run_nodes;
pub mod task;
pub mod team;
pub mod transcripts;
pub mod workflow;
pub mod workflow_use;

pub use agent_def::*;
pub use api::*;
pub use bot::*;
pub use check::*;
pub use graph::*;
pub use run_nodes::*;
pub use column_rule::*;
pub use item::*;
pub use frame::{encode, read_frame, split_output, write_frame, FrameError, FrameReader, MAX_FRAME, OUTPUT_CHUNK};
pub use msg::*;
pub use phone::*;
pub use places::*;
pub use task::*;
pub use team::*;
pub use transcripts::*;
pub use workflow::*;
pub use workflow_use::*;

#[cfg(test)]
mod tests;
