//! The push gate (IKE-273, docs/h2b-gated-push-spec.md): a stage with `push` on ends in a stage gate that shows what the host would push and
//! open a pull request of. Nothing leaves the machine before a person approves it; the host pushes from its own process with the user's own
//! login, never the run's, through the one hardened push of `git/review.rs`.
//!
//! - The gate is built on a thread of its own (`push_build_later`), never inside an engine pass or a request: git in a large folder takes
//!   seconds, and every git command has a time limit. A stage with nothing to push makes no gate.
//! - An approval is bound to what the client showed (`head`, `stamp`, `textHash`) and to the folder as it is when the approval comes; a
//!   change refreshes the gate (`gate.updated`) and the approval records nothing. A push that changes a CI path is approved at the Desktop.
//! - The push runs on a thread of its own (`push_start`) and writes its result on the gate; a failure keeps the gate approved, with the
//!   message, and the Desktop retries (`gate.push_retry`). The Desktop edits the text while the gate is pending (`gate.push_edit`).
//! - The log has ids, the branch, the head, the address (redacted), who decided and the link; never the title, the body or a token.
use super::check_runs::full_local;
use super::*;
use crate::host::repoid;
use crate::git::review::{self, PrAsk, PushText};
use crate::host::runtime::cut_text;
use crate::host::store::clean_url;
use crate::lang::tr;

/// The notes of a push stage that pushed nothing.
pub const NOT_PUSHED: &str = "not pushed";
pub const NOTHING_TO_PUSH: &str = "nothing to push";

/// What is only in memory: a host that restarts builds a gate again, and a push that was going is marked failed (`gates_push_interrupted`).
#[derive(Default)]
pub(super) struct PushState {
    /// The (run, stage) whose gate a thread builds.
    building: Mutex<HashSet<(String, String)>>,
    /// The (run, stage) that had nothing to push.
    nothing: Mutex<HashSet<(String, String)>>,
    /// One change of a push gate at a time: a decision, an edit, a refresh and a push's result never cross.
    // ponytail: one lock for every push gate of the host; per gate if many are decided at once
    lock: Mutex<()>,
}

fn forbidden(m: impl Into<String>) -> ErrorBody {
    err(ErrorCode::Forbidden, m)
}

fn bad(m: impl Into<String>) -> ErrorBody {
    err(ErrorCode::InvalidArgs, m)
}

/// Why a push gate of a stage with checks cannot be approved. It names no check: the phone shows it.
fn unchecked() -> String {
    tr("Nội dung này chưa có đủ kiểm tra đạt. Chạy kiểm tra, rồi bấm “Kiểm tra lại”.", "Not every check has passed for this content. Run the checks, then press “Check again”.")
}

fn look_again() -> String {
    tr("Nội dung push đã đổi; xem lại rồi duyệt", "The push changed; look at it again")
}

impl Tasks {
    /// Whether the stage was found to have nothing to push; the mark is taken: the stage ends on it.
    pub(super) fn push_nothing(&self, run: &str, stage: &str) -> bool {
        self.push.nothing.lock().unwrap().remove(&(run.to_string(), stage.to_string()))
    }

    /// The checks the stage of a push gate requires; `Err`: it asked for some and which cannot be told.
    fn push_checks(&self, run: &str, stage: &str) -> Result<Vec<String>, ()> {
        if let Some(ctx) = self.wf_runs.lock().unwrap().get(run) {
            return ctx.workflow.stages.iter().find(|s| s.id == stage).map(|s| s.checks.clone()).ok_or(());
        }
        match self.store.stage_checks_text(run, stage) {
            Ok(None) => Ok(vec![]),
            _ => Err(()),
        }
    }

    /// Blocks new content of a gate of a stage with checks, unmeasured. A reason of the push part itself stays.
    fn push_unchecked(&self, run: &str, stage: &str, p: &mut PushGate) {
        if self.push_checks(run, stage).is_ok_and(|names| names.is_empty()) {
            return;
        }
        p.blocked.get_or_insert_with(unchecked);
    }

    /// What a gate is about to show, held against the stage's checks: they are asked of the content, and the push part is read again.
    /// Blocked unless every one passed and nothing moved meanwhile (13.9). Called with no lock held.
    fn push_measured(&self, cwd: &str, run: &str, stage: &str, p: &mut PushGate, again: impl FnOnce(&PushGate) -> PushGate) {
        let names = self.push_checks(run, stage);
        if p.blocked.is_some() || names.as_ref().is_ok_and(Vec::is_empty) {
            return;
        }
        // the folder as the stage's own checks take it
        let folder = repoid::approved_folder(cwd).filter(|_| full_local(cwd));
        let passed = names.is_ok_and(|n| folder.is_some_and(|f| self.checks_unmet(&f, None, Some(&n)).is_ok_and(|u| u.unmet.is_empty())));
        #[cfg(test)]
        self.at("pushed-checked");
        let still = passed && {
            let now = again(p);
            (&now.stamp, &now.head) == (&p.stamp, &p.head)
        };
        if !still {
            p.blocked = Some(unchecked());
        }
    }

    /// The title and the body a gate is made with: through the filter of the run record, and only then cut. With no filter nothing the
    /// run or its steps said goes in. It can wait on the key store, so not for the engine's pass.
    fn gate_words(&self, root: &Task, run: &str, body: &str) -> (String, String) {
        let filter = self.records_run().and_then(|mut r| r.filter(&self.registry.secrets()));
        match (filter, self.wfrun_get(run)) {
            (Some(filter), Ok(run)) => {
                // from the run and its task's words: the task's own title is already cut
                let what = if run.ticket.is_empty() { root.prompt.trim() } else { run.ticket.as_str() };
                (one_line(&filter.tail(&format!("{}: {what}", run.name), 0)), cut_text(&filter.tail(body, 0), review::BODY_MAX))
            }
            _ => (review::no_words_title(), String::new()),
        }
    }

    /// Builds the push gate of a stage on a thread of its own, then asks for a pass over the run. Once for a (run, stage) at a time.
    pub(super) fn push_build_later(&self, root: &Task, run: &str, stage: &str, label: &str, body: String) {
        let key = (run.to_string(), stage.to_string());
        if !self.push.building.lock().unwrap().insert(key.clone()) {
            return;
        }
        let Some(me) = self.me.upgrade() else {
            self.push.building.lock().unwrap().remove(&key);
            return;
        };
        let (root, label) = (root.clone(), label.to_string());
        let spawned = std::thread::Builder::new().name("push-gate".into()).spawn(move || {
            let (title, body) = me.gate_words(&root, &key.0, &body);
            let read = || review::push_payload(me.store.dir(), &root.cwd, &PushText { title: &title, body: &body, branch: None, fallback: &key.0 });
            let mut p = read();
            let going = me.wfrun_get(&key.0).is_ok_and(|r| r.state == crate::host_proto::RunState::Running);
            let mut kick = going;
            if going {
                // read, and nothing to send (whatever else would block it)
                if !p.stamp.is_empty() && p.total == 0 && p.paths_total == 0 {
                    me.push.nothing.lock().unwrap().insert(key.clone());
                } else {
                    me.push_measured(&root.cwd, &key.0, &key.1, &mut p, |_| read());
                    #[cfg(test)]
                    me.at("built");
                    // looked at again: the read and the measure take a while, and a run that ended in them gets no gate. An end takes `sched`
                    let made = {
                        let _one_pass = me.sched.lock().unwrap_or_else(|e| e.into_inner());
                        me.wfrun_get(&key.0).is_ok_and(|r| r.state == crate::host_proto::RunState::Running).then(|| me.store.gate_ensure_stage(&root.id, &key.0, &key.1, &label, Some(&p)))
                    };
                    match made {
                        // ended meanwhile: the pass asked for below does nothing then, and builds anew for a run gone on with since
                        None => {}
                        Some(Ok((gate, made))) => {
                            if made {
                                me.announce_gate("gate.created", &root, &gate);
                                let workflow = me.wfrun_get(&key.0).map(|r| r.workflow_id).unwrap_or_default();
                                me.reaction(json!({ "kind": "wfrun.gate", "task": root.id, "run": key.0, "workflow": workflow, "state": "running", "stage": key.1 }));
                            }
                        }
                        Some(Err(e)) => {
                            // no pass is asked for: it would build again and fail again
                            let _ = me.log.append_linked(None, "gate.push_failed_build", json!({ "run": key.0, "stage": key.1, "error": cut_text(&e, 300) }), me.corr_of(&root.id).as_deref(), None);
                            kick = false;
                        }
                    }
                }
            }
            me.push.building.lock().unwrap().remove(&key);
            if kick {
                me.kick_run(&key.0);
            }
        });
        if spawned.is_err() {
            self.push.building.lock().unwrap().remove(&(run.to_string(), stage.to_string()));
        }
    }

    /// The decision on a push gate (from `gate_decide_by`, which checked `refuse_unattended` for an approval). See the module. The folder is
    /// read without the lock (one slow folder must not hold every gate); what was read is written only if the gate did not change meanwhile.
    pub(super) fn push_decide(&self, a: &GateDecide, by: &str, s: &crate::host::audit::Signer) -> Result<Gate, ErrorBody> {
        let (gate, mut p) = self.push_gate(&a.id)?;
        if gate.state != GateState::Pending {
            return Err(decided(&gate.id));
        }
        self.push_run_going(&gate)?;
        let task = self.task(&gate.task_id)?;
        if a.approve {
            if by.starts_with("phone:") && p.ci {
                return Err(forbidden(tr("Push đổi file CI chỉ được duyệt ở Desktop", "A push that changes CI files is approved at the Desktop")));
            }
            match (&a.head, &a.stamp, &a.text_hash) {
                (Some(h), Some(s), Some(t)) if *h == p.head && *s == p.stamp && *t == p.text_hash => {}
                (None, None, None) if p.rev == 0 => {}
                _ => return Err(bad(look_again())),
            }
            if let Some(why) = &p.blocked {
                return Err(bad(why.clone()));
            }
            self.push_not_busy(&task, &gate, by)?;
            // the folder as it is now: the stamp does not cover the config, the branch or the address
            // ponytail: read on the caller's thread (the phone's request, a request thread), each git command capped
            let mut fresh = self.push_fresh(&task, &gate, &p);
            // other content than the one whose checks passed: not measured on the request of the one who approves
            if (&fresh.stamp, &fresh.head) != (&p.stamp, &p.head) {
                self.push_unchecked(gate.run.as_deref().unwrap_or_default(), gate.stage.as_deref().unwrap_or_default(), &mut fresh);
            }
            let _one = self.push.lock.lock().unwrap_or_else(|e| e.into_inner());
            let now = self.store.gate_get(&gate.id).map_err(from_store)?.ok_or_else(|| err(ErrorCode::NotFound, format!("no gate {}", gate.id)))?;
            if now.state != GateState::Pending {
                return Err(decided(&gate.id));
            }
            if now.push.as_ref().map(|x| x.rev) != Some(p.rev) {
                return Err(bad(look_again()));
            }
            let same = fresh.stamp == p.stamp && fresh.head == p.head && fresh.branch == p.branch && fresh.remote == p.remote && fresh.ci == p.ci;
            if !same || fresh.blocked.is_some() {
                let why = fresh.blocked.clone().unwrap_or_else(look_again);
                self.push_refresh(&task, &now, fresh);
                return Err(bad(why));
            }
            // pushing, with the decision, in one change
            (p.pushing, p.error) = (true, None);
            if !self.store.gate_decide_push(&gate.id, GateState::Approved, by, &p, s).map_err(from_store)? {
                return Err(decided(&gate.id));
            }
            self.audit_flush(s);
        } else {
            let _one = self.push.lock.lock().unwrap_or_else(|e| e.into_inner());
            if !self.store.gate_decide(&gate.id, GateState::Rejected, by, s).map_err(from_store)? {
                return Err(decided(&gate.id));
            }
            self.audit_flush(s);
        }
        let gate = self.store.gate_get(&gate.id).map_err(from_store)?.ok_or_else(|| err(ErrorCode::Internal, "host.db: the gate is gone"))?;
        self.announce_gate("gate.decided", &task, &gate);
        if a.approve {
            self.push_start(&task, &gate, by, None);
        }
        if let Some(run) = &gate.run {
            self.kick_run(run);
        }
        Ok(gate)
    }

    /// A push gate of a run that ended is not decided (a cancel settled it; a reopen must not make it approvable).
    fn push_run_going(&self, gate: &Gate) -> Result<(), ErrorBody> {
        match &gate.run {
            Some(run) if self.wfrun_get(run)?.state != crate::host_proto::RunState::Running => {
                Err(err(ErrorCode::Exists, tr("Lần chạy của gate này đã kết thúc", "The run of this gate has ended")))
            }
            _ => Ok(()),
        }
    }

    /// Other work where the push would take its content from: the folder, its repo's top, or a worktree sharing its git folder.
    /// The busy folder is named for the Desktop only: it may be another Task's folder, and the phone is not given a Task's cwd.
    fn push_not_busy(&self, task: &Task, gate: &Gate, by: &str) -> Result<(), ErrorBody> {
        if let Some(at) = self.folder_busy(&task.cwd, None, gate.run.as_deref())? {
            let (vi, en) = if by.starts_with("phone:") {
                ("Thư mục còn việc đang chạy; chờ xong rồi duyệt push".to_owned(), "Work is still going on in the folder; approve the push when it ends".to_owned())
            } else {
                (format!("Thư mục còn việc đang chạy ({at}); chờ xong rồi duyệt push"), format!("Work is still going on in the folder ({at}); approve the push when it ends"))
            };
            return Err(bad(tr(vi, en)));
        }
        Ok(())
    }

    /// The gate's content read from the folder again, keeping its text and (for a new branch) its branch name.
    fn push_fresh(&self, task: &Task, gate: &Gate, p: &PushGate) -> PushGate {
        let branch = p.new_branch.then_some(p.branch.as_str()).filter(|b| !b.is_empty());
        let fallback = gate.run.clone().unwrap_or_default();
        review::push_payload(self.store.dir(), &task.cwd, &PushText { title: &p.title, body: &p.body, branch, fallback: &fallback })
    }

    /// Writes new content on a pending gate (`rev` one more), and says so. Under `push.lock`.
    fn push_refresh(&self, task: &Task, gate: &Gate, mut fresh: PushGate) {
        fresh.rev = gate.push.as_ref().map_or(0, |p| p.rev).saturating_add(1);
        if self.store.gate_push_set(&gate.id, &fresh).unwrap_or(false)
            && let Ok(Some(g)) = self.store.gate_get(&gate.id)
        {
            self.announce_gate("gate.updated", task, &g);
        }
    }

    /// The push of an approved gate on a thread of its own (`pushing` is set): `create_pr` with the gate's values, then its result on the
    /// gate, in the log, to the watchers, and a pass over the run. `by` is who approved; `retried_by` who asked again, if anyone did.
    fn push_start(&self, task: &Task, gate: &Gate, by: &str, retried_by: Option<&str>) {
        let Some(me) = self.me.upgrade() else { return };
        let (t, g, who, again) = (task.clone(), gate.clone(), by.to_string(), retried_by.map(str::to_owned));
        let spawned = std::thread::Builder::new().name("push".into()).spawn(move || {
            let (task, gate, by) = (t, g, who);
            let p = gate.push.clone().unwrap_or_default();
            let ask = PrAsk {
                stamp: &p.stamp,
                head: Some(&p.head),
                base: &p.base,
                branch: Some(&p.branch),
                title: &p.title,
                body: &p.body,
                committed: p.committed.as_deref(),
                pushed: p.pushed.as_deref(),
                remote: Some(&p.remote),
            };
            let result = review::create_pr(me.store.dir(), &task.cwd, &ask);
            me.push_done(&task, &gate, &by, again.as_deref(), result);
        });
        // the caller holds `push.lock` or has just written the gate: the result is written here, not through `push_done`
        if spawned.is_err()
            && let Some(mut p) = gate.push.clone()
        {
            (p.pushing, p.error) = (false, Some(tr("Host không bắt đầu push được; thử lại", "The host could not start the push; retry")));
            let _ = self.store.gate_push_set(&gate.id, &p);
        }
    }

    pub(super) fn push_done(&self, task: &Task, gate: &Gate, by: &str, retried_by: Option<&str>, result: Result<review::PrDone, review::PrFail>) {
        let reopen = matches!(&result, Err(f) if f.changed && f.pushed.is_none());
        // read off the lock: one slow folder must not hold every gate
        let fresh = match (reopen, self.store.gate_get(&gate.id)) {
            (true, Ok(Some(g))) => g.push.as_ref().map(|p| self.push_fresh(task, &g, p)),
            _ => None,
        };
        let _one = self.push.lock.lock().unwrap_or_else(|e| e.into_inner());
        let Ok(Some(now)) = self.store.gate_get(&gate.id) else { return };
        let Some(mut p) = now.push.clone() else { return };
        p.pushing = false;
        let mut data = json!({ "task": task.id, "run": now.run, "gate": now.id, "branch": p.branch, "by": by });
        if let Some(again) = retried_by {
            data["retriedBy"] = json!(again);
        }
        match result {
            Ok(done) => {
                // the forge's address is cleaned, as a source link is: the gate shows it to every watcher, the log keeps it; one that cannot be
                // cleaned is kept nowhere (the pull request exists at the forge) and the line has no `url`
                let url = clean_url(&done.url);
                (p.url, p.pushed, p.committed, p.error) = (url.clone(), done.pushed.clone(), done.committed.or(p.committed), None);
                if let Some(u) = &url {
                    data["url"] = json!(u);
                } else {
                    let _ = self.log.append(None, "push.url_not_kept", json!({ "task": task.id, "gate": now.id }));
                }
                data["sha"] = json!(done.pushed);
                let _ = self.log.append(None, "push.done", data);
            }
            Err(f) if reopen => {
                // nothing left: the approval does not hold for what the folder is now
                let mut fresh = fresh.unwrap_or_else(|| PushGate { pushing: false, ..p.clone() });
                self.push_unchecked(now.run.as_deref().unwrap_or_default(), now.stage.as_deref().unwrap_or_default(), &mut fresh);
                fresh.rev = p.rev.saturating_add(1);
                let _ = self.store.gate_push_reopen(&now.id, &fresh);
                data["error"] = json!(f.message);
                let _ = self.log.append(None, "push.failed", data);
                if let Ok(Some(g)) = self.store.gate_get(&now.id) {
                    self.announce_gate("gate.updated", task, &g);
                }
                return;
            }
            Err(f) => {
                let message = cut_text(&tr(format!("Host không push được: {}", f.message), format!("The host could not push: {}", f.message)), 2000);
                (p.pushed, p.committed, p.error) = (f.pushed.or(p.pushed), f.committed.or(p.committed), Some(message.clone()));
                data["error"] = json!(message);
                let _ = self.log.append(None, "push.failed", data);
            }
        }
        let _ = self.store.gate_push_set(&now.id, &p);
        if let Ok(Some(g)) = self.store.gate_get(&now.id) {
            self.announce_gate("gate.pushed", task, &g);
        }
        if let Some(run) = &now.run {
            self.kick_run(run);
        }
    }

    fn push_gate(&self, id: &str) -> Result<(Gate, PushGate), ErrorBody> {
        let gate = self.store.gate_get(id).map_err(from_store)?.ok_or_else(|| err(ErrorCode::NotFound, format!("no gate {id}")))?;
        let p = gate.push.clone().ok_or_else(|| bad(tr(format!("Gate {id} không phải gate push"), format!("Gate {id} is not a push gate"))))?;
        Ok((gate, p))
    }

    /// The Desktop changes the title and body of a pending push gate, and the new branch's name. The log has ids, never the text.
    pub fn gate_push_edit(&self, a: &GatePushEdit, client: &str) -> Result<Gate, ErrorBody> {
        self.desktop_only(client)?;
        let (gate, mut p) = self.push_gate(&a.id)?;
        if gate.state != GateState::Pending {
            return Err(decided(&gate.id));
        }
        let title = a.title.trim();
        if title.is_empty() || title.len() > review::TITLE_MAX || title.chars().any(char::is_control) {
            return Err(bad(tr(format!("Tiêu đề là một dòng 1 đến {} byte", review::TITLE_MAX), format!("The title is one line of 1 to {} bytes", review::TITLE_MAX))));
        }
        if a.body.len() > review::BODY_MAX {
            return Err(bad(tr("Nội dung tối đa 16 KiB", "The body is at most 16 KiB")));
        }
        let task = self.task(&gate.task_id)?;
        let rev = p.rev;
        match a.branch.as_deref().map(str::trim) {
            // checked off the lock: it runs git in the folder
            Some(b) if p.new_branch && b != p.branch => {
                if let Some(why) = review::check_branch(self.store.dir(), &task.cwd, &p.base, b) {
                    return Err(bad(why));
                }
                p.branch = b.to_string();
            }
            Some(b) if !p.new_branch && b != p.branch => {
                return Err(bad(tr("Nhánh là nhánh của thư mục: chỉ đặt tên được cho nhánh mới", "The branch is the folder's own: only a new branch is named here")));
            }
            _ => {}
        }
        let _one = self.push.lock.lock().unwrap_or_else(|e| e.into_inner());
        let now = self.store.gate_get(&gate.id).map_err(from_store)?;
        if now.as_ref().map(|g| g.state) != Some(GateState::Pending) {
            return Err(decided(&gate.id));
        }
        if now.and_then(|g| g.push).map(|x| x.rev) != Some(rev) {
            return Err(bad(look_again()));
        }
        (p.title, p.body) = (title.to_string(), a.body.clone());
        p.text_hash = review::text_hash(&p.title, &p.body, &p.branch);
        p.rev = p.rev.saturating_add(1);
        self.store.gate_push_set(&gate.id, &p).map_err(from_store)?;
        let gate = self.store.gate_get(&gate.id).map_err(from_store)?.ok_or_else(|| err(ErrorCode::Internal, "host.db: the gate is gone"))?;
        self.announce_gate("gate.updated", &task, &gate);
        Ok(gate)
    }

    /// The Desktop asks again: an approved gate whose push failed is pushed again (only what is left), as its approver's push; a pending one is
    /// read again from the folder ("Kiểm tra lại"), its text kept. Answered at once with the gate as it is; the work goes on on a thread.
    pub fn gate_push_retry(&self, id: &str, client: &str) -> Result<Gate, ErrorBody> {
        self.desktop_only(client)?;
        let (gate, p) = self.push_gate(id)?;
        let task = self.task(&gate.task_id)?;
        match gate.state {
            GateState::Approved if !push_done_now(&p) && !p.pushing => {
                self.push_run_going(&gate)?;
                // the retry is the Desktop's (`desktop_only` above)
                self.push_not_busy(&task, &gate, "desktop")?;
                let _one = self.push.lock.lock().unwrap_or_else(|e| e.into_inner());
                let (now, mut p) = self.push_gate(id)?;
                if now.state != GateState::Approved || push_done_now(&p) || p.pushing {
                    return Ok(now);
                }
                (p.pushing, p.error) = (true, None);
                self.store.gate_push_set(&now.id, &p).map_err(from_store)?;
                let now = self.store.gate_get(&now.id).map_err(from_store)?.ok_or_else(|| err(ErrorCode::Internal, "host.db: the gate is gone"))?;
                let by = now.decided_by.clone().unwrap_or_else(|| CLIENT_DESKTOP.to_string());
                self.push_start(&task, &now, &by, Some(client));
                Ok(now)
            }
            GateState::Pending => {
                let Some(me) = self.me.upgrade() else { return Ok(gate) };
                let (g, t) = (gate.clone(), task.clone());
                let _ = std::thread::Builder::new().name("push-gate".into()).spawn(move || {
                    let mut fresh = me.push_fresh(&t, &g, &p);
                    let (run, stage) = (g.run.clone().unwrap_or_default(), g.stage.clone().unwrap_or_default());
                    me.push_measured(&t.cwd, &run, &stage, &mut fresh, |f| me.push_fresh(&t, &g, f));
                    let _one = me.push.lock.lock().unwrap_or_else(|e| e.into_inner());
                    // still pending, and as it was read: an edit or a decision in the meantime stands
                    if let Ok(Some(now)) = me.store.gate_get(&g.id)
                        && now.state == GateState::Pending
                        && now.push.as_ref().map(|x| x.rev) == Some(p.rev)
                    {
                        me.push_refresh(&t, &now, fresh);
                    }
                });
                Ok(gate)
            }
            _ => Err(bad(tr(format!("Gate {} không có gì để thử lại", gate.id), format!("Gate {} has nothing to retry", gate.id)))),
        }
    }
}

/// Whether a push gate's push is done: its commit is on origin, nothing is going and nothing failed. The host's only test of it: the address
/// is not (it may not clean, and then the gate holds none, yet the pull request is made). The engine ends the stage on it and a retry
/// answers such a gate as it is, never making a second pull request.
pub(in crate::host) fn push_done_now(p: &PushGate) -> bool {
    p.pushed.is_some() && !p.pushing && p.error.is_none()
}

fn decided(id: &str) -> ErrorBody {
    err(ErrorCode::Exists, tr(format!("Gate {id} đã được quyết định"), format!("Gate {id} is decided already")))
}

/// The first line of a title, at most `TITLE_MAX` bytes.
fn one_line(text: &str) -> String {
    cut_text(text.lines().next().unwrap_or("").trim(), review::TITLE_MAX)
}

/// The default body of a push gate: what the stage's steps said, else the Task's words. Cut by `gate_words`, after its filter.
pub(super) fn body_of(summaries: &[String], prompt: &str) -> String {
    let said: Vec<&str> = summaries.iter().map(|s| s.trim()).filter(|s| !s.is_empty()).collect();
    let joined = said.join("\n\n");
    if said.is_empty() { prompt.to_string() } else { joined }
}

#[cfg(test)]
#[path = "push_tests.rs"]
mod tests;
