//! The record of a headless run's conversation (V3-6, IKE-386, cap "transcripts"; docs/v3-home-operations-spec.md 4F.9). camelCase.
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

#[derive(Serialize, Deserialize, Debug, Clone, Copy, Default, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum TranscriptKind {
    #[default]
    Text,
    Call,
    Result,
    Denied,
    Gap,
    End,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum TranscriptWhy {
    Busy,
    Size,
    Long,
    Picture,
}

/// One entry of a record: one line of its file, and one item of `transcript.get`.
#[derive(Serialize, Deserialize, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptEntry {
    /// 1, 2, …; of a gap of size: the last number it stands for.
    pub n: u64,
    pub at: String,
    pub kind: TranscriptKind,
    /// The call that started the sub-agent that said it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sub: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    /// Bytes left out between `text` and `tail`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub left: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tail: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool: Option<String>,
    /// Joins a result to its call.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub call: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub error: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub why: Option<TranscriptWhy>,
    /// What the gap stands for.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub count: Option<u64>,
    /// Of the end, as on the Execution.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub outcome: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exit_code: Option<i32>,
}

/// The words of a record are not printed, as `Said`'s are not.
impl std::fmt::Debug for TranscriptEntry {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let size: usize = [&self.sub, &self.text, &self.tail, &self.tool, &self.call, &self.outcome].into_iter().flatten().map(String::len).sum();
        write!(f, "TranscriptEntry({}, {:?}, {size} bytes)", self.n, self.kind)
    }
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum TranscriptState {
    Going,
    Kept,
    Incomplete,
    None,
}

/// Why there is no record: only with `TranscriptState::None`.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum TranscriptReason {
    NotHeadless,
    Older,
    Off,
    Runtime,
    SecretsUnread,
    WriteFailed,
    Removed,
}

/// What was given, `null` too: a value of the wrong kind is refused by the host as `invalid_args`, since a frame that does not parse would close
/// the link instead.
fn given<'de, D: Deserializer<'de>>(d: D) -> Result<Option<Value>, D::Error> {
    Value::deserialize(d).map(Some)
}

/// The arguments of `transcript.get`.
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptGet {
    pub execution: String,
    #[serde(default, deserialize_with = "given", skip_serializing_if = "Option::is_none")]
    pub after: Option<Value>,
}

impl TranscriptGet {
    /// The `n` the page begins after, 0 when not named. `None`: what was given is no whole number from 0.
    pub fn after(&self) -> Option<u64> {
        self.after.as_ref().map_or(Some(0), Value::as_u64)
    }
}

/// The arguments of `transcript.keep`.
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptKeep {
    #[serde(default, deserialize_with = "given", skip_serializing_if = "Option::is_none")]
    pub keep: Option<Value>,
}

impl TranscriptKeep {
    /// `Some(None)` reads the setting, `Some(Some(_))` sets it. `None`: what was given is not a boolean.
    pub fn asked(&self) -> Option<Option<bool>> {
        match &self.keep {
            None => Some(None),
            Some(v) => v.as_bool().map(Some),
        }
    }
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptOk {
    pub state: TranscriptState,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<TranscriptReason>,
    pub entries: Vec<TranscriptEntry>,
    /// The `after` of the next call, when there is more now.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next: Option<u64>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptKeepOk {
    pub keep: bool,
    /// Records that could not be removed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub left: Option<u64>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn an_entry_and_an_answer_read_as_the_contract_writes_them() {
        let entry = TranscriptEntry { n: 2, at: "t".into(), kind: TranscriptKind::End, outcome: Some("failed".into()), exit_code: Some(1), ..Default::default() };
        assert_eq!(serde_json::to_value(&entry).unwrap(), json!({ "n": 2, "at": "t", "kind": "end", "outcome": "failed", "exitCode": 1 }));
        let gap = json!({ "n": 9, "at": "t", "kind": "gap", "why": "size", "count": 5, "error": true });
        assert_eq!(serde_json::to_value(serde_json::from_value::<TranscriptEntry>(gap.clone()).unwrap()).unwrap(), gap);
        let ok = TranscriptOk { state: TranscriptState::None, reason: Some(TranscriptReason::SecretsUnread), entries: vec![], next: None };
        assert_eq!(serde_json::to_value(ok).unwrap(), json!({ "state": "none", "reason": "secrets_unread", "entries": [] }));
        let words = [TranscriptReason::NotHeadless, TranscriptReason::Older, TranscriptReason::Off, TranscriptReason::Runtime, TranscriptReason::WriteFailed, TranscriptReason::Removed];
        assert_eq!(serde_json::to_value(words).unwrap(), json!(["not_headless", "older", "off", "runtime", "write_failed", "removed"]));
        assert!(serde_json::from_value::<TranscriptEntry>(json!({ "n": 1, "at": "t", "kind": "thinking" })).is_err());
    }

    #[test]
    fn an_entry_prints_no_word_of_the_record() {
        let said = Some("hunter22".to_string());
        let entry = TranscriptEntry { n: 3, at: "at".into(), sub: said.clone(), text: said.clone(), tail: said.clone(), tool: said.clone(), call: said.clone(), outcome: said, ..Default::default() };
        let printed = format!("{:?}", TranscriptOk { state: TranscriptState::Kept, reason: None, entries: vec![entry], next: None });
        assert!(!printed.contains("hunter22") && printed.contains("TranscriptEntry(3, Text, 48 bytes)"), "{printed}");
    }

    #[test]
    fn an_argument_of_the_wrong_kind_is_read_and_then_refused() {
        let after = |v: Value| serde_json::from_value::<TranscriptGet>(v).unwrap().after();
        assert_eq!(after(json!({ "execution": "ex-1" })), Some(0));
        assert_eq!(after(json!({ "execution": "ex-1", "after": 7 })), Some(7));
        for bad in [json!(-1), json!(1.5), json!("7"), json!(null), json!([])] {
            assert_eq!(after(json!({ "execution": "ex-1", "after": bad })), None, "{bad}");
        }
        let keep = |v: Value| serde_json::from_value::<TranscriptKeep>(v).unwrap().asked();
        assert_eq!(keep(json!({})), Some(None));
        assert_eq!(keep(json!({ "keep": false })), Some(Some(false)));
        for bad in [json!(null), json!(0), json!("true")] {
            assert_eq!(keep(json!({ "keep": bad })), None, "{bad}");
        }
    }
}
