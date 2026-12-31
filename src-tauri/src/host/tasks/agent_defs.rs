//! Agent definitions on the host (V2-1, IKE-336, docs/v2-agent-definitions-spec.md 12.5 and 12.6): the record beside a Role (a version the host
//! raises, an availability only the proven Desktop changes, the bound fields and six stored-only ones), its three commands, and the one path of the
//! content hash a standing approval binds.
//!
//! V2-2 (IKE-338, 13 and 14) adds the start read, the typed refusal and the corrupt-record paths; the check itself is `ceiling.rs` and the engine's.
//!
//! Three rules hold here and are held by scan tests in `agent_defs_tests.rs`:
//! - Nothing here starts work: no start function is named in this file or in `store/agent_defs.rs` (AC25).
//! - Nothing reads a stored-only field in V2: the types that hold them are named in this file, `store/agent_defs.rs`, `server.rs` and the tests
//!   only (AC34).
//! - The hash has one path: `content_of` is private and every caller goes through `start_read` (the tests also through `content_now`), which loads the in-force records first.
//!
//! The event log gets ids, versions, states and the decider (the key's fingerprint, an id) only; the audit row holds the same and the hash of the
//! bound fields. No text of a field, no tool name and no model name is in an event, a row, a log line or an error (AC21).
use super::workflows::Held;
use crate::host::graph::graph_of;
use super::*;
use crate::host::audit::{Class, NewRow, Signer};
use crate::host::ceiling::{Outside, Word};
use crate::host::runtime::claude::CheckError;
use crate::host::store::{AgentDefRow, DefDelete, DefPatch, DefWrite};
use crate::host::workflow::plain_word;
use crate::lang::tr;
use std::collections::BTreeMap;

#[cfg(test)]
#[path = "agent_defs_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "agent_runs_tests.rs"]
mod run_tests;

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
// The start read and the refusal (V2-2, 13.3 and 14.3 to 14.6).

/// `(Role, reason word, version)`: what a monitor's look was last refused on.
pub(super) type SeenKey = (Option<String>, &'static str, Option<u32>);

/// Why a start was refused because of a definition. The two reason words of a column rule come from here, never from a localised text (AC71).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Reason {
    NotAvailable,
    Paused,
    Terminated,
    Ceiling,
    Unreadable,
    Changed,
    AgentFile,
}

impl Reason {
    /// The word of the event `agent_def.refused`.
    pub(super) fn word(self) -> &'static str {
        match self {
            Reason::NotAvailable => "not_available",
            Reason::Paused => "paused",
            Reason::Terminated => "terminated",
            Reason::Ceiling => "ceiling",
            Reason::Unreadable => "unreadable",
            Reason::Changed => "changed",
            Reason::AgentFile => "agent_file",
        }
    }

    /// The fixed word a column rule's card stores (AC71); a `changed` has none and stays `failed`.
    pub(super) fn card(self) -> Option<&'static str> {
        match self {
            Reason::NotAvailable | Reason::Paused | Reason::Terminated | Reason::Unreadable => Some(crate::host::store::RULE_AGENT_OFF),
            Reason::Ceiling | Reason::AgentFile => Some(crate::host::store::RULE_AGENT_CEILING),
            Reason::Changed => None,
        }
    }
}

/// A start refused because of a definition: the Role and version when known, the reason, the bound path and the place in the request's list for a
/// ceiling, and the word that is outside (a `Word`, which cannot be printed). Its fixed text names the Role, the list and the place and never the
/// word; only `owner_text` shows it (Q13, AC73).
#[derive(Debug)]
pub(super) struct Refusal {
    role: Option<String>,
    version: Option<u32>,
    reason: Reason,
    path: Option<&'static str>,
    word: Option<Word>,
    pos: Option<usize>,
    /// A resume found the definition changed since the run began (its own text).
    began: bool,
}

impl Refusal {
    fn new(role: Option<&str>, version: Option<u32>, reason: Reason) -> Refusal {
        Refusal { role: role.map(String::from), version, reason, path: None, word: None, pos: None, began: false }
    }

    /// A record or the store could not be read: a read error is never "no definition".
    pub(super) fn unreadable(role: Option<&str>) -> Refusal {
        Refusal::new(role, None, Reason::Unreadable)
    }

    pub(super) fn changed(role: Option<&str>) -> Refusal {
        Refusal::new(role, None, Reason::Changed)
    }

    /// The definition is not the one the run began under (a resume).
    pub(super) fn changed_since_began(role: &str) -> Refusal {
        Refusal { began: true, ..Refusal::new(Some(role), None, Reason::Changed) }
    }

    pub(super) fn state(role: &str, version: u32, state: AgentState) -> Refusal {
        let reason = match state {
            AgentState::Paused => Reason::Paused,
            AgentState::Terminated => Reason::Terminated,
            _ => Reason::NotAvailable,
        };
        Refusal::new(Some(role), Some(version), reason)
    }

    pub(super) fn ceiling(role: &str, version: u32, o: Outside) -> Refusal {
        Refusal { path: Some(o.path), word: o.word, pos: o.pos, ..Refusal::new(Some(role), Some(version), Reason::Ceiling) }
    }

    /// The shared word check refused a word the process command would refuse: the same path and place.
    pub(super) fn from_check(role: &str, version: Option<u32>, e: CheckError) -> Refusal {
        Refusal { path: Some(e.path), word: e.word, pos: e.pos, ..Refusal::new(Some(role), version, Reason::Ceiling) }
    }

    pub(super) fn agent_file(role: &str, version: u32) -> Refusal {
        Refusal::new(Some(role), Some(version), Reason::AgentFile)
    }

    pub(super) fn reason(&self) -> Reason {
        self.reason
    }

    /// What a monitor's look compares to write its event once for each change: the Role, the reason word and the version.
    pub(super) fn seen_key(&self) -> SeenKey {
        (self.role.clone(), self.reason.word(), self.version)
    }

    fn who(&self) -> &str {
        self.role.as_deref().unwrap_or_default()
    }

    /// " (mục {n})" for the two tool lists, nothing for the rest.
    fn place(&self) -> String {
        self.pos.map(|n| tr(format!(" (mục {n})"), format!(" (item {n})"))).unwrap_or_default()
    }

    fn label(&self) -> String {
        let (vi, en) = match self.path.unwrap_or_default() {
            "runtime" => ("runtime", "runtime"),
            "ceiling.modes" => ("loại chạy", "run modes"),
            "ceiling.model" => ("mô hình", "model"),
            "ceiling.permissionModes" => ("chế độ quyền", "permission modes"),
            "ceiling.allow" => ("công cụ được phép", "allowed tools"),
            "ceiling.deny" => ("công cụ không bao giờ được phép", "never-allowed tools"),
            "budget.maxTurns" => ("số lượt", "turns"),
            "budget.maxBudgetUsd" => ("chi phí", "cost"),
            "budget.maxSeconds" => ("thời gian", "time"),
            _ => ("giới hạn", "limit"),
        };
        tr(vi, en)
    }

    pub(super) fn code(&self) -> ErrorCode {
        match self.reason {
            Reason::NotAvailable | Reason::Paused | Reason::Terminated | Reason::AgentFile => ErrorCode::Forbidden,
            Reason::Ceiling => ErrorCode::InvalidArgs,
            Reason::Unreadable => ErrorCode::Internal,
            Reason::Changed => ErrorCode::Exists,
        }
    }

    /// The fixed text of every channel but the three owner answers: the Role, the list and the place, never the word (13.3).
    pub(super) fn text(&self) -> String {
        let r = self.who();
        match self.reason {
            Reason::NotAvailable => tr(format!("agent «{r}» chưa Sẵn sàng nên chưa bắt đầu được lần chạy"), format!("agent {r} is not available yet, so no run starts")),
            Reason::Paused => tr(format!("agent «{r}» đang Tạm dừng nên chưa bắt đầu được lần chạy"), format!("agent {r} is paused, so no run starts")),
            Reason::Terminated => tr(format!("agent «{r}» đã Chấm dứt nên không bắt đầu được lần chạy"), format!("agent {r} is terminated, so no run starts")),
            Reason::Ceiling => tr(format!("lần chạy xin vượt trần của agent «{r}»: {}{}", self.label(), self.place()), format!("the run asks for more than the ceiling of agent {r}: {}{}", self.label(), self.place())),
            Reason::AgentFile => tr(
                format!("agent «{r}» gắn với một agent của repo mà host không đọc được tệp, hoặc trần của nó đặt mô hình bên cạnh agent đó; lần chạy không bắt đầu"),
                format!("agent {r} is bound to a repo agent whose file the host cannot read, or its ceiling sets a model beside that agent; no run starts"),
            ),
            Reason::Unreadable if self.role.is_some() => tr(format!("định nghĩa của agent «{r}» không đọc được nên chưa bắt đầu được lần chạy"), format!("the definition of agent {r} cannot be read, so no run starts")),
            Reason::Unreadable => tr("định nghĩa agent không đọc được nên chưa bắt đầu được lần chạy", "the agent definitions cannot be read, so no run starts"),
            Reason::Changed if self.began => tr("định nghĩa đã đổi từ lúc lần chạy bắt đầu; hãy bắt đầu lại", "a definition changed since the run began: start it again"),
            Reason::Changed => tr("định nghĩa đã đổi; hãy xem lại", "the definition changed; look again"),
        }
    }

    pub(super) fn body(&self) -> ErrorBody {
        err(self.code(), self.text())
    }

    /// The text with the word, for the owner's own Desktop answer: an approval of a rule (`save` false) or the save of a definition (`save` true).
    /// Called by `monitor_rule_approve`, `column_rule_approve` and `agent_def_save` and by no one else (AC73: a scan test pins it).
    pub(super) fn owner_text(&self, save: bool) -> String {
        if self.reason != Reason::Ceiling {
            return self.text();
        }
        let (r, field, at) = (self.who(), self.label(), self.place());
        let word = self.word.as_ref().map(|w| format!(" «{}»", w.as_str())).unwrap_or_default();
        if save {
            tr(format!("trần của agent «{r}» có {field}{at}{word} mà Claude Code không chạy được"), format!("the ceiling of agent {r} has {field}{at}{word} that Claude Code cannot run"))
        } else {
            tr(format!("quy tắc xin vượt trần của agent «{r}»: {field}{at}{word}"), format!("the rule asks for more than the ceiling of agent {r}: {field}{at}{word}"))
        }
    }
}

/// A start that failed: the error a client reads, and when it is because of a definition, why. `Deref` gives the readers of `.code` and `.message`
/// what they had; a move out of a field is a compile error, never a silent one.
#[derive(Debug)]
pub(super) struct StartError {
    pub body: ErrorBody,
    pub def: Option<Reason>,
    /// The start was not refused for good: a step waits, a sub-task's approval waits for a decision again (V3-4). Never told from the text.
    pub hold: Option<Hold>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) enum Hold {
    /// Every place for a headless run is taken, or an older start waits for the free one.
    NoPlace,
    /// A stored request at its turn no longer stands: it is removed with this reason word.
    Off(&'static str),
    /// A stored request at its turn may stand later: it waits and is passed over.
    Later,
}

impl StartError {
    pub(super) fn no_place(limit: u32) -> StartError {
        let message = crate::lang::tr(format!("host đang chạy đủ {limit} lần chạy"), format!("the host already runs {limit} runs, its limit"));
        StartError { body: ErrorBody { code: ErrorCode::Exists, message, host_proto: None }, def: None, hold: Some(Hold::NoPlace) }
    }
}

impl From<ErrorBody> for StartError {
    fn from(body: ErrorBody) -> StartError {
        StartError { body, def: None, hold: None }
    }
}

impl From<StartError> for ErrorBody {
    fn from(e: StartError) -> ErrorBody {
        e.body
    }
}

impl std::ops::Deref for StartError {
    type Target = ErrorBody;
    fn deref(&self) -> &ErrorBody {
        &self.body
    }
}

/// Where a check is made: a start (every definition must be available) or the approval of a rule (only an available one is composed).
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum At {
    Start,
    Approval,
}

/// What `run_ctx` can fail with: a client's error, or a refusal because of a definition.
pub(super) enum CtxError {
    Body(ErrorBody),
    Refused(Refusal),
}

impl From<ErrorBody> for CtxError {
    fn from(e: ErrorBody) -> CtxError {
        CtxError::Body(e)
    }
}

/// One definition as a start read it: the version, the state and the bound fields parsed, and the hash of the limits.
#[derive(Clone)]
pub(super) struct AgentNow {
    pub version: u32,
    pub state: AgentState,
    pub limits: AgentLimits,
    pub hash: String,
}

/// The one read of a start (14.3): the Roles of the workflow, the content hash of the workflow, the Roles and the definitions in force, and every
/// record of the Roles it uses (a draft too), parsed. No later step of the same run reads a definition again (AC55).
pub(super) struct StartRead {
    pub roles: Vec<Role>,
    pub hash: String,
    pub now: BTreeMap<String, AgentNow>,
}

/// What a snapshot kept of a definition at a start (`agents` key), for a resume to compare against.
#[derive(serde::Deserialize)]
pub(super) struct KeptAgent {
    pub version: u32,
    pub limits: AgentLimits,
}

fn now_of(r: &crate::host::store::AgentRead) -> Result<AgentNow, Refusal> {
    // the one parse (`AgentRead::parsed`), the same a Đội's check and a start read
    let (state, limits) = r.parsed().ok_or_else(|| Refusal::unreadable(Some(&r.role)))?;
    Ok(AgentNow { version: r.version, state, hash: limits_hash(&limits), limits })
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
pub(super) fn holds_secret(s: &str) -> bool {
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

/// The words of a ceiling as `claude::check_request` reads them, with no folder (a save has none): the model, the allowed and never-allowed
/// tools, each permission mode.
fn ceiling_words(l: &AgentLimits) -> Result<(), CheckError> {
    let c = &l.ceiling;
    crate::host::runtime::claude::check_request(c.model.as_deref(), None, &c.allow, &c.deny, None)?;
    c.permission_modes.iter().try_for_each(|m| crate::host::runtime::claude::check_request(None, Some(m), &[], &[], None))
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

/// The fields that make a draft "configured": an instruction in the Role, a runtime, a run mode, a permission mode and a time or a cost (AC72: a run
/// mode joined them in V2-2, because an empty list of run modes refuses every step).
fn filled(role: Option<&Role>, l: &AgentLimits) -> bool {
    role.is_some_and(|r| !r.instruction.trim().is_empty()) && !l.runtime.trim().is_empty() && !l.ceiling.modes.is_empty() && !l.ceiling.permission_modes.is_empty() && (l.budget.max_seconds.is_some() || l.budget.max_budget_usd.is_some())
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
/// `start_read`, so none can hash without loading the limits.
fn content_of(w: &Workflow, roles: &[Role], limits: &BTreeMap<String, AgentLimits>) -> String {
    record_hash("workflow", w, roles, limits)
}

/// The key names the kind of the record, so a stage chain and a graph of the same stages never hash the same (12.8).
fn record_hash(kind: &str, record: &impl serde::Serialize, roles: &[Role], limits: &BTreeMap<String, AgentLimits>) -> String {
    let mut roles = roles.to_vec();
    roles.sort_by(|a, b| a.id.cmp(&b.id));
    let mut v = json!({ "roles": roles });
    v[kind] = json!(record);
    if !limits.is_empty() {
        v["agents"] = json!(limits);
    }
    super::api::sha256_hex(&v.to_string())
}

impl Tasks {
    /// The content a standing approval binds, and the very limits it hashed. Fail closed: a store error, or a record in force that cannot be read,
    /// gives `""` and an empty map, which equals no approval. A draft binds nothing and is not read here. For a start use `start_read`.
    ///
    /// Tests only since V2-2: the hasher of production code is `start_read` (`rule_content` is its hash), and a test holds the two to the same hash.
    #[cfg(test)]
    pub(super) fn content_now(&self, w: &Workflow, roles: &[Role]) -> (String, BTreeMap<String, AgentLimits>) {
        let none = || (String::new(), BTreeMap::new());
        let ids: Vec<String> = roles.iter().map(|r| r.id.clone()).collect();
        let Ok(reads) = self.store.agent_reads(&ids) else { return none() };
        let mut limits = BTreeMap::new();
        for r in reads.into_iter().filter(|r| r.state != "draft") {
            match serde_json::from_str::<AgentLimits>(&r.enforced) {
                Ok(l) => limits.insert(r.role, l),
                Err(_) => return none(),
            };
        }
        (content_of(w, roles, &limits), limits)
    }

    /// The one read of a start (14.3): every Role of the workflow and every record of them, in one store call under one lock, each parsed, a draft
    /// included. A record that cannot be read, a state word the host does not know and a store error are refusals, never an empty result (AC45).
    /// The hash is the V2-1 hash: the records in force of the Roles that exist.
    pub(super) fn start_read(&self, held: &Held) -> Result<StartRead, Refusal> {
        let used = crate::host::workflow::roles_used(&held.workflow);
        let (roles, reads) = self.store.agent_start_read(&used).map_err(|_| Refusal::unreadable(None))?;
        let (mut now, mut hashed) = (BTreeMap::new(), BTreeMap::new());
        for r in &reads {
            // the tombstone of a Role that is gone binds nothing and no run needs it: not parsed, so a broken one cannot void a workflow's hash. A
            // broken record of a Role the workflow uses, a draft too, still fails the read (14.3)
            if !roles.iter().any(|x| x.id == r.role) {
                continue;
            }
            let n = now_of(r)?;
            if n.state != AgentState::Draft {
                hashed.insert(r.role.clone(), n.limits.clone());
            }
            now.insert(r.role.clone(), n);
        }
        let hash = if held.graph { record_hash("graph", &graph_of(&held.workflow), &roles, &hashed) } else { content_of(&held.workflow, &roles, &hashed) };
        Ok(StartRead { hash, roles, now })
    }

    /// The record of one Role as a check reads it now: none for a Role with no record. For a sub-task's approval (AC77).
    pub(super) fn agent_now(&self, role: &str) -> Result<Option<AgentNow>, Refusal> {
        let reads = self.store.agent_reads(&[role.to_string()]).map_err(|_| Refusal::unreadable(None))?;
        reads.first().map(now_of).transpose()
    }

    /// A resume reads the definitions of the Roles of the stages that run again (AC44), and compares each with what the run kept: no record then
    /// and none now passes; a record on one side only, or other bound limits, is a change; a state other than available is refused by its state.
    /// A read error is the unreadable refusal.
    pub(super) fn resume_read(&self, roles: &[String], kept: &BTreeMap<String, KeptAgent>) -> Result<BTreeMap<String, Option<AgentNow>>, Refusal> {
        let reads = self.store.agent_reads(roles).map_err(|_| Refusal::unreadable(None))?;
        let mut now: BTreeMap<String, Option<AgentNow>> = roles.iter().map(|r| (r.clone(), None)).collect();
        for r in &reads {
            now.insert(r.role.clone(), Some(now_of(r)?));
        }
        for role in roles {
            match (kept.get(role), &now[role]) {
                (None, None) => {}
                (None, Some(_)) | (Some(_), None) => return Err(Refusal::changed_since_began(role)),
                (Some(k), Some(n)) => {
                    if n.state != AgentState::Available {
                        return Err(Refusal::state(role, n.version, n.state));
                    }
                    if n.limits != k.limits {
                        return Err(Refusal::changed_since_began(role));
                    }
                }
            }
        }
        Ok(now)
    }

    /// The event of a start refused because of a definition (AC65): ids, the reason word, the path and the place, the workflow and the decider's
    /// string. No field text, no tool word, no model name, no path of a folder, no word of a request.
    pub(super) fn refusal_event(&self, r: &Refusal, workflow: &str, by: &str) {
        let mut data = json!({ "reason": r.reason.word(), "workflow": workflow, "decider": by });
        if let Some(x) = &r.role {
            data["role"] = json!(x);
        }
        if let Some(v) = r.version {
            data["version"] = json!(v);
        }
        if let Some(p) = r.path {
            data["path"] = json!(p);
        }
        if let Some(n) = r.pos {
            data["pos"] = json!(n);
        }
        let _ = self.log.append(None, "agent_def.refused", data);
    }

    /// Every start refusal goes through here: the event, and the error with the fixed text and the reason a column rule or a queue reads.
    pub(super) fn def_refusal(&self, r: &Refusal, workflow: &str, by: &str) -> StartError {
        self.refusal_event(r, workflow, by);
        StartError { body: r.body(), def: Some(r.reason), hold: None }
    }

    /// `agent.activity` (V3-2): what each definition runs now and how its last lần chạy ended. A read: no event, no audit row, and a store that
    /// cannot be read is an error, never an empty list.
    pub fn agent_activity(&self, by: &ItemDecider) -> Result<AgentActivityOk, ErrorBody> {
        self.item_check(by, false)?;
        Ok(AgentActivityOk { agents: self.store.agent_activity().map_err(from_store)? })
    }

    /// For the bot's options: each definition's Role and the state it is shown in, `None` for one that cannot be read.
    pub(super) fn bot_agents(&self, by: &ItemDecider) -> Result<Vec<(String, Option<&'static str>)>, ErrorBody> {
        let listed = self.agent_def_list(by)?;
        let read = listed.agents.into_iter().map(|a| (a.role, Some(a.state.as_str())));
        Ok(read.chain(listed.unreadable.into_iter().map(|a| (a.role, None))).collect())
    }

    pub fn agent_def_list(&self, by: &ItemDecider) -> Result<AgentDefsOk, ErrorBody> {
        self.item_check(by, false)?;
        let roles = self.store.wf_roles().map_err(from_store)?;
        // one record that cannot be read no longer hides the others (AC61): it is answered by its Role and its version, which is an integer column
        let (mut agents, mut unreadable) = (vec![], vec![]);
        for row in self.store.agent_def_list().map_err(from_store)? {
            match def_of(&row, roles.iter().find(|r| r.id == row.role)) {
                Ok(d) => agents.push(d),
                Err(_) => unreadable.push(AgentUnreadable { role: row.role.clone(), version: row.version }),
            }
        }
        Ok(AgentDefsOk { agents, fields: agent_fields(), unreadable })
    }

    /// Creates a draft (`version` 0) or changes a record from the version the client saw. A request equal to the stored one answers the record and
    /// writes nothing. A change of the runtime, the ceiling or the budget of an available definition puts it back to paused in the same write.
    pub fn agent_def_save(&self, a: &AgentDefSave, by: &ItemDecider) -> Result<AgentDef, ErrorBody> {
        self.item_check(by, false)?;
        let mut a = a.clone();
        normalize(&mut a);
        validate_def(&a, &|n| self.registry.caps(n).is_some()).map_err(|m| err(ErrorCode::InvalidArgs, m))?;
        // the words of the ceiling are checked by the very function the start and the process command use (AC75), after the secret check of
        // `validate_def` so a word that holds a secret is refused by its field and never echoed. The owner's own answer names the word.
        if a.limits.runtime == "claude"
            && let Err(e) = ceiling_words(&a.limits)
        {
            return Err(err(ErrorCode::InvalidArgs, Refusal::from_check(&a.role, None, e).owner_text(true)));
        }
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
        // a record that cannot be read has one way out: a move to terminated seals it (AC61); every other change of it is refused as unreadable
        let (stored_was, parsed) = (stored_state(&row), parse(&row));
        let (Ok(stored_was), Ok(_)) = (&stored_was, &parsed) else {
            if a.to != AgentState::Terminated {
                return Err(unreadable());
            }
            if a.version != row.version {
                return Err(changed());
            }
            return self.agent_def_seal(&row, a, by);
        };
        let stored_was = *stored_was;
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
                    "chỉ chuyển sang Sẵn sàng khi Role có chỉ dẫn, có runtime của host, ít nhất một loại chạy, một chế độ quyền và một giới hạn thời gian hoặc chi phí",
                    "an agent becomes available only with an instruction in the Role, a runtime the host has, a run mode, a permission mode and a time or a cost limit",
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

    /// The seal of a record that cannot be read (AC61, 14.9): its limits become a value that allows nothing and its stored-only texts go. A record
    /// whose state column says `draft` (only its JSON is broken) is sealed back to an empty draft, so its Role can be saved and deleted again; any
    /// other record, a state word the host does not know included, becomes a tombstone. The only write that does not parse the record first.
    fn agent_def_seal(&self, row: &AgentDefRow, a: &AgentDefMove, by: &ItemDecider) -> Result<AgentDef, ErrorBody> {
        let draft = row.state == "draft";
        let empty = AgentLimits::default();
        let (enforced, stored, hash) = (to_json(&empty)?, to_json(&AgentNotes::default())?, limits_hash(&empty));
        let (kind, to) = if draft { ("agent_def.saved", AgentState::Draft) } else { ("agent_def.terminated", AgentState::Terminated) };
        let n = def_row(kind, &a.role, Some(by), None, to, Some(row.version), Some(&hash));
        let s = self.stop_signer();
        let patch = DefPatch { state: to.as_str(), enforced: &enforced, stored: &stored, decided: (!draft).then(|| by.id()), check_busy: !draft };
        let written = {
            let _one = self.lib();
            self.store.agent_def_update(&a.role, a.version, &patch, &s, &n).map_err(from_store)?
        };
        let role = self.store.wf_role_get(&a.role).map_err(from_store)?;
        match written {
            DefWrite::Written(done) if draft => self.def_saved(&s, &done, to, Some(by), role.as_ref()),
            DefWrite::Written(done) => {
                self.audit_flush(&s);
                let _ = self.log.append(None, "agent_def.moved", json!({ "role": done.role, "version": done.version, "from": "unreadable", "to": to.as_str(), "decider": by.id() }));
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

    /// Refuses the id of a terminated agent, whether its Role is still there or not (V4-5, C10).
    pub(super) fn refuse_terminated(&self, role: &str) -> Result<(), ErrorBody> {
        match self.store.agent_def_get(role).map_err(from_store)? {
            Some(row) if stored_state(&row)? == AgentState::Terminated => Err(tombstone()),
            _ => Ok(()),
        }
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
