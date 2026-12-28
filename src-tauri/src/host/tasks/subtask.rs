//! Sub-tasks an agent proposes (P9 C3; Linear IKE-234): a headless run that succeeded files what it proposed in the queue of proposals,
//! under `agent:<task id>`, and the Desktop alone approves one. Approving makes the Task, with its parent's run as its ceiling, and runs it.
use super::*;
use crate::host::ceiling;
use crate::host::runtime::claude;
use crate::host::store::{Owner, AGENT_PREFIX};
use crate::host::subtasks;

/// Proposals of one Task that may wait at once.
const PENDING_MAX: usize = 10;
/// The first run of a sub-task has no MCP server: its parent's servers are not known here, and may hold secrets.
const NO_MCP: &str = r#"{"mcpServers":{}}"#;

/// What a run proposed when it ended.
pub(super) struct Proposals {
    pub offer: Offer,
    pub items: Vec<Value>,
    pub notes: Vec<Value>,
}

/// A run that may propose sub-tasks: the ceiling they get, and where its proposals are read from. Only memory, until the run ends.
pub(super) struct Offer {
    pub grant: Grant,
    pub cwd: String,
    pub step: bool,
}

impl Tasks {
    /// What a run that may propose is told, and its ceiling, or `None` when it may not: only a headless plain run or step without
    /// variables or an account of its own, whose ceiling is a sound Grant.
    pub(super) fn offer(&self, a: &ExecutionStart, runtime: &str, mode: RunMode, purpose: Purpose, run: &Effective, execution: &str) -> Option<(Offer, &'static str)> {
        if mode != RunMode::Headless || purpose == Purpose::Proposal || !a.env.is_empty() || a.account.is_some() {
            return None;
        }
        match subtasks::ceiling(runtime, run) {
            Ok(grant) => {
                let step = purpose == Purpose::Step;
                Some((Offer { grant, cwd: run.cwd.clone(), step }, if step { subtasks::STEP_PROMPT } else { subtasks::PLAIN_PROMPT }))
            }
            Err(why) => {
                let _ = self.log.append(None, "subtask.unoffered", json!({ "execution": execution, "reason": why }));
                None
            }
        }
    }

    /// What a run that ended proposed, sub-tasks and notes (IKE-242): taken out of a plain run's answer, read from a step's. Nothing
    /// unless it succeeded.
    pub(super) fn proposed(offer: Option<Offer>, outcome: &Outcome, result: &mut Option<String>) -> Option<Proposals> {
        let offer = offer.filter(|_| *outcome == Outcome::Succeeded)?;
        let (items, notes) = if offer.step {
            let text = result.as_deref().unwrap_or_default();
            (subtasks::from_step(text), subtasks::notes_from_step(text))
        } else {
            type Read = fn(&str) -> Option<(Vec<Value>, String)>;
            let mut take = |read: Read| match result.as_deref().and_then(read) {
                Some((items, rest)) => {
                    *result = Some(rest);
                    items
                }
                None => vec![],
            };
            let notes = take(subtasks::notes_from_plain);
            (take(subtasks::from_plain), notes)
        };
        (!items.is_empty() || !notes.is_empty()).then_some(Proposals { offer, items, notes })
    }

    /// Files what a run proposed. The agent wrote the title and the prompt; the host writes the rest. The log has ids and counts only.
    pub(super) fn file_subtasks(&self, e: &Execution, p: Proposals) {
        let Ok(task) = self.task(&e.task_id) else { return };
        let Proposals { offer, items, notes } = p;
        if !notes.is_empty() {
            self.file_notes(e, &task, &offer.cwd, &notes);
        }
        if items.is_empty() {
            return;
        }
        let (kept, mut dropped) = subtasks::read(&items);
        let owner_id = format!("{AGENT_PREFIX}{}", task.id);
        let name: String = task.title.chars().take(100).collect();
        let owner = Owner { id: &owner_id, name: &name };
        let mut made = 0;
        for p in kept {
            // `agent` is the Role the parent ran as (null for none), kept with the proposal: the check at the approval does not depend on the Execution
            // still being there (a run that was deleted takes its Executions with it)
            let body = json!({ "title": p.title, "prompt": p.prompt, "cwd": offer.cwd, "task": task.id, "execution": e.id, "run": task.run.as_ref().map(|l| &l.run), "ceiling": offer.grant, "agent": e.agent_id });
            match self.store.phone_proposal_add(&owner, "subtask", &body, None, PENDING_MAX) {
                Ok(Some(_)) => made += 1,
                _ => dropped += 1,
            }
        }
        let _ = self.log.append(None, "subtask.proposed", json!({ "execution": e.id, "task": task.id, "made": made, "dropped": dropped }));
    }

    /// The Desktop approves a proposed sub-task: the Task is made with the ceiling as its Grant, and run at once. The approver may lower what
    /// it runs with (more tools refused, smaller limits, the effort), never raise it: the Grant refuses more. Answers with the Task id.
    pub(super) fn subtask_approve(&self, r: &ApiRequest, lower: Option<&WfRunStart>, decider: &Decider) -> Result<String, StartError> {
        let field = |k: &str| r.body.get(k).and_then(Value::as_str).unwrap_or_default().to_string();
        let grant: Grant = serde_json::from_value(r.body.get("ceiling").cloned().unwrap_or_default()).map_err(|_| err(ErrorCode::Internal, "the proposal has no ceiling"))?;
        let runtime = grant.runtimes.first().cloned().unwrap_or_else(|| "claude".into());
        let asked = lower.and_then(|l| l.permissions.clone()).unwrap_or_default();
        let mut start = ExecutionStart {
            runtime: Some(runtime.clone()),
            mode: Some(RunMode::Headless),
            // the mode is the ceiling's: tools are taken away through the deny list
            permissions: Some(PermissionsArg { mode: grant.permission_modes.first().cloned(), allow: asked.allow, deny: asked.deny }),
            limits: lower.and_then(|l| l.limits.clone()),
            model: lower.and_then(|l| l.model.clone()),
            effort: lower.and_then(|l| l.effort.clone()),
            mcp_config: Some(NO_MCP.into()),
            ..Default::default()
        };
        // V2-2 (AC77): a sub-task of a step whose parent Execution names a definition is a step of that agent: its record is read now, must be
        // available, and the request must be inside its ceiling, all before any Task is made, so a refusal leaves nothing behind
        let workflow = r.body.get("run").and_then(Value::as_str).and_then(|id| self.store.wfrun_get(id).ok().flatten()).map(|w| w.workflow_id).unwrap_or_default();
        let parent = self.subtask_role(&r.body).map_err(|_| self.def_refusal(&Refusal::changed(None), &workflow, &decider.by))?;
        let pin = match parent {
            Some(role) => Some(self.subtask_pin(&role, &mut start, &field("cwd"), &runtime, &workflow, &decider.by)?),
            None => None,
        };
        // checked before the Task is made, so a refusal leaves nothing behind
        let new = NewTask { title: field("title"), prompt: field("prompt"), cwd: field("cwd"), repo: None, legacy: None, grant: Some(grant.clone()) };
        let probe = Task { id: "sub".into(), title: new.title.clone(), prompt: String::new(), cwd: new.cwd.clone(), repo: None, desired: TaskDesired::Active, observed: TaskObserved::New, created_at: String::new(), updated_at: String::new(), legacy: None, grant: None, plan: None, run: None, run_root: false, decided_by: None, origin: None };
        grant::compose(&probe, &grant, &start, &runtime, RunMode::Headless).map_err(|m| err(ErrorCode::InvalidArgs, m))?;
        let task = self.create_by(&new, decider)?;
        start.task = task.id.clone();
        if let Err(e) = self.start_run(&start, &runtime, Purpose::Plain, pin.as_ref()) {
            let _ = self.cancel_task(&task.id);
            // the agent changed between the check and the Execution (V2-2): the Task is cancelled and the request waits again
            // ...or there is no place (V3-4, AC114): a sub-task never waits, and its proposal is decided again
            if e.def.is_some() || e.hold.is_some() {
                return Err(e);
            }
            // the Task is made: asking again would make another, so the request ends failed
            return Err(ErrorBody { code: if e.code == ErrorCode::InvalidArgs { ErrorCode::Internal } else { e.code }, ..e.body }.into());
        }
        Ok(task.id)
    }

    /// The Role with a definition that the step a proposal came from ran as, `None` when there is none to check. The Role is in the proposal
    /// (`agent`, null for none). A proposal filed before V2-2 has no such key and its Execution has no `agent_id` either (step 34 left it NULL), so
    /// the Role is read from the snapshot of its run: the step the parent Task is. A step whose Role cannot be found is `Err`, never "no Role".
    pub(super) fn subtask_role(&self, body: &Value) -> Result<Option<String>, ()> {
        if let Some(role) = body.get("agent") {
            return Ok(role.as_str().map(String::from));
        }
        let Some(task_id) = body.get("run").and_then(Value::as_str).and(body.get("task").and_then(Value::as_str)) else { return Ok(None) };
        #[derive(serde::Deserialize)]
        struct Kept {
            workflow: Workflow,
        }
        let link = self.task(task_id).ok().and_then(|t| t.run).ok_or(())?;
        let kept: Kept = serde_json::from_str(&self.store.wfrun_snapshot(&link.run).map_err(|_| ())?).map_err(|_| ())?;
        let stage = kept.workflow.stages.iter().find(|s| s.id == link.stage).ok_or(())?;
        let role = if crate::host::workflow::is_fixer_step(&link.step) { stage.fix_loop.as_ref().map(|f| f.fixer.clone()) } else { stage.steps.iter().find(|x| x.id == link.step).map(|x| x.role.clone()) }.ok_or(())?;
        // a record of the Role in any state: the check of the approval reads it; a Role with none is a Role with no definition, as before
        match self.store.agent_reads(std::slice::from_ref(&role)) {
            Ok(rows) => Ok((!rows.is_empty()).then_some(role)),
            Err(_) => Err(()),
        }
    }

    /// The pin of a sub-task of a step of a Role with a definition (AC77): the definition now, available, the request composed with its ceiling
    /// (`start` becomes what the ceiling leaves of it) and the words checked against the folder. Any refusal is a typed one, so the queue puts the
    /// request back to pending.
    fn subtask_pin(&self, role: &str, start: &mut ExecutionStart, cwd: &str, runtime: &str, workflow: &str, by: &str) -> Result<AgentPin, StartError> {
        let refused = |r: Refusal| self.def_refusal(&r, workflow, by);
        let n = self.agent_now(role).map_err(refused)?.ok_or_else(|| refused(Refusal::changed(Some(role))))?;
        if n.state != AgentState::Available {
            return Err(refused(Refusal::state(role, n.version, n.state)));
        }
        let out = ceiling::within(&n.limits, start, runtime, RunMode::Headless).map_err(|o| refused(Refusal::ceiling(role, n.version, o)))?;
        if runtime == "claude" {
            let real = std::fs::canonicalize(cwd).unwrap_or_else(|_| std::path::PathBuf::from(cwd));
            let p = out.permissions.clone().unwrap_or_default();
            claude::check_request(out.model.as_deref(), p.mode.as_deref(), &p.allow, &p.deny, Some((std::path::Path::new(cwd), &real))).map_err(|e| refused(Refusal::from_check(role, Some(n.version), e)))?;
        }
        *start = out;
        Ok(AgentPin { role: role.into(), def: Some(PinnedDef { version: n.version, ran: n.version, hash: n.hash, limits: n.limits }) })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::eventlog::EventLog;
    use crate::host::store::Store;
    use crate::host::{NoObserver, RING_BYTES};

    fn rig(name: &str) -> (Arc<Tasks>, Arc<EventLog>, std::path::PathBuf) {
        let d = std::env::temp_dir().join(format!("iketerm-subtask-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let log = EventLog::open(&d.join("events"), 1).unwrap();
        let t = Tasks::new(Store::open(&d).unwrap(), log.clone(), Arc::new(Host::new(Arc::new(NoObserver), RING_BYTES)));
        (t, log, d)
    }

    /// A fake run's script that finishes as `outcome` with `answer`.
    fn script(outcome: &str, answer: &str) -> String {
        json!([{ "event": "started" }, { "event": "finished", "outcome": outcome, "result": answer }]).to_string()
    }

    fn proposing(items: &[Value]) -> String {
        format!("All done.\n\n```iketerm-subtasks\n{}\n```", Value::Array(items.to_vec()))
    }

    fn item(i: usize) -> Value {
        json!({ "title": format!("Follow-up {i}"), "prompt": "[]" })
    }

    /// Runs a Task of `script` on the fake runtime as `start` says, and waits for its end.
    fn ran(t: &Tasks, d: &std::path::Path, script: &str, start: ExecutionStart, grant: Option<Grant>) -> Task {
        let task = t.create(&NewTask { title: "Parent work".into(), prompt: script.into(), cwd: d.to_string_lossy().into(), repo: None, legacy: None, grant }).unwrap();
        t.start(&ExecutionStart { task: task.id.clone(), runtime: Some("fake".into()), ..start }).unwrap();
        let end = Instant::now() + Duration::from_secs(60);
        while t.get(&task.id).unwrap().executions[0].observed != ExecutionObserved::Exited {
            assert!(Instant::now() < end, "the run did not end");
            std::thread::sleep(Duration::from_millis(10));
        }
        task
    }

    fn waiting(t: &Tasks) -> Vec<ApiRequest> {
        let mut l = t.store.api_requests(Some("pending")).unwrap();
        l.reverse();
        l
    }

    #[test]
    fn a_run_that_succeeded_files_five_proposals_with_the_ceiling_its_run_had_and_its_answer_loses_the_block() {
        let (t, log, d) = rig("file");
        let mut items: Vec<Value> = (0..6).map(item).collect();
        items.push(json!({ "title": "" }));
        let parent = ran(&t, &d, &script("succeeded", &proposing(&items)), ExecutionStart { limits: Some(LimitsArg { max_turns: Some(9), ..Default::default() }), ..Default::default() }, None);
        let got = waiting(&t);
        assert_eq!(got.len(), subtasks::MAX);
        let r = &got[0];
        assert_eq!((r.token_id.clone(), r.token_name.as_str(), r.kind.as_str()), (format!("agent:{}", parent.id), "Parent work", "subtask"));
        assert_eq!((r.body["title"].as_str(), r.body["task"].as_str(), r.body["cwd"].as_str()), (Some("Follow-up 0"), Some(parent.id.as_str()), Some(&*d.to_string_lossy())));
        let ceiling: Grant = serde_json::from_value(r.body["ceiling"].clone()).unwrap();
        assert_eq!((ceiling.allow, ceiling.limits.max_turns, ceiling.runtimes), (vec!["Read".to_string(), "Grep".into(), "Glob".into()], Some(9), vec!["fake".to_string()]));
        assert_eq!(t.get(&parent.id).unwrap().executions[0].result.as_deref(), Some("All done."), "the block is not part of the answer kept");
        let entry = log.tail(0, 1000).into_iter().find(|e| e["type"] == "subtask.proposed").unwrap();
        assert_eq!((entry["data"]["made"].as_u64(), entry["data"]["dropped"].as_u64()), (Some(5), Some(2)));
        assert!(!entry.to_string().contains("Follow-up"), "the log holds ids and counts, not what the agent wrote");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_plain_answer_gives_both_its_sub_tasks_and_its_notes_in_either_order_and_keeps_neither_block() {
        let subs = "```iketerm-subtasks\n[{\"title\":\"T\",\"prompt\":\"P\"}]\n```";
        let notes = "```iketerm-notes\n[\"Use pnpm\"]\n```";
        for (a, b) in [(subs, notes), (notes, subs)] {
            let offer = Offer { grant: Grant::default(), cwd: "/r".into(), step: false };
            let mut result = Some(format!("Done.\n\n{a}\n{b}"));
            let p = Tasks::proposed(Some(offer), &Outcome::Succeeded, &mut result).unwrap();
            assert_eq!((p.items.len(), p.notes, result.as_deref()), (1, vec![json!("Use pnpm")], Some("Done.")));
        }
    }

    #[test]
    fn what_the_approve_dialog_sends_is_a_run_the_host_reads() {
        let sent = json!({ "workflow": "", "task": "", "cwd": "", "permissions": { "allow": [], "deny": ["Bash"] }, "limits": { "maxTurns": 5 } });
        let s: WfRunStart = serde_json::from_value(sent).unwrap();
        assert_eq!((s.permissions.unwrap().deny, s.limits.unwrap().max_turns), (vec!["Bash".to_string()], Some(5)));
    }

    #[test]
    fn a_failed_run_or_one_with_its_own_variables_proposes_nothing() {
        let (t, _, d) = rig("none");
        ran(&t, &d, &script("failed", &proposing(&[item(0)])), ExecutionStart::default(), None);
        let env = ExecutionStart { env: [("MY_FLAG".to_string(), "1".to_string())].into(), ..Default::default() };
        ran(&t, &d, &script("succeeded", &proposing(&[item(0)])), env, None);
        assert!(waiting(&t).is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn approving_makes_the_task_under_the_ceiling_and_runs_it_and_asking_more_is_refused() {
        let (t, _, d) = rig("approve");
        let grant = Grant { model: Some("claude-haiku-5-5".into()), permission_modes: vec!["acceptEdits".into()], ..Default::default() };
        let start = ExecutionStart { permissions: Some(PermissionsArg { mode: Some("acceptEdits".into()), ..Default::default() }), ..Default::default() };
        let parent = ran(&t, &d, &script("succeeded", &proposing(&[item(0), item(1)])), start, Some(grant));
        let got = waiting(&t);
        assert_eq!(got.len(), 2);
        // the phone never decides one
        assert!(t.phone_decide_request(&got[0], true, "phone-web:dev-1", None).is_err() && t.phone_decide_request(&got[0], false, "phone-web:dev-1", None).is_err());
        assert_eq!(waiting(&t).len(), 2);
        // a model the ceiling does not have is refused, and the proposal waits again with nothing made
        let more = WfRunStart { model: Some("claude-opus-5-5".into()), ..Default::default() };
        assert_eq!(t.api_request_approve(&ApiRequestApprove { id: got[0].id.clone(), run: Some(more) }, CLIENT_DESKTOP).unwrap_err().code, ErrorCode::InvalidArgs);
        assert_eq!(waiting(&t).len(), 2);
        assert_eq!(t.list(&TaskList::default()).unwrap().len(), 1, "no Task was made");
        // read only: the parent's mode stays, the tools that change things are refused
        let read_only = WfRunStart { permissions: Some(PermissionsArg { mode: None, allow: vec![], deny: ["Bash", "Edit", "Write", "NotebookEdit"].map(String::from).to_vec() }), ..Default::default() };
        let done = t.api_request_approve(&ApiRequestApprove { id: got[0].id.clone(), run: Some(read_only) }, CLIENT_DESKTOP).unwrap();
        let child = t.get(done.result.as_deref().unwrap()).unwrap();
        assert_eq!((child.task.origin.clone(), child.task.cwd.clone(), child.executions.len()), (Some(format!("agent:{}", parent.id)), d.to_string_lossy().into_owned(), 1));
        let ceiling = child.task.grant.clone().unwrap();
        assert_eq!((ceiling.model.as_deref(), ceiling.permission_modes), (Some("claude-haiku-5-5"), vec!["acceptEdits".to_string()]));
        // nothing asked: it runs at the ceiling
        let done = t.api_request_approve(&ApiRequestApprove { id: got[1].id.clone(), run: None }, CLIENT_DESKTOP).unwrap();
        assert_eq!(done.state, "approved");
        // a proposal of a Task that is gone is rejected when its owner is looked at
        assert!(t.store.request_owner_gone("agent:tk-gone") && !t.store.request_owner_gone(&format!("agent:{}", parent.id)));
        let _ = std::fs::remove_dir_all(&d);
    }
}
