//! `bot.read` and `bot.filter` (IKE-514). A read is counted, scoped, filtered, cut to size and written in the event log before its
//! answer leaves; it changes no record. `bot.filter` is the filter of a run's record for the app's own texts.
use super::bot_tools::{is_id, Overview};
use super::{err, ItemDecider, Tasks};
use crate::host::runtime::drop_cut_words;
use crate::host::store::PATH_MAX;
use crate::host_proto::*;
use crate::lang::tr;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::time::{Duration, Instant};

/// The tools this host offers. `overview` is the app's own: the model cannot name it.
const TOOLS: [&str; 1] = ["overview"];
/// The longest answer to the model, as it is written.
const ANSWER_MAX: usize = 16 * 1024;
const REPOS_MAX: usize = 64;
const READS_A_TURN: u32 = 10;
const READS_AN_HOUR: usize = 120;
const TURNS_KEPT: usize = 64;
const HOUR: Duration = Duration::from_secs(3600);
const FILTER_TEXTS: usize = 64;
const FILTER_BYTES: usize = 256 * 1024;

/// How many reads each of the newest messages has made, and when the reads of the last hour were. Only memory.
#[derive(Default)]
pub(super) struct Reads {
    hour: VecDeque<Instant>,
    /// turn, reads, whether it had its `overview`
    turns: VecDeque<(String, u32, bool)>,
}

impl Reads {
    /// Counts one read, or refuses it: over 10 reads or a second `overview` for the turn, or over 120 in the hour.
    pub(super) fn take(&mut self, turn: &str, overview: bool, now: Instant) -> bool {
        while self.hour.front().is_some_and(|at| now.saturating_duration_since(*at) >= HOUR) {
            self.hour.pop_front();
        }
        let at = self.turns.iter().position(|t| t.0 == turn).unwrap_or_else(|| {
            if self.turns.len() == TURNS_KEPT {
                self.turns.pop_front();
            }
            self.turns.push_back((turn.into(), 0, false));
            self.turns.len() - 1
        });
        let full = self.hour.len() >= READS_AN_HOUR;
        let Some((_, reads, had)) = self.turns.get_mut(at) else { return false };
        if full || if overview { *had } else { *reads >= READS_A_TURN } {
            return false;
        }
        if overview {
            *had = true;
        } else {
            *reads += 1;
        }
        self.hour.push_back(now);
        true
    }
}

#[derive(Serialize)]
struct Frame<'a> {
    origin: &'static str,
    tool: &'static str,
    outcome: &'static str,
    cut: bool,
    hidden: bool,
    untrusted: &'a Overview,
}

impl<'a> Frame<'a> {
    fn ok(cut: bool, hidden: bool, untrusted: &'a Overview) -> Frame<'a> {
        Frame { origin: "host", tool: TOOLS[0], outcome: "ok", cut, hidden, untrusted }
    }
}

fn length(v: &impl Serialize) -> usize {
    serde_json::to_string(v).map_or(usize::MAX, |s| s.len())
}

/// The answer of a read that gives nothing: the same bytes whatever was asked for.
fn refused(tool: &'static str, outcome: &'static str) -> BotReadOk {
    let answer = json!({ "origin": "host", "tool": tool, "outcome": outcome });
    let tools = (tool == TOOLS[0]).then(|| TOOLS.map(String::from).to_vec());
    BotReadOk { outcome: outcome.into(), count: 0, bytes: length(&answer) as u32, keys: vec![], seen: vec![], answer, tools }
}

/// The answer of an overview, at most `ANSWER_MAX` long.
fn fit(mut overview: Overview, hidden: bool) -> BotReadOk {
    let mut size = length(&Frame::ok(false, hidden, &overview));
    let cut = size > ANSWER_MAX;
    // the margin covers a list that lost its only row, which had no comma
    while cut && size > ANSWER_MAX - 16 {
        let Some(gone) = overview.pop() else { break };
        size = size.saturating_sub(gone);
    }
    let answer = serde_json::to_value(Frame::ok(cut, hidden, &overview)).unwrap_or(Value::Null);
    BotReadOk { outcome: "ok".into(), count: overview.count() as u32, bytes: length(&answer) as u32, keys: overview.keys(), seen: overview.seen(), answer, tools: Some(TOOLS.map(String::from).to_vec()) }
}

fn invalid() -> ErrorBody {
    err(ErrorCode::InvalidArgs, tr("yêu cầu của bot không hợp lệ", "the bot's request is not valid"))
}

impl Tasks {
    /// One read for the bot. An error is only for a request the app itself made wrong; every other refusal is an answer.
    pub fn bot_read(&self, a: &BotRead, by: &ItemDecider) -> Result<BotReadOk, ErrorBody> {
        self.item_check(by, false)?;
        if a.repos.len() > REPOS_MAX || a.repos.iter().any(|r| r.len() > PATH_MAX) || !is_id(&a.turn) {
            return Err(invalid());
        }
        // a word of the model's is never kept: what is not on the list is `unknown`, in the answer and in the log
        let tool = TOOLS.into_iter().find(|t| *t == a.tool).unwrap_or("unknown");
        let out = self.bot_answer(a, tool);
        // an `ok` answer is given only with its line in the log
        let line = json!({ "tool": tool, "id": Value::Null, "outcome": out.outcome, "count": out.count, "bytes": out.bytes, "turn": a.turn });
        let written = self.log.append(None, "agent.tool_read", line).is_ok();
        Ok(if written || out.outcome != "ok" { out } else { refused(tool, "unavailable") })
    }

    fn bot_answer(&self, a: &BotRead, tool: &'static str) -> BotReadOk {
        let counted = self.bot.lock().unwrap_or_else(|e| e.into_inner()).take(&a.turn, tool == TOOLS[0], Instant::now());
        if !counted {
            return refused(tool, "limit");
        }
        let no_args = a.args.is_null() || a.args.as_object().is_some_and(|m| m.is_empty());
        if tool != TOOLS[0] || !no_args {
            return refused(tool, "invalid");
        }
        let Some(filter) = self.filter_out() else { return refused(tool, "unread") };
        match self.bot_overview(&a.repos, &filter) {
            Ok((overview, hidden)) => fit(overview, hidden),
            Err(_) => refused(tool, "unavailable"),
        }
    }

    /// The app's own texts through the filter, in the same order; an empty or blank one comes back as it was.
    pub fn bot_filter(&self, a: &BotFilter, by: &ItemDecider) -> Result<BotFilterOk, ErrorBody> {
        self.item_check(by, false)?;
        if a.texts.len() > FILTER_TEXTS || a.texts.iter().map(String::len).sum::<usize>() > FILTER_BYTES {
            return Err(invalid());
        }
        let Some(filter) = self.filter_out() else { return Ok(BotFilterOk { state: "unread".into(), texts: None }) };
        let one = |t: &String| if t.trim().is_empty() { t.clone() } else { filter.tail(&drop_cut_words(t), 0) };
        Ok(BotFilterOk { state: "ok".into(), texts: Some(a.texts.iter().map(one).collect()) })
    }
}
