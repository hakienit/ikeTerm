//! The audit record on the host (IKE-306, docs/v1-2-audit-spec.md 9.6): the types of the two Desktop-only reader commands and their answers.
//! A row holds ids, state words and numbers, never a text of a Việc, a link, a key or a key id. These types appear only in the commands of the
//! cap `audit`, which only a client that listed the cap sends.
use serde::{Deserialize, Serialize};

/// A page of rows, newest first. `limit` is 50 when absent, 1 to 200; `before` is the number of the last row of the page before.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AuditList {
    #[serde(default)]
    pub limit: Option<u32>,
    #[serde(default)]
    pub before: Option<u64>,
    #[serde(default)]
    pub item: Option<String>,
    #[serde(default)]
    pub target: Option<String>,
    #[serde(default)]
    pub kind: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AuditEntry {
    pub num: u64,
    pub id: String,
    pub at: String,
    pub host_uid: String,
    pub kind: String,
    pub actor: String,
    pub decider_id: Option<String>,
    pub target_kind: String,
    pub target_id: String,
    pub item: Option<String>,
    pub task: Option<String>,
    pub execution: Option<String>,
    pub from: Option<String>,
    pub to: Option<String>,
    pub rev_before: Option<u32>,
    pub rev_after: Option<u32>,
    pub outcome: Option<String>,
    pub keyed: bool,
    pub cp_first: Option<u64>,
    pub cp_last: Option<u64>,
    pub cp_count: Option<u64>,
}

/// Whether the record can show an edit: true only with no reason. Reasons: `not_fenced`, `fence_widened`, `no_fence_on_this_os`,
/// `no_key_store`. `key_kind`: `keychain` or `none`.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AuditFlag {
    pub tamper_evident: bool,
    pub reasons: Vec<String>,
    pub key_kind: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AuditListOk {
    pub rows: Vec<AuditEntry>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next: Option<u64>,
    pub flag: AuditFlag,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AuditStatus {
    Ok,
    Broken,
    CannotVerify,
}

/// Rows a verify could not check: `why` is `key_lost`, `key_unavailable`, `no_key_store`, `unchained_tail`, `unvouched` or `restarted`.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AuditRange {
    pub from: u64,
    pub to: u64,
    pub why: String,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AuditVerifyOk {
    pub status: AuditStatus,
    pub rows: u64,
    pub unchained: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub first_bad: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub why: Option<String>,
    pub ranges: Vec<AuditRange>,
    pub limits: Vec<String>,
    pub flag: AuditFlag,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_audit_types_round_trip_and_use_the_names_of_the_contract() {
        let flag = AuditFlag { tamper_evident: false, reasons: vec!["no_key_store".into()], key_kind: "none".into() };
        let v = AuditVerifyOk { status: AuditStatus::CannotVerify, rows: 3, unchained: 3, first_bad: None, why: None, ranges: vec![AuditRange { from: 1, to: 3, why: "no_key_store".into() }], limits: vec!["tail_30_days".into()], flag };
        let text = serde_json::to_string(&v).unwrap();
        assert!(text.contains("\"status\":\"cannot_verify\"") && text.contains("\"tamperEvident\":false") && text.contains("\"keyKind\":\"none\"") && !text.contains("firstBad"), "{text}");
        assert_eq!(serde_json::from_str::<AuditVerifyOk>(&text).unwrap(), v);
        let list: AuditList = serde_json::from_str(r#"{"limit":5,"before":9,"item":"wi-1"}"#).unwrap();
        assert_eq!((list.limit, list.before, list.item.as_deref()), (Some(5), Some(9), Some("wi-1")));
        assert!(serde_json::from_str::<AuditList>(r#"{"nope":1}"#).is_err(), "an unknown field is refused");
    }
}
