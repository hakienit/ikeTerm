//! The Đội and the departments in the store (V2-3, IKE-339, docs/v2-agent-definitions-spec.md 16.2 and 16.4): the rows of `teams` and `departments`
//! and the writes of them. An Đội and a department name agent definition ids by text (no foreign key). The store checks nothing of a text: the
//! shape, the sizes and the secret check are `tasks/teams.rs`'s. It checks what needs the store: that a lead or a member that is new in a save is
//! an available agent, the name, the count, the department and the version, and it does so twice for a write that is due, once without a write
//! (`team_check`, so a refusal or a save that changes nothing never asks the key store) and once inside the write's own transaction, which is the
//! authority (a definition that was paused in between is found there).
//!
//! Every write is one transaction with its audit row, made from a template the caller gives: the store sets the target id (a create's id is made
//! here), the versions and the hash of the whole content. Nothing here starts work, reads a decider or opens power.
pub(in crate::host) use super::agent_defs::Off;
use super::agent_defs::{audit, available_in, reads_in};
use super::items::items_naming;
use super::workflow_uses::{uses_naming, UsedBy};
use super::audit::commit;
use super::*;
use crate::host::audit::{NewRow, Signer};
use crate::host_proto::{name_key, sorted_unique, DepartmentSave, TeamField, TeamSave, DEPARTMENTS_MAX, TEAMS_MAX};
use serde_json::json;
use std::collections::BTreeSet;

/// An Đội as it is stored, lists parsed.
#[derive(Clone, Debug, PartialEq)]
pub(in crate::host) struct TeamRow {
    pub id: String,
    pub version: u32,
    pub name: String,
    pub description: String,
    pub lead: String,
    pub members: Vec<String>,
    pub repos: Vec<String>,
    pub department: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

/// A department as it is stored, lists parsed.
#[derive(Clone, Debug, PartialEq)]
pub(in crate::host) struct DepartmentRow {
    pub id: String,
    pub version: u32,
    pub name: String,
    pub description: String,
    pub lead: String,
    pub repos: Vec<String>,
    pub created_at: String,
    pub updated_at: String,
}

/// Where an id that is not available sits in the request: the field, and its place as the client sent it (the lead is item 1 of its own field).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(in crate::host) struct Named {
    pub field: TeamField,
    pub item: usize,
}

/// What a write or a check did. Only `Written` and `Deleted` changed anything.
#[derive(Debug, PartialEq)]
pub(in crate::host) enum TeamWrite<R> {
    Written(R),
    /// The request holds what the record holds, with the version the client saw: nothing is written.
    Unchanged(R),
    /// The record is gone; `department` is the one its row named, so the event can say it.
    Deleted { department: Option<String> },
    /// A change or a delete of a record that is not there.
    NotFound,
    /// A change or a delete that names a version that is not the stored one.
    Stale,
    NameTaken,
    /// A create, and the cap of records is reached.
    Full,
    /// A lead or a member that is new in this save and is not an available agent.
    Agent(Named, Off),
    /// An Đội that names a department that is not there.
    NoDepartment,
    /// A department that an Đội still names.
    DepartmentBusy,
    /// A department or an Đội that a workflow use names (V2-4, Q21): it is not deleted, and an Đội is not moved to another department.
    UseNamed,
    /// A delete of an Đội that a Việc's typed assignee names (V2-5, Q24).
    ItemNamed,
}

/// A save that passed every check and is to be written: the version it changes (none for a create).
#[derive(Debug, PartialEq)]
pub(in crate::host) struct Due {
    before: Option<u32>,
}

/// What a list read: the rows that parse, the ones that do not (by id and version), and the records of every distinct id the good rows name,
/// read once under the same lock. A name with no record is not in `agents`.
pub(in crate::host) struct Listed<R> {
    pub rows: Vec<R>,
    pub unreadable: Vec<RecordRef>,
    pub agents: Vec<AgentRead>,
}

const TEAM_COLUMNS: &str = "id, version, name, description, lead, members, repos, department, created_at, updated_at";
const DEPARTMENT_COLUMNS: &str = "id, version, name, description, lead, repos, created_at, updated_at";

/// A row as the columns hold it: the two JSON lists are text still.
struct RawTeam {
    id: String,
    version: i64,
    name: String,
    description: String,
    lead: String,
    members: String,
    repos: String,
    department: Option<String>,
    created_at: String,
    updated_at: String,
}

struct RawDepartment {
    id: String,
    version: i64,
    name: String,
    description: String,
    lead: String,
    repos: String,
    created_at: String,
    updated_at: String,
}

/// A list column as text. A column that is not text (a blob) reads as a list that does not parse, so the row is an unreadable one and never a failed read.
fn list_text(r: &Row, i: usize) -> String {
    match r.get_ref(i) {
        Ok(rusqlite::types::ValueRef::Text(t)) => String::from_utf8_lossy(t).into_owned(),
        _ => String::new(),
    }
}

fn raw_team(r: &Row) -> rusqlite::Result<RawTeam> {
    Ok(RawTeam { id: r.get(0)?, version: r.get(1)?, name: r.get(2)?, description: r.get(3)?, lead: r.get(4)?, members: list_text(r, 5), repos: list_text(r, 6), department: r.get(7)?, created_at: r.get(8)?, updated_at: r.get(9)? })
}

fn raw_department(r: &Row) -> rusqlite::Result<RawDepartment> {
    Ok(RawDepartment { id: r.get(0)?, version: r.get(1)?, name: r.get(2)?, description: r.get(3)?, lead: r.get(4)?, repos: list_text(r, 5), created_at: r.get(6)?, updated_at: r.get(7)? })
}

/// The version a client can name for a stored one: itself, or 0 when the column holds what a `u32` cannot (a negative number). No row is ever written
/// at version 0, so a delete by 0 can only be of such a row, and it is the way to remove it.
fn seen(v: i64) -> u32 {
    u32::try_from(v).unwrap_or(0)
}

/// What a list answers for a row whose columns do not read at all: its id and the version as far as it reads.
fn unreadable_of(r: &Row) -> RecordRef {
    RecordRef { id: r.get(0).unwrap_or_default(), version: r.get::<_, i64>(1).map(seen).unwrap_or(0) }
}

fn list_of(text: &str) -> Option<Vec<String>> {
    serde_json::from_str(text).ok()
}

impl RawTeam {
    /// The row with its lists parsed, or what a list answers for a row that does not parse: its id and its version.
    fn parse(self) -> Result<TeamRow, RecordRef> {
        let (Ok(version), Some(members), Some(repos)) = (u32::try_from(self.version), list_of(&self.members), list_of(&self.repos)) else { return Err(RecordRef { version: seen(self.version), id: self.id }) };
        Ok(TeamRow { id: self.id, version, name: self.name, description: self.description, lead: self.lead, members, repos, department: self.department, created_at: self.created_at, updated_at: self.updated_at })
    }

    /// The hash of the whole stored content. A list that does not parse is hashed as the text it is, so a delete of a broken row still has one.
    fn hash(&self) -> String {
        let value = |t: &str| list_of(t).map_or_else(|| json!(t), |l| json!(l));
        hash_of(&json!({ "name": self.name, "description": self.description, "lead": self.lead, "members": value(&self.members), "repos": value(&self.repos), "department": self.department }))
    }
}

impl RawDepartment {
    fn parse(self) -> Result<DepartmentRow, RecordRef> {
        let (Ok(version), Some(repos)) = (u32::try_from(self.version), list_of(&self.repos)) else { return Err(RecordRef { version: seen(self.version), id: self.id }) };
        Ok(DepartmentRow { id: self.id, version, name: self.name, description: self.description, lead: self.lead, repos, created_at: self.created_at, updated_at: self.updated_at })
    }

    fn hash(&self) -> String {
        let value = |t: &str| list_of(t).map_or_else(|| json!(t), |l| json!(l));
        hash_of(&json!({ "name": self.name, "description": self.description, "lead": self.lead, "repos": value(&self.repos) }))
    }
}

fn hash_of(v: &serde_json::Value) -> String {
    <sha2::Sha256 as sha2::Digest>::digest(v.to_string().as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

/// The version a write leaves: 1 for a create, else one more than the one seen. A version that cannot grow is a failure of the store, not of the asker.
fn next_version(before: Option<u32>) -> Result<u32, String> {
    before.map_or(Ok(1), |v| v.checked_add(1).ok_or_else(|| "host.db: the version of the record cannot grow".to_string()))
}

fn lists_text(list: &[String]) -> Result<String, String> {
    serde_json::to_string(list).map_err(|e| format!("host.db: {e}"))
}

fn get_team(c: &Connection, id: &str) -> Result<Option<RawTeam>, String> {
    c.query_row(&format!("SELECT {TEAM_COLUMNS} FROM teams WHERE id = ?1"), [id], raw_team).optional().map_err(db_err)
}

fn get_department(c: &Connection, id: &str) -> Result<Option<RawDepartment>, String> {
    c.query_row(&format!("SELECT {DEPARTMENT_COLUMNS} FROM departments WHERE id = ?1"), [id], raw_department).optional().map_err(db_err)
}

fn count(c: &Connection, sql: &str, id: &str) -> Result<i64, String> {
    c.query_row(sql, [id], |r| r.get(0)).map_err(db_err)
}

/// How many records a table holds (`table` is one of the two names of this file).
fn total(c: &Connection, table: &str) -> Result<i64, String> {
    c.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0)).map_err(db_err)
}

/// The ids of the request that are new against the stored record: the lead when it is not the stored lead, then every member, in the order sent, that
/// the stored record does not hold. A record whose lists do not parse (`held` none) holds nothing, so every id is new. With no stored record every id
/// is new (a create). Each comes with its place.
fn new_ids<'a>(lead: &'a str, members: &'a [String], held: Option<(&str, &[String])>) -> Vec<(Named, &'a str)> {
    let mut out = Vec::new();
    if held.is_none_or(|(l, _)| l != lead) {
        out.push((Named { field: TeamField::Lead, item: 1 }, lead));
    }
    for (i, m) in members.iter().enumerate() {
        if held.is_none_or(|(_, kept)| !kept.contains(m)) {
            out.push((Named { field: TeamField::Members, item: i + 1 }, m.as_str()));
        }
    }
    out
}

/// The agents of `new` that must be available: the first that is not.
fn agents_in<R>(c: &Connection, new: &[(Named, &str)]) -> Result<Result<(), TeamWrite<R>>, String> {
    let ids: Vec<&str> = new.iter().map(|(_, id)| *id).collect();
    Ok(match available_in(c, &ids)? {
        None => Ok(()),
        Some((i, off)) => Err(TeamWrite::Agent(new[i].0, off)),
    })
}

/// The part of 15.3's order that reads the store, for an Đội: the stored record, the new agents, the name, the count of a create, the department, the
/// version, and "equal to the stored content". `Err` inside is the outcome, `Ok` is a save to write. Run twice for a write (see the module).
fn team_check_in(c: &Connection, req: &TeamSave) -> Result<Result<Due, TeamWrite<TeamRow>>, String> {
    let create = req.id.is_empty();
    let stored = if create { None } else { get_team(c, &req.id)? };
    let (members, repos) = (sorted_unique(&req.members), sorted_unique(&req.repos));
    let held_members = stored.as_ref().and_then(|s| list_of(&s.members).zip(list_of(&s.repos)).map(|(m, _)| m));
    let held = stored.as_ref().zip(held_members.as_ref()).map(|(s, m)| (s.lead.as_str(), m.as_slice()));
    if let Err(out) = agents_in(c, &new_ids(&req.lead, &req.members, held))? {
        return Ok(Err(out));
    }
    let taken: i64 = c.query_row("SELECT COUNT(*) FROM teams WHERE name_key = ?1 AND id != ?2", params![name_key(&req.name), req.id], |r| r.get(0)).map_err(db_err)?;
    if taken > 0 {
        return Ok(Err(TeamWrite::NameTaken));
    }
    if create && total(c, "teams")? >= TEAMS_MAX as i64 {
        return Ok(Err(TeamWrite::Full));
    }
    if let Some(d) = &req.department
        && count(c, "SELECT COUNT(*) FROM departments WHERE id = ?1", d)? == 0
    {
        return Ok(Err(TeamWrite::NoDepartment));
    }
    if !create {
        let Some(s) = &stored else { return Ok(Err(TeamWrite::NotFound)) };
        if seen(s.version) != req.version {
            return Ok(Err(TeamWrite::Stale));
        }
        // V2-4 (Q21): an Đội that a use names stays in the department the use names
        if s.department != req.department && uses_naming(c, UsedBy::Team(&req.id))? {
            return Ok(Err(TeamWrite::UseNamed));
        }
        let same = held_members.as_deref() == Some(members.as_slice()) && list_of(&s.repos).as_deref() == Some(repos.as_slice()) && s.name == req.name && s.description == req.description && s.lead == req.lead && s.department == req.department;
        if same && let Some(row) = stored.and_then(|r| r.parse().ok()) {
            return Ok(Err(TeamWrite::Unchanged(row)));
        }
    }
    Ok(Ok(Due { before: (!create).then_some(req.version) }))
}

/// The same for a department: its lead is the one agent it names.
fn department_check_in(c: &Connection, req: &DepartmentSave) -> Result<Result<Due, TeamWrite<DepartmentRow>>, String> {
    let create = req.id.is_empty();
    let stored = if create { None } else { get_department(c, &req.id)? };
    let repos = sorted_unique(&req.repos);
    let held_repos = stored.as_ref().and_then(|s| list_of(&s.repos));
    // a department has no members: only its lead can be new, and a row whose list does not parse holds nothing
    let lead_new = !stored.as_ref().zip(held_repos.as_ref()).is_some_and(|(s, _)| s.lead == req.lead);
    if lead_new {
        let new = [(Named { field: TeamField::Lead, item: 1 }, req.lead.as_str())];
        if let Err(out) = agents_in(c, &new)? {
            return Ok(Err(out));
        }
    }
    let taken: i64 = c.query_row("SELECT COUNT(*) FROM departments WHERE name_key = ?1 AND id != ?2", params![name_key(&req.name), req.id], |r| r.get(0)).map_err(db_err)?;
    if taken > 0 {
        return Ok(Err(TeamWrite::NameTaken));
    }
    if create && total(c, "departments")? >= DEPARTMENTS_MAX as i64 {
        return Ok(Err(TeamWrite::Full));
    }
    if !create {
        let Some(s) = &stored else { return Ok(Err(TeamWrite::NotFound)) };
        if seen(s.version) != req.version {
            return Ok(Err(TeamWrite::Stale));
        }
        let same = held_repos.as_deref() == Some(repos.as_slice()) && s.name == req.name && s.description == req.description && s.lead == req.lead;
        if same && let Some(row) = stored.and_then(|r| r.parse().ok()) {
            return Ok(Err(TeamWrite::Unchanged(row)));
        }
    }
    Ok(Ok(Due { before: (!create).then_some(req.version) }))
}

/// Why a delete of `id` at `version` is not due: `NotFound`, or `Stale` when the stored version is not the one seen (`table` is one of the two names).
fn delete_due<R>(c: &Connection, table: &str, id: &str, version: u32) -> Result<Option<TeamWrite<R>>, String> {
    let stored = c.query_row(&format!("SELECT version FROM {table} WHERE id = ?1"), [id], |r| r.get::<_, i64>(0)).optional().map_err(db_err)?;
    Ok(match stored {
        None => Some(TeamWrite::NotFound),
        Some(v) if seen(v) != version => Some(TeamWrite::Stale),
        Some(_) => None,
    })
}

/// Whether a department exists. The workflow use store reads the department only through here (V2-3 keeps every statement on its two tables in this file).
pub(super) fn department_exists_in(c: &Connection, id: &str) -> Result<bool, String> {
    Ok(count(c, "SELECT COUNT(*) FROM departments WHERE id = ?1", id)? > 0)
}

/// The name of an Đội for the typed assignee of a Việc (V2-5): the name column only (no lead, no member, no parse of a row), read leniently. `None`: no
/// row; `Some(None)`: a name that is not text.
pub(super) fn team_name_in(c: &Connection, id: &str) -> Result<Option<Option<String>>, String> {
    c.query_row("SELECT name FROM teams WHERE id = ?1", [id], |r| Ok(cell_text(r, 0).flatten())).optional().map_err(db_err)
}

/// The department of an Đội: `None` when there is no such Đội, `Some(None)` when it names no department.
pub(super) fn team_department_in(c: &Connection, id: &str) -> Result<Option<Option<String>>, String> {
    c.query_row("SELECT department FROM teams WHERE id = ?1", [id], |r| r.get::<_, Option<String>>(0)).optional().map_err(db_err)
}

impl Store {
    /// The check of a save, with no write: `None` when the save is to be written, else why it is not (a refusal, or `Unchanged`).
    pub(in crate::host) fn team_check(&self, req: &TeamSave) -> Result<Option<TeamWrite<TeamRow>>, String> {
        let c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        Ok(team_check_in(&c, req)?.err())
    }

    pub(in crate::host) fn department_check(&self, req: &DepartmentSave) -> Result<Option<TeamWrite<DepartmentRow>>, String> {
        let c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        Ok(department_check_in(&c, req)?.err())
    }

    /// One transaction: the checks again, then the row and its audit row. `template` holds the kind, the actor and the decider; the target id, the
    /// versions and the hash of the content are set here.
    pub(in crate::host) fn team_save(&self, req: &TeamSave, s: &Signer, template: &NewRow) -> Result<TeamWrite<TeamRow>, String> {
        let mut c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        let tx = c.transaction().map_err(db_err)?;
        let due = match team_check_in(&tx, req)? {
            Ok(d) => d,
            Err(out) => return Ok(out),
        };
        let (members, repos) = (sorted_unique(&req.members), sorted_unique(&req.repos));
        let (members_text, repos_text, key, now) = (lists_text(&members)?, lists_text(&repos)?, name_key(&req.name), now_iso());
        let after = next_version(due.before)?;
        let id = match due.before {
            None => {
                let id = new_id("tm")?;
                tx.execute(
                    "INSERT INTO teams (id, version, name, name_key, description, lead, members, repos, department, created_at, updated_at) VALUES (?1, 1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)",
                    params![id, req.name, key, req.description, req.lead, members_text, repos_text, req.department, now],
                )
                .map_err(db_err)?;
                id
            }
            Some(seen) => {
                let changed = tx
                    .execute(
                        "UPDATE teams SET version = version + 1, name = ?3, name_key = ?4, description = ?5, lead = ?6, members = ?7, repos = ?8, department = ?9, updated_at = ?10 WHERE id = ?1 AND version = ?2",
                        params![req.id, seen, req.name, key, req.description, req.lead, members_text, repos_text, req.department, now],
                    )
                    .map_err(db_err)?;
                if changed == 0 {
                    return Ok(TeamWrite::Stale);
                }
                req.id.clone()
            }
        };
        let content = hash_of(&json!({ "name": req.name, "description": req.description, "lead": req.lead, "members": members, "repos": repos, "department": req.department }));
        let n = NewRow { target_id: id.clone(), rev_before: due.before.map(i64::from), rev_after: Some(i64::from(after)), outcome: Some(content), ..template.clone() };
        let tx = audit(tx, &n, s)?;
        let row = get_team(&tx, &id)?.and_then(|r| r.parse().ok()).ok_or_else(|| "host.db: the Đội just written is not there".to_string())?;
        commit(tx, s)?;
        Ok(TeamWrite::Written(row))
    }

    pub(in crate::host) fn department_save(&self, req: &DepartmentSave, s: &Signer, template: &NewRow) -> Result<TeamWrite<DepartmentRow>, String> {
        let mut c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        let tx = c.transaction().map_err(db_err)?;
        let due = match department_check_in(&tx, req)? {
            Ok(d) => d,
            Err(out) => return Ok(out),
        };
        let repos = sorted_unique(&req.repos);
        let (repos_text, key, now) = (lists_text(&repos)?, name_key(&req.name), now_iso());
        let after = next_version(due.before)?;
        let id = match due.before {
            None => {
                let id = new_id("dp")?;
                tx.execute(
                    "INSERT INTO departments (id, version, name, name_key, description, lead, repos, created_at, updated_at) VALUES (?1, 1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)",
                    params![id, req.name, key, req.description, req.lead, repos_text, now],
                )
                .map_err(db_err)?;
                id
            }
            Some(seen) => {
                let changed = tx
                    .execute(
                        "UPDATE departments SET version = version + 1, name = ?3, name_key = ?4, description = ?5, lead = ?6, repos = ?7, updated_at = ?8 WHERE id = ?1 AND version = ?2",
                        params![req.id, seen, req.name, key, req.description, req.lead, repos_text, now],
                    )
                    .map_err(db_err)?;
                if changed == 0 {
                    return Ok(TeamWrite::Stale);
                }
                req.id.clone()
            }
        };
        let content = hash_of(&json!({ "name": req.name, "description": req.description, "lead": req.lead, "repos": repos }));
        let n = NewRow { target_id: id.clone(), rev_before: due.before.map(i64::from), rev_after: Some(i64::from(after)), outcome: Some(content), ..template.clone() };
        let tx = audit(tx, &n, s)?;
        let row = get_department(&tx, &id)?.and_then(|r| r.parse().ok()).ok_or_else(|| "host.db: the department just written is not there".to_string())?;
        commit(tx, s)?;
        Ok(TeamWrite::Written(row))
    }

    /// The check of a delete, with no write: `None` when it is due, else why not (the record is gone, or it is not at the version the client saw). It
    /// reads the version only, so the key store is asked only for a delete that is to be made.
    pub(in crate::host) fn team_delete_check(&self, id: &str, version: u32) -> Result<Option<TeamWrite<TeamRow>>, String> {
        let c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        Ok(match delete_due(&c, "teams", id, version)? {
            Some(out) => Some(out),
            None if uses_naming(&c, UsedBy::Team(id))? => Some(TeamWrite::UseNamed),
            None if items_naming(&c, "team", id)? => Some(TeamWrite::ItemNamed),
            None => None,
        })
    }

    pub(in crate::host) fn department_delete_check(&self, id: &str, version: u32) -> Result<Option<TeamWrite<DepartmentRow>>, String> {
        let c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        Ok(match delete_due(&c, "departments", id, version)? {
            Some(out) => Some(out),
            None if count(&c, "SELECT COUNT(*) FROM teams WHERE department = ?1", id)? > 0 => Some(TeamWrite::DepartmentBusy),
            None if uses_naming(&c, UsedBy::Department(id))? => Some(TeamWrite::UseNamed),
            None => None,
        })
    }

    /// A delete from the version the client saw, checked again in its own transaction. The lists are read as text and never parsed, so a row that does
    /// not parse is deleted too; no agent is checked.
    pub(in crate::host) fn team_delete(&self, id: &str, version: u32, s: &Signer, template: &NewRow) -> Result<TeamWrite<TeamRow>, String> {
        let mut c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        let tx = c.transaction().map_err(db_err)?;
        if let Some(out) = delete_due(&tx, "teams", id, version)? {
            return Ok(out);
        }
        if uses_naming(&tx, UsedBy::Team(id))? {
            return Ok(TeamWrite::UseNamed);
        }
        // V2-5 (Q24): after the use's refusal, so an Đội that both a use and a Việc name answers the use text first
        if items_naming(&tx, "team", id)? {
            return Ok(TeamWrite::ItemNamed);
        }
        let Some(raw) = get_team(&tx, id)? else { return Ok(TeamWrite::NotFound) };
        tx.execute("DELETE FROM teams WHERE id = ?1", [id]).map_err(db_err)?;
        let n = NewRow { target_id: id.to_string(), rev_before: Some(i64::from(version)), outcome: Some(raw.hash()), ..template.clone() };
        let tx = audit(tx, &n, s)?;
        commit(tx, s)?;
        Ok(TeamWrite::Deleted { department: raw.department })
    }

    /// A delete of a department that no Đội names.
    pub(in crate::host) fn department_delete(&self, id: &str, version: u32, s: &Signer, template: &NewRow) -> Result<TeamWrite<DepartmentRow>, String> {
        let mut c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        let tx = c.transaction().map_err(db_err)?;
        if let Some(out) = delete_due(&tx, "departments", id, version)? {
            return Ok(out);
        }
        if count(&tx, "SELECT COUNT(*) FROM teams WHERE department = ?1", id)? > 0 {
            return Ok(TeamWrite::DepartmentBusy);
        }
        if uses_naming(&tx, UsedBy::Department(id))? {
            return Ok(TeamWrite::UseNamed);
        }
        let Some(raw) = get_department(&tx, id)? else { return Ok(TeamWrite::NotFound) };
        tx.execute("DELETE FROM departments WHERE id = ?1", [id]).map_err(db_err)?;
        let n = NewRow { target_id: id.to_string(), rev_before: Some(i64::from(version)), outcome: Some(raw.hash()), ..template.clone() };
        let tx = audit(tx, &n, s)?;
        commit(tx, s)?;
        Ok(TeamWrite::Deleted { department: None })
    }

    /// Every Đội, oldest first, each row parsed on its own, and the records of the agents they name, each distinct id read once under the same lock.
    pub(in crate::host) fn teams_read(&self) -> Result<Listed<TeamRow>, String> {
        let c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        let mut st = c.prepare(&format!("SELECT {TEAM_COLUMNS} FROM teams ORDER BY rowid")).map_err(db_err)?;
        // a row that does not read at all (a blob where a text is, a version below 0) is an unreadable entry, never a failed list
        let raws = st.query_map([], |r| Ok(raw_team(r).map_err(|_| unreadable_of(r)))).map_err(db_err)?.collect::<Result<Vec<_>, _>>().map_err(db_err)?;
        let (mut rows, mut unreadable) = (Vec::new(), Vec::new());
        for raw in raws {
            match raw.and_then(RawTeam::parse) {
                Ok(r) => rows.push(r),
                Err(u) => unreadable.push(u),
            }
        }
        let ids: BTreeSet<String> = rows.iter().flat_map(|r| r.members.iter().chain(std::iter::once(&r.lead)).cloned()).collect();
        let agents = reads_in(&c, &ids.into_iter().collect::<Vec<_>>())?;
        Ok(Listed { rows, unreadable, agents })
    }

    pub(in crate::host) fn departments_read(&self) -> Result<Listed<DepartmentRow>, String> {
        let c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        let mut st = c.prepare(&format!("SELECT {DEPARTMENT_COLUMNS} FROM departments ORDER BY rowid")).map_err(db_err)?;
        let raws = st.query_map([], |r| Ok(raw_department(r).map_err(|_| unreadable_of(r)))).map_err(db_err)?.collect::<Result<Vec<_>, _>>().map_err(db_err)?;
        let (mut rows, mut unreadable) = (Vec::new(), Vec::new());
        for raw in raws {
            match raw.and_then(RawDepartment::parse) {
                Ok(r) => rows.push(r),
                Err(u) => unreadable.push(u),
            }
        }
        let ids: BTreeSet<String> = rows.iter().map(|r| r.lead.clone()).collect();
        let agents = reads_in(&c, &ids.into_iter().collect::<Vec<_>>())?;
        Ok(Listed { rows, unreadable, agents })
    }
}
