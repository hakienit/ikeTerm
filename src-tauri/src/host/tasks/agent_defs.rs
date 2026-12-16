//! Agent definitions on the host (V2-1, IKE-336, docs/v2-agent-definitions-spec.md 12.5 and 12.6): the record beside a Role (a version the host
//! raises, an availability only the proven Desktop changes, the bound fields and six stored-only ones), its three commands, and the one path of the
//! content hash a standing approval binds.
//!
//! Three rules hold here and are held by scan tests in `agent_defs_tests.rs`:
//! - Nothing here starts work: no start function is named in this file or in `store/agent_defs.rs` (AC25).
//! - Nothing reads a stored-only field in V2: the types that hold them are named in this file, `store/agent_defs.rs`, `server.rs` and the tests
//!   only (AC34).
//! - The hash has one path: `content_of` is private and every caller goes through `content_now`, which loads the in-force records first.
//!
//! The event log gets ids, versions, states and the decider (the key's fingerprint, an id) only; the audit row holds the same and the hash of the
//! bound fields. No text of a field, no tool name and no model name is in an event, a row, a log line or an error (AC21).
use super::*;
use crate::host::audit::{Class, NewRow, Signer};
use crate::host::store::{AgentDefRow, DefDelete, DefPatch, DefWrite};
use crate::host::workflow::plain_word;
use crate::lang::tr;
use std::collections::BTreeMap;

#[cfg(test)]
#[path = "agent_defs_tests.rs"]
mod tests;

const SYSTEM_PROMPT_MAX: usize = 8 * 1024;
const NOTE_MAX: usize = 2 * 1024;
const RULES_MAX: usize = 16;
/// The record as JSON, limits and notes together (12 KiB, as a Role). The list of records stays under one frame in the worst case: at most 64 records
/// with a Role of this size, and at most `TOMBSTONES_MAX` terminated ones without a Role, each of them only its limits (a terminated record drops
/// its stored-only texts, see `agent_def_move`). The test `the_list_of_the_worst_case_fits_one_frame` holds that.
const RECORD_MAX: usize = 12 * 1024;

fn invalid(vi: &str, en: &str) -> ErrorBody {
    err(ErrorCode::InvalidArgs, tr(vi, en))
}

fn changed() -> ErrorBody {
    err(ErrorCode::Exists, tr("định nghĩa đã đổi; hãy xem lại", "the definition changed; look again"))
}

fn exists() -> ErrorBody {
    err(ErrorCode::Exists, tr("Role này đã có định nghĩa", "this Role has a definition already"))
}

fn no_role() -> ErrorBody {
    err(ErrorCode::NotFound, tr("không có Role này", "there is no such Role"))
}

fn no_def() -> ErrorBody {
    err(ErrorCode::NotFound, tr("Role này chưa có định nghĩa", "this Role has no definition"))
}

fn unreadable() -> ErrorBody {
    err(ErrorCode::Internal, tr("host.db có một định nghĩa không đọc được", "host.db holds a definition it cannot read"))
}

fn not_allowed() -> ErrorBody {
    invalid("agent không đi từ trạng thái này sang trạng thái kia được", "an agent cannot move from this state to that one")
}

fn terminated_text() -> ErrorBody {
    invalid("agent này đã chấm dứt và không đổi được nữa; hãy tạo Role mới với mã khác", "this agent is terminated for good; make a new Role under another id")
}

/// The reason a new Role under a terminated agent's id is refused (decision 9).
fn tombstone() -> ErrorBody {
    invalid("mã này thuộc một agent đã chấm dứt; hãy chọn mã khác", "this id belonged to a terminated agent; pick another id")
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// Pure rules: the one form, the bounds, the secret check, the narrowing and the shown state.

/// One form for one meaning (12.5): line ends first, then the lists sorted and without duplicates, so `[B, A]` and `[A, B]` are one value and one
/// hash. A `RunMode` and a `SkillRef` have no order of their own, so they are sorted by their words.
fn normalize(a: &mut AgentDefSave) {
    let n = &mut a.notes;
    for t in [&mut n.system_prompt, &mut n.memory, &mut n.delegation, &mut n.output_contract, &mut n.evaluation] {
        if t.contains('\r') {
            *t = t.replace("\r\n", "\n");
        }
    }
    n.rules.sort_by(|x, y| (&x.scope, &x.name).cmp(&(&y.scope, &y.name)));
    n.rules.dedup();
    let c = &mut a.limits.ceiling;
    c.modes.sort_by_key(|m| m.as_str());
    c.modes.dedup();
    for l in [&mut c.permission_modes, &mut c.allow, &mut c.deny] {
        l.sort();
        l.dedup();
    }
}

/// A URL with a user part, a token as a query value or a private key block (a PEM block and a PGP private key block both count). It cannot find
/// every secret: the Desktop says under each free-text field not to paste a key or a password.
fn holds_secret(s: &str) -> bool {
    crate::git::hardened::redact(s) != s || s.find("-----BEGIN").is_some_and(|i| s[i..].contains("PRIVATE KEY"))
}

fn text_field(name: &str, t: &str, max: usize) -> Result<(), String> {
    if t.len() > max {
        return Err(tr(format!("{name} dài tối đa {max} byte"), format!("{name} is at most {max} bytes")));
    }
    if t.chars().any(|c| c.is_control() && !matches!(c, '\n' | '\t')) {
        return Err(tr(format!("{name} không có ký tự điều khiển trừ xuống dòng và tab"), format!("{name} has no control character but a line break and a tab")));
    }
    Ok(())
}

/// The bounds and shapes of 12.5 (AC4, AC30, AC31), on a request that `normalize` has already brought to one form. A message names the field and
/// never holds its text. `runtime_known` is whether the host has an adapter of that name.
fn validate_def(a: &AgentDefSave, runtime_known: &dyn Fn(&str) -> bool) -> Result<(), String> {
    let (l, n) = (&a.limits, &a.notes);
    if l.runtime.trim().is_empty() {
        return Err(tr("runtime không được để trống", "the runtime cannot be empty"));
    }
    if !plain_word(&l.runtime) {
        return Err(tr("runtime phải là một từ đơn giản", "the runtime must be a plain word"));
    }
    if !runtime_known(&l.runtime) {
        return Err(tr("host không có runtime này", "the host has no such runtime"));
    }
    // the size and word rules of a Grant, by name; its reading of an empty list is not used (V2-2 composes with "empty means nothing")
    let g = Grant {
        runtimes: vec![l.runtime.clone()],
        modes: l.ceiling.modes.clone(),
        model: l.ceiling.model.clone(),
        permission_modes: l.ceiling.permission_modes.clone(),
        allow: l.ceiling.allow.clone(),
        deny: l.ceiling.deny.clone(),
        limits: LimitsArg { max_turns: l.budget.max_turns, max_budget_usd: l.budget.max_budget_usd, max_seconds: l.budget.max_seconds },
        dirs: vec![],
        gates: vec![],
    };
    crate::host::grant::validate(&g).map_err(|m| tr(format!("trần hoặc ngân sách không hợp lệ: {m}"), format!("the ceiling or the budget is not sound: {m}")))?;
    text_field("notes.systemPrompt", &n.system_prompt, SYSTEM_PROMPT_MAX)?;
    for (name, t) in [("notes.memory", &n.memory), ("notes.delegation", &n.delegation), ("notes.outputContract", &n.output_contract), ("notes.evaluation", &n.evaluation)] {
        text_field(name, t, NOTE_MAX)?;
    }
    if n.rules.len() > RULES_MAX {
        return Err(tr(format!("notes.rules có tối đa {RULES_MAX} mục"), format!("notes.rules has at most {RULES_MAX} entries")));
    }
    if n.rules.iter().any(|r| (r.scope != "iketerm" && r.scope != "global") || !plain_word(&r.name)) {
        return Err(tr("mỗi mục của notes.rules có phạm vi iketerm hoặc global và một tên đơn giản", "each entry of notes.rules has the scope iketerm or global and a plain name"));
    }
    let json = serde_json::to_string(&json!({ "limits": l, "notes": n })).map_err(|e| e.to_string())?;
    if json.len() > RECORD_MAX {
        return Err(tr(format!("định nghĩa dài tối đa {RECORD_MAX} byte"), format!("a definition is at most {RECORD_MAX} bytes")));
    }
    let mut strings: Vec<(&str, &str)> = vec![
        ("notes.systemPrompt", &n.system_prompt),
        ("notes.memory", &n.memory),
        ("notes.delegation", &n.delegation),
        ("notes.outputContract", &n.output_contract),
        ("notes.evaluation", &n.evaluation),
        ("runtime", &l.runtime),
    ];
    strings.extend(l.ceiling.model.iter().map(|m| ("ceiling.model", m.as_str())));
    strings.extend(l.ceiling.permission_modes.iter().map(|m| ("ceiling.permissionModes", m.as_str())));
    strings.extend(l.ceiling.allow.iter().map(|m| ("ceiling.allow", m.as_str())));
    strings.extend(l.ceiling.deny.iter().map(|m| ("ceiling.deny", m.as_str())));
    strings.extend(n.rules.iter().map(|r| ("notes.rules", r.name.as_str())));
    if let Some((name, _)) = strings.iter().find(|(_, s)| holds_secret(s)) {
        return Err(tr(
            format!("{name} có địa chỉ kèm tên người dùng, mã truy cập hoặc khóa riêng: hãy bỏ phần đó đi"),
            format!("{name} holds an address with a user part, an access value or a private key: take it out"),
        ));
    }
    Ok(())
}

fn subset(new: &[String], old: &[String]) -> bool {
    new.iter().all(|x| old.contains(x))
}

/// A limit that is the same or smaller. A limit that was set and is now removed is not.
fn no_larger<T: PartialOrd>(old: &Option<T>, new: &Option<T>) -> bool {
    match (old, new) {
        (None, _) => true,
        (Some(_), None) => false,
        (Some(o), Some(n)) => n <= o,
    }
}

/// True when `new` only narrows `old` (4.2, with the reverse rule of the never-allowed list): tools allowed, permission modes and run modes of the
/// new value are each in the old one, the new never-allowed list holds the old one, every limit is the same or smaller, the ceiling's model is the
/// same or was none, and the runtime is the same. Every other change, a swap of one tool for another included, is a widening.
fn narrows(old: &AgentLimits, new: &AgentLimits) -> bool {
    let (o, n) = (&old.ceiling, &new.ceiling);
    old.runtime == new.runtime
        && n.modes.iter().all(|m| o.modes.contains(m))
        && subset(&n.permission_modes, &o.permission_modes)
        && subset(&n.allow, &o.allow)
        && subset(&o.deny, &n.deny)
        && (o.model == n.model || (o.model.is_none() && n.model.is_some()))
        && no_larger(&old.budget.max_turns, &new.budget.max_turns)
        && no_larger(&old.budget.max_budget_usd, &new.budget.max_budget_usd)
        && no_larger(&old.budget.max_seconds, &new.budget.max_seconds)
}

/// The fields that make a draft "configured": an instruction in the Role, a runtime, a permission mode and a time or a cost.
fn filled(role: Option<&Role>, l: &AgentLimits) -> bool {
    role.is_some_and(|r| !r.instruction.trim().is_empty()) && !l.runtime.trim().is_empty() && !l.ceiling.permission_modes.is_empty() && (l.budget.max_seconds.is_some() || l.budget.max_budget_usd.is_some())
}

/// The state the owner reads. `configured` is read from the fields, never stored (decision 3): a stored draft whose required fields are filled.
fn shown_state(stored: AgentState, role: Option<&Role>, l: &AgentLimits) -> AgentState {
    match stored {
        AgentState::Draft | AgentState::Configured => {
            if filled(role, l) {
                AgentState::Configured
            } else {
                AgentState::Draft
            }
        }
        other => other,
    }
}

fn limits_hash(l: &AgentLimits) -> String {
    super::api::sha256_hex(&serde_json::to_string(l).unwrap_or_default())
}

fn parse(row: &AgentDefRow) -> Result<(AgentLimits, AgentNotes), ErrorBody> {
    Ok((serde_json::from_str(&row.enforced).map_err(|_| unreadable())?, serde_json::from_str(&row.stored).map_err(|_| unreadable())?))
}

/// The state word of a row. A word this host does not know is an error, never a draft: a record that cannot be read does not read as one that binds
/// nothing and that a Role's delete may take along.
fn stored_state(row: &AgentDefRow) -> Result<AgentState, ErrorBody> {
    AgentState::parse(&row.state).ok_or_else(unreadable)
}

fn def_of(row: &AgentDefRow, role: Option<&Role>) -> Result<AgentDef, ErrorBody> {
    let (limits, notes) = parse(row)?;
    Ok(AgentDef {
        role: row.role.clone(),
        version: row.version,
        state: shown_state(stored_state(row)?, role, &limits),
        limits_hash: limits_hash(&limits),
        limits,
        notes,
        decided_by: row.decided_by.clone(),
        decider_id: row.decider_id.clone(),
        decided_at: row.decided_at.clone(),
        created_at: row.created_at.clone(),
        updated_at: row.updated_at.clone(),
    })
}

fn to_json<T: serde::Serialize>(v: &T) -> Result<String, ErrorBody> {
    serde_json::to_string(v).map_err(|e| err(ErrorCode::Internal, e.to_string()))
}

/// The audit row of a change (the version after is the one before plus one, 1 for a create): the decider's key, the Role, the versions, the shown states and the hash of the bound fields in `outcome`.
fn def_row(kind: &str, role: &str, by: Option<&ItemDecider>, from: Option<AgentState>, to: AgentState, before: Option<u32>, hash: Option<&str>) -> NewRow {
    NewRow {
        from_state: from.map(|s| s.as_str().to_string()),
        to_state: Some(to.as_str().to_string()),
        rev_before: before.map(i64::from),
        rev_after: Some(i64::from(before.map_or(1, |b| b + 1))),
        outcome: hash.map(String::from),
        ..NewRow::new(kind, "desktop", by.map(|b| b.id()), "agent_def", role)
    }
}

/// The workflow, the roles it takes (in id order) and, for each of them whose definition is in force, its bound fields (V2-1). With no such
/// definition the JSON has no "agents" key at all, so every hash made before V2-1 is byte-equal (AC19). Private: every caller goes through
/// `content_now`, so none can hash without loading the limits.
fn content_of(w: &Workflow, roles: &[Role], limits: &BTreeMap<String, AgentLimits>) -> String {
    let mut roles = roles.to_vec();
    roles.sort_by(|a, b| a.id.cmp(&b.id));
    let mut v = json!({ "workflow": w, "roles": roles });
    if !limits.is_empty() {
        v["agents"] = json!(limits);
    }
    super::api::sha256_hex(&v.to_string())
}

impl Tasks {
    /// The content a standing approval binds, and the very limits it hashed: V2-2 builds the run's snapshot and its compose check from this map and
    /// never from a second read. Fail closed: a store error, or a record that cannot be read, gives `""` and an empty map, which equals no approval.
    pub(super) fn content_now(&self, w: &Workflow, roles: &[Role]) -> (String, BTreeMap<String, AgentLimits>) {
        let ids: Vec<String> = roles.iter().map(|r| r.id.clone()).collect();
        match self.store.agent_limits_in_force(&ids) {
            Ok(l) => (content_of(w, roles, &l), l),
            Err(_) => (String::new(), BTreeMap::new()),
        }
    }

    pub fn agent_def_list(&self, by: &ItemDecider) -> Result<AgentDefsOk, ErrorBody> {
        self.item_check(by, false)?;
        let roles = self.store.wf_roles().map_err(from_store)?;
        let agents = self.store.agent_def_list().map_err(from_store)?.iter().map(|row| def_of(row, roles.iter().find(|r| r.id == row.role))).collect::<Result<Vec<_>, _>>()?;
        Ok(AgentDefsOk { agents, fields: agent_fields(), unreadable: vec![] })
    }

    /// Creates a draft (`version` 0) or changes a record from the version the client saw. A request equal to the stored one answers the record and
    /// writes nothing. A change of the runtime, the ceiling or the budget of an available definition puts it back to paused in the same write.
    pub fn agent_def_save(&self, a: &AgentDefSave, by: &ItemDecider) -> Result<AgentDef, ErrorBody> {
        self.item_check(by, false)?;
        let mut a = a.clone();
        normalize(&mut a);
        validate_def(&a, &|n| self.registry.caps(n).is_some()).map_err(|m| err(ErrorCode::InvalidArgs, m))?;
        self.not_owned(None, Some(&a.role))?;
        let role = self.store.wf_role_get(&a.role).map_err(from_store)?.ok_or_else(no_role)?;
        let (enforced, stored, hash) = (to_json(&a.limits)?, to_json(&a.notes)?, limits_hash(&a.limits));
        let old = self.store.agent_def_get(&a.role).map_err(from_store)?;
        if a.version == 0 {
            if old.is_some() {
                return Err(exists());
            }
            let to = shown_state(AgentState::Draft, Some(&role), &a.limits);
            let n = def_row("agent_def.saved", &a.role, Some(by), None, to, None, Some(&hash));
            let s = self.stop_signer();
            let written = {
                let _one = self.lib();
                self.store.agent_def_insert(&a.role, &enforced, &stored, &s, &n).map_err(from_store)?
            };
            return match written {
                DefWrite::Written(row) => self.def_saved(&s, &row, to, Some(by), Some(&role)),
                DefWrite::Exists => Err(exists()),
                DefWrite::NotFound => Err(no_role()),
                DefWrite::Stale | DefWrite::Busy => Err(changed()),
            };
        }
        let Some(old) = old else { return Err(no_def()) };
        let stored_was = stored_state(&old)?;
        if stored_was == AgentState::Terminated {
            return Err(terminated_text());
        }
        let (old_limits, old_notes) = parse(&old)?;
        if old_limits == a.limits && old_notes == a.notes {
            return def_of(&old, Some(&role));
        }
        if a.version != old.version {
            return Err(changed());
        }
        let limits_changed = old_limits != a.limits;
        let widened = !narrows(&old_limits, &a.limits);
        let to_stored = if stored_was == AgentState::Available && limits_changed { AgentState::Paused } else { stored_was };
        let (kind, class) = if widened { ("agent_def.widened", Class::Refused) } else { ("agent_def.saved", Class::Stop) };
        let (from, to) = (shown_state(stored_was, Some(&role), &old_limits), shown_state(to_stored, Some(&role), &a.limits));
        let n = def_row(kind, &a.role, Some(by), Some(from), to, Some(old.version), Some(&hash));
        // the key's wait (up to 5 s) is before the lock; an opening change is refused here when the record cannot be kept
        let s = if class == Class::Refused { self.audit_signer(Class::Refused)? } else { self.stop_signer() };
        let patch = DefPatch { state: to_stored.as_str(), enforced: &enforced, stored: &stored, decided: (to_stored != stored_was).then(|| by.id()), check_busy: false };
        let written = {
            let _one = self.lib();
            self.store.agent_def_update(&a.role, a.version, &patch, &s, &n).map_err(from_store)?
        };
        match written {
            DefWrite::Written(row) => self.def_saved(&s, &row, to, Some(by), Some(&role)),
            DefWrite::NotFound => Err(no_def()),
            DefWrite::Exists | DefWrite::Stale | DefWrite::Busy => Err(changed()),
        }
    }

    /// After a write of the record by a save: the record's rows are flushed to the event log's heads, one `agent_def.saved` event with the ids, the
    /// version, the shown state and the decider, and the record as the Desktop reads it.
    fn def_saved(&self, s: &Signer, row: &AgentDefRow, to: AgentState, by: Option<&ItemDecider>, role: Option<&Role>) -> Result<AgentDef, ErrorBody> {
        self.audit_flush(s);
        let mut data = json!({ "role": row.role, "version": row.version, "state": to.as_str() });
        if let Some(b) = by {
            data["decider"] = json!(b.id());
        }
        let _ = self.log.append(None, "agent_def.saved", data);
        def_of(row, role)
    }

    /// Moves a record to available, paused or terminated, from the version the client saw. Only a person does it (`item_check`).
    pub fn agent_def_move(&self, a: &AgentDefMove, by: &ItemDecider) -> Result<AgentDef, ErrorBody> {
        self.item_check(by, false)?;
        let row = self.store.agent_def_get(&a.role).map_err(from_store)?.ok_or_else(no_def)?;
        if !matches!(a.to, AgentState::Available | AgentState::Paused | AgentState::Terminated) {
            return Err(invalid("chỉ chuyển được sang Sẵn sàng, Tạm dừng hoặc Chấm dứt", "a move names available, paused or terminated"));
        }
        let role = self.store.wf_role_get(&a.role).map_err(from_store)?;
        let stored_was = stored_state(&row)?;
        // the state it is in already: the record, and nothing is written (so the same request sent twice writes once)
        if stored_was == a.to {
            return def_of(&row, role.as_ref());
        }
        if stored_was == AgentState::Terminated {
            return Err(terminated_text());
        }
        if a.version != row.version {
            return Err(changed());
        }
        let (limits, _) = parse(&row)?;
        let from = shown_state(stored_was, role.as_ref(), &limits);
        let allowed = match a.to {
            AgentState::Available => matches!(from, AgentState::Configured | AgentState::Paused),
            AgentState::Paused => stored_was == AgentState::Available,
            _ => true,
        };
        if !allowed {
            return Err(not_allowed());
        }
        if a.to == AgentState::Available {
            // every move to available, from paused too: a save on a paused record may have removed a field
            if !filled(role.as_ref(), &limits) || self.registry.caps(&limits.runtime).is_none() {
                return Err(invalid(
                    "chỉ chuyển sang Sẵn sàng khi Role có chỉ dẫn, có runtime của host, ít nhất một chế độ quyền và một giới hạn thời gian hoặc chi phí",
                    "an agent becomes available only with an instruction in the Role, a runtime the host has, a permission mode and a time or a cost limit",
                ));
            }
        }
        let (kind, class) = match a.to {
            AgentState::Available => ("agent_def.available", Class::Refused),
            AgentState::Paused => ("agent_def.paused", Class::Stop),
            _ => ("agent_def.terminated", Class::Stop),
        };
        let hash = limits_hash(&limits);
        let n = def_row(kind, &a.role, Some(by), Some(from), a.to, Some(row.version), Some(&hash));
        let s = if class == Class::Refused { self.audit_signer(Class::Refused)? } else { self.stop_signer() };
        // terminated is final, so the stored-only texts go with it: a terminated record is its limits, what the rule hash needs, and nothing else
        let kept_notes = if a.to == AgentState::Terminated { to_json(&AgentNotes::default())? } else { row.stored.clone() };
        let patch = DefPatch { state: a.to.as_str(), enforced: &row.enforced, stored: &kept_notes, decided: Some(by.id()), check_busy: a.to == AgentState::Terminated };
        let written = {
            let _one = self.lib();
            self.store.agent_def_update(&a.role, a.version, &patch, &s, &n).map_err(from_store)?
        };
        match written {
            DefWrite::Written(done) => {
                self.audit_flush(&s);
                let _ = self.log.append(None, "agent_def.moved", json!({ "role": done.role, "version": done.version, "from": from.as_str(), "to": a.to.as_str(), "decider": by.id() }));
                def_of(&done, role.as_ref())
            }
            DefWrite::Busy => Err(invalid("hãy dừng lần chạy trước", "stop the run first")),
            DefWrite::NotFound => Err(no_def()),
            DefWrite::Exists | DefWrite::Stale => Err(changed()),
        }
    }

    // -----------------------------------------------------------------------------------------------------------------------------------------
    // What a Role's save and delete (`workflows.rs`) need of a record.

    /// The `Signer` for the save or delete of a Role that has a record (a tombstone counts): the stop class, which never refuses. Taken before the
    /// library lock, so the key store's wait never holds it. None: the Role has no record.
    pub(super) fn def_signer(&self, id: &str) -> Result<Option<Signer>, ErrorBody> {
        Ok(self.store.agent_def_get(id).map_err(from_store)?.map(|_| self.stop_signer()))
    }

    /// Under the library lock: the save of a Role that has a record: the Role, the record's version and one audit row, in one transaction; the
    /// ceiling, the budget and the availability are never touched (AC5). `Ok(false)`: no record, the caller saves as it always did. A new Role under
    /// a terminated agent's id is refused.
    pub(super) fn role_save_def(&self, r: &Role, by: Option<&ItemDecider>, signer: Option<&Signer>, role_exists: bool) -> Result<bool, ErrorBody> {
        let Some(row) = self.store.agent_def_get(&r.id).map_err(from_store)? else { return Ok(false) };
        let Some(s) = signer else { return Err(changed()) };
        let was = stored_state(&row)?;
        if was == AgentState::Terminated && !role_exists {
            return Err(tombstone());
        }
        let (limits, _) = parse(&row)?;
        let old_role = self.store.wf_role_get(&r.id).map_err(from_store)?;
        let (from, to) = (shown_state(was, old_role.as_ref(), &limits), shown_state(was, Some(r), &limits));
        let n = def_row("agent_def.saved", &r.id, by, Some(from), to, Some(row.version), Some(&limits_hash(&limits)));
        match self.store.wf_role_save_def(r, row.version, s, &n).map_err(from_store)? {
            DefWrite::Written(done) => {
                self.audit_flush(s);
                let mut data = json!({ "role": done.role, "version": done.version, "state": to.as_str() });
                if let Some(b) = by {
                    data["decider"] = json!(b.id());
                }
                let _ = self.log.append(None, "agent_def.saved", data);
                Ok(true)
            }
            _ => Err(changed()),
        }
    }

    /// Under the library lock: the delete of a Role that has a record, with its audit row. Refused while the record is available or paused; a
    /// terminated record stays (a tombstone, decision 9) and any other goes with its Role. `Ok(false)`: no record, the caller deletes as it always did.
    pub(super) fn role_delete_def(&self, id: &str, by: Option<&ItemDecider>, signer: Option<&Signer>) -> Result<bool, ErrorBody> {
        let Some(row) = self.store.agent_def_get(id).map_err(from_store)? else { return Ok(false) };
        let Some(s) = signer else { return Err(changed()) };
        let was = stored_state(&row)?;
        if matches!(was, AgentState::Available | AgentState::Paused) {
            return Err(invalid("hãy chấm dứt agent trước khi xóa Role", "terminate the agent before deleting its Role"));
        }
        let (limits, _) = parse(&row)?;
        let role = self.store.wf_role_get(id).map_err(from_store)?;
        let from = shown_state(was, role.as_ref(), &limits);
        let n = NewRow { from_state: Some(from.as_str().to_string()), rev_before: Some(i64::from(row.version)), ..NewRow::new("agent_def.deleted", "desktop", by.map(|b| b.id()), "agent_def", id) };
        match self.store.wf_role_delete_def(id, s, &n).map_err(from_store)? {
            DefDelete::Deleted { .. } => {
                self.audit_flush(s);
                let mut data = json!({ "role": id });
                if let Some(b) = by {
                    data["decider"] = json!(b.id());
                }
                let _ = self.log.append(None, "agent_def.deleted", data);
                Ok(true)
            }
            DefDelete::NoRole => Err(err(ErrorCode::NotFound, tr(format!("không có Role {id}"), format!("no role {id}")))),
            DefDelete::Full => Err(invalid(
                "đã có quá nhiều agent chấm dứt mà Role đã xóa; hãy giữ Role này",
                "too many terminated agents already outlive their Roles; keep this Role",
            )),
            DefDelete::Blocked => Err(invalid("hãy chấm dứt agent trước khi xóa Role", "terminate the agent before deleting its Role")),
        }
    }
}
