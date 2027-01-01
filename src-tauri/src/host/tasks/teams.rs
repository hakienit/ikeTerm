//! The Đội and the departments on the host (V2-3, IKE-339, docs/v2-agent-definitions-spec.md sections 15 and 16): the six commands `team.list|save|delete`
//! and `department.list|save|delete`. A record holds agent definition ids and nothing else of an agent: a lead is data and a proposer in later
//! steps, never a decider. Every command takes the proven Desktop (`item_check`) and nothing here reads or builds another kind of decider.
//!
//! Three rules hold here and are held by scan tests in `agent_defs_tests.rs`:
//! - Nothing here starts work (AC100), and nothing on the run path reads these records (AC101).
//! - The names of the records and the store functions are named in the files of this feature only (AC99).
//! - No decision call and no decider is named here: a decision path takes a decider as a text, and none is made from a lead.
//!
//! The event log gets ids, versions and the decider's fingerprint only (and an Đội's department id). The audit row holds the same and the hash of the
//! whole content. No name, description, repo id or member id is in an event, a row, a log line or an error (AC104). All four kinds of row are of the
//! closing class (they open no power), so none is refused because the audit key cannot be used.
use super::agent_defs::holds_secret;
use super::*;
use crate::host::audit::NewRow;
use crate::host::store::teams::{DepartmentRow, Listed, Named, Off, TeamRow, TeamWrite};
use crate::host::store::AgentRead;
use crate::lang::tr;
use std::collections::BTreeMap;

#[cfg(test)]
#[path = "teams_tests.rs"]
mod tests;

/// Tests: a function that runs between the pre-check and the write of a save (AC91). The commands keep nothing else in memory.
#[cfg(test)]
#[derive(Default)]
pub(super) struct TeamsState {
    after_check: Mutex<Option<Arc<dyn Fn() + Send + Sync>>>,
}

#[cfg(test)]
impl TeamsState {
    pub(super) fn set_after_check(&self, f: Option<Arc<dyn Fn() + Send + Sync>>) {
        *self.after_check.lock().unwrap_or_else(|e| e.into_inner()) = f;
    }

    fn run_after_check(&self) {
        let f = self.after_check.lock().unwrap_or_else(|e| e.into_inner()).clone();
        if let Some(f) = f {
            f();
        }
    }
}

fn invalid(vi: &str, en: &str) -> ErrorBody {
    err(ErrorCode::InvalidArgs, tr(vi, en))
}

/// The word of a field in a refusal; the lead of a department is the person at its head.
fn field_word(f: TeamField, department: bool) -> String {
    match f {
        TeamField::Name => tr("tên", "name"),
        TeamField::Description => tr("mô tả", "description"),
        TeamField::Lead if department => tr("người đứng đầu", "lead"),
        TeamField::Lead => tr("trưởng nhóm", "lead"),
        TeamField::Members => tr("thành viên", "members"),
        TeamField::Repos => tr("repo", "repos"),
    }
}

/// The text of a refusal by shape (16.4 step 3). One match with no `_` arm, so a new reason does not build until it has a text. No text echoes a
/// field's content.
pub(super) fn shape_error(s: TeamShape, department: bool) -> ErrorBody {
    match s {
        TeamShape::IdVersion => invalid("lệnh này cần id cùng phiên bản đã xem, hoặc không id với phiên bản 0", "a change names the id and the version seen; a create names neither"),
        TeamShape::RecordId => invalid("id không phải do host này tạo", "the id is not one this host made"),
        TeamShape::DepartmentId => invalid("phòng ban phải là một id hợp lệ", "the department must be a valid id"),
        TeamShape::Name => invalid(&format!("tên dài 1 đến {TEAM_NAME_MAX} byte"), &format!("a name is 1 to {TEAM_NAME_MAX} bytes")),
        TeamShape::Description => invalid(&format!("mô tả dài tối đa {TEAM_DESCRIPTION_MAX} byte"), &format!("a description is at most {TEAM_DESCRIPTION_MAX} bytes")),
        TeamShape::Control(f) => err(ErrorCode::InvalidArgs, tr(format!("có ký tự điều khiển trong {}", field_word(f, department)), format!("{} holds a control character", field_word(f, department)))),
        TeamShape::LeadMissing => invalid("cần một trưởng nhóm", "a lead is required"),
        TeamShape::TooManyMembers => invalid(&format!("có tối đa {TEAM_MEMBERS_MAX} thành viên"), &format!("at most {TEAM_MEMBERS_MAX} members")),
        TeamShape::TooManyRepos => invalid(&format!("có tối đa {TEAM_REPOS_MAX} repo"), &format!("at most {TEAM_REPOS_MAX} repos")),
        TeamShape::NotAgentId(f, n) => err(ErrorCode::InvalidArgs, tr(format!("{} (mục {n}) không đúng dạng mã agent", field_word(f, department)), format!("{} (item {n}) is not an agent id", field_word(f, department)))),
        TeamShape::NotRepoId(n) => err(ErrorCode::InvalidArgs, tr(format!("repo (mục {n}) không đúng dạng mã repo"), format!("repo (item {n}) is not a repo id"))),
    }
}

/// The text of a name or a description that holds a secret: the field, never the text.
fn secret_error(f: TeamField, department: bool) -> ErrorBody {
    let w = field_word(f, department);
    err(
        ErrorCode::InvalidArgs,
        tr(format!("{w} có địa chỉ kèm tên người dùng, mã truy cập hoặc khóa riêng: hãy bỏ phần đó đi"), format!("{w} holds an address with a user part, an access value or a private key: take it out")),
    )
}

/// What a check or a write that did not write answers. `Written`, `Unchanged` and `Deleted` are answered by the callers and are an internal error here.
fn write_error<R>(w: TeamWrite<R>, department: bool) -> ErrorBody {
    match w {
        TeamWrite::Agent(Named { field, item }, Off::Missing) => err(ErrorCode::NotFound, tr(format!("{} (mục {item}) không phải định nghĩa agent", field_word(field, department)), format!("{} (item {item}) is not an agent definition", field_word(field, department)))),
        TeamWrite::Agent(Named { field, item }, Off::NotAvailable) => err(
            ErrorCode::InvalidArgs,
            tr(
                format!("{} (mục {item}) chưa Sẵn sàng; hãy thay hoặc gỡ agent này rồi lưu lại", field_word(field, department)),
                format!("{} (item {item}) is not available; replace or remove this agent and save again", field_word(field, department)),
            ),
        ),
        TeamWrite::NameTaken => err(ErrorCode::Exists, tr("đã có một Đội (hoặc phòng ban) mang tên này", "an Đội (or a department) has this name already")),
        TeamWrite::Full if department => invalid(&format!("có tối đa {DEPARTMENTS_MAX} phòng ban"), &format!("there are at most {DEPARTMENTS_MAX} departments")),
        TeamWrite::Full => invalid(&format!("có tối đa {TEAMS_MAX} Đội"), &format!("there are at most {TEAMS_MAX} Đội")),
        TeamWrite::NoDepartment => err(ErrorCode::NotFound, tr("không có phòng ban này", "there is no such department")),
        TeamWrite::DepartmentBusy => err(ErrorCode::Exists, tr("phòng ban còn Đội; hãy chuyển các Đội đi trước", "the department still has Đội; move them first")),
        TeamWrite::ItemNamed => super::items::still_assigned(),
        TeamWrite::UseNamed => err(ErrorCode::Exists, tr("còn cách dùng quy trình trỏ tới mục này; hãy xóa chúng trước", "a use still names this; delete the use first")),
        TeamWrite::Stale => err(ErrorCode::Exists, tr("Đội (hoặc phòng ban) đã đổi; hãy xem lại", "the Đội (or department) changed; look again")),
        TeamWrite::NotFound if department => err(ErrorCode::NotFound, tr("không có phòng ban này", "there is no such department")),
        TeamWrite::NotFound => err(ErrorCode::NotFound, tr("không có Đội này", "there is no such Đội")),
        TeamWrite::Written(_) | TeamWrite::Unchanged(_) | TeamWrite::Deleted { .. } => err(ErrorCode::Internal, "host.db: a write answered where a refusal was expected"),
    }
}

/// What each id is now, from the records read: the state word as stored, and `unreadable` for a state word the host does not know, an `enforced`
/// that does not parse, and an id with no record (only SQL can make the last two).
fn states_of<'a>(reads: &[AgentRead], ids: impl Iterator<Item = &'a String>) -> BTreeMap<String, MemberState> {
    ids.map(|id| {
        let now = reads.iter().find(|r| &r.role == id).and_then(AgentRead::state_now).and_then(|s| MemberState::parse(s.as_str()));
        (id.clone(), now.unwrap_or(MemberState::Unreadable))
    })
    .collect()
}

fn team_of(row: TeamRow, reads: &[AgentRead]) -> Team {
    let states = states_of(reads, row.members.iter().chain(std::iter::once(&row.lead)));
    Team { id: row.id, version: row.version, name: row.name, description: row.description, lead: row.lead, members: row.members, repos: row.repos, department: row.department, created_at: row.created_at, updated_at: row.updated_at, states }
}

fn department_of(row: DepartmentRow, reads: &[AgentRead]) -> Department {
    let states = states_of(reads, std::iter::once(&row.lead));
    Department { id: row.id, version: row.version, name: row.name, description: row.description, lead: row.lead, repos: row.repos, created_at: row.created_at, updated_at: row.updated_at, states }
}

impl Tasks {
    /// The ids of the Đội that `team` takes by the repo ids they list, and of the departments that list no repo.
    pub(super) fn unit_ids(&self, mut team: impl FnMut(&[String]) -> bool) -> Result<(HashSet<String>, HashSet<String>), ErrorBody> {
        let teams = self.store.teams_read().map_err(from_store)?.rows.into_iter().filter(|t| team(&t.repos)).map(|t| t.id).collect();
        let departments = self.store.departments_read().map_err(from_store)?.rows.into_iter().filter(|d| d.repos.is_empty()).map(|d| d.id).collect();
        Ok((teams, departments))
    }

    /// For the bot's options: the id of every Đội that reads, and whether one does not.
    pub(super) fn bot_team_ids(&self) -> Result<(Vec<String>, bool), ErrorBody> {
        let listed = self.store.teams_read().map_err(from_store)?;
        Ok((listed.rows.into_iter().map(|t| t.id).collect(), !listed.unreadable.is_empty()))
    }

    fn team_view(&self, row: TeamRow) -> Result<Team, ErrorBody> {
        let ids: Vec<String> = row.members.iter().chain(std::iter::once(&row.lead)).cloned().collect();
        let reads = self.store.agent_reads(&ids).map_err(from_store)?;
        Ok(team_of(row, &reads))
    }

    fn department_view(&self, row: DepartmentRow) -> Result<Department, ErrorBody> {
        let reads = self.store.agent_reads(std::slice::from_ref(&row.lead)).map_err(from_store)?;
        Ok(department_of(row, &reads))
    }

    pub fn team_list(&self, by: &ItemDecider) -> Result<TeamsOk, ErrorBody> {
        self.item_check(by, false)?;
        let Listed { rows, unreadable, agents } = self.store.teams_read().map_err(from_store)?;
        Ok(TeamsOk { teams: rows.into_iter().map(|r| team_of(r, &agents)).collect(), unreadable })
    }

    pub fn department_list(&self, by: &ItemDecider) -> Result<DepartmentsOk, ErrorBody> {
        self.item_check(by, false)?;
        let Listed { rows, unreadable, agents } = self.store.departments_read().map_err(from_store)?;
        Ok(DepartmentsOk { departments: rows.into_iter().map(|r| department_of(r, &agents)).collect(), unreadable })
    }

    /// Creates an Đội (`version` 0, no id) or changes one from the version the client saw. In order (15.3): the decider; the shape; the secret check;
    /// the lead among the members; then the store's checks of the agents that are new in this save, the name, the count, the department and the
    /// version, with no write and no key (a save that changes nothing answers here); then, only when a write is due, the key and one transaction that
    /// runs the same checks again and writes the row with its audit row.
    pub fn team_save(&self, a: &TeamSave, by: &ItemDecider) -> Result<Team, ErrorBody> {
        self.item_check(by, false)?;
        let req = a.clone().normalized();
        req.shape().map_err(|e| shape_error(e, false))?;
        for (field, text) in [(TeamField::Name, &req.name), (TeamField::Description, &req.description)] {
            if holds_secret(text) {
                return Err(secret_error(field, false));
            }
        }
        if !req.members.contains(&req.lead) {
            return Err(invalid("trưởng nhóm phải nằm trong danh sách thành viên", "the lead must be one of the members"));
        }
        if let Some(out) = self.store.team_check(&req).map_err(from_store)? {
            return match out {
                TeamWrite::Unchanged(row) => self.team_view(row),
                other => Err(write_error(other, false)),
            };
        }
        #[cfg(test)]
        self.teams.run_after_check();
        let s = self.stop_signer();
        let template = NewRow::new("team.saved", "desktop", Some(by.id()), "team", "");
        match self.store.team_save(&req, &s, &template).map_err(from_store)? {
            TeamWrite::Written(row) => {
                self.audit_flush(&s);
                let mut data = json!({ "team": row.id, "version": row.version, "decider": by.id() });
                if let Some(d) = &row.department {
                    data["department"] = json!(d);
                }
                let _ = self.log.append(None, "team.saved", data);
                self.team_view(row)
            }
            TeamWrite::Unchanged(row) => self.team_view(row),
            other => Err(write_error(other, false)),
        }
    }

    /// The same for a department: its lead is the one id it names, and it has no department of its own.
    pub fn department_save(&self, a: &DepartmentSave, by: &ItemDecider) -> Result<Department, ErrorBody> {
        self.item_check(by, false)?;
        let req = a.clone().normalized();
        req.shape().map_err(|e| shape_error(e, true))?;
        for (field, text) in [(TeamField::Name, &req.name), (TeamField::Description, &req.description)] {
            if holds_secret(text) {
                return Err(secret_error(field, true));
            }
        }
        if let Some(out) = self.store.department_check(&req).map_err(from_store)? {
            return match out {
                TeamWrite::Unchanged(row) => self.department_view(row),
                other => Err(write_error(other, true)),
            };
        }
        #[cfg(test)]
        self.teams.run_after_check();
        let s = self.stop_signer();
        let template = NewRow::new("department.saved", "desktop", Some(by.id()), "department", "");
        match self.store.department_save(&req, &s, &template).map_err(from_store)? {
            TeamWrite::Written(row) => {
                self.audit_flush(&s);
                let _ = self.log.append(None, "department.saved", json!({ "department": row.id, "version": row.version, "decider": by.id() }));
                self.department_view(row)
            }
            TeamWrite::Unchanged(row) => self.department_view(row),
            other => Err(write_error(other, true)),
        }
    }

    /// Removes an Đội at once, whatever the state of its lead and members: no agent is checked and no list column is parsed.
    pub fn team_delete(&self, a: &RecordDelete, by: &ItemDecider) -> Result<(), ErrorBody> {
        self.item_check(by, false)?;
        a.shape("tm-").map_err(|e| shape_error(e, false))?;
        // the key store is asked only for a delete that is to be made (a gone, stale or busy one never asks it)
        if let Some(out) = self.store.team_delete_check(&a.id, a.version).map_err(from_store)? {
            return Err(write_error(out, false));
        }
        let s = self.stop_signer();
        let template = NewRow::new("team.deleted", "desktop", Some(by.id()), "team", "");
        match self.store.team_delete(&a.id, a.version, &s, &template).map_err(from_store)? {
            TeamWrite::Deleted { department } => {
                self.audit_flush(&s);
                let mut data = json!({ "team": a.id, "version": a.version, "decider": by.id() });
                if let Some(d) = department {
                    data["department"] = json!(d);
                }
                let _ = self.log.append(None, "team.deleted", data);
                Ok(())
            }
            other => Err(write_error(other, false)),
        }
    }

    /// Removes a department that no Đội names.
    pub fn department_delete(&self, a: &RecordDelete, by: &ItemDecider) -> Result<(), ErrorBody> {
        self.item_check(by, false)?;
        a.shape("dp-").map_err(|e| shape_error(e, true))?;
        if let Some(out) = self.store.department_delete_check(&a.id, a.version).map_err(from_store)? {
            return Err(write_error(out, true));
        }
        let s = self.stop_signer();
        let template = NewRow::new("department.deleted", "desktop", Some(by.id()), "department", "");
        match self.store.department_delete(&a.id, a.version, &s, &template).map_err(from_store)? {
            TeamWrite::Deleted { .. } => {
                self.audit_flush(&s);
                let _ = self.log.append(None, "department.deleted", json!({ "department": a.id, "version": a.version, "decider": by.id() }));
                Ok(())
            }
            other => Err(write_error(other, true)),
        }
    }
}
