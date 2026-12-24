//! The records of headless runs (V3-6, IKE-386; docs/v3-home-operations-spec.md 4F.9, D6 to D8): what a read answers, the one thread that
//! removes, and the owner's switch. The files are `host::transcript`'s; the rows and the setting are `store/transcripts.rs`'s. The recorder
//! comes with R5b: until then a run is going until its Execution has ended, and nothing here makes a record.
#![cfg_attr(not(test), deny(clippy::string_slice, clippy::indexing_slicing, clippy::unwrap_used, clippy::expect_used, clippy::arithmetic_side_effects))]

use super::{err, from_store, ItemDecider, Tasks};
use crate::host::store::{RecordLook, RecordRow};
use crate::host::transcript::{self, Page, Record};
use crate::host_proto::*;
use serde_json::json;
use std::sync::{Condvar, Mutex, MutexGuard, Weak};
use std::time::{Duration, Instant, SystemTime};

/// How long the record of an ended run is kept.
const KEPT_FOR: Duration = Duration::from_secs(30 * 24 * 60 * 60);
/// What the records may take together.
const KEPT_BYTES: u64 = 200 * 1024 * 1024;
/// What the switch has, in all, to see its removal end.
const OFF_WITHIN: Duration = Duration::from_secs(2);
/// After a pass that left something, when the switch asks for the next one.
const OFF_AGAIN: Duration = Duration::from_millis(100);

/// Tests: a function called at a named point of a read or of a pass, to hold it there or to change something under it.
#[cfg(test)]
pub(super) type Hook = std::sync::Arc<dyn Fn(&'static str) + Send + Sync>;

/// What whoever asks for a pass shares with the one thread that makes them.
#[derive(Default)]
pub(super) struct Sweep {
    count: Mutex<Count>,
    done: Condvar,
    #[cfg(test)]
    pub(super) hook: Mutex<Option<Hook>>,
}

/// Held for no more than the counting.
#[derive(Default)]
struct Count {
    /// Passes asked for, ever.
    asked: u64,
    /// The thread goes.
    going: bool,
    /// `asked` as it was when the last pass that ended began.
    began: u64,
    /// What that pass left.
    left: u64,
    #[cfg(test)]
    threads: u64,
}

impl Sweep {
    fn count(&self) -> MutexGuard<'_, Count> {
        self.count.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Tests: waits until a pass that began at the `ask`th asking or later has ended, and answers what the last one left.
    #[cfg(test)]
    pub(super) fn wait_for(&self, ask: u64) -> u64 {
        let (c, t) = self.done.wait_timeout_while(self.count(), Duration::from_secs(20), |c| c.began < ask).unwrap();
        assert!(!t.timed_out(), "no pass for asking {ask} ended: asked {}, began {}", c.asked, c.began);
        c.left
    }

    /// Tests: (passes asked for, threads ever made, a thread goes).
    #[cfg(test)]
    pub(super) fn counted(&self) -> (u64, u64, bool) {
        let c = self.count();
        (c.asked, c.threads, c.going)
    }
}

/// The sweep's thread: a pass, and one more while somebody asked since the last one began, since it may have read its rows before their
/// change. One disk that hangs holds this thread and no other. It holds the Task machinery weakly, as the adapters' sinks do.
fn sweeps(me: Weak<Tasks>) {
    while let Some(t) = me.upgrade() {
        let began = t.sweep.count().asked;
        let left = t.sweep_pass();
        let mut c = t.sweep.count();
        c.began = began;
        c.left = left;
        c.going = c.asked > began;
        t.sweep.done.notify_all();
        if !c.going {
            break;
        }
    }
}

fn said(state: TranscriptState, reason: Option<TranscriptReason>, page: Option<&Page>) -> TranscriptOk {
    TranscriptOk { state, reason, entries: page.map(|p| p.entries.clone()).unwrap_or_default(), next: page.and_then(|p| p.next) }
}

fn none(reason: TranscriptReason) -> TranscriptOk {
    said(TranscriptState::None, Some(reason), None)
}

/// The table of D6: the first line that fits. `page` is what the files said, `None` where they were not read or could not be. No answer: the
/// row says a record and the read failed. The flag: the row is to be read again before this is the answer, since a removal between the first
/// look and the files leaves a page like that of a damaged record.
fn table(row: Option<RecordRow>, going: bool, page: Option<&Page>) -> (Option<TranscriptOk>, bool) {
    let without = |reason| (Some(none(reason)), false);
    match row {
        None => without(TranscriptReason::Older),
        Some(RecordRow::Off) => without(TranscriptReason::Off),
        Some(RecordRow::Runtime) => without(TranscriptReason::Runtime),
        Some(RecordRow::Unread) => without(TranscriptReason::SecretsUnread),
        Some(RecordRow::Removed) => without(TranscriptReason::Removed),
        Some(RecordRow::Kept) => match page {
            None => (None, true),
            Some(p) if p.ended && !p.damaged => (Some(said(TranscriptState::Kept, None, page)), false),
            Some(_) if going => (Some(said(TranscriptState::Going, None, page)), false),
            Some(_) => (Some(said(TranscriptState::Incomplete, None, page)), true),
        },
        Some(RecordRow::Failed) => match page.filter(|p| p.any) {
            None => (Some(none(TranscriptReason::WriteFailed)), true),
            // also while the run goes: the record has stopped
            Some(_) => (Some(said(TranscriptState::Incomplete, None, page)), true),
        },
    }
}

impl Tasks {
    /// Tests stop here; nothing in the app.
    pub(super) fn test_point(&self, _point: &'static str) {
        #[cfg(test)]
        {
            let hook = self.sweep.hook.lock().unwrap().clone();
            if let Some(hook) = hook {
                hook(_point);
            }
        }
    }

    /// Asks for a pass of the sweep and answers the number of this asking. It counts and, where no sweep goes, makes its thread: no disk is
    /// touched, and nobody waits.
    pub(super) fn sweep_ask(&self) -> u64 {
        let mut c = self.sweep.count();
        c.asked = c.asked.saturating_add(1);
        if !c.going {
            let me = self.me.clone();
            // with no thread, the next one to ask makes it
            c.going = std::thread::Builder::new().name("transcripts-sweep".into()).spawn(move || sweeps(me)).is_ok();
            #[cfg(test)]
            {
                c.threads += u64::from(c.going);
            }
        }
        c.asked
    }

    /// One pass (D7). Answers the number of records of which something stayed, and 1 where it could not look.
    fn sweep_pass(&self) -> u64 {
        // a link or a file in place of the folder, or one the owner closed: no row changes, since `removed` would not be true
        let Ok(records) = transcript::list(self.store.dir()) else { return 1 };
        // the rows after the list, so a run made meanwhile is not in it; an error is never "no row", which would remove good records
        let ids: Vec<&str> = records.iter().map(|r| r.execution.as_str()).collect();
        let Ok(looks) = self.store.transcript_looks(&ids) else { return 1 };
        self.test_point("rows");
        let (mut left, mut sum) = (0u64, 0u64);
        let mut ended: Vec<(&Record, String)> = Vec::new();
        for (record, look) in records.iter().zip(looks) {
            match look {
                Some(RecordLook { ended: over, at, row: Some(RecordRow::Kept | RecordRow::Failed), .. }) => {
                    // larger than this host writes one: it goes first and counts for nothing, a live one after its end
                    if over && record.over_bound() {
                        left = left.saturating_add(self.sweep_take(record));
                    } else if !record.over_bound() {
                        sum = sum.saturating_add(record.bytes);
                        if over {
                            ended.push((record, at));
                        }
                    }
                }
                _ => left = left.saturating_add(self.sweep_unlink(record)),
            }
        }
        // the oldest ended first: those past their days, then as many as bring the rest under the bound
        ended.sort_by(|a, b| a.1.cmp(&b.1));
        let old = crate::host::time::iso(SystemTime::now().checked_sub(KEPT_FOR).unwrap_or(SystemTime::UNIX_EPOCH));
        for (record, at) in ended {
            if at >= old && sum <= KEPT_BYTES {
                break;
            }
            sum = sum.saturating_sub(record.bytes);
            left = left.saturating_add(self.sweep_take(record));
        }
        let _ = self.store.transcript_rows_of_gone_delete();
        left
    }

    /// An ended run's record goes for its size or its age: its row says so first, so a file that stays goes at the next pass. A row that
    /// cannot be changed keeps its files.
    fn sweep_take(&self, record: &Record) -> u64 {
        match self.store.transcript_remove_row(&record.execution) {
            Ok(()) => self.sweep_unlink(record),
            Err(_) => 1,
        }
    }

    fn sweep_unlink(&self, record: &Record) -> u64 {
        self.test_point("unlink");
        u64::from(record.remove(self.store.dir()) > 0)
    }

    fn record_look(&self, execution: &str) -> Result<RecordLook, ErrorBody> {
        self.store.transcript_looks(&[execution]).map_err(from_store)?.pop().flatten().ok_or_else(|| err(ErrorCode::NotFound, crate::lang::tr("không có lần chạy này", "there is no such run")))
    }

    /// `transcript.get`: a page of the record of one headless run, or why there is none.
    pub fn transcript_get(&self, a: &TranscriptGet) -> Result<TranscriptOk, ErrorBody> {
        let Some(after) = a.after() else {
            return Err(err(ErrorCode::InvalidArgs, crate::lang::tr("`after` là một số nguyên từ 0", "`after` is a whole number from 0")));
        };
        let look = self.record_look(&a.execution)?;
        if !look.headless {
            return Ok(none(TranscriptReason::NotHeadless));
        }
        self.test_point("read");
        let page = match look.row {
            Some(RecordRow::Kept | RecordRow::Failed) => transcript::read(self.store.dir(), &a.execution, after).ok(),
            _ => None,
        };
        let going = !look.ended;
        let (mut answer, again) = table(look.row, going, page.as_ref());
        if again {
            // once is enough: a removal writes the row before it unlinks, or follows the Execution, which does not come back
            self.test_point("again");
            let now = self.record_look(&a.execution)?;
            if now.row != look.row {
                answer = table(now.row, going, page.as_ref()).0;
            }
        }
        answer.ok_or_else(|| err(ErrorCode::Internal, crate::lang::tr("không đọc được bản ghi của lần chạy này", "the record of this run cannot be read")))
    }

    /// `transcript.keep` (D8): absent reads. Off turns every row that says a record to `removed` with the setting, asks for a pass and waits
    /// for it; the switch removes nothing itself. The event log hears of a change only, and there is no audit row: turning records off must
    /// not depend on the audit key.
    pub fn transcript_keep(&self, a: &TranscriptKeep, by: &ItemDecider) -> Result<TranscriptKeepOk, ErrorBody> {
        let Some(asked) = a.asked() else {
            return Err(err(ErrorCode::InvalidArgs, crate::lang::tr("`keep` là true hoặc false", "`keep` is true or false")));
        };
        let Some(keep) = asked else {
            return Ok(TranscriptKeepOk { keep: self.store.transcript_keep().map_err(from_store)?, left: None });
        };
        if self.store.transcript_keep_set(keep).map_err(from_store)? {
            let _ = self.log.append(None, "transcripts.set", json!({ "keep": keep, "by": by.id() }));
        }
        let left = if keep { 0 } else { self.sweep_seen() };
        Ok(TranscriptKeepOk { keep, left: (left > 0).then_some(left) })
    }

    /// Asks for a pass and waits at most `OFF_WITHIN` for one that began after that: what it left, and 1 where none ended in time. A pass
    /// that left something while there is time is asked for again.
    fn sweep_seen(&self) -> u64 {
        let from = Instant::now();
        let mut seen = 1;
        let mut mine = self.sweep_ask();
        let mut c = self.sweep.count();
        loop {
            let rest = OFF_WITHIN.saturating_sub(from.elapsed());
            if c.began >= mine {
                seen = c.left;
                if seen == 0 || rest <= OFF_AGAIN {
                    return seen;
                }
                drop(c);
                std::thread::sleep(OFF_AGAIN);
                mine = self.sweep_ask();
                c = self.sweep.count();
            } else if rest.is_zero() {
                return seen;
            } else {
                c = self.sweep.done.wait_timeout(c, rest).unwrap_or_else(|e| e.into_inner()).0;
            }
        }
    }
}

#[cfg(test)]
#[path = "transcripts_tests.rs"]
mod tests;
