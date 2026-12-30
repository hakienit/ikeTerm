//! The required checks of a stage (V4-5; docs/v4-quality-gates-spec.md 13.2, 13.3): after the steps and before the stage ends, the checks are
//! asked, waited for and answered once; "Không đạt" and "Quá giờ" alone go to a check fixer while the fix loop has a round left.
//!
//! Nothing that measures the folder runs in the engine's pass: asking and answering are a job of their own, one at a time for a stage. What
//! a stage asked is `wf_run_stages.checks`, written only over the text the writer read and only while the run is running, under `sched`.

use super::super::check_runs::{full_local, proven};
use super::super::checks::{made_now, void_of, Body};
use super::*;
use crate::git::content::Content;
use crate::host::repoid;
use crate::host::store::CheckRunRow;
use serde::{Deserialize, Serialize};

/// The stored text. A key this host does not write is kept.
#[derive(Serialize, Deserialize, Default)]
struct Kept {
    #[serde(default)]
    rows: Vec<Row>,
    /// The number of the check fixer made for this answer.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    fix: Option<u32>,
    /// The content before any check of the stage ran (13.9).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    start: Option<String>,
    #[serde(default, rename = "startFlagged", skip_serializing_if = "Option::is_none")]
    start_flagged: Option<bool>,
    /// What check fixers left different: `files`, or `deciding` when a file of those that decide what the checks run is among them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    changed: Option<String>,
    /// Why the stage was answered with no check run.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    note: Option<String>,
    #[serde(flatten)]
    rest: serde_json::Map<String, Value>,
}

#[derive(Serialize, Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase")]
struct Row {
    name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    id: Option<String>,
    /// This stage made the row; else it joined one, or a result was there.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    own: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    state: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    exit_code: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    flagged: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    fenced: Option<bool>,
}

impl Kept {
    /// A text that does not read is a stage that asked nothing: it asks again.
    fn read(raw: Option<&str>) -> Kept {
        raw.and_then(|t| serde_json::from_str(t).ok()).unwrap_or_default()
    }

    fn row(&self, name: &str) -> Option<&Row> {
        self.rows.iter().find(|r| r.name == name)
    }

    fn answered(&self, names: &[String]) -> bool {
        names.iter().all(|n| self.row(n).is_some_and(|r| r.state.is_some()))
    }
}

/// The ids of the rows of a stage's stored text that this stage made itself.
pub(super) fn own_rows(raw: &str) -> Vec<String> {
    Kept::read(Some(raw)).rows.into_iter().filter(|r| r.own && r.state.is_none()).filter_map(|r| r.id).collect()
}

fn not_approved(name: &str) -> String {
    tr(format!("Giai đoạn cần kiểm tra {name} mà repo chưa duyệt."), format!("The stage needs the check {name}, which the repo has not approved."))
}

/// What check fixers left: `None` when the content is the one of `start`. What cannot be told says the graver word.
fn changed_word(start: Option<&str>, start_flagged: Option<bool>, now: Option<&Content>) -> Option<String> {
    let word = match (start, now) {
        (Some(start), Some(now)) if now.stamp == start => return None,
        (Some(_), Some(now)) if start_flagged == Some(false) && now.flagged.is_empty() => "files",
        _ => "deciding",
    };
    Some(word.into())
}

/// The note of a stage that failed on its checks: the names and states that fit, then how many more.
fn failed_note(unmet: &[&Row]) -> String {
    let in_language = |vi: bool| {
        let mut said = String::from(if vi { "Kiểm tra chưa đạt: " } else { "Checks not passed: " });
        for (i, row) in unmet.iter().enumerate() {
            let one = format!("{}{} ({})", if i == 0 { "" } else { ", " }, row.name, super::super::items::state_word(row.state.as_deref().unwrap_or_default(), vi));
            let left = unmet.len() - i;
            let more = if vi { format!(" và {left} kiểm tra khác") } else { format!(" and {left} more") };
            // room for the tail stays unless this is the last one and it fits whole
            if said.len() + one.len() + if left == 1 { 0 } else { more.len() } > NOTE_MAX {
                said.push_str(&more);
                break;
            }
            said.push_str(&one);
        }
        said
    };
    tr(in_language(true), in_language(false))
}

impl Tasks {
    /// What a stage with checks does once its steps are done. `None`: every check passed and the stage may end.
    pub(super) fn stage_checks_pass(&self, root: &Task, run: &WorkflowRun, stages: &mut [RunStage], si: usize, def: &Stage) -> Option<Flow> {
        let sid = stages[si].id.clone();
        // gone: the run ended under this pass
        let Some(ctx) = self.wf_runs.lock().unwrap().get(&run.id).cloned() else { return Some(Flow::Wait) };
        if self.checks_off() {
            let why = wf::checks_not_run(&ctx.workflow).err().unwrap_or_default();
            return Some(self.stage_fail(root, run, stages, si, StepState::Failed, &cut_text(&why, NOTE_MAX)));
        }
        let raw = match self.store.stage_checks_text(&run.id, &sid) {
            Ok(raw) => raw,
            Err(_) => {
                self.kick_later(&run.id);
                return Some(Flow::Wait);
            }
        };
        let mut kept = Kept::read(raw.as_deref());
        if !kept.answered(&def.checks) {
            let asked = def.checks.iter().all(|n| kept.row(n).is_some());
            let open = |id: &String| self.store.check_run(id).is_ok_and(|r| r.is_some_and(|r| matches!(r.state.as_str(), "waiting" | "running")));
            if !(asked && kept.rows.iter().any(|r| r.id.as_ref().is_some_and(open))) {
                self.stage_checks_later(&run.id, &sid);
            }
            return Some(Flow::Wait);
        }
        let unmet: Vec<&Row> = def.checks.iter().filter_map(|n| kept.row(n)).filter(|r| r.state.as_deref() != Some("passed")).collect();
        if unmet.is_empty() {
            return None;
        }
        let failed_only = kept.note.is_none() && unmet.iter().all(|r| matches!(r.state.as_deref(), Some("failed" | "timeout")));
        let note = kept.note.clone().unwrap_or_else(|| failed_note(&unmet));
        if let (true, StageMode::Auto, Some(fl)) = (failed_only, def.mode, &def.fix_loop) {
            let number = match kept.fix {
                Some(n) => Some(n),
                None => {
                    // one budget: the rounds for findings and the check fixers made
                    let made = self.check_fixers(&run.id, &sid);
                    (stages[si].round + made < fl.max).then_some(made)
                }
            };
            if let Some(number) = number {
                let text = self.check_fix_words(&stages[si].name, number, &unmet, &ctx);
                if kept.fix.is_none() {
                    kept.fix = Some(number);
                    if !matches!(self.stage_checks_write(&run.id, &sid, raw.as_deref(), &kept), Ok(true)) {
                        self.kick_later(&run.id);
                        return Some(Flow::Wait);
                    }
                }
                return Some(self.check_fix_pass(root, run, &ctx, stages, si, &fl.fixer, number, &text, raw.as_deref()));
            }
        }
        Some(self.stage_fail(root, run, stages, si, StepState::Failed, &note))
    }

    /// The check fixers a stage has made. They are numbered from 0.
    pub(super) fn check_fixers(&self, run: &str, stage: &str) -> u32 {
        (0..).find(|n| !matches!(self.store.task_of_run_step(run, stage, CHECK_FIXER, *n), Ok(Some(_)))).unwrap_or_default()
    }

    /// What the check fixer is told of the checks that did not pass.
    fn check_fix_words(&self, stage: &str, number: u32, unmet: &[&Row], ctx: &RunCtx) -> String {
        let failed: Vec<steprun::FailedCheck> = unmet
            .iter()
            .map(|r| {
                let row = r.id.as_deref().and_then(|id| self.store.check_run(id).ok().flatten());
                steprun::FailedCheck {
                    name: r.name.clone(),
                    state: super::super::items::state_word(r.state.as_deref().unwrap_or_default(), false).into(),
                    exit_code: r.exit_code,
                    command: row.as_ref().map(|r| r.command.clone()).unwrap_or_default(),
                    // `Err`: there was output and it was not kept
                    output: match row {
                        Some(row) => match row.out_tail {
                            Some(tail) => Ok(tail),
                            None if row.out_hash.is_some() => Err(()),
                            None => Ok(String::new()),
                        },
                        None => Err(()),
                    },
                }
            })
            .collect();
        steprun::check_fix_text(stage, number, &failed, &ctx.task, &ctx.ticket)
    }

    /// The check fixer of this answer: made and started as any step, and once it has succeeded every check is asked again.
    #[allow(clippy::too_many_arguments)]
    fn check_fix_pass(&self, root: &Task, run: &WorkflowRun, ctx: &RunCtx, stages: &mut [RunStage], si: usize, role: &str, number: u32, text: &str, before: Option<&str>) -> Flow {
        let sid = stages[si].id.clone();
        let task = match self.store.task_of_run_step(&run.id, &sid, CHECK_FIXER, number) {
            Ok(t) => t,
            Err(e) => return self.stage_fail(root, run, stages, si, StepState::Failed, &cut_text(&e, NOTE_MAX)),
        };
        // none yet, or one that was made and never started (it waits for a place, or for the kill switch): asked for in every pass
        let task = match task {
            Some(t) if t.observed != TaskObserved::New => t,
            none_or_new => {
                let round = RunStage { round: number, ..stages[si].clone() };
                let launched = self.launch_task(root, run, ctx, &round, CHECK_FIXER, role, text, "", None);
                // the stage has one check fixer more to show
                if none_or_new.is_none() && matches!(self.store.task_of_run_step(&run.id, &sid, CHECK_FIXER, number), Ok(Some(_))) {
                    self.push_run(&run.id);
                }
                return match launched {
                    Launch::Started | Launch::Wait => Flow::Wait,
                    Launch::Failed(why) => self.stage_fail(root, run, stages, si, StepState::Failed, &why),
                };
            }
        };
        match of_task(&task) {
            StepState::Pending | StepState::Running => Flow::Wait,
            StepState::Succeeded => match self.answer_of(&task.id) {
                Err(why) => self.stage_fail(root, run, stages, si, StepState::Failed, &tr(format!("Agent sửa kiểm tra: {why}"), format!("The check fixer: {why}"))),
                Ok(_) => {
                    // the content is new: every required check is asked again
                    let now = self.store.stage_checks_text(&run.id, &sid).ok().flatten();
                    let mut kept = Kept::read(now.as_deref().or(before));
                    (kept.rows, kept.fix) = (vec![], None);
                    if matches!(self.stage_checks_write(&run.id, &sid, now.as_deref(), &kept), Ok(true)) {
                        self.push_run(&run.id);
                        self.kick_run(&run.id);
                    } else {
                        self.kick_later(&run.id);
                    }
                    Flow::Wait
                }
            },
            _ => self.stage_fail(root, run, stages, si, StepState::Failed, &tr("Agent sửa kiểm tra không chạy xong".to_string(), "The check fixer did not go through".to_string())),
        }
    }

    /// Writes over the text `was`, while the run is running; `Ok(false)`: one of the two is no more so. Called with `sched` held.
    fn stage_checks_write(&self, run: &str, stage: &str, was: Option<&str>, kept: &Kept) -> Result<bool, String> {
        let now = serde_json::to_string(kept).map_err(|e| e.to_string())?;
        self.store.stage_checks_put(run, stage, was, &now)
    }

    /// Asks or answers off the pass: it measures the folder.
    fn stage_checks_later(&self, run: &str, stage: &str) {
        self.off_pass(run, stage, Tasks::stage_checks_job);
    }

    /// `work` on a thread of its own, one job for a stage at a time; `Ok(true)`: it wrote something, and the run has a pass. A stage has
    /// checks or a condition, never both.
    pub(super) fn off_pass(&self, run: &str, stage: &str, work: fn(&Tasks, &str, &str) -> Result<bool, String>) {
        let key = (run.to_string(), stage.to_string());
        let Some(me) = self.me.upgrade() else { return };
        if !self.check_work.stages.lock().unwrap_or_else(|e| e.into_inner()).insert(key.clone()) {
            return;
        }
        let asking = self.host.asking();
        let job = key.clone();
        let started = std::thread::Builder::new().name("stage-checks".into()).spawn(move || {
            let did = work(&me, &job.0, &job.1);
            // out of the set before the kick: the pass it starts may ask for the next job
            me.check_work.stages.lock().unwrap_or_else(|e| e.into_inner()).remove(&job);
            match did {
                Ok(true) => {
                    // the store takes writes: a later delayed pass waits from the start again
                    me.kick_settled(&job.0);
                    me.checks_wake();
                    me.push_run(&job.0);
                    me.kick_run(&job.0);
                }
                // nothing written: the run went on meanwhile, and the pass it asked for may have found this job still here
                Ok(false) => me.kick_later(&job.0),
                // what was queued before it failed is run and shown all the same
                Err(why) => {
                    // one line a try, and tries grow apart; a reason that may hold a path is not kept
                    let why = if why.contains(['/', '\\']) { "not said".to_string() } else { cut_text(&why, NOTE_MAX) };
                    let corr = me.wfrun_get(&job.0).ok().and_then(|run| me.corr_of(&run.task_id));
                    let _ = me.log.append_linked(None, "wfrun.checks_failed", json!({ "run": job.0, "stage": job.1, "why": why, "node": crate::host::run_nodes::node_at("wfrun.checks_failed", &job.1, None, false) }), corr.as_deref(), None);
                    me.checks_wake();
                    me.push_run(&job.0);
                    me.kick_later(&job.0);
                }
            }
            drop(asking);
        });
        if started.is_err() {
            self.check_work.stages.lock().unwrap_or_else(|e| e.into_inner()).remove(&key);
            self.kick_later(run);
        }
    }

    /// One step of a stage's checks: asks for what has no row, else answers once every row has ended. `true`: something was written.
    fn stage_checks_job(&self, run_id: &str, sid: &str) -> Result<bool, String> {
        let run = self.wfrun_get(run_id).map_err(|e| e.message)?;
        let Some(ctx) = self.wf_runs.lock().unwrap().get(run_id).cloned() else { return Ok(false) };
        let Some(def) = ctx.workflow.stages.iter().find(|s| s.id == sid) else { return Ok(false) };
        if run.state != WfState::Running || self.automatic_paused(&run) {
            return Ok(false);
        }
        let root = self.task(&run.task_id).map_err(|e| e.message)?;
        let raw = self.store.stage_checks_text(run_id, sid)?;
        let mut kept = Kept::read(raw.as_deref());
        if kept.answered(&def.checks) {
            return Ok(false);
        }
        // the folder and the list a press of "Kiểm tra" would use
        let folder = repoid::approved_folder(&root.cwd).filter(|_| full_local(&root.cwd));
        let list = match &folder {
            Some(folder) => self.list_for(folder).map_err(|e| e.message)?,
            None => None,
        };
        let fenced = self.can_fence();
        let body = list.as_ref().filter(|l| void_of(l, fenced).is_none()).and_then(|l| serde_json::from_str::<Body>(&l.body).ok());
        let listed = |name: &str| body.as_ref().and_then(|b| b.checks.iter().find(|c| c.name == name));
        let missing = def.checks.iter().find(|n| listed(n).is_none());
        let (Some(folder), Some(list), Some(body), None) = (&folder, &list, &body, missing) else {
            let why = not_approved(missing.or(def.checks.first()).map_or("", String::as_str));
            let _one_pass = self.sched.lock().unwrap_or_else(|e| e.into_inner());
            return self.stage_checks_refuse(&run, sid, raw.as_deref(), &def.checks, kept, why);
        };
        #[cfg(test)]
        self.at("listed");
        // no row yet, or one the stop for all automatic work ended: after the re-arm those, and only those, are asked again
        let stopped = |id: &String| self.store.check_run(id).is_ok_and(|r| r.is_some_and(|r| r.state == "stopped" && r.reason.as_deref() == Some("stop")));
        let unasked = |kept: &Kept, name: &str| kept.row(name).is_none_or(|r| r.id.as_ref().is_some_and(stopped));
        let open = |id: &String| self.store.check_run(id).is_ok_and(|r| r.is_some_and(|r| matches!(r.state.as_str(), "waiting" | "running")));
        if !def.checks.iter().any(|n| unasked(&kept, n)) && kept.rows.iter().any(|r| r.id.as_ref().is_some_and(open)) {
            return Ok(false);
        }
        // the content before any check of the stage ran: what a check fixer changed is told from it (13.9)
        let fixed = self.check_fixers(run_id, sid) > 0;
        if def.fix_loop.is_some() && kept.start.is_none() && kept.rows.is_empty() && !fixed {
            let start = self.measure(folder).ok();
            kept.start_flagged = start.as_ref().map(|c| !c.flagged.is_empty());
            kept.start = start.map(|c| c.stamp);
        }
        // the folder as it is before the measure, which may take long
        let folder_made = made_now(folder).map_err(|()| "the folder cannot be read".to_string())?;
        #[cfg(test)]
        self.at("measuring");
        let measured = self.checks_unmet(folder, None, Some(&def.checks)).map_err(|e| e.message)?;
        // the content at the answer, when a check fixer ran
        let at_answer = fixed.then(|| self.measure(folder).ok());
        #[cfg(test)]
        if !kept.rows.is_empty() {
            self.at("answering");
        }
        // from here the run cannot end and the stop cannot come in between: both take `sched`
        let _one_pass = self.sched.lock().unwrap_or_else(|e| e.into_inner());
        if self.wfrun_get(run_id).map_err(|e| e.message)?.state != WfState::Running || self.store.stage_checks_text(run_id, sid)? != raw {
            return Ok(false);
        }
        // nothing is stored of an answer made from what is no more there: a row asked, a list approved again or withdrawn, a folder replaced
        if !self.checks_same(&measured).map_err(|e| e.message)? || self.list_for(folder).map_err(|e| e.message)?.as_ref() != Some(list) || made_now(folder) != Ok(folder_made.clone()) {
            return Ok(false);
        }
        let unmet = &measured.unmet;
        let state_of = |name: &str| unmet.iter().find(|u| u.name == name).map(|u| u.state.as_str());
        let going = |name: &str| matches!(state_of(name), Some("waiting" | "running"));
        let rows = self.store.check_runs_of(folder)?;
        let newest = |name: &str| rows.iter().find(|r| r.name == name && r.folder_made == folder_made);
        let ask: Vec<&String> = def.checks.iter().filter(|n| unasked(&kept, n)).collect();
        // in the repo's own folder a row is made only after the preparing command passed there from a press
        if *folder == list.repo
            && let Some(prepare) = &body.prepare
            && ask.iter().any(|n| state_of(n).is_some() && !going(n))
            && !proven(&rows, &prepare.command, &folder_made)
        {
            let why = tr(
                "Lệnh chuẩn bị chưa chạy lần nào ở thư mục repo. Bấm chạy kiểm tra ở đó một lần rồi chạy tiếp.",
                "The setup command has never run in the repo's folder. Run a check there once, then continue the run.",
            );
            return self.stage_checks_refuse(&run, sid, raw.as_deref(), &def.checks, kept, why);
        }
        #[cfg(test)]
        self.at("compared");
        let (mut failed, mut queued, mut made_here) = (None, false, vec![]);
        for name in ask {
            let new = if state_of(name).is_none() {
                Row { name: name.clone(), id: newest(name).map(|r| r.id.clone()), ..Default::default() }
            } else {
                let Some(check) = listed(name) else { continue };
                let row = CheckRunRow {
                    repo: list.repo.clone(),
                    folder: folder.clone(),
                    folder_made: folder_made.clone(),
                    name: name.clone(),
                    command: check.command.clone(),
                    approval: list.approved_hash.clone().unwrap_or_default(),
                    by: run.decided_by.clone(),
                    item_id: self.corr_of(&root.id),
                    state: "waiting".into(),
                    asked_at: now_iso(),
                    ..Default::default()
                };
                queued = true;
                match self.queue_check(&row) {
                    Ok((row, made)) => {
                        if made {
                            made_here.push(row.id.clone());
                        }
                        Row { name: name.clone(), id: Some(row.id), own: made, ..Default::default() }
                    }
                    // what was queued is written all the same, so that a cancel finds it
                    Err(e) => {
                        failed = Some(e.message);
                        break;
                    }
                }
            };
            kept.rows.retain(|r| r.name != new.name);
            kept.rows.push(new);
        }
        #[cfg(test)]
        self.at("asked");
        // every row has ended: the answer, stored once. Never by a job that queued a row: its states were read before that row, which may
        // have ended by now, so the next job answers.
        let all = def.checks.iter().all(|n| kept.row(n).is_some());
        if !queued && all && !def.checks.iter().any(|n| going(n)) && (unmet.is_empty() || !kept.rows.iter().any(|r| r.id.as_ref().is_some_and(open))) {
            for row in &mut kept.rows {
                let ran = newest(&row.name);
                row.state = Some(state_of(&row.name).unwrap_or("passed").into());
                row.id = ran.map(|r| r.id.clone());
                (row.exit_code, row.fenced) = ran.map_or((None, None), |r| (r.exit_code, r.fenced));
                row.flagged = ran.map(|r| r.flagged.clone()).filter(|f| !f.is_empty());
            }
            if let Some(now) = &at_answer {
                kept.changed = changed_word(kept.start.as_deref(), kept.start_flagged, now.as_ref());
            }
        } else {
            // a row asked by another since ours ended is the one to wait for; one that is open stays, since `rows` may be older than it
            for row in kept.rows.iter_mut().filter(|r| going(&r.name) && !r.id.as_ref().is_some_and(open)) {
                if let Some(now) = newest(&row.name)
                    && row.id.as_ref() != Some(&now.id)
                {
                    (row.id, row.own) = (Some(now.id.clone()), false);
                }
            }
        }
        let wrote = self.stage_checks_write(run_id, sid, raw.as_deref(), &kept);
        // a row that is not written down would be no cancel's to end
        if !matches!(wrote, Ok(true)) {
            for id in &made_here {
                self.check_cancel(id);
            }
        }
        match failed {
            Some(e) => Err(e),
            None => wrote,
        }
    }

    /// The stage cannot ask: answered with no check run, with the sentence that says why. Called with `sched` held.
    fn stage_checks_refuse(&self, run: &WorkflowRun, sid: &str, was: Option<&str>, names: &[String], mut kept: Kept, why: String) -> Result<bool, String> {
        kept.rows = names.iter().map(|n| Row { name: n.clone(), state: Some("never".into()), ..Default::default() }).collect();
        kept.note = Some(cut_text(&why, NOTE_MAX));
        self.stage_checks_write(&run.id, sid, was, &kept)
    }

    /// Whether a check a stage of the run made itself is still being stopped, after a cancel.
    pub(in crate::host::tasks) fn stage_checks_stopping(&self, run: &str) -> Result<bool, String> {
        // every row it still waits for, one it joined too: a resume would join it again
        let waited = |raw: &String| Kept::read(Some(raw)).rows.into_iter().filter(|r| r.state.is_none()).filter_map(|r| r.id);
        Ok(self.store.stage_checks_of_run(run)?.iter().flat_map(waited).any(|id| self.check_stopping(&id)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_note_of_many_unmet_checks_is_cut_to_its_limit_and_says_how_many_more() {
        let rows: Vec<Row> = (0..40).map(|i| Row { name: format!("kiểm-tra-rất-dài-{i:02}"), state: Some("failed".into()), ..Default::default() }).collect();
        let all: Vec<&Row> = rows.iter().collect();
        let note = failed_note(&all);
        assert!(note.len() <= NOTE_MAX && note.contains("kiểm-tra-rất-dài-00 (") && !note.contains("-39"), "{note}");
        let shown = note.matches("kiểm-tra-rất-dài-").count();
        assert!(note.contains(&format!("{} kiểm tra khác", 40 - shown)) || note.contains(&format!("{} more", 40 - shown)), "{note}");
        // one that fits whole is not said to have more
        let one = failed_note(&all[..1]);
        assert!(!one.contains("khác") && !one.contains("more"), "{one}");
    }
}
