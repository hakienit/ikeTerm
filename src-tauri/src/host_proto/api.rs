//! The local HTTP API (Phase 7, docs/p7-api-spec.md): its tokens and the requests that wait for the user, as the Desktop manages them.
use super::workflow::WfRunStart;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// What a token may do: `read` reads, `task` asks for a Task, `run` asks for a run of a workflow.
pub const API_SCOPES: [&str; 3] = ["read", "task", "run"];

/// A token as it is listed: never its secret, which the host does not keep.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ApiToken {
    pub id: String,
    pub name: String,
    pub scopes: Vec<String>,
    pub created_at: String,
    #[serde(default)]
    pub last_used_at: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ApiTokenCreate {
    pub name: String,
    pub scopes: Vec<String>,
}

/// The new token, with its secret: shown once.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ApiTokenOk {
    pub token: ApiToken,
    pub secret: String,
}

/// The tokens, and the port the API listens on (none while it does not).
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ApiTokenListOk {
    pub tokens: Vec<ApiToken>,
    #[serde(default)]
    pub port: Option<u16>,
}

/// A request a token made: `kind` is `task` or `run`; `body` is what it asked (`{title, prompt, cwd}` or `{workflow, task, ticket, cwd}`).
/// `state` is `pending`, `approved`, `rejected` or `failed`; `result` is the id of the Task or the run made.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ApiRequest {
    pub id: String,
    pub token_id: String,
    pub token_name: String,
    pub kind: String,
    pub body: Value,
    pub state: String,
    #[serde(default)]
    pub result: Option<String>,
    #[serde(default)]
    pub reason: Option<String>,
    pub created_at: String,
    #[serde(default)]
    pub decided_at: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ApiRequestList {
    /// Only those in this state; all when absent.
    #[serde(default)]
    pub state: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ApiRequestListOk {
    pub requests: Vec<ApiRequest>,
}

/// Approves a pending request. For a run, `run` holds how it runs (permissions, limits, model, ...): its workflow, task, ticket and folder
/// are the request's own, whatever `run` says.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ApiRequestApprove {
    pub id: String,
    #[serde(default)]
    pub run: Option<WfRunStart>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ApiRequestOk {
    pub request: ApiRequest,
}
