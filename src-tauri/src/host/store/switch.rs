//! The kill switch's part of the store (IKE-318, docs/v1-7-kill-switch-spec.md 12.2 and 12.4): the one row `host_guard` that says whether the
//! host is stopped, read inside the transactions that make a start (a run, a gate's approval, a phone's approval of a request), so a stop that
//! lands after a caller's early check still refuses the write. Only `by` that are not by hand (`sandbox::by_hand`) are refused.
//!
//! A row that cannot be read refuses (fail closed): the error is the store's own `database: ...` text.
use super::*;
use crate::host::runtime::claude::sandbox::by_hand;

/// What `api_request_approve_unless_stopped` did.
#[derive(Debug, PartialEq)]
pub(in crate::host) enum Approved {
    /// The request was `pending` and is `approved` now.
    Moved,
    /// It was not `pending`: decided already, or not there.
    Decided,
    /// The host is stopped and `by` is not by hand: nothing changed.
    Stopped,
}

/// Whether the host is stopped, in the caller's connection or transaction.
fn stopped_in(c: &Connection) -> Result<bool, String> {
    c.query_row("SELECT stopped_at IS NOT NULL FROM host_guard WHERE id = 1", [], |r| r.get(0)).map_err(db_err)
}

/// Refuses a start by `by` while the host is stopped, in the caller's connection or transaction: the stop's words, which `from_store` makes a
/// `Forbidden`. By-hand work never reads the row.
pub(super) fn refuse_in(c: &Connection, by: &str) -> Result<(), String> {
    if !by_hand(by) && stopped_in(c)? {
        return Err(crate::host::tasks::stopped_text());
    }
    Ok(())
}

impl Store {
    /// Whether the host is stopped. An error means it could not be read: the caller refuses (`Tasks::refuse_stopped`).
    pub(in crate::host) fn guard_stopped(&self) -> Result<bool, String> {
        stopped_in(&self.conn.lock().unwrap())
    }

    /// A phone's approval of a request (`phone_decide_request`): moves it `pending` to `approved` only while the host is not stopped or `by` is
    /// by hand. The state and the move are one step under the store's one lock, so a stop that lands after the caller's early check leaves the
    /// request `pending`. `api_request_move` is not changed: it has no `by`.
    pub(in crate::host) fn api_request_approve_unless_stopped(&self, id: &str, by: &str) -> Result<Approved, String> {
        let c = self.conn.lock().unwrap();
        if !by_hand(by) && stopped_in(&c)? {
            return Ok(Approved::Stopped);
        }
        let n = c.execute("UPDATE api_requests SET state = 'approved', decided_at = COALESCE(decided_at, ?2) WHERE id = ?1 AND state = 'pending'", params![id, now_iso()]).map_err(db_err)?;
        Ok(if n > 0 { Approved::Moved } else { Approved::Decided })
    }

    /// The connection, for a test that breaks or reads the store by SQL.
    #[cfg(test)]
    pub(in crate::host) fn conn_for_tests(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.conn.lock().unwrap()
    }

    /// Sets the host stopped or running, as the tests need it (the stop command is not built yet: R1a-2).
    #[cfg(test)]
    pub(in crate::host) fn set_stopped_for_tests(&self, on: bool) {
        let at = on.then(now_iso);
        self.conn.lock().unwrap().execute("UPDATE host_guard SET stopped_at = ?1, stopped_by = ?2", params![at, on.then_some("cli")]).unwrap();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::audit::Signer;

    fn open(name: &str) -> (Store, PathBuf) {
        let d = std::env::temp_dir().join(format!("iketerm-store-switch-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        (Store::open(&d).unwrap(), d)
    }

    fn root(s: &Store) -> Task {
        s.task_create(&NewTask { title: "root".into(), prompt: "do it".into(), cwd: "/tmp/repo".into(), repo: None, legacy: None, grant: None }, &Decider::desktop()).unwrap()
    }

    fn run_by(s: &Store, task: &str, by: &str) -> Result<WorkflowRun, String> {
        s.wfrun_create(&NewRun { workflow_id: "wf-1", name: "Ship", snapshot: "{}", task_id: task, ticket: "", decided_by: by, origin: None, settings: "", stages: &[] }, &Signer::test())
    }

    #[test]
    fn a_stopped_store_refuses_a_run_that_is_not_by_hand_inside_the_insert_and_makes_no_row() {
        let (s, d) = open("insert");
        let t = root(&s);
        s.set_stopped_for_tests(true);
        for by in ["rule:hm-1", "extension:x", "phone:ph-1", "discord", "bot", "", "Desktop", "PLAN:x"] {
            assert_eq!(run_by(&s, &t.id, by).unwrap_err(), crate::host::tasks::stopped_text(), "by {by:?}");
        }
        assert!(s.wfruns_list(None, None, 10).unwrap().is_empty(), "no row, no stage, no audit row of a start");
        assert!(s.audit_rows().unwrap().iter().all(|r| r.kind != "wfrun.started"));
        // what the owner presses at the computer, and a step of a Plan the Desktop approved, still run
        assert!(run_by(&s, &t.id, "desktop").is_ok() && run_by(&s, &t.id, "plan:pl-1").is_ok());
        // lifted, the same `by` runs
        s.set_stopped_for_tests(false);
        assert!(run_by(&s, &t.id, "rule:hm-1").is_ok());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_store_that_cannot_say_whether_it_is_stopped_refuses_a_start_and_still_lets_the_hand_work() {
        let (s, d) = open("unread");
        let t = root(&s);
        s.conn.lock().unwrap().execute_batch("DROP TABLE host_guard;").unwrap();
        assert!(s.guard_stopped().is_err());
        let why = run_by(&s, &t.id, "rule:hm-1").unwrap_err();
        assert!(why.starts_with("database"), "{why}");
        assert!(s.api_request_approve_unless_stopped("rq-1", "phone:ph-1").unwrap_err().starts_with("database"));
        // by hand never reads the row
        assert!(run_by(&s, &t.id, "desktop").is_ok());
        assert_eq!(s.api_request_approve_unless_stopped("rq-none", "desktop"), Ok(Approved::Decided));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_phones_approval_of_a_request_leaves_it_pending_while_stopped_and_moves_it_once_otherwise() {
        let (s, d) = open("approve");
        let owner = Owner { id: "phone:ph-1", name: "Phone" };
        let add = || s.phone_proposal_add(&owner, "run", &serde_json::json!({ "workflow": "wf-1", "task": "x", "ticket": "", "cwd": "/tmp" }), None, 20).unwrap().unwrap();
        let (a, b) = (add(), add());
        s.set_stopped_for_tests(true);
        assert_eq!(s.api_request_approve_unless_stopped(&a.id, "phone:ph-1"), Ok(Approved::Stopped));
        assert_eq!(s.api_request_approve_unless_stopped(&a.id, "discord"), Ok(Approved::Stopped));
        let state = |id: &str| s.api_requests(None).unwrap().into_iter().find(|r| r.id == id).unwrap().state;
        assert_eq!(state(&a.id), "pending", "a refused approval changes nothing");
        // the Desktop's own approval of a queued request is by hand: allowed while stopped
        assert_eq!(s.api_request_approve_unless_stopped(&b.id, "desktop"), Ok(Approved::Moved));
        assert_eq!(s.api_request_approve_unless_stopped(&b.id, "desktop"), Ok(Approved::Decided), "the second finds it decided");
        s.set_stopped_for_tests(false);
        assert_eq!(s.api_request_approve_unless_stopped(&a.id, "phone:ph-1"), Ok(Approved::Moved));
        assert_eq!(state(&a.id), "approved");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_stopped_store_leaves_a_gate_pending_when_a_phone_approves_it_and_lets_every_rejection_and_the_desktop_through() {
        let (s, d) = open("gate");
        let t = root(&s);
        let push = PushGate { branch: "fix/a".into(), head: "abc".into(), ..Default::default() };
        let gate = |run: &str, p: Option<&PushGate>| s.gate_ensure_stage(&t.id, run, "s1", "Review", p).unwrap().0;
        let (plain, pushed, rejected, by_desktop, by_desktop_push) = (gate("wr-1", None), gate("wr-2", Some(&push)), gate("wr-3", None), gate("wr-4", None), gate("wr-5", Some(&push)));
        let state = |id: &str| s.gate_get(id).unwrap().unwrap().state;
        let key = Signer::test();
        let go = PushGate { pushing: true, ..push.clone() };
        s.set_stopped_for_tests(true);
        assert_eq!(s.gate_decide(&plain.id, GateState::Approved, "phone:ph-1", &key).unwrap_err(), crate::host::tasks::stopped_text());
        assert_eq!(s.gate_decide_push(&pushed.id, GateState::Approved, "phone:ph-1", &go, &key).unwrap_err(), crate::host::tasks::stopped_text());
        assert_eq!((state(&plain.id), state(&pushed.id)), (GateState::Pending, GateState::Pending), "both stay pending");
        assert_eq!(s.gate_get(&pushed.id).unwrap().unwrap().push.map(|p| p.pushing), Some(false), "and no push is begun");
        // a rejection is a stop-class action: it always works; so does the Desktop's approval
        assert_eq!(s.gate_decide(&rejected.id, GateState::Rejected, "phone:ph-1", &key), Ok(true));
        assert_eq!(s.gate_decide(&by_desktop.id, GateState::Approved, "desktop", &key), Ok(true));
        assert_eq!(s.gate_decide_push(&by_desktop_push.id, GateState::Approved, "desktop", &go, &key), Ok(true));
        s.set_stopped_for_tests(false);
        assert_eq!(s.gate_decide(&plain.id, GateState::Approved, "phone:ph-1", &key), Ok(true));
        let _ = std::fs::remove_dir_all(&d);
    }
}
