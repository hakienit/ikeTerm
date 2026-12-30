//! The condition of a stage (V5-6; docs/v5-run-canvas-spec.md 16.6): judged once, when the run reaches the stage, from what stands before it.
//! A fact that is not there runs the stage. What is stored is a number or a word of a closed set, never a text of an agent. It starts
//! nothing: a check is read, never run.

use super::super::check_runs::full_local;
use super::super::checks::made_now;
use super::*;
use crate::host::repoid;
use crate::host_proto::{CheckIs, Condition, ConditionResult, CountIs, FindingSeverity, StageIs};

/// The nearest earlier stage that ran: what `{{prev}}` and the result gates look at.
pub(super) fn ran_before(stages: &[RunStage], si: usize) -> Option<&RunStage> {
    stages[..si].iter().rev().find(|s| !s.passed_over)
}

/// The host's log, when the store did not take or give what a condition needs. No reason: it may hold a path or a command.
fn not_judged() {
    eprintln!("conditions: a stage could not be judged; it is tried again");
}

/// The severities as an answer writes them, gravest first: the order of `FindingSeverity`.
const SEVERITIES: [&str; 4] = ["blocker", "high", "medium", "low"];

fn by_word(holds: bool, word: &str) -> ConditionResult {
    ConditionResult { holds, count: None, word: Some(word.into()), missing: false }
}

/// There was nothing to judge: the stage runs, and `word` is the cause.
fn missing(word: &str) -> ConditionResult {
    ConditionResult { holds: true, count: None, word: Some(word.into()), missing: true }
}

/// `cause`: why the check does not count (`Unmet::causes`), none when it passed. "Not passed" is three words only; a word this host does
/// not know is nothing to judge.
fn of_check(is: CheckIs, cause: Option<&str>) -> ConditionResult {
    let wanted = is == CheckIs::Passed;
    match cause {
        None => by_word(wanted, "passed"),
        Some(word @ ("failed" | "timeout" | "content")) => by_word(!wanted, word),
        Some(word) => missing(if ConditionResult::WORDS.contains(&word) { word } else { "unreadable" }),
    }
}

impl Tasks {
    /// Judges the condition of the stage in hand, which is `pending` with none stored. `Ok`: the stage runs. Called with `sched` held.
    pub(super) fn condition_pass(&self, root: &Task, run: &WorkflowRun, stages: &mut [RunStage], si: usize, condition: &Condition) -> Result<(), Flow> {
        let named = |id: &str| stages[..si].iter().find(|s| s.id == id);
        let result = match condition {
            // measuring the folder takes time and may hold no lock
            Condition::Check { .. } => {
                self.off_pass(&run.id, &stages[si].id, Tasks::condition_job);
                return Err(Flow::Wait);
            }
            Condition::Stage { stage, is } => match named(stage) {
                Some(s) => by_word(s.passed_over == (*is == StageIs::PassedOver), if s.passed_over { "passed_over" } else { "ran" }),
                None => missing("unreadable"),
            },
            Condition::Findings { stage, step, severity, is, n } => match named(stage).map(|s| self.findings_said(s, step.as_deref(), *severity)) {
                Some(Ok(Ok(count))) => {
                    let holds = match is {
                        CountIs::AtLeast => count >= *n,
                        CountIs::LessThan => count < *n,
                    };
                    ConditionResult { holds, count: Some(count), word: None, missing: false }
                }
                Some(Ok(Err(why))) => missing(why),
                None => missing("unreadable"),
                // a store that cannot be read decides nothing
                Some(Err(_)) => {
                    not_judged();
                    self.kick_later(&run.id);
                    return Err(Flow::Wait);
                }
            },
        };
        self.condition_write(root, run, stages, si, result)
    }

    /// How many findings of `severity` or graver the steps of `named` said in its last round, or one step of it. The inner `Err` is why
    /// there is no number: one step with no answer that fits takes it away, it is never counted as none.
    fn findings_said(&self, named: &RunStage, step: Option<&str>, severity: FindingSeverity) -> Result<Result<u32, &'static str>, String> {
        if named.passed_over {
            return Ok(Err("passed_over"));
        }
        let steps: Vec<&RunStep> = named.steps.iter().filter(|p| step.is_none_or(|s| p.id == s)).collect();
        if steps.is_empty() {
            return Ok(Err("no_answer"));
        }
        let mut count = 0;
        for p in steps {
            let said = match &p.task {
                Some(task) => self.store.executions_of(task)?.pop().and_then(|e| e.result).filter(|r| !r.trim().is_empty()),
                None => None,
            };
            let Some(said) = said else { return Ok(Err("no_answer")) };
            let Ok(answer) = steprun::parse_result(&said) else { return Ok(Err("unfit")) };
            count += answer.findings.iter().filter(|f| SEVERITIES.iter().position(|w| *w == f.severity).is_some_and(|i| i <= severity as usize)).count() as u32;
        }
        Ok(Ok(count))
    }

    /// The one write of a result, for the pass and for the job of a check. `Ok`: the stage runs. Called with `sched` held.
    fn condition_write(&self, root: &Task, run: &WorkflowRun, stages: &mut [RunStage], si: usize, result: ConditionResult) -> Result<(), Flow> {
        let sid = stages[si].id.clone();
        match self.store.wfstage_condition(&run.id, &sid, &result) {
            Ok(true) => {}
            // the run ended, or the stage is no more `pending` and unjudged
            Ok(false) => return Err(Flow::Wait),
            Err(_) => {
                not_judged();
                self.kick_later(&run.id);
                return Err(Flow::Wait);
            }
        }
        let holds = result.holds;
        stages[si].condition = Some(result);
        if holds {
            return Ok(());
        }
        // the rows of this pass say what the store says: what may start next is read from them
        (stages[si].state, stages[si].passed_over) = (StepState::Skipped, true);
        stages[si].steps.iter_mut().for_each(|p| p.state = StepState::Skipped);
        self.announce_run("wfrun.step", root, run, Some((&sid, None, StepState::Skipped)), None);
        Err(Flow::Next)
    }

    /// The job of a condition on a check. What it cannot read now it asks again later.
    fn condition_job(&self, run: &str, sid: &str) -> Result<bool, String> {
        Ok(self.condition_of_check(run, sid).unwrap_or_else(|_| {
            not_judged();
            false
        }))
    }

    /// Reads whether the check counts for the files as they are, by what lets a stage or a Việc through. `true`: a result was written.
    fn condition_of_check(&self, run_id: &str, sid: &str) -> Result<bool, String> {
        let run = self.wfrun_get(run_id).map_err(|e| e.message)?;
        let Some(ctx) = self.wf_runs.lock().unwrap().get(run_id).cloned() else { return Ok(false) };
        let Some(Condition::Check { check, is }) = ctx.workflow.stages.iter().find(|s| s.id == sid).and_then(|s| s.condition.as_ref()) else { return Ok(false) };
        if run.state != WfState::Running || self.automatic_paused(&run) {
            return Ok(false);
        }
        let root = self.task(&run.task_id).map_err(|e| e.message)?;
        // the folder a press of "Kiểm tra" would use
        let folder = repoid::approved_folder(&root.cwd).filter(|_| full_local(&root.cwd));
        let measured = match &folder {
            Some(folder) if !self.checks_off() => match made_now(folder) {
                Ok(made) => Some((folder, made, self.checks_unmet(folder, None, Some(std::slice::from_ref(check))).map_err(|e| e.message)?)),
                Err(()) => None,
            },
            _ => None,
        };
        let cause = match &measured {
            Some((_, _, unmet)) => unmet.causes.first().map(String::as_str),
            None if self.checks_off() => Some("refused"),
            None => Some(if folder.is_some() { "unmeasured" } else { "never" }),
        };
        let result = of_check(*is, cause);
        #[cfg(test)]
        self.at("judged");
        // from here the run cannot end and the stop cannot come in between: both take `sched`
        let _one_pass = self.sched.lock().unwrap_or_else(|e| e.into_inner());
        let run = self.wfrun_get(run_id).map_err(|e| e.message)?;
        if run.state != WfState::Running || self.automatic_paused(&run) {
            return Ok(false);
        }
        // nothing is stored of an answer made from what is no more there: a row asked, a list approved again or withdrawn, a folder replaced
        if let Some((folder, made, unmet)) = &measured
            && (!self.checks_same(unmet).map_err(|e| e.message)? || made_now(folder) != Ok(made.clone()))
        {
            return Ok(false);
        }
        let mut stages = run.stages.clone();
        let Some(si) = stages.iter().position(|s| s.id == sid) else { return Ok(false) };
        Ok(matches!(self.condition_write(&root, &run, &mut stages, si, result), Ok(()) | Err(Flow::Next)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// AC30: every word of 16.6, both ways of the condition; "not passed" is three words, every other one is nothing to judge.
    #[test]
    fn each_word_of_a_check_decides_or_runs_the_stage() {
        let evaluated = ["passed", "failed", "timeout", "content"];
        let gone = ["never", "approval", "unreadable", "command", "unmeasured", "refused", "stopped", "lost", "waiting", "running"];
        for is in [CheckIs::Passed, CheckIs::NotPassed] {
            let wanted = is == CheckIs::Passed;
            for word in evaluated {
                let got = of_check(is, Some(word).filter(|w| *w != "passed"));
                assert_eq!(got, by_word((word == "passed") == wanted, word));
                assert!(got.sound());
            }
            for word in gone {
                assert_eq!(of_check(is, Some(word)), missing(word));
                assert!(of_check(is, Some(word)).sound());
            }
            assert_eq!(of_check(is, Some("a word of a later host")), missing("unreadable"));
        }
    }
}
