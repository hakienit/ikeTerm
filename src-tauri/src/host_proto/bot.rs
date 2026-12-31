//! What the bot of the app asks a host (IKE-514, cap "bot.read"): one read of this machine's records, scoped to the repos the app
//! names and passed through the filter of a run's record, and that filter for texts of the app's own.
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// `bot.read`. `tool` is a word and `args` any JSON: a word or a key the host does not know is an answer (`invalid`), never a frame
/// that does not decode.
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BotRead {
    pub tool: String,
    /// Absent: `{}`.
    #[serde(default, skip_serializing_if = "Value::is_null")]
    pub args: Value,
    /// The repos the app lists, as folder paths.
    #[serde(default)]
    pub repos: Vec<String>,
    /// The message this read is for: letters, digits, `-` and `_`, 1 to 64.
    #[serde(default)]
    pub turn: String,
}

/// The answer of `bot.read`. `answer` is the part that goes to the model.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BotReadOk {
    pub outcome: String,
    pub count: u32,
    pub bytes: u32,
    pub keys: Vec<String>,
    pub seen: Vec<BotSeen>,
    pub answer: Value,
    /// The tools this host offers: in the answer of `overview` only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tools: Option<Vec<String>>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq, Hash)]
pub struct BotSeen {
    pub kind: String,
    pub id: String,
}

/// `bot.filter`: at most 64 texts and 256 KiB of them.
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct BotFilter {
    pub texts: Vec<String>,
}

/// `state` is `ok`, with as many texts as were sent in the same order, or `unread`, with none.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct BotFilterOk {
    pub state: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub texts: Option<Vec<String>>,
}
