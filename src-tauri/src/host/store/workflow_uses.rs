//! The workflow uses in the store (V2-4, IKE-340, docs/v2-agent-definitions-spec.md 18.2): the rows of `workflow_uses` and the writes of them. A use
//! names its department, an Đội and an ikeTerm workflow by text (no foreign key); an ikeTerm use holds its approved folders as a sorted JSON list of
//! the canonical folders, a repo use holds a repo id and a file name as labels. `''` is "none" in the four optional columns so the UNIQUE index holds.
//!
//! The store checks nothing of a text's shape or a folder: that is `tasks/workflow_uses.rs`'s, before any lock. It checks what needs the store: the
//! links, the uniqueness, the count and the version, twice for a write that is due (`use_check` with no write, so a refusal or a save that changes
//! nothing never asks the key store, and inside the write's own transaction, which is the authority).
//!
//! A row is read with its caps applied again: a row that breaks one is unreadable and has no folder, so no list longer than 4 is ever made canonical.
//! No file is read here and no path is compared: the start re-reads a use by id and version only (`use_held_in`).
use super::agent_defs::audit;
use super::audit::commit;
use super::items::items_naming;
use super::teams::{department_exists_in, team_department_in};
use super::*;
use crate::host::audit::{NewRow, Signer};
use crate::host_proto::{WorkflowUseSave, USES_MAX, USE_FILE_NAME_MAX, USE_FOLDERS_MAX, USE_FOLDER_MAX};
use serde_json::json;
use std::collections::BTreeSet;

/// What a start that names a use is answered when the use is not the one it read (saved or deleted since, or not of an ikeTerm workflow): the
/// engine reads it back by equality and answers with the stale text.
pub(in crate::host) const USE_CHANGED: &str = "workflow use changed";

/// A use as it is stored, the folders parsed. An ikeTerm use has `workflow` and at least one folder; a repo use has `repo_id` and `file_name`.
#[derive(Clone, Debug, PartialEq)]
pub(in crate::host) struct UseRow {
    pub id: String,
    pub version: u32,
    pub department: String,
    pub team: Option<String>,
    pub workflow: Option<String>,
    pub folders: Vec<String>,
    pub repo_id: Option<String>,
    pub file_name: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

/// What a write or a check did. Only `Written` and `Deleted` changed anything.
#[derive(Debug, PartialEq)]
pub(in crate::host) enum UseWrite {
    Written(UseRow),
    /// The request holds what the use holds, with the version the client saw: nothing is written.
    Unchanged(UseRow),
    /// The use is gone; `department` is the one its row named, for the event.
    Deleted { department: String },
    NotFound,
    Stale,
    /// Another use has the same department, workflow (or repo id and file name) and Đội.
    Taken,
    /// A create, and `USES_MAX` uses are kept already.
    Full,
    NoDepartment,
    NoTeam,
    /// An Đội that exists and is not of the use's department.
    TeamElsewhere,
    NoWorkflow,
    /// A delete of a use that a Việc's typed assignee names (V2-5, Q24).
    ItemNamed,
}

/// What a use is named by, for the guards of a delete or a move of a department or an Đội (Q21).
pub(in crate::host) enum UsedBy<'a> {
    Department(&'a str),
    Team(&'a str),
}

/// What a start reads of a use: no row, a row that does not read (it has no folder, so the start refuses it as outside), or the row.
pub(in crate::host) enum StartRead {
    NoRow,
    Unreadable,
    Row(Box<UseRow>),
}

/// What a list read: the rows that parse, the ones that do not (by id and version), and the ikeTerm workflow ids of the good rows that no workflow
/// has now.
pub(in crate::host) struct UsesListed {
    pub rows: Vec<UseRow>,
    pub unreadable: Vec<RecordRef>,
    pub gone: BTreeSet<String>,
}

/// A save that passed every check and is to be written: the version it changes (none for a create).
#[derive(Debug, PartialEq)]
struct Due {
    before: Option<u32>,
}

const COLUMNS: &str = "id, version, department, team, workflow, folders, repo, file_name, created_at, updated_at";

/// A row as the columns hold it: the folder list is text still.
struct Raw {
    id: String,
    version: i64,
    department: String,
    team: String,
    workflow: String,
    folders: String,
    repo: String,
    file_name: String,
    created_at: String,
    updated_at: String,
}

/// The records of one id, of either kind: a workflow is a stage chain or a graph.
const HELD_COUNT: &str = "SELECT COUNT(*) FROM (SELECT id FROM wf_workflows UNION ALL SELECT id FROM wf_graphs) WHERE id = ?1";

/// A column as text. One that is not text (a blob, a number) reads as empty, so the row is an unreadable one and never a failed read.
fn text(r: &Row, i: usize) -> String {
    match r.get_ref(i) {
        Ok(rusqlite::types::ValueRef::Text(t)) => String::from_utf8_lossy(t).into_owned(),
        _ => String::new(),
    }
}

fn raw(r: &Row) -> rusqlite::Result<Raw> {
    Ok(Raw { id: text(r, 0), version: r.get(1).unwrap_or(-1), department: text(r, 2), team: text(r, 3), workflow: text(r, 4), folders: text(r, 5), repo: text(r, 6), file_name: text(r, 7), created_at: text(r, 8), updated_at: text(r, 9) })
}

/// The version a client can name for a stored one: itself, or 0 when the column holds what a `u32` cannot. No row is written at version 0, so a
/// delete by 0 can only be of such a row, and it is the way to remove it.
fn seen(v: i64) -> u32 {
    u32::try_from(v).unwrap_or(0)
}

fn none_if_empty(s: &str) -> Option<String> {
    (!s.is_empty()).then(|| s.to_string())
}

impl Raw {
    /// The row with its caps applied, or what a list answers for one that does not read: its id and the version as far as it reads.
    fn parse(self) -> Result<UseRow, RecordRef> {
        let bad = |s: &Raw| RecordRef { id: s.id.clone(), version: seen(s.version) };
        let Ok(version) = u32::try_from(self.version) else { return Err(bad(&self)) };
        let Ok(folders) = serde_json::from_str::<Vec<String>>(&self.folders) else { return Err(bad(&self)) };
        let kind_ok = match (self.workflow.is_empty(), self.repo.is_empty()) {
            // an ikeTerm use: a workflow, 1 to 4 folders, no file name
            (false, true) => !folders.is_empty() && self.file_name.is_empty(),
            // a repo use: a repo id and a file name, no folder
            (true, false) => folders.is_empty() && !self.file_name.is_empty() && self.file_name.len() <= USE_FILE_NAME_MAX,
            _ => false,
        };
        if !kind_ok || self.department.is_empty() || folders.len() > USE_FOLDERS_MAX || folders.iter().any(|f| f.len() > USE_FOLDER_MAX) {
            return Err(bad(&self));
        }
        Ok(UseRow { id: self.id, version, department: self.department, team: none_if_empty(&self.team), workflow: none_if_empty(&self.workflow), folders, repo_id: none_if_empty(&self.repo), file_name: none_if_empty(&self.file_name), created_at: self.created_at, updated_at: self.updated_at })
    }

    /// The hash of the audit row: the id, the version, the kind, the workflow reference (the workflow id, or the repo id and the file name), the department
    /// and the Đội. No folder is in it: a guessable home path would be confirmable from the audit table. Read from the columns as text, so a row that
    /// does not parse has one too.
    fn hash(&self, version: u32) -> String {
        hash_of(&self.id, version, &self.workflow, &self.repo, &self.file_name, &self.department, &self.team)
    }
}

fn hash_of(id: &str, version: u32, workflow: &str, repo: &str, file_name: &str, department: &str, team: &str) -> String {
    let (kind, reference) = if repo.is_empty() { ("iketerm", json!(workflow)) } else { ("repo", json!({ "repo": repo, "file": file_name })) };
    let v = json!({ "id": id, "version": version, "kind": kind, "workflow": reference, "department": department, "team": team });
    <sha2::Sha256 as sha2::Digest>::digest(v.to_string().as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

fn get(c: &Connection, id: &str) -> Result<Option<Raw>, String> {
    c.query_row(&format!("SELECT {COLUMNS} FROM workflow_uses WHERE id = ?1"), [id], raw).optional().map_err(db_err)
}

fn next_version(before: Option<u32>) -> Result<u32, String> {
    before.map_or(Ok(1), |v| v.checked_add(1).ok_or_else(|| "host.db: the version of the use cannot grow".to_string()))
}

fn folders_text(folders: &[String]) -> Result<String, String> {
    serde_json::to_string(folders).map_err(|e| format!("host.db: {e}"))
}

fn count(c: &Connection, sql: &str, p: impl rusqlite::Params) -> Result<i64, String> {
    c.query_row(sql, p, |r| r.get(0)).map_err(db_err)
}

/// The part of 18.2's order that reads the store: the links, the uniqueness, the count of a create, the row and its version of a change, and "equal to the
/// stored content". `Err` inside is the outcome, `Ok` is a save to write. `folders` are the canonical sorted folders the caller made. Run twice for a write.
fn check_in(c: &Connection, req: &WorkflowUseSave, folders: &[String]) -> Result<Result<Due, UseWrite>, String> {
    if !department_exists_in(c, &req.department)? {
        return Ok(Err(UseWrite::NoDepartment));
    }
    if let Some(t) = &req.team {
        match team_department_in(c, t)? {
            None => return Ok(Err(UseWrite::NoTeam)),
            Some(d) if d.as_deref() != Some(req.department.as_str()) => return Ok(Err(UseWrite::TeamElsewhere)),
            Some(_) => {}
        }
    }
    if let Some(w) = &req.workflow
        && count(c, HELD_COUNT, [w])? == 0
    {
        return Ok(Err(UseWrite::NoWorkflow));
    }
    let (team, workflow, repo, file) = (req.team.as_deref().unwrap_or(""), req.workflow.as_deref().unwrap_or(""), req.repo_id.as_deref().unwrap_or(""), req.file_name.as_deref().unwrap_or(""));
    if count(c, "SELECT COUNT(*) FROM workflow_uses WHERE department = ?1 AND workflow = ?2 AND repo = ?3 AND file_name = ?4 AND team = ?5 AND id != ?6", params![req.department, workflow, repo, file, team, req.id])? > 0 {
        return Ok(Err(UseWrite::Taken));
    }
    let create = req.id.is_empty();
    if create {
        if count(c, "SELECT COUNT(*) FROM workflow_uses", [])? >= USES_MAX as i64 {
            return Ok(Err(UseWrite::Full));
        }
    } else {
        let Some(s) = get(c, &req.id)? else { return Ok(Err(UseWrite::NotFound)) };
        if seen(s.version) != req.version {
            return Ok(Err(UseWrite::Stale));
        }
        let same = s.department == req.department && s.team == team && s.workflow == workflow && s.repo == repo && s.file_name == file && serde_json::from_str::<Vec<String>>(&s.folders).is_ok_and(|f| f == folders);
        if same && let Ok(row) = s.parse() {
            return Ok(Err(UseWrite::Unchanged(row)));
        }
    }
    Ok(Ok(Due { before: (!create).then_some(req.version) }))
}

/// Why a delete of `id` at `version` is not due: `NotFound`, or `Stale` when the stored version is not the one seen. The version column only is read.
fn delete_due(c: &Connection, id: &str, version: u32) -> Result<Option<UseWrite>, String> {
    let stored = c.query_row("SELECT version FROM workflow_uses WHERE id = ?1", [id], |r| r.get::<_, i64>(0).or(Ok(-1))).optional().map_err(db_err)?;
    Ok(match stored {
        None => Some(UseWrite::NotFound),
        Some(v) if seen(v) != version => Some(UseWrite::Stale),
        Some(_) => None,
    })
}

/// Whether a use names a department or an Đội. Used by the guards of V2-3's deletes and of an Đội's move, in the transaction they run in.
pub(in crate::host) fn uses_naming(c: &Connection, by: UsedBy) -> Result<bool, String> {
    let (sql, id) = match by {
        UsedBy::Department(id) => ("SELECT COUNT(*) FROM workflow_uses WHERE department = ?1", id),
        UsedBy::Team(id) => ("SELECT COUNT(*) FROM workflow_uses WHERE team = ?1", id),
    };
    Ok(count(c, sql, [id])? > 0)
}

/// What a use is, for the typed assignee of a Việc (V2-5): the one row, its kind and the name its Việc text is made of. A use has no name of its own: an
/// ikeTerm use is named by its workflow, a repo use by its file name.
pub(in crate::host) enum UseLabel {
    NoRow,
    /// A row that does not read, by the caps and shapes of a list.
    Unreadable,
    /// An ikeTerm use. `workflow_name` is `None` when no workflow has the use's id now, or its name is not text.
    Iketerm { workflow_name: Option<String> },
    Repo { file_name: String },
}

/// The one read of a use for the typed assignee: the row as a list reads it, and for an ikeTerm use the workflow's name, read leniently from
/// `wf_workflows.name`. Nothing is written and no folder is returned.
pub(in crate::host) fn use_label_in(c: &Connection, id: &str) -> Result<UseLabel, String> {
    let Some(r) = get(c, id)? else { return Ok(UseLabel::NoRow) };
    let Ok(u) = r.parse() else { return Ok(UseLabel::Unreadable) };
    match (u.workflow, u.file_name) {
        (Some(w), _) => {
            let name = c
                .query_row("SELECT name FROM wf_workflows WHERE id = ?1 UNION ALL SELECT name FROM wf_graphs WHERE id = ?1", [&w], |r| Ok(cell_text(r, 0).flatten()))
                .optional()
                .map_err(db_err)?
                .flatten();
            Ok(UseLabel::Iketerm { workflow_name: name })
        }
        (None, Some(file_name)) => Ok(UseLabel::Repo { file_name }),
        (None, None) => Ok(UseLabel::Unreadable),
    }
}

/// A start's re-read inside the run's own transaction: the use is still at `version` and is an ikeTerm use. It returns the department and the Đội to copy
/// into the run. Nothing but the id, the version and the kind is read, and no path.
pub(in crate::host) fn use_held_in(c: &Connection, id: &str, version: u32) -> Result<(String, Option<String>), String> {
    let row = c.query_row("SELECT version, department, team, workflow FROM workflow_uses WHERE id = ?1", [id], |r| Ok((r.get::<_, i64>(0).unwrap_or(-1), text(r, 1), text(r, 2), text(r, 3)))).optional().map_err(db_err)?;
    match row {
        Some((v, department, team, workflow)) if seen(v) == version && v >= 0 && !workflow.is_empty() => Ok((department, none_if_empty(&team))),
        _ => Err(USE_CHANGED.to_string()),
    }
}

impl Store {
    /// The check of a save, with no write: `None` when the save is to be written, else why it is not (a refusal, or `Unchanged`).
    pub(in crate::host) fn use_check(&self, req: &WorkflowUseSave, folders: &[String]) -> Result<Option<UseWrite>, String> {
        let c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        Ok(check_in(&c, req, folders)?.err())
    }

    /// One transaction: the checks again, then the row and its audit row. `template` holds the kind, the actor and the decider; the target id, the versions
    /// and the hash of the content are set here.
    pub(in crate::host) fn use_save(&self, req: &WorkflowUseSave, folders: &[String], s: &Signer, template: &NewRow) -> Result<UseWrite, String> {
        let mut c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        let tx = c.transaction().map_err(db_err)?;
        let due = match check_in(&tx, req, folders)? {
            Ok(d) => d,
            Err(out) => return Ok(out),
        };
        let (team, workflow, repo, file) = (req.team.as_deref().unwrap_or(""), req.workflow.as_deref().unwrap_or(""), req.repo_id.as_deref().unwrap_or(""), req.file_name.as_deref().unwrap_or(""));
        let (folders_text, now) = (folders_text(folders)?, now_iso());
        let after = next_version(due.before)?;
        let id = match due.before {
            None => {
                let id = new_id("wu")?;
                tx.execute(
                    "INSERT INTO workflow_uses (id, version, department, team, workflow, folders, repo, file_name, created_at, updated_at) VALUES (?1, 1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)",
                    params![id, req.department, team, workflow, folders_text, repo, file, now],
                )
                .map_err(db_err)?;
                id
            }
            Some(seen) => {
                let changed = tx
                    .execute(
                        "UPDATE workflow_uses SET version = version + 1, department = ?3, team = ?4, workflow = ?5, folders = ?6, repo = ?7, file_name = ?8, updated_at = ?9 WHERE id = ?1 AND version = ?2",
                        params![req.id, seen, req.department, team, workflow, folders_text, repo, file, now],
                    )
                    .map_err(db_err)?;
                if changed == 0 {
                    return Ok(UseWrite::Stale);
                }
                req.id.clone()
            }
        };
        let n = NewRow { target_id: id.clone(), rev_before: due.before.map(i64::from), rev_after: Some(i64::from(after)), outcome: Some(hash_of(&id, after, workflow, repo, file, &req.department, team)), ..template.clone() };
        let tx = audit(tx, &n, s)?;
        let row = get(&tx, &id)?.and_then(|r| r.parse().ok()).ok_or_else(|| "host.db: the use just written is not there".to_string())?;
        commit(tx, s)?;
        Ok(UseWrite::Written(row))
    }

    /// The check of a delete, with no write: `None` when it is due. It reads the version only, so the key store is asked only for a delete that is made.
    pub(in crate::host) fn use_delete_check(&self, id: &str, version: u32) -> Result<Option<UseWrite>, String> {
        let c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(out) = delete_due(&c, id, version)? {
            return Ok(Some(out));
        }
        Ok(items_naming(&c, "use", id)?.then_some(UseWrite::ItemNamed))
    }

    /// A delete from the version the client saw, checked again in its own transaction. The folder list is never parsed, so a row that does not parse
    /// is deleted too. Only a Việc whose typed assignee names the use stops it (V2-5, Q24); nothing else is checked, whatever the use's runs and links.
    pub(in crate::host) fn use_delete(&self, id: &str, version: u32, s: &Signer, template: &NewRow) -> Result<UseWrite, String> {
        let mut c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        let tx = c.transaction().map_err(db_err)?;
        if let Some(out) = delete_due(&tx, id, version)? {
            return Ok(out);
        }
        if items_naming(&tx, "use", id)? {
            return Ok(UseWrite::ItemNamed);
        }
        let Some(r) = get(&tx, id)? else { return Ok(UseWrite::NotFound) };
        tx.execute("DELETE FROM workflow_uses WHERE id = ?1", [id]).map_err(db_err)?;
        let n = NewRow { target_id: id.to_string(), rev_before: Some(i64::from(version)), outcome: Some(r.hash(version)), ..template.clone() };
        let tx = audit(tx, &n, s)?;
        commit(tx, s)?;
        Ok(UseWrite::Deleted { department: r.department })
    }

    /// Every use, oldest first, each row parsed on its own with its caps, and the workflow ids that no workflow has now, each distinct id read once.
    pub(in crate::host) fn uses_read(&self) -> Result<UsesListed, String> {
        let c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        let mut st = c.prepare(&format!("SELECT {COLUMNS} FROM workflow_uses ORDER BY rowid")).map_err(db_err)?;
        let raws = st.query_map([], raw).map_err(db_err)?.collect::<Result<Vec<_>, _>>().map_err(db_err)?;
        let (mut rows, mut unreadable) = (Vec::new(), Vec::new());
        for r in raws {
            match r.parse() {
                Ok(r) => rows.push(r),
                Err(u) => unreadable.push(u),
            }
        }
        let ids: BTreeSet<&String> = rows.iter().filter_map(|r| r.workflow.as_ref()).collect();
        let mut gone = BTreeSet::new();
        for id in ids {
            if count(&c, HELD_COUNT, [id])? == 0 {
                gone.insert(id.clone());
            }
        }
        Ok(UsesListed { rows, unreadable, gone })
    }

    /// What a start reads of the use it names: one lock, let go at once.
    pub(in crate::host) fn use_start_read(&self, id: &str) -> Result<StartRead, String> {
        let c = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        Ok(match get(&c, id)? {
            None => StartRead::NoRow,
            Some(r) => r.parse().map_or(StartRead::Unreadable, |u| StartRead::Row(Box::new(u))),
        })
    }
}
