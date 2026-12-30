//! The commands of column rules (V1-8, IKE-332, docs/v1-8-column-rules-spec.md 12.5): a rule belongs to one repo and one status, holds the owner's
//! template, and is approved by the proven Desktop on the hash it showed. Five commands: list, save, approve, disable, delete. And the trigger
//! (12.6): after the Desktop's move into the status of a rule, `column_trigger` hands the move to one thread that runs `column_rule_fire`, which
//! makes the checks of the monitor's rule in the monitor's order and starts a run linked to the Việc.
//!
//! What a trigger writes holds ids and fixed words only: never the Việc's title, description or criteria, never the rule's template (the run's
//! task is the template as the owner wrote it, its ticket the Việc's key `VIEC-<n>`).
//!
//! The approval is never part of a save. A save writes the rule's `repo`, `status` and `body`; only `column_rule_approve` writes the hash of what
//! was approved, so a change of anything the hash binds makes the rule void by comparison, and puts back it heals. A rule holds the owner's own
//! template and no text of a Việc, and no secret.
use super::engine::StartLink;
use super::items::repo;
use super::monitors::{PROMPT_MAX, RULE_PER_HOUR_MAX};
use super::*;
use crate::host::audit::Class;
use crate::host::runtime::claude::sandbox;
use crate::host::store::{rule_word, ColumnRuleRow, RuleExpect, RuleSaved};
use crate::lang::tr;
use serde::{Deserialize, Serialize};

/// Rules on one host, at most.
const RULES_MAX: usize = 50;

/// What the host remembers in memory about rules: the workflow content a rule was found void on, by rule id, so a change is logged once.
#[derive(Default)]
pub(super) struct ColumnRules {
    void_seen: Mutex<HashMap<String, String>>,
    /// Tests: the threads of the triggers, joined by `join_triggers` (never a sleep or a poll for a trigger).
    #[cfg(test)]
    threads: Mutex<Vec<std::thread::JoinHandle<()>>>,
    /// Tests: run once by `wfrun_start_in` right after the root Task is made, to change the store between the compare under the start lock and the
    /// compare at the insert (AC12).
    #[cfg(test)]
    pub(super) after_root: Mutex<Option<Box<dyn FnOnce() + Send>>>,
}

/// What a trigger's start was decided on, and the move that caused it. The only way to make one is `column_rule_fire` (fields private), and the
/// only code that links a run to a Việc for a rule is `wfrun_start_in`, which reads it through these two accessors (R2).
pub(super) struct RuleLink {
    expect: RuleExpect,
    cause: Option<String>,
}

impl RuleLink {
    pub(super) fn expect(&self) -> &RuleExpect {
        &self.expect
    }

    pub(super) fn cause(&self) -> Option<&str> {
        self.cause.as_deref()
    }
}

/// What `column_rule_fire` did.
#[derive(Debug, PartialEq)]
pub(super) enum Fired {
    /// The run's id.
    Started(String),
    /// Nothing to answer: the rule or the Việc is gone, or the Việc is not at this move any more (a later move answers for itself).
    Skipped,
    /// Refused, with the fixed reason word the card shows.
    Refused(&'static str),
}

/// Why the steps of the fire stopped.
enum Stop {
    Skip,
    Refuse(&'static str),
}

/// A refusal word of the fire, or a skip, for the text of an error of the start.
fn stop_of(e: &StartError) -> Stop {
    // a refusal because of an agent's definition has its own two words, read from the typed reason and never from the localised text, which names
    // the Role and so can never match a fixed one (AC71); a `changed` stays `failed`
    if let Some(word) = e.def.and_then(Reason::card) {
        return Stop::Refuse(word);
    }
    match rule_word(&e.message) {
        Some("") => Stop::Skip,
        Some(word) => Stop::Refuse(word),
        None if e.code == ErrorCode::HostStopping => Stop::Refuse("host_stopping"),
        None if super::switch::is_stop_text(&e.message) => Stop::Refuse("stopped"),
        // `refuse_unattended`'s own text only: any other Forbidden (an extension's permissions, say) is not about the fence, and must not invite the
        // owner to allow unfenced runs
        None if e.code == ErrorCode::Forbidden && e.message.starts_with(UNFENCED_TEXT) => Stop::Refuse("unfenced"),
        None => Stop::Refuse("failed"),
    }
}

/// How `sandbox::unattended_refusal` begins (pinned by a test): the host cannot fence a run and the owner has not allowed it.
const UNFENCED_TEXT: &str = "the host does not start this without the Desktop (";

/// What a rule stores in `column_rules.body`: the owner's choices, never an approval.
#[derive(Serialize, Deserialize)]
struct Body {
    workflow: String,
    prompt: String,
    rule: MonitorRule,
}

/// What a rule's run is started with: one function for the trigger and the approval's ceiling check, so the check judges the very request the start makes.
/// It carries no `agents` (no bound repo agent): AC74, the repo agent the host cannot inline, cannot be judged at the approval, only at a start that names one.
fn rule_args(repo: &str, body: &Body, ticket: &str, item: Option<String>) -> WfRunStart {
    WfRunStart {
        workflow: body.workflow.clone(),
        task: body.prompt.clone(),
        ticket: ticket.into(),
        cwd: repo.into(),
        item,
        permissions: body.rule.permissions.clone(),
        limits: body.rule.limits.clone(),
        model: body.rule.model.clone(),
        effort: body.rule.effort.clone(),
        ..Default::default()
    }
}

fn bad(vi: &str, en: &str) -> ErrorBody {
    err(ErrorCode::InvalidArgs, tr(vi, en))
}

fn unreadable() -> ErrorBody {
    err(ErrorCode::Internal, tr("quy tắc cột không đọc được", "a column rule cannot be read"))
}

fn not_found(id: &str) -> ErrorBody {
    err(ErrorCode::NotFound, format!("no column rule {id}"))
}

/// What the approval binds of the rule itself: its repo, its status and its whole body, as one JSON value in key order, hashed.
fn column_rule_hash(repo: &str, status: &str, body: &str) -> String {
    let body = serde_json::from_str::<Value>(body).unwrap_or(Value::Null);
    super::api::sha256_hex(&json!({ "repo": repo, "status": status, "body": body }).to_string())
}

/// What the Desktop sends back to approve: the rule's hash and the content hash of its workflow and roles together, so it goes stale when the
/// rule, its workflow or a role changes.
pub(super) fn approval_hash(rule_hash: &str, content: &str) -> String {
    super::api::sha256_hex(&json!({ "rule": rule_hash, "content": content }).to_string())
}

/// The seconds a rule's run may take: as the phone's start (`phone_ops.rs`) holds them.
const SECONDS_MIN: u64 = 10;
const SECONDS_MAX: u64 = 7200;
const SECONDS: std::ops::RangeInclusive<u64> = SECONDS_MIN..=SECONDS_MAX;

/// A run must stop by time or by cost: a cap of turns alone does not bound a run nobody watches (spec 3.1, Q35). A time of 1 second or of a
/// year is no bound either.
fn limited(l: &Option<LimitsArg>) -> bool {
    // a time out of range is refused even beside a cost (the stricter side, as the Desktop's `limitsOk`); a cost with no time is a bound
    l.as_ref().is_some_and(|l| l.max_seconds.is_none_or(|s| SECONDS.contains(&s)) && (l.max_seconds.is_some() || l.max_budget_usd.is_some_and(|b| b.is_finite() && b > 0.0)))
}

impl Tasks {
    /// A rule names a workflow the host has: one it does not know is a bad argument of the rule, not a missing rule.
    fn workflow_known(&self, id: &str) -> Result<(), ErrorBody> {
        match self.workflow_held(id) {
            Err(e) if e.code == ErrorCode::NotFound => Err(bad("quy trình của quy tắc không có trên host này", "the workflow of the rule is not on this host")),
            other => other.map(|_| ()),
        }
    }

    /// The rules of one repo, or of every repo.
    pub fn column_rule_list(&self, a: &ColumnRuleList, by: &ItemDecider) -> Result<ColumnRulesOk, ErrorBody> {
        self.item_check(by, false)?;
        let rows = self.store.column_rules(a.repo.as_deref()).map_err(from_store)?;
        Ok(ColumnRulesOk { rules: rows.into_iter().map(|r| self.column_rule_shown(r)).collect::<Result<_, _>>()? })
    }

    /// Makes (no id) or changes a rule. Nothing is stored unless every check passes; an approval is never written, so a change voids it.
    pub fn column_rule_save(&self, r: &ColumnRule, by: &ItemDecider) -> Result<ColumnRule, ErrorBody> {
        self.item_check(by, false)?;
        if !matches!(r.status, ItemStatus::Todo | ItemStatus::Doing | ItemStatus::Review) {
            return Err(bad("quy tắc cột chỉ đặt cho Chưa giao, Đang làm hoặc Chờ duyệt", "a column rule is for Chưa giao, Đang làm or Chờ duyệt"));
        }
        let repo = repo(&r.repo)?;
        self.workflow_known(&r.workflow)?;
        if !(1..=RULE_PER_HOUR_MAX).contains(&r.rule.per_hour) {
            return Err(err(ErrorCode::InvalidArgs, tr(format!("một quy tắc chạy 1 đến {RULE_PER_HOUR_MAX} lần mỗi giờ"), format!("a rule starts 1 to {RULE_PER_HOUR_MAX} runs an hour"))));
        }
        if r.prompt.trim().is_empty() || r.prompt.len() > PROMPT_MAX {
            return Err(err(ErrorCode::InvalidArgs, tr(format!("chỉ dẫn của quy tắc dài 1 đến {PROMPT_MAX} byte"), format!("the template of a rule is 1 to {PROMPT_MAX} bytes"))));
        }
        if r.rule.limits.as_ref().and_then(|l| l.max_seconds).is_some_and(|s| !SECONDS.contains(&s)) {
            return Err(err(ErrorCode::InvalidArgs, tr(format!("thời gian của một lần chạy là {SECONDS_MIN} đến {SECONDS_MAX} giây"), format!("a run's time is {SECONDS_MIN} to {SECONDS_MAX} seconds"))));
        }
        let body = serde_json::to_string(&Body { workflow: r.workflow.clone(), prompt: r.prompt.clone(), rule: r.rule.clone() }).map_err(|_| unreadable())?;
        let id = (!r.id.is_empty()).then_some(r.id.as_str());
        let row = match self.store.column_rule_save(id, &repo, r.status.as_str(), &body, RULES_MAX).map_err(from_store)? {
            RuleSaved::Saved(row) => row,
            RuleSaved::Duplicate => return Err(bad("repo này đã có quy tắc cho trạng thái này", "this repo already has a rule on this status")),
            RuleSaved::TooMany => return Err(err(ErrorCode::InvalidArgs, tr(format!("một host có tối đa {RULES_MAX} quy tắc cột"), format!("a host has at most {RULES_MAX} column rules")))),
            RuleSaved::NotFound => return Err(not_found(&r.id)),
        };
        let _ = self.log.append(None, "column_rule.saved", json!({ "rule": row.id, "status": row.status }));
        self.column_rule_shown(row)
    }

    /// The Desktop approves a rule as the box showed it. It needs permissions, a time or cost limit and the hash the box held; the approval is a
    /// row of the audit record that opens, so an unusable key refuses it and nothing changes.
    pub fn column_rule_approve(&self, a: &ColumnRuleApprove, by: &ItemDecider) -> Result<ColumnRule, ErrorBody> {
        self.item_check(by, false)?;
        // the look first, so an approval given just after the fence came on is not voided by a stale baseline at the next look
        self.fence_look("approve");
        let row = self.store.column_rule_get(&a.id).map_err(from_store)?.ok_or_else(|| not_found(&a.id))?;
        let body: Body = serde_json::from_str(&row.body).map_err(|_| unreadable())?;
        if body.rule.permissions.is_none() || !limited(&body.rule.limits) {
            return Err(bad("một quy tắc nói rõ lần chạy được làm gì và dừng ở đâu (thời gian hoặc chi phí)", "a rule says what its runs may do and where they stop (a time or a cost)"));
        }
        self.workflow_known(&body.workflow)?;
        let hash = column_rule_hash(&row.repo, &row.status, &row.body);
        // the one read of the approval: a content that could not be read binds nothing, no approval is taken on it (V2-1, fail closed)
        let unread = || bad("chưa đọc được quy trình và vai trò của quy tắc, nên chưa duyệt được", "the rule's workflow and roles could not be read, so it cannot be approved");
        let held = self.workflow_held(&body.workflow)?;
        let read = self.start_read(&held).map_err(|_| unread())?;
        if approval_hash(&hash, &read.hash) != a.approval_hash {
            return Err(bad("quy tắc đã đổi từ lúc bạn xem, hãy xem lại rồi duyệt", "the rule changed since you looked at it: look again, then approve"));
        }
        // AC52: a rule over an available agent's ceiling is refused here, before the audit key is asked: naming the item and, to the owner (Q13), the word
        if let Err(r) = self.rule_check(&held.workflow, &read, &rule_args(&row.repo, &body, "", None), At::Approval) {
            return Err(if r.reason() == Reason::Ceiling { err(ErrorCode::InvalidArgs, r.owner_text(false)) } else { r.body() });
        }
        let content = read.hash;
        let s = self.audit_signer(Class::Refused)?;
        let row = self.store.column_rule_approve(&a.id, &hash, &content, by.id(), &s).map_err(from_store)?.ok_or_else(|| not_found(&a.id))?;
        self.audit_flush(&s);
        let _ = self.log.append(None, "column_rule.approved", json!({ "rule": row.id, "perHour": body.rule.per_hour }));
        self.column_rule_shown(row)
    }

    /// Turns a rule off: its approval is taken back and it is `waiting` again (PM decision T). A run that goes is left alone.
    pub fn column_rule_disable(&self, id: &str, by: &ItemDecider) -> Result<ColumnRule, ErrorBody> {
        self.item_check(by, false)?;
        self.column_rule_withdrawn(id, false, by)?;
        let row = self.store.column_rule_get(id).map_err(from_store)?.ok_or_else(|| not_found(id))?;
        self.column_rule_shown(row)
    }

    /// Deletes a rule and its refusal lines. A run that goes is left alone.
    pub fn column_rule_delete(&self, id: &str, by: &ItemDecider) -> Result<(), ErrorBody> {
        self.item_check(by, false)?;
        self.column_rule_withdrawn(id, true, by)
    }

    /// Takes a rule's approval back, or the rule itself. The stop-class row never waits for the key: when even that row cannot be written the
    /// change is made without it and the event `column_rule.audit_failed` says so.
    fn column_rule_withdrawn(&self, id: &str, delete: bool, by: &ItemDecider) -> Result<(), ErrorBody> {
        let s = self.stop_signer();
        let audit_failed = self.store.column_rule_withdraw(id, delete, by.id(), &s).map_err(from_store)?.ok_or_else(|| not_found(id))?;
        self.audit_flush(&s);
        if audit_failed {
            let _ = self.log.append(None, "column_rule.audit_failed", json!({ "rule": id }));
        }
        // a literal kind each: the corr scan of `items.rs` reads a kind named by a variable as a line written without its Việc
        if delete {
            let _ = self.log.append(None, "column_rule.deleted", json!({ "rule": id }));
            self.column_rules.void_seen.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
        } else {
            let _ = self.log.append(None, "column_rule.disabled", json!({ "rule": id }));
        }
        Ok(())
    }

    /// A stored rule as the Desktop reads it: its state and its approval hash are computed now, never stored.
    fn column_rule_shown(&self, row: ColumnRuleRow) -> Result<ColumnRule, ErrorBody> {
        let body: Body = serde_json::from_str(&row.body).map_err(|_| unreadable())?;
        let status = ItemStatus::parse(&row.status).ok_or_else(unreadable)?;
        let hash = column_rule_hash(&row.repo, &row.status, &row.body);
        let content = self.rule_content(&body.workflow);
        let (state, void) = self.column_rule_state(&row, &hash, &content);
        let refused = self.store.column_rule_refused(&row.id).map_err(from_store)?.map(|(item, reason, at)| RuleRefused { item, reason, at });
        Ok(ColumnRule {
            id: row.id,
            repo: row.repo,
            status,
            workflow: body.workflow,
            prompt: body.prompt,
            rule: body.rule,
            state: state.into(),
            approval_hash: approval_hash(&hash, &content),
            void: void.map(String::from),
            approved_at: row.approved_at,
            refused,
            created_at: row.created_at,
        })
    }

    /// The state of a rule, in this order: `waiting` (never approved, or turned off), `void` with `fence` (the host became fenced), `rule` (what the
    /// hash binds changed) or `workflow` (its workflow or a role changed; logged once for each change), `stopped` (the host is stopped, or that
    /// cannot be read), else `armed`.
    fn column_rule_state(&self, row: &ColumnRuleRow, hash_now: &str, content_now: &str) -> (&'static str, Option<&'static str>) {
        if row.fence_void.is_some() {
            return ("void", Some("fence"));
        }
        let Some(approved) = row.rule_hash.as_deref() else { return ("waiting", None) };
        if approved != hash_now {
            return ("void", Some("rule"));
        }
        let Some(content) = row.rule_content.as_deref() else { return ("void", Some("rule")) };
        let mut seen = self.column_rules.void_seen.lock().unwrap_or_else(|e| e.into_inner());
        if content != content_now {
            if seen.insert(row.id.clone(), content_now.to_string()).as_deref() != Some(content_now) {
                let _ = self.log.append(None, "column_rule.void", json!({ "rule": row.id, "reason": "workflow" }));
            }
            return ("void", Some("workflow"));
        }
        // put back as it was approved: a change after it is told again
        seen.remove(&row.id);
        drop(seen);
        if self.store.guard_stopped().unwrap_or(true) {
            return ("stopped", None);
        }
        ("armed", None)
    }
}

impl Tasks {
    /// The trigger (12.6), called by `item_move_by` after its one status write and its event. A cheap filter on the STORED row the write returned:
    /// the Desktop decided it, its status is Chưa giao, Đang làm or Chờ duyệt, it has a repo, and a rule is saved for that repo and status. Then one
    /// thread runs `column_rule_fire`; the move does not wait for it and never fails because of it (D7). The thread holds the host weakly: a host that
    /// is gone starts nothing and leaves no line (D12). A thread that cannot be made runs the fire here.
    pub(super) fn column_trigger(&self, item: &WorkItem, shown_rev: u32, cause: Option<String>) {
        if item.decided_by != CLIENT_DESKTOP || !matches!(item.status, ItemStatus::Todo | ItemStatus::Doing | ItemStatus::Review) {
            return;
        }
        let Some(repo) = item.repo.as_deref() else { return };
        let Some(rule) = self.store.column_rules(Some(repo)).ok().and_then(|rules| rules.into_iter().find(|r| r.status == item.status.as_str())) else { return };
        let (rule_id, item_id, rev, weak) = (rule.id, item.id.clone(), item.rev, self.me.clone());
        let (rule_again, item_again, cause_again) = (rule_id.clone(), item_id.clone(), cause.clone());
        let spawned = std::thread::Builder::new().name("column-rule".into()).spawn(move || {
            if let Some(t) = weak.upgrade() {
                t.column_rule_fire(&rule_id, &item_id, shown_rev, rev, cause.as_deref());
            }
        });
        match spawned {
            #[cfg(test)]
            Ok(handle) => self.column_rules.threads.lock().unwrap_or_else(|e| e.into_inner()).push(handle),
            #[cfg(not(test))]
            Ok(_) => {}
            Err(_) => {
                self.column_rule_fire(&rule_again, &item_again, shown_rev, rev, cause_again.as_deref());
            }
        }
    }

    /// Tests: waits for every trigger thread this `Tasks` made, so a test reads the end of a trigger, never the middle of one.
    #[cfg(test)]
    pub(super) fn join_triggers(&self) {
        loop {
            let handles: Vec<_> = self.column_rules.threads.lock().unwrap_or_else(|e| e.into_inner()).drain(..).collect();
            if handles.is_empty() {
                return;
            }
            for h in handles {
                h.join().expect("a trigger thread panicked");
            }
        }
    }

    /// THE function that decides whether a status write starts a rule (AC9 calls it directly). `shown_rev` is the revision the Desktop showed when
    /// it moved, `rev` the Việc's revision after the move. It reads the STORED row, never what a client said: a Việc that is not at this move any
    /// more, or whose row was not decided by the Desktop, is skipped with nothing written. A refusal keeps one fixed reason word for the card and
    /// one event, both naming the move as `cause`; nothing is queued and nothing replays (Q31, D12).
    pub(super) fn column_rule_fire(&self, rule_id: &str, item_id: &str, shown_rev: u32, rev: u32, cause: Option<&str>) -> Fired {
        let (Ok(Some(row)), Ok(Some(item))) = (self.store.column_rule_get(rule_id), self.store.item_get(item_id)) else { return Fired::Skipped };
        if item.status.as_str() != row.status || item.rev != rev || item.decided_by != CLIENT_DESKTOP {
            return Fired::Skipped;
        }
        match self.column_rule_decide(&row, &item, shown_rev, cause) {
            Ok(run) => {
                let _ = self.log.append_linked(None, "column_rule.started", json!({ "rule": row.id, "item": item.id, "run": run }), Some(&item.id), cause);
                Fired::Started(run)
            }
            Err(Stop::Skip) => Fired::Skipped,
            Err(Stop::Refuse(word)) => {
                let _ = self.store.column_rule_refuse(&row.id, &item.id, rev, word);
                let _ = self.log.append_linked(None, "column_rule.refused", json!({ "rule": row.id, "item": item.id, "reason": word }), Some(&item.id), cause);
                Fired::Refused(word)
            }
        }
    }

    /// The steps of 12.6 in the monitor rule's order (the give and the Việc's own work before the folder). Each refusal is one reason word.
    fn column_rule_decide(&self, row: &ColumnRuleRow, item: &WorkItem, shown_rev: u32, cause: Option<&str>) -> Result<String, Stop> {
        let failed = |_: String| Stop::Refuse("failed");
        // an edit that cleared or changed the repo does not change the revision: the owner sees why
        if item.repo.as_deref() != Some(row.repo.as_str()) {
            return Err(Stop::Refuse("item_gate"));
        }
        // D16: the follow-up of a give is not a trigger
        if row.status == "doing" && self.store.item_given(&item.id, shown_rev).map_err(failed)? {
            return Err(Stop::Refuse("given"));
        }
        // the look first, then the row again: a fence that came on voids the rule before it starts; a look that cannot be made refuses (fail closed)
        match self.fence_look_checked("column_rule") {
            Ok(ids) if !ids.contains(&row.id) => {}
            _ => return Err(Stop::Refuse("void")),
        }
        let Some(row) = self.store.column_rule_get(&row.id).map_err(failed)? else { return Err(Stop::Skip) };
        let body: Body = serde_json::from_str(&row.body).map_err(|_| Stop::Refuse("failed"))?;
        let (hash, content) = (column_rule_hash(&row.repo, &row.status, &row.body), self.rule_content(&body.workflow));
        match self.column_rule_state(&row, &hash, &content).0 {
            "waiting" => return Err(Stop::Refuse("not_approved")),
            "void" => return Err(Stop::Refuse("void")),
            _ => {}
        }
        let by = format!("rule:{}", row.id);
        self.refuse_stopped(&by, "column rule").map_err(|_| Stop::Refuse("stopped"))?;
        // IKE-271: the owner may allow unattended runs where no fence holds (Windows never fences)
        let fence = sandbox::state(self.store.dir());
        if !sandbox::fences(&fence) && !fence.set.allow_unfenced {
            return Err(Stop::Refuse("unfenced"));
        }
        // ONE read for the hour's count, the Việc's own work and the folder (in that order, one lock): two triggers at once meet the same word whichever
        // of them came first, and the compare under the start lock gives the same one (AC34)
        let link = RuleLink {
            expect: RuleExpect {
                rule: row.id.clone(),
                item: item.id.clone(),
                repo: row.repo.clone(),
                status: row.status.clone(),
                rev: item.rev,
                shown_rev,
                body: row.body.clone(),
                hash,
                content: row.rule_content.clone().unwrap_or_default(),
                per_hour: body.rule.per_hour,
            },
            cause: cause.map(String::from),
        };
        if let Some(text) = self.store.rule_expect(&link.expect).map_err(failed)? {
            return Err(match rule_word(text) {
                Some("") => Stop::Skip,
                Some(word) => Stop::Refuse(word),
                None => Stop::Refuse("failed"),
            });
        }
        let signer = self.audit_signer(Class::Refused).map_err(|_| Stop::Refuse("audit_key"))?;
        // the key store may have waited: the stored void is the authority, read once more right before the run is made
        if self.store.column_rule_void_now(&row.id).map_err(failed)? {
            return Err(Stop::Refuse("void"));
        }
        // the task is the owner's template as written and the ticket is the Việc's key, never its `source.key` and never its text (Q27, D5)
        let start = rule_args(&row.repo, &body, &item.key, Some(item.id.clone()));
        self.wfrun_start_in(&start, &Decider::by(by), Some(signer), Some(StartLink::Rule(&link)), None).map(|run| run.id).map_err(|e| stop_of(&e))
    }
}

#[cfg(test)]
mod trigger_tests;

#[cfg(test)]
mod tests {
    use super::super::items::test_desktop;
    use super::*;
    use crate::host::audit::{KeyMode, KeySource, MemKeys};
    use crate::host::{NoObserver, RING_BYTES};

    struct Rig {
        t: Arc<Tasks>,
        log: Arc<EventLog>,
        keys: Arc<MemKeys>,
        d: std::path::PathBuf,
        repo: String,
        desk: ItemDecider,
    }

    impl Drop for Rig {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.d);
        }
    }

    /// A host in a folder of its own, a git folder for the repo, one accepted Desktop key, a usable key store, and the workflow `wf-col` over the
    /// role `qa`.
    fn rig(name: &str) -> Rig {
        let d = std::env::temp_dir().join(format!("iketerm-column-rules-wire-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let log = EventLog::open(&d.join("events"), 1).unwrap();
        let t = Tasks::new(Store::open(&d).unwrap(), log.clone(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
        let keys = MemKeys::new();
        t.audit_source_for_tests(KeySource::Mem(keys.clone()));
        let desk = test_desktop(&d);
        let repo = git_folder(&d, "repo");
        t.role_save(&Role { id: "qa".into(), name: "QA".into(), instruction: "You test.".into(), ..Default::default() }).unwrap();
        let r = Rig { t, log, keys, d, repo, desk };
        flow(&r, "wf-col", "first");
        r
    }

    fn git_folder(d: &std::path::Path, name: &str) -> String {
        let f = d.join(name);
        std::fs::create_dir_all(f.join(".git")).unwrap();
        std::fs::write(f.join(".git").join("config"), "").unwrap();
        crate::host::repoid::main_worktree(&f).unwrap()
    }

    /// Saves (or changes) the workflow `id`, whose one step says `task`.
    fn flow(r: &Rig, id: &str, task: &str) {
        let stage = Stage { condition: None, checks: Default::default(), id: "s1".into(), name: "s1".into(), arrangement: Arrangement::Sequence, mode: StageMode::Auto, steps: vec![WorkflowStep { retry: None, id: "a".into(), role: "qa".into(), task: task.into() }], fix_loop: None, gate: String::new(), push: false };
        r.t.workflow_save(&Workflow { id: id.into(), name: "Col".into(), description: String::new(), stages: vec![stage], builtin: None }).unwrap();
    }

    fn rule(r: &Rig, status: ItemStatus) -> ColumnRule {
        ColumnRule {
            id: String::new(),
            repo: r.repo.clone(),
            status,
            workflow: "wf-col".into(),
            prompt: "Fix the ticket".into(),
            rule: MonitorRule { per_hour: 2, permissions: Some(PermissionsArg { mode: Some("acceptEdits".into()), ..Default::default() }), limits: Some(LimitsArg { max_seconds: Some(600), ..Default::default() }), model: None, effort: None },
            state: String::new(),
            approval_hash: String::new(),
            void: None,
            approved_at: None,
            refused: None,
            created_at: String::new(),
        }
    }

    fn saved(r: &Rig, status: ItemStatus) -> ColumnRule {
        r.t.column_rule_save(&rule(r, status), &r.desk).unwrap()
    }

    fn approve(r: &Rig, rule: &ColumnRule) -> Result<ColumnRule, ErrorBody> {
        r.t.column_rule_approve(&ColumnRuleApprove { id: rule.id.clone(), approval_hash: rule.approval_hash.clone() }, &r.desk)
    }

    fn get(r: &Rig, id: &str) -> ColumnRule {
        r.t.column_rule_list(&ColumnRuleList::default(), &r.desk).unwrap().rules.into_iter().find(|x| x.id == id).unwrap()
    }

    fn kinds(r: &Rig) -> Vec<String> {
        // the key's own first row (`key.created`) is not a decision of these commands
        r.t.store.audit_rows().unwrap().into_iter().map(|x| x.kind).filter(|k| k != "key.created").collect()
    }

    fn events(r: &Rig, kind: &str) -> usize {
        r.log.tail(0, 5000).iter().filter(|e| e["type"] == kind).count()
    }

    fn state(r: &Rig, id: &str) -> (String, Option<String>) {
        let x = get(r, id);
        (x.state, x.void)
    }

    /// AC4: each refusal is `InvalidArgs` and stores nothing.
    #[test]
    fn a_save_refuses_each_bad_rule_with_invalid_args_and_stores_nothing() {
        let r = rig("save-refused");
        let not_git = r.d.join("plain");
        std::fs::create_dir_all(&not_git).unwrap();
        let cases: Vec<(&str, ColumnRule)> = vec![
            ("backlog", ColumnRule { status: ItemStatus::Backlog, ..rule(&r, ItemStatus::Todo) }),
            ("done", ColumnRule { status: ItemStatus::Done, ..rule(&r, ItemStatus::Todo) }),
            ("cancelled", ColumnRule { status: ItemStatus::Cancelled, ..rule(&r, ItemStatus::Todo) }),
            ("a relative repo", ColumnRule { repo: "relative/repo".into(), ..rule(&r, ItemStatus::Todo) }),
            ("a folder outside any repo", ColumnRule { repo: not_git.to_string_lossy().into(), ..rule(&r, ItemStatus::Todo) }),
            ("per hour 0", ColumnRule { rule: MonitorRule { per_hour: 0, ..rule(&r, ItemStatus::Todo).rule }, ..rule(&r, ItemStatus::Todo) }),
            ("per hour 21", ColumnRule { rule: MonitorRule { per_hour: 21, ..rule(&r, ItemStatus::Todo).rule }, ..rule(&r, ItemStatus::Todo) }),
            ("an empty template", ColumnRule { prompt: "  \n".into(), ..rule(&r, ItemStatus::Todo) }),
            ("a template over the limit", ColumnRule { prompt: "x".repeat(PROMPT_MAX + 1), ..rule(&r, ItemStatus::Todo) }),
        ];
        for (what, c) in cases {
            let e = r.t.column_rule_save(&c, &r.desk).unwrap_err();
            assert_eq!(e.code, ErrorCode::InvalidArgs, "{what}: {}", e.message);
        }
        let e = r.t.column_rule_save(&ColumnRule { workflow: "wf-none".into(), ..rule(&r, ItemStatus::Todo) }, &r.desk).unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidArgs, "a workflow the host does not know");
        assert!(r.t.store.column_rules(None).unwrap().is_empty(), "a refusal stores nothing");
        // the limit itself is accepted
        let ok = r.t.column_rule_save(&ColumnRule { prompt: "x".repeat(PROMPT_MAX), ..rule(&r, ItemStatus::Todo) }, &r.desk).unwrap();
        assert_eq!((ok.state.as_str(), ok.status, ok.workflow.as_str()), ("waiting", ItemStatus::Todo, "wf-col"));
        assert!(ok.id.starts_with("cr-") && !ok.approval_hash.is_empty() && ok.void.is_none() && ok.approved_at.is_none());
        assert_eq!(events(&r, "column_rule.saved"), 1);
    }

    /// AC4: one live rule per repo and status, at most 50 on a host, and an update onto another rule's place is refused too.
    #[test]
    fn a_second_rule_for_a_place_and_a_51st_rule_are_refused() {
        let r = rig("save-limits");
        let a = saved(&r, ItemStatus::Doing);
        let e = r.t.column_rule_save(&rule(&r, ItemStatus::Doing), &r.desk).unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidArgs, "{}", e.message);
        let b = saved(&r, ItemStatus::Review);
        let e = r.t.column_rule_save(&ColumnRule { id: b.id.clone(), status: ItemStatus::Doing, ..rule(&r, ItemStatus::Doing) }, &r.desk).unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidArgs, "an update onto another rule's place");
        assert_eq!(get(&r, &a.id).status, ItemStatus::Doing);
        // 2 rules exist; 48 more by SQL, each its own repo, bring the host to 50
        {
            let c = r.t.store.conn_for_tests();
            for i in 0..48 {
                c.execute("INSERT INTO column_rules (id, repo, status, body, created_at, updated_at) VALUES (?1, ?2, 'todo', '{}', 'x', 'x')", rusqlite::params![format!("cr-fill{i}"), format!("/fill/{i}")]).unwrap();
            }
        }
        let e = r.t.column_rule_save(&ColumnRule { id: String::new(), ..rule(&r, ItemStatus::Todo) }, &r.desk).unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidArgs, "the 51st rule: {}", e.message);
        assert_eq!(r.t.store.column_rules(None).unwrap().len(), 50);
        assert_eq!(r.t.column_rule_save(&ColumnRule { id: a.id.clone(), prompt: "changed".into(), ..rule(&r, ItemStatus::Doing) }, &r.desk).unwrap().prompt, "changed", "a rule at the limit may still be changed");
        assert_eq!(r.t.column_rule_save(&ColumnRule { id: "cr-none".into(), ..rule(&r, ItemStatus::Todo) }, &r.desk).unwrap_err().code, ErrorCode::NotFound);
    }

    /// Every command is the accepted Desktop's: a phone, a rule, a Desktop whose key is not accepted and an empty decider are refused, and nothing
    /// is stored or changed.
    #[test]
    fn only_an_accepted_desktop_may_use_the_five_commands() {
        let r = rig("who");
        let a = saved(&r, ItemStatus::Doing);
        let rogue = ItemDecider::from_proven_key("a-key-the-host-never-accepted");
        for who in [ItemDecider::raw("phone:d1", "d1"), ItemDecider::raw("rule:hm-1", "hm-1"), ItemDecider::raw("", ""), rogue] {
            let forbidden = |e: ErrorBody| assert_eq!(e.code, ErrorCode::Forbidden, "{:?}", who.by());
            forbidden(r.t.column_rule_list(&ColumnRuleList::default(), &who).unwrap_err());
            forbidden(r.t.column_rule_save(&rule(&r, ItemStatus::Review), &who).unwrap_err());
            forbidden(r.t.column_rule_approve(&ColumnRuleApprove { id: a.id.clone(), approval_hash: a.approval_hash.clone() }, &who).unwrap_err());
            forbidden(r.t.column_rule_disable(&a.id, &who).unwrap_err());
            forbidden(r.t.column_rule_delete(&a.id, &who).unwrap_err());
        }
        assert_eq!(r.t.store.column_rules(None).unwrap().len(), 1);
        assert!(r.t.store.audit_rows().unwrap().is_empty());
        assert_eq!(get(&r, &a.id).state, "waiting");
    }

    /// AC5: the approval refuses a rule with no permissions, one whose only limit is turns or that has none, and a stale hash; each with
    /// `InvalidArgs` and the rule unchanged.
    #[test]
    fn an_approval_needs_permissions_a_time_or_cost_limit_and_the_hash_the_box_showed() {
        let r = rig("approve-refused");
        let limits = |l: LimitsArg| MonitorRule { limits: Some(l), ..rule(&r, ItemStatus::Doing).rule };
        let cases = [
            ("no permissions", MonitorRule { permissions: None, ..rule(&r, ItemStatus::Doing).rule }),
            ("no limit", MonitorRule { limits: None, ..rule(&r, ItemStatus::Doing).rule }),
            ("turns only", limits(LimitsArg { max_turns: Some(5), ..Default::default() })),
            ("a cost of zero", limits(LimitsArg { max_budget_usd: Some(0.0), ..Default::default() })),
        ];
        for (what, mr) in cases {
            let x = r.t.column_rule_save(&ColumnRule { rule: mr, ..rule(&r, ItemStatus::Doing) }, &r.desk).unwrap();
            let e = approve(&r, &x).unwrap_err();
            assert_eq!(e.code, ErrorCode::InvalidArgs, "{what}");
            assert_eq!(get(&r, &x.id).state, "waiting", "{what}");
            r.t.column_rule_delete(&x.id, &r.desk).unwrap();
        }
        let x = saved(&r, ItemStatus::Doing);
        let e = r.t.column_rule_approve(&ColumnRuleApprove { id: x.id.clone(), approval_hash: "not-the-hash".into() }, &r.desk).unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidArgs, "{}", e.message);
        assert_eq!(r.t.column_rule_approve(&ColumnRuleApprove { id: "cr-none".into(), approval_hash: x.approval_hash.clone() }, &r.desk).unwrap_err().code, ErrorCode::NotFound);
        assert_eq!(get(&r, &x.id).state, "waiting");
        assert!(!kinds(&r).contains(&"column_rule.approved".to_string()), "no approval row, only the stop rows of the deletes above");
        assert_eq!(events(&r, "column_rule.approved"), 0);
        // a time alone, a cost alone and both are limits
        for l in [LimitsArg { max_seconds: Some(60), ..Default::default() }, LimitsArg { max_budget_usd: Some(0.5), ..Default::default() }, LimitsArg { max_turns: Some(3), max_seconds: Some(60), ..Default::default() }] {
            let y = r.t.column_rule_save(&ColumnRule { id: x.id.clone(), rule: limits(l), ..rule(&r, ItemStatus::Doing) }, &r.desk).unwrap();
            assert_eq!(approve(&r, &y).unwrap().state, "armed");
        }
    }

    /// AC5: a rule or workflow changed after the Desktop read it makes its hash stale: the approval is refused and nothing is written.
    #[test]
    fn a_rule_or_workflow_changed_after_the_box_read_it_cannot_be_approved_on_the_old_hash() {
        let r = rig("approve-stale");
        let x = saved(&r, ItemStatus::Doing);
        r.t.column_rule_save(&ColumnRule { id: x.id.clone(), prompt: "another".into(), ..rule(&r, ItemStatus::Doing) }, &r.desk).unwrap();
        assert_eq!(approve(&r, &x).unwrap_err().code, ErrorCode::InvalidArgs, "the rule changed");
        let y = get(&r, &x.id);
        assert_ne!(y.approval_hash, x.approval_hash);
        flow(&r, "wf-col", "second");
        assert_eq!(approve(&r, &y).unwrap_err().code, ErrorCode::InvalidArgs, "its workflow changed");
        let z = get(&r, &x.id);
        r.t.role_save(&Role { id: "qa".into(), name: "QA".into(), instruction: "You test twice.".into(), ..Default::default() }).unwrap();
        assert_eq!(approve(&r, &z).unwrap_err().code, ErrorCode::InvalidArgs, "a role of its workflow changed");
        assert_eq!(get(&r, &x.id).state, "waiting");
        assert_eq!(approve(&r, &get(&r, &x.id)).unwrap().state, "armed", "the hash read now is the one that holds");
    }

    /// AC5: the approval is a row that opens: with the key locked it is refused with the key's own words and the rule stays waiting; with the key
    /// usable it writes one `column_rule.approved` row of class refused (keyed) naming the Desktop key's fingerprint, and one event.
    #[test]
    fn an_approval_is_refused_while_the_audit_key_is_unusable_and_otherwise_writes_one_keyed_row() {
        let r = rig("approve-key");
        let x = saved(&r, ItemStatus::Doing);
        r.keys.answer(KeyMode::Locked);
        let e = approve(&r, &x).unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden);
        assert_eq!(e.message, crate::host::audit::Refusal::Locked.text(), "the audit's fixed text, the same on every OS");
        assert_eq!(get(&r, &x.id).state, "waiting");
        assert!(kinds(&r).is_empty() && events(&r, "column_rule.approved") == 0);
        r.keys.answer(KeyMode::Usable);
        r.t.audit_retry_for_tests();
        let a = approve(&r, &x).unwrap();
        assert_eq!(a.state, "armed");
        assert!(a.approved_at.is_some());
        let rows: Vec<_> = r.t.store.audit_rows().unwrap().into_iter().filter(|w| w.kind != "key.created").collect();
        assert_eq!(rows.len(), 1);
        let w = &rows[0];
        assert_eq!((w.kind.as_str(), w.actor.as_str(), w.target_kind.as_str(), w.target_id.as_str(), w.keyed), ("column_rule.approved", "desktop", "column_rule", x.id.as_str(), true));
        assert_eq!(w.decider_id.as_deref(), Some(r.desk.id()), "the Desktop key's fingerprint");
        assert_eq!(events(&r, "column_rule.approved"), 1);
        let line = r.log.tail(0, 5000).into_iter().find(|e| e["type"] == "column_rule.approved").unwrap();
        assert_eq!((line["data"]["rule"].as_str(), line["data"]["perHour"].as_u64()), (Some(x.id.as_str()), Some(2)));
        assert!(!line.to_string().contains("Fix the ticket"), "no template in an event");
    }

    /// AC6: each change of what the rule binds voids an approved rule (`rule`); putting it back heals; the approval lifts the void. A workflow or
    /// role change voids with `workflow` and heals the same way.
    #[test]
    fn each_change_of_what_an_approval_binds_voids_the_rule_and_putting_it_back_heals() {
        let r = rig("void");
        let other_repo = git_folder(&r.d, "other");
        let base = rule(&r, ItemStatus::Doing);
        let x = r.t.column_rule_save(&base, &r.desk).unwrap();
        approve(&r, &x).unwrap();
        assert_eq!(state(&r, &x.id), ("armed".into(), None));
        let again = |c: ColumnRule| r.t.column_rule_save(&ColumnRule { id: x.id.clone(), ..c }, &r.desk).unwrap();
        let rl = |f: &dyn Fn(&mut MonitorRule)| {
            let mut m = base.rule.clone();
            f(&mut m);
            ColumnRule { rule: m, ..base.clone() }
        };
        let changes = [
            ("status", ColumnRule { status: ItemStatus::Review, ..base.clone() }),
            ("repo", ColumnRule { repo: other_repo.clone(), ..base.clone() }),
            ("prompt", ColumnRule { prompt: "Other words".into(), ..base.clone() }),
            ("per_hour", rl(&|m| m.per_hour = 3)),
            ("permissions", rl(&|m| m.permissions = Some(PermissionsArg { mode: Some("plan".into()), ..Default::default() }))),
            ("limits", rl(&|m| m.limits = Some(LimitsArg { max_seconds: Some(601), ..Default::default() }))),
            ("model", rl(&|m| m.model = Some("opus".into()))),
            ("effort", rl(&|m| m.effort = Some("high".into()))),
        ];
        for (what, c) in changes {
            let v = again(c);
            assert_eq!((v.state.as_str(), v.void.as_deref()), ("void", Some("rule")), "{what}");
            let back = again(base.clone());
            assert_eq!((back.state.as_str(), back.void), ("armed", None), "{what}: put back, it holds again");
        }
        // the workflow and a role it uses
        flow(&r, "wf-col", "second");
        assert_eq!(state(&r, &x.id), ("void".into(), Some("workflow".into())));
        assert_eq!(events(&r, "column_rule.void"), 1, "told once");
        assert_eq!(state(&r, &x.id).1.as_deref(), Some("workflow"));
        assert_eq!(events(&r, "column_rule.void"), 1, "not again on the next read");
        flow(&r, "wf-col", "first");
        assert_eq!(state(&r, &x.id), ("armed".into(), None), "the workflow put back");
        r.t.role_save(&Role { id: "qa".into(), name: "QA".into(), instruction: "You test twice.".into(), ..Default::default() }).unwrap();
        assert_eq!(state(&r, &x.id), ("void".into(), Some("workflow".into())));
        // the approval lifts it, on the rule as it is now
        assert_eq!(approve(&r, &get(&r, &x.id)).unwrap().state, "armed");
        // a fence void (V1-7) is the host's own mark; only the approval lifts it
        r.t.store.conn_for_tests().execute("UPDATE column_rules SET rule_hash = NULL, rule_content = NULL, fence_void = 'x' WHERE id = ?1", [&x.id]).unwrap();
        assert_eq!(state(&r, &x.id), ("void".into(), Some("fence".into())));
        let after_save = again(base.clone());
        assert_eq!(after_save.void.as_deref(), Some("fence"), "a save does not lift it");
        assert_eq!(approve(&r, &get(&r, &x.id)).unwrap().state, "armed");
    }

    /// 12.5: the state of a rule while the host is stopped is `stopped`, and `armed` again after the re-arm.
    #[test]
    fn a_stopped_host_shows_an_approved_rule_as_stopped() {
        let r = rig("stopped");
        let x = saved(&r, ItemStatus::Review);
        assert_eq!(state(&r, &x.id).0, "waiting", "a stop does not make a waiting rule look approved");
        approve(&r, &x).unwrap();
        r.t.store.set_stopped_for_tests(true);
        assert_eq!(state(&r, &x.id), ("stopped".into(), None));
        r.t.store.set_stopped_for_tests(false);
        assert_eq!(state(&r, &x.id), ("armed".into(), None));
    }

    /// D13, PM decision T: turning a rule off takes the approval back (the rule stays, waiting) and writes a stop-class row that the key never
    /// blocks; deleting removes the rule with the same kind of row. An unknown id is `NotFound`; a second delete finds nothing.
    #[test]
    fn disable_and_delete_write_stop_rows_even_with_the_key_locked() {
        let r = rig("disable");
        let x = saved(&r, ItemStatus::Doing);
        let y = saved(&r, ItemStatus::Review);
        approve(&r, &x).unwrap();
        r.keys.answer(KeyMode::Locked);
        let off = r.t.column_rule_disable(&x.id, &r.desk).unwrap();
        assert_eq!((off.state.as_str(), off.approved_at.clone()), ("waiting", None));
        assert_eq!(off.prompt, "Fix the ticket", "the rule stays");
        r.t.column_rule_delete(&y.id, &r.desk).unwrap();
        r.keys.answer(KeyMode::Usable);
        r.t.audit_retry_for_tests();
        assert_eq!(kinds(&r), ["column_rule.approved", "column_rule.disabled", "column_rule.deleted"]);
        let rows: Vec<_> = r.t.store.audit_rows().unwrap().into_iter().filter(|w| w.kind != "key.created").collect();
        assert_eq!((rows[1].decider_id.as_deref(), rows[1].target_id.as_str()), (Some(r.desk.id()), x.id.as_str()));
        assert_eq!(rows[2].target_id, y.id);
        assert_eq!((events(&r, "column_rule.disabled"), events(&r, "column_rule.deleted")), (1, 1));
        assert_eq!(r.t.store.column_rules(None).unwrap().len(), 1);
        assert_eq!(r.t.column_rule_delete(&y.id, &r.desk).unwrap_err().code, ErrorCode::NotFound);
        assert_eq!(r.t.column_rule_disable("cr-none", &r.desk).unwrap_err().code, ErrorCode::NotFound);
        assert_eq!(kinds(&r).len(), 3, "a refusal writes no row");
        // turning it on again is a new approval
        assert_eq!(approve(&r, &get(&r, &x.id)).unwrap().state, "armed");
    }

    /// AC22: a column rule's id is its own: `cr-…`, never a monitor's `hm-…`; a rule cannot be saved under a monitor's id, a monitor cannot be saved
    /// under a rule's, and the hour's count and the stop check key on `rule:<id>`, so the two never share one.
    #[test]
    fn a_column_rule_and_a_monitor_never_share_an_id() {
        let r = rig("ids");
        let m = r.t.monitor_save(&HostMonitor { name: "M".into(), repo: r.repo.clone(), on: false, every_sec: 60, kind: "cron".into(), tool: "shell".into(), params: [("cron".to_string(), "* * * * *".to_string())].into(), workflow: "wf-col".into(), prompt: "p".into(), ..Default::default() }, CLIENT_DESKTOP).unwrap();
        let c = saved(&r, ItemStatus::Doing);
        assert!(m.id.starts_with("hm-") && c.id.starts_with("cr-") && m.id != c.id, "{} {}", m.id, c.id);
        assert_eq!(r.t.column_rule_save(&ColumnRule { id: m.id.clone(), ..rule(&r, ItemStatus::Review) }, &r.desk).unwrap_err().code, ErrorCode::NotFound, "a rule under a monitor's id");
        let e = r.t.monitor_save(&HostMonitor { id: c.id.clone(), ..m.clone() }, CLIENT_DESKTOP).unwrap_err();
        assert_eq!(e.code, ErrorCode::NotFound, "a monitor under a rule's id");
        // the same hour holds a run of each; each count is its own
        let now = now_iso();
        let hour_ago = crate::host::time::iso(std::time::SystemTime::now() - Duration::from_secs(3600));
        {
            let cn = r.t.store.conn_for_tests();
            cn.execute("INSERT INTO tasks (id, title, prompt, cwd, desired, observed, created_at, updated_at) VALUES ('tk-0', 't', 'p', '/', 'active', 'new', 'x', 'x')", []).unwrap();
            for (i, by) in [format!("rule:{}", m.id), format!("rule:{}", c.id), format!("rule:{}", c.id)].iter().enumerate() {
                cn.execute("INSERT INTO wf_runs (id, workflow_id, name, snapshot, task_id, state, ticket, trace, decided_by, created_at, ended_at) VALUES (?1, 'wf-col', 'Col', '{}', ?2, 'succeeded', '', '{}', ?3, ?4, ?4)", rusqlite::params![format!("wr-{i}"), "tk-0", by, now]).unwrap();
            }
        }
        assert_eq!((r.t.store.runs_by(&format!("rule:{}", m.id), &hour_ago).unwrap(), r.t.store.runs_by(&format!("rule:{}", c.id), &hour_ago).unwrap()), (1, 2));
    }

    /// The list is one repo's or every repo's, and the line of the latest refused trigger shows under its rule only while its Việc is at the revision
    /// of that move.
    #[test]
    fn the_list_filters_by_repo_and_shows_the_latest_refusal_under_its_rule() {
        let r = rig("list");
        let other = git_folder(&r.d, "other");
        let a = saved(&r, ItemStatus::Doing);
        let b = r.t.column_rule_save(&ColumnRule { repo: other.clone(), ..rule(&r, ItemStatus::Doing) }, &r.desk).unwrap();
        let ids = |l: ColumnRulesOk| l.rules.into_iter().map(|x| x.id).collect::<Vec<_>>();
        assert_eq!(ids(r.t.column_rule_list(&ColumnRuleList::default(), &r.desk).unwrap()), [a.id.clone(), b.id.clone()]);
        assert_eq!(ids(r.t.column_rule_list(&ColumnRuleList { repo: Some(other) }, &r.desk).unwrap()), std::slice::from_ref(&b.id));
        assert!(ids(r.t.column_rule_list(&ColumnRuleList { repo: Some("/none".into()) }, &r.desk).unwrap()).is_empty());
        assert!(get(&r, &a.id).refused.is_none());
        {
            let c = r.t.store.conn_for_tests();
            c.execute("INSERT INTO work_items (id, key, type, title, status, rev, decided_by, decider_id, decided_at, created_at, updated_at) VALUES ('wi-1', 'VIEC-1', 'task', 't', 'doing', 2, 'desktop', 'fp', 'x', 'x', 'x')", []).unwrap();
            c.execute("INSERT INTO column_rule_refusals (item_id, rule_id, rev, reason, at) VALUES ('wi-1', ?1, 2, 'hour_cap', '2026-12-15T10:00:00Z')", [&a.id]).unwrap();
        }
        let line = get(&r, &a.id).refused.unwrap();
        assert_eq!((line.item.as_str(), line.reason.as_str(), line.at.as_str()), ("wi-1", "hour_cap", "2026-12-15T10:00:00Z"));
        r.t.store.conn_for_tests().execute("UPDATE work_items SET rev = 3 WHERE id = 'wi-1'", []).unwrap();
        assert!(get(&r, &a.id).refused.is_none(), "the Việc moved on: the line is gone");
    }

    /// The answer carries the host's fields and the wire JSON is the camelCase shape the Desktop reads; a rule that holds no text of a Việc and no
    /// approval field in its stored body.
    #[test]
    fn the_stored_body_holds_the_owners_choices_and_no_approval() {
        let r = rig("body");
        let x = saved(&r, ItemStatus::Doing);
        approve(&r, &x).unwrap();
        let row = r.t.store.column_rule_get(&x.id).unwrap().unwrap();
        let body: Value = serde_json::from_str(&row.body).unwrap();
        let mut keys: Vec<&str> = body.as_object().unwrap().keys().map(String::as_str).collect();
        keys.sort();
        assert_eq!(keys, ["prompt", "rule", "workflow"]);
        assert!(!row.body.contains("rule_hash") && !row.body.contains("ruleHash") && !row.body.contains("fence"));
        let wire = serde_json::to_value(get(&r, &x.id)).unwrap();
        assert_eq!((wire["state"].as_str(), wire["status"].as_str(), wire["rule"]["perHour"].as_u64()), (Some("armed"), Some("doing"), Some(2)));
        assert!(wire["approvalHash"].as_str().is_some_and(|h| h.len() == 64) && wire["createdAt"].is_string() && wire["approvedAt"].is_string());
        assert!(wire.get("void").is_none() && wire.get("refused").is_none(), "absent, not null");
    }

    /// A run time that is under 10 seconds or over 2 hours bounds nothing a person watches for: refused at the save, and at the approval of a body that
    /// somehow holds one; a cost alone still bounds a run.
    #[test]
    fn a_run_time_outside_ten_seconds_to_two_hours_is_refused_at_the_save_and_is_no_bound_at_the_approval() {
        let r = rig("seconds");
        let with = |l: LimitsArg| MonitorRule { limits: Some(l), ..rule(&r, ItemStatus::Doing).rule };
        let seconds = |s: u64| with(LimitsArg { max_seconds: Some(s), ..Default::default() });
        for s in [0, 1, 9, 7201, 31_536_000] {
            let e = r.t.column_rule_save(&ColumnRule { rule: seconds(s), ..rule(&r, ItemStatus::Doing) }, &r.desk).unwrap_err();
            assert_eq!(e.code, ErrorCode::InvalidArgs, "{s} seconds");
        }
        assert!(r.t.column_rule_list(&ColumnRuleList::default(), &r.desk).unwrap().rules.is_empty(), "nothing was stored");
        for s in [10, 7200] {
            let x = r.t.column_rule_save(&ColumnRule { rule: seconds(s), ..rule(&r, ItemStatus::Doing) }, &r.desk).unwrap();
            assert_eq!(approve(&r, &x).unwrap().state, "armed", "{s} seconds");
            r.t.column_rule_delete(&x.id, &r.desk).unwrap();
        }
        // a cost alone, and a cost beside a time that is not one, as before
        let cost = with(LimitsArg { max_budget_usd: Some(0.5), ..Default::default() });
        let x = r.t.column_rule_save(&ColumnRule { rule: cost, ..rule(&r, ItemStatus::Doing) }, &r.desk).unwrap();
        assert_eq!(approve(&r, &x).unwrap().state, "armed");
        // a body written another way (an older host, a hand edit) with a time of a day is no bound at the approval
        let y = r.t.column_rule_save(&ColumnRule { rule: seconds(600), ..rule(&r, ItemStatus::Review) }, &r.desk).unwrap();
        r.t.store.conn_for_tests().execute("UPDATE column_rules SET body = replace(body, '\"maxSeconds\":600', '\"maxSeconds\":86400') WHERE id = ?1", [&y.id]).unwrap();
        let shown = get(&r, &y.id);
        assert!(approve(&r, &shown).is_err());
        assert_eq!(get(&r, &y.id).state, "waiting");
        assert!(!limited(&Some(LimitsArg { max_seconds: Some(86400), ..Default::default() })));
        assert!(!limited(&Some(LimitsArg { max_seconds: Some(86400), max_budget_usd: Some(1.0), ..Default::default() })), "a time out of range is refused even beside a cost");
        assert!(limited(&Some(LimitsArg { max_budget_usd: Some(1.0), ..Default::default() })), "a cost and no time stays valid");
        assert!(limited(&Some(LimitsArg { max_seconds: Some(60), max_budget_usd: Some(1.0), ..Default::default() })));
    }

    /// `stop_of` says `unfenced` for `refuse_unattended`'s own text and for nothing else (an extension's permission refusal is `Forbidden` too).
    #[test]
    fn only_the_unattended_refusals_own_text_is_called_unfenced() {
        let r = rig("unfenced-text");
        let off = crate::host_proto::msg::SandboxState { set: crate::host_proto::msg::SandboxSet { off: true, domains: vec![], only_fenced: false, allow_unfenced: false, env_extra: None, read_extra: None }, ..sandbox::state(&r.d) };
        let text = sandbox::unattended_refusal(&off, "rule:cr-x").expect("a refusal");
        assert!(text.starts_with(UNFENCED_TEXT), "{text}");
        assert!(matches!(stop_of(&err(ErrorCode::Forbidden, text).into()), Stop::Refuse("unfenced")));
        for other in ["the extension did not ask for the variable X", "the permissions are wider than the extension's"] {
            assert!(matches!(stop_of(&err(ErrorCode::Forbidden, other).into()), Stop::Refuse("failed")), "{other}");
        }
        assert!(matches!(stop_of(&err(ErrorCode::InvalidArgs, "x").into()), Stop::Refuse("failed")));
    }
}
