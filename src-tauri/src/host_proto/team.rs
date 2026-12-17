//! The Đội and the departments (V2-3, IKE-339, docs/v2-agent-definitions-spec.md 16.3): the six commands' request and answer types. They appear only in
//! the `team.*` and `department.*` commands, which only a client with the cap `teams` sends and only a proven Desktop may send. Every request type
//! refuses a key it does not know, so such a request fails to decode and writes nothing.
//!
//! The pure rules of a save that need no store are here too (`normalized`, `shape`, `name_key`, `sorted_unique`), so the host and the tests share one
//! list of bounds. They return a typed refusal with no text: the host words it in the app language and never echoes a field's text.
use super::task::text_enum;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub const TEAMS_MAX: usize = 64;
pub const DEPARTMENTS_MAX: usize = 16;
pub const TEAM_MEMBERS_MAX: usize = 32;
pub const TEAM_REPOS_MAX: usize = 16;
pub const TEAM_NAME_MAX: usize = 120;
pub const TEAM_DESCRIPTION_MAX: usize = 300;
/// An agent id is a Role id: the host's `plain_id` (letters, digits, `-`, `_`), at most this long.
pub const TEAM_ID_MAX: usize = 64;

text_enum!(
    /// What a named agent is now, as its record stores it; `unreadable` is a record the host cannot read or does not find. A new type: no enum an older
    /// Desktop reads gains a variant.
    MemberState { Draft = "draft", Configured = "configured", Available = "available", Paused = "paused", Terminated = "terminated", Unreadable = "unreadable" }
);

/// `team.save`: `version` 0 with no `id` creates; any other pair is the id and the version the client saw. `lead` defaults, so a request without it is
/// refused by the host's own check (`InvalidArgs`) and not by the decoder.
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TeamSave {
    #[serde(default)]
    pub id: String,
    pub version: u32,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub lead: String,
    pub members: Vec<String>,
    #[serde(default)]
    pub repos: Vec<String>,
    #[serde(default)]
    pub department: Option<String>,
}

/// `department.save`, in the shape of `TeamSave` with no members and no department.
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DepartmentSave {
    #[serde(default)]
    pub id: String,
    pub version: u32,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub lead: String,
    #[serde(default)]
    pub repos: Vec<String>,
}

/// `team.delete` and `department.delete`: the id and the version the client saw.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RecordDelete {
    pub id: String,
    pub version: u32,
}

/// A record a list could not read: its id and its version, which is an integer column that reads when the JSON does not.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RecordRef {
    pub id: String,
    pub version: u32,
}

/// `states` is made by the host for every agent id the record names, and is never stored.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Team {
    pub id: String,
    pub version: u32,
    pub name: String,
    pub description: String,
    pub lead: String,
    pub members: Vec<String>,
    pub repos: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub department: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub states: BTreeMap<String, MemberState>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Department {
    pub id: String,
    pub version: u32,
    pub name: String,
    pub description: String,
    pub lead: String,
    pub repos: Vec<String>,
    pub created_at: String,
    pub updated_at: String,
    pub states: BTreeMap<String, MemberState>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TeamsOk {
    pub teams: Vec<Team>,
    /// Absent when there is none, so one bad row does not hide the others.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub unreadable: Vec<RecordRef>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TeamOk {
    pub team: Team,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DepartmentsOk {
    pub departments: Vec<Department>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub unreadable: Vec<RecordRef>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DepartmentOk {
    pub department: Department,
}

/// The field a refusal names. The host words it; no refusal carries the field's text.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TeamField {
    Name,
    Description,
    Lead,
    Members,
    Repos,
}

/// Why a save is refused by its shape (16.4 step 3), with no store read. `n` is the 1-based position as the client sent it; the lead is item 1 of
/// its own field.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TeamShape {
    /// Version 0 with an id, or a version above 0 with no id.
    IdVersion,
    /// An id of the record (a change or a delete) that is not the shape the host makes: its prefix and 12 hex digits. Refused before any read.
    RecordId,
    /// A department field of an Đội that is not an id shape (`plain_id`, 64 bytes at most).
    DepartmentId,
    Name,
    Description,
    Control(TeamField),
    LeadMissing,
    TooManyMembers,
    TooManyRepos,
    /// A lead or a member that is not an agent id.
    NotAgentId(TeamField, usize),
    NotRepoId(usize),
}

/// The characters a name refuses besides the control ones (S6): the soft hyphen, zero-width, direction and byte-order marks and the invisible
/// operators. It is the host's `steprun::is_format`, the set a workflow name refuses too, copied because this crate cannot call it; a test in
/// `host/tasks/teams_tests.rs` holds the two equal over every character.
pub(super) fn hidden(c: char) -> bool {
    matches!(c, '\u{ad}' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2064}' | '\u{2066}'..='\u{206f}' | '\u{feff}')
}

pub(super) fn agent_id(s: &str) -> bool {
    !s.is_empty() && s.len() <= TEAM_ID_MAX && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// The id the host makes for a record: `prefix` (`tm-` or `dp-`) and 12 lower-case hex digits.
pub(super) fn record_id(s: &str, prefix: &str) -> bool {
    s.strip_prefix(prefix).is_some_and(|h| h.len() == 12 && h.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)))
}

pub(super) fn repo_id(s: &str) -> bool {
    s.len() == 32 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// The compare of a name: trimmed and lower-cased, no Unicode normal form (16.1 decision 9).
pub fn name_key(name: &str) -> String {
    name.trim().to_lowercase()
}

/// What the host stores and compares for a list of ids: sorted, with no duplicate.
pub fn sorted_unique(list: &[String]) -> Vec<String> {
    let mut v = list.to_vec();
    v.sort();
    v.dedup();
    v
}

fn crlf(s: &str) -> String {
    s.replace("\r\n", "\n")
}

#[allow(clippy::too_many_arguments)] // the fields of the two records, so one list of bounds serves both
fn shape(prefix: &str, id: &str, version: u32, department: Option<&str>, name: &str, description: &str, lead: &str, members: &[String], repos: &[String]) -> Result<(), TeamShape> {
    if id.is_empty() != (version == 0) {
        return Err(TeamShape::IdVersion);
    }
    if !id.is_empty() && !record_id(id, prefix) {
        return Err(TeamShape::RecordId);
    }
    if department.is_some_and(|d| !agent_id(d)) {
        return Err(TeamShape::DepartmentId);
    }
    if name.is_empty() || name.len() > TEAM_NAME_MAX {
        return Err(TeamShape::Name);
    }
    if description.len() > TEAM_DESCRIPTION_MAX {
        return Err(TeamShape::Description);
    }
    if name.chars().any(|c| c.is_control() || hidden(c)) {
        return Err(TeamShape::Control(TeamField::Name));
    }
    if description.chars().any(|c| c.is_control() && !matches!(c, '\n' | '\t')) {
        return Err(TeamShape::Control(TeamField::Description));
    }
    if lead.is_empty() {
        return Err(TeamShape::LeadMissing);
    }
    if members.len() > TEAM_MEMBERS_MAX {
        return Err(TeamShape::TooManyMembers);
    }
    if !agent_id(lead) {
        return Err(TeamShape::NotAgentId(TeamField::Lead, 1));
    }
    if let Some(i) = members.iter().position(|m| !agent_id(m)) {
        return Err(TeamShape::NotAgentId(TeamField::Members, i + 1));
    }
    if repos.len() > TEAM_REPOS_MAX {
        return Err(TeamShape::TooManyRepos);
    }
    if let Some(i) = repos.iter().position(|r| !repo_id(r)) {
        return Err(TeamShape::NotRepoId(i + 1));
    }
    Ok(())
}

impl RecordDelete {
    /// The id of a delete is the shape the host makes for the record (`tm-` for an Đội, `dp-` for a department), checked before any read.
    pub fn shape(&self, prefix: &str) -> Result<(), TeamShape> {
        if record_id(&self.id, prefix) {
            Ok(())
        } else {
            Err(TeamShape::RecordId)
        }
    }
}

impl TeamSave {
    /// `\r\n` becomes `\n` in the description, and the name is trimmed. The lists stay as sent, for the item numbers.
    pub fn normalized(mut self) -> Self {
        self.name = self.name.trim().to_string();
        self.description = crlf(&self.description);
        self
    }
    /// The shape check of 16.4 step 3, on a normalised request: no store, no echo.
    pub fn shape(&self) -> Result<(), TeamShape> {
        shape("tm-", &self.id, self.version, self.department.as_deref(), &self.name, &self.description, &self.lead, &self.members, &self.repos)
    }
}

impl DepartmentSave {
    pub fn normalized(mut self) -> Self {
        self.name = self.name.trim().to_string();
        self.description = crlf(&self.description);
        self
    }
    pub fn shape(&self) -> Result<(), TeamShape> {
        shape("dp-", &self.id, self.version, None, &self.name, &self.description, &self.lead, &[], &self.repos)
    }
}
