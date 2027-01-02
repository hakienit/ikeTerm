//! `bot.cancel` (IKE-524): the press on a card of the bot that stops one thing. It is taken only over what the card showed as live, and
//! once it is written nothing of the store can keep an agent going.
use super::items::id_ok;
use super::*;
use crate::host::store::bot_cancel::TaskStop;

/// An error that came before the write: nothing was stopped, and the code says so. `internal` is left to what came after it.
pub(super) fn nothing_stopped(e: ErrorBody) -> ErrorBody {
    if e.code == ErrorCode::Internal { ErrorBody { code: ErrorCode::NotStopped, ..e } } else { e }
}

/// What `plan_end` did.
pub(super) enum PlanEnd {
    /// The Plan as it is after the cancel; `None` when it could not be read again.
    Done(Option<Box<Plan>>),
    Ended(PlanState),
    Changed,
}

/// Whether `shown` is a thing the kind can show.
fn fits(a: &BotCancel) -> bool {
    let (attempt, request) = (a.shown.starts_with("ex-"), a.shown.starts_with("rq-"));
    match a.kind {
        CancelKind::Task => attempt || request,
        CancelKind::Execution => attempt,
        CancelKind::Place => request,
        CancelKind::Plan => matches!(a.shown.as_str(), "proposed" | "going"),
        CancelKind::Run => a.shown == "running",
    }
}

fn not_as_shown() -> ErrorBody {
    err(ErrorCode::Changed, crate::lang::tr("cái đang chạy đã khác từ lúc bot đọc", "what is live has changed since the bot read it"))
}

impl Tasks {
    /// The one rule: nothing live is `ended`, something else live than shown is `changed`, the shown thing is stopped. The stop of the
    /// kill switch is not read: a stop is taken while the host is stopped.
    pub fn bot_cancel(&self, a: &BotCancel, by: &ItemDecider) -> Result<BotCancelOk, ErrorBody> {
        self.item_check(by, false)?;
        id_ok(&a.id)?;
        if !fits(a) {
            return Err(err(ErrorCode::InvalidArgs, crate::lang::tr("thẻ không hợp với loại cần dừng", "the card does not fit what is to be stopped")));
        }
        let stopped = match a.kind {
            CancelKind::Task | CancelKind::Execution | CancelKind::Place => self.task_card(a, by)?,
            CancelKind::Plan => match self.plan_end(&a.id, by.by(), Some((&a.shown, by)))? {
                PlanEnd::Done(_) => true,
                PlanEnd::Ended(_) => false,
                PlanEnd::Changed => return Err(not_as_shown()),
            },
            CancelKind::Run => self.wfrun_end_of(&a.id, by.by(), None, Some((&a.shown, by)))?,
        };
        Ok(BotCancelOk { outcome: if stopped { CancelOutcome::Cancelled } else { CancelOutcome::Ended } })
    }

    /// A Task, its attempt or its waiting start. Whether something was stopped.
    fn task_card(&self, a: &BotCancel, by: &ItemDecider) -> Result<bool, ErrorBody> {
        // the key is asked before the lock, and a stop goes through one that cannot be used
        let s = self.stop_signer();
        {
            // no start comes between the write and the kill
            let _one_at_a_time = self.starting.lock().unwrap_or_else(|e| e.into_inner());
            self.item_check(by, false)?;
            match self.store.card_stop(a.kind, &a.id, &a.shown, by.by(), by.id(), &s).map_err(|m| nothing_stopped(from_store(m)))? {
                TaskStop::Missing => return Err(err(ErrorCode::NotFound, crate::lang::tr("không có Task này", "no such Task"))),
                TaskStop::RunRoot => return Err(Self::run_root_refusal()),
                TaskStop::Succeeded => {
                    return Err(err(ErrorCode::InvalidArgs, crate::lang::tr("Task này đã kết thúc thành công: chỉ bỏ được lệnh đang chờ chỗ", "this Task has ended with success: only its waiting start can be dropped")))
                }
                TaskStop::Changed => return Err(not_as_shown()),
                TaskStop::Ended => return Ok(false),
                // asked before and still going: asked once more, with no row
                TaskStop::Asked(going) => {
                    going.iter().for_each(|e| self.kill(e));
                    return Ok(false);
                }
                TaskStop::Stopped { task, cancelled, going, removed } => {
                    // the kill first: it needs nothing of the store. What follows is done as far as it can be, and fails nothing.
                    going.iter().for_each(|e| self.kill(e));
                    self.places_removed(&removed, "cancelled");
                    let task = self.task(&task.id).unwrap_or(*task);
                    if cancelled {
                        self.announce("task.cancelled", &task, None);
                    }
                    let _ = self.stop_going(&task, &going);
                }
            }
        }
        self.audit_flush(&s);
        Ok(true)
    }
}
