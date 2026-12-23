//! The limit of headless runs on a host and what waits for a place (V3-4, IKE-379, cap "places"). camelCase.
use super::task::Execution;
use serde::{Deserialize, Deserializer, Serialize};

/// `place.limit`: the most headless runs at once, 1 to 64; `null` clears it. Anything that is no limit (no key, a negative number, a fraction, a
/// word) reads as 0, which the host refuses as `invalid_args`: a frame that does not parse would close the link instead.
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlaceLimit {
    #[serde(default = "no_limit_named", deserialize_with = "limit_value")]
    pub limit: Option<u32>,
}

fn no_limit_named() -> Option<u32> {
    Some(0)
}

fn limit_value<'de, D: Deserializer<'de>>(d: D) -> Result<Option<u32>, D::Error> {
    Ok(match serde_json::Value::deserialize(d)? {
        serde_json::Value::Null => None,
        v => Some(v.as_u64().and_then(|n| u32::try_from(n).ok()).unwrap_or(0)),
    })
}

/// The answer of `execution.start`: the run, or (only when `canWait` was sent) the request that waits for a place.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(untagged)]
pub enum Started {
    Run { execution: Box<Execution> },
    Waits { waiting: PlaceWaiting },
}

/// A start that waits for a place: the Task, whose it is (exactly one of `request`, `run`, `plan`) and when it asked.
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlaceWaiting {
    pub task: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan: Option<String>,
    pub asked_at: String,
}

/// A stored request that was removed: `reason` is a word of the host's list.
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlaceRemoved {
    pub request: String,
    pub task: String,
    pub asked_at: String,
    pub removed_at: String,
    pub reason: String,
}

/// `place.list`: the limit (absent for none), the headless runs going, what waits in the order it asked, and the requests removed, newest first.
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlacesOk {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limit: Option<u32>,
    pub going: u32,
    pub waiting: Vec<PlaceWaiting>,
    pub removed: Vec<PlaceRemoved>,
}
