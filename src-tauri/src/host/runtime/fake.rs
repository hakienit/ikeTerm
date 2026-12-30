//! The fake adapter (Phase 2, Linear IKE-127): a runtime that does what its prompt says, for tests that must not need Claude. It is in debug
//! builds and in tests only, so no release carries it.
//!
//! The prompt of the run is a script: a JSON list of steps, each `{ "after_ms": 50, "event": "...", ... }`.
//!
//! | `event` | fields | says |
//! | --- | --- | --- |
//! | `started` | `runtime_session` (`"$resume"`: the session the run was asked to go on from), `version` | `Started` |
//! | `state` | `to`: `running`, `waiting`, `idle` | `State` |
//! | `tool_denied` | `tool` | `ToolDenied` |
//! | `usage` | `cost_usd`, `turns` | `Usage` |
//! | `limit` | `kind`, `resets_at` | `Limit` |
//! | `said` | `kind`: `text`, `call`, `result`, `picture`, `long`; `text`, `input`, `tool`, `call`, `sub`, `error`, `count` | `Said` |
//! | `fail_first` | `n`, `file` | adds a line to `file` (a plain name, in the run's folder); while the file holds `n` lines or fewer, `Finished` failed and no more |
//! | `finished` | `outcome`: `succeeded`, `failed`, `cancelled`, `limit_reached`; `reason`, `result`, `exit_code` | `Finished` |
//! | `die` | | nothing: the run ends without saying how (what a vanished process looks like) |
//! | `hang` | | nothing, until the run is cancelled |
//! | `fence` | `held` | what `Fence` says at the start; `false` without this line |
//! | `gone` | `answer`: `notyet`, `never`, `other`, `notsure`; `n` | what `gone` answers for this run, started with `track` |
//!
//! A script that is not one is refused when the run starts. Cancelling ends the run with `Cancelled` at the next step (or at once, in a delay
//! or a `hang`).
use super::*;
use serde_json::Value;
use std::time::Duration;

pub struct FakeAdapter;

const MAX_STEPS: usize = 100;
const MAX_DELAY_MS: u64 = 60_000;

enum Step {
    Say(RunEvent),
    Die,
    Hang,
    /// A file, not memory, so that the count lasts over a restart of the host.
    FailFirst(u32, String),
    /// Not steps: what the run is from its start.
    Fence(bool),
    Gone(Answer),
}

/// What `gone` answers for a followed run.
#[derive(Debug, Clone, Copy)]
enum Answer {
    /// `NotYet` this many times more, then `Yes`.
    NotYet(u32),
    Never,
    Other(u32),
    NotSure,
}

struct Followed {
    ended: bool,
    answer: Answer,
}

/// The runs started with `track`, by execution. Only the names: there is no process.
static FOLLOWED: Mutex<BTreeMap<String, Followed>> = Mutex::new(BTreeMap::new());

fn followed() -> std::sync::MutexGuard<'static, BTreeMap<String, Followed>> {
    FOLLOWED.lock().unwrap_or_else(|e| e.into_inner())
}

fn text(v: &Value, key: &str) -> Option<String> {
    v.get(key).and_then(Value::as_str).map(String::from)
}

fn parse_step(v: &Value, resume: &Option<String>) -> Result<(u64, Step), RuntimeError> {
    let bad = |m: String| RuntimeError::Invalid(format!("the script is not valid: {m}"));
    let after = match v.get("after_ms") {
        None => 0,
        Some(a) => a.as_u64().filter(|a| *a <= MAX_DELAY_MS).ok_or_else(|| bad(format!("after_ms is a number up to {MAX_DELAY_MS}")))?,
    };
    let event = v.get("event").and_then(Value::as_str).ok_or_else(|| bad("a step has no event".into()))?;
    let step = match event {
        "started" => Step::Say(RunEvent::Started {
            runtime_session: text(v, "runtime_session").map(|s| if s == "$resume" { resume.clone().unwrap_or_default() } else { s }),
            version: text(v, "version"),
        }),
        "state" => Step::Say(RunEvent::State(match v.get("to").and_then(Value::as_str) {
            Some("running") => RunState::Running,
            Some("waiting") => RunState::Waiting,
            Some("idle") => RunState::Idle,
            other => return Err(bad(format!("state to {other:?}"))),
        })),
        "tool_denied" => Step::Say(RunEvent::ToolDenied { tool: text(v, "tool").ok_or_else(|| bad("tool_denied has no tool".into()))? }),
        "usage" => Step::Say(RunEvent::Usage {
            cost_usd: v.get("cost_usd").and_then(Value::as_f64).ok_or_else(|| bad("usage has no cost_usd".into()))?,
            turns: v.get("turns").and_then(Value::as_u64).ok_or_else(|| bad("usage has no turns".into()))? as u32,
        }),
        "limit" => Step::Say(RunEvent::Limit { kind: text(v, "kind").ok_or_else(|| bad("limit has no kind".into()))?, resets_at: text(v, "resets_at") }),
        "said" => Step::Say(RunEvent::Said(Said {
            text: text(v, "text").unwrap_or_default(),
            input: v.get("input").cloned(),
            tool: text(v, "tool"),
            call: text(v, "call"),
            sub: text(v, "sub"),
            error: v.get("error").and_then(Value::as_bool).unwrap_or(false),
            // a picture mark stands for one picture at least, as from an adapter
            count: v.get("count").and_then(Value::as_u64).unwrap_or(u64::from(v.get("kind").and_then(Value::as_str) == Some("picture"))) as usize,
            ..Said::new(match v.get("kind").and_then(Value::as_str) {
                Some("text") => SaidKind::Text,
                Some("call") => SaidKind::Call,
                Some("result") => SaidKind::Result,
                Some("picture") => SaidKind::Picture,
                Some("long") => SaidKind::LongLine,
                other => return Err(bad(format!("said kind {other:?}"))),
            })
        })),
        "finished" => Step::Say(RunEvent::Finished {
            outcome: match v.get("outcome").and_then(Value::as_str) {
                Some("succeeded") => Outcome::Succeeded,
                Some("failed") => Outcome::Failed(text(v, "reason").unwrap_or_else(|| "failed".into())),
                Some("cancelled") => Outcome::Cancelled,
                Some("limit_reached") => Outcome::LimitReached,
                other => return Err(bad(format!("outcome {other:?}"))),
            },
            result: text(v, "result"),
            exit_code: v.get("exit_code").and_then(Value::as_i64).map(|c| c as i32),
        }),
        "fence" => Step::Fence(v.get("held").and_then(Value::as_bool).ok_or_else(|| bad("fence has no held".into()))?),
        "gone" => {
            let n = || v.get("n").and_then(Value::as_u64).and_then(|n| u32::try_from(n).ok()).ok_or_else(|| bad("gone has no n".into()));
            Step::Gone(match v.get("answer").and_then(Value::as_str) {
                Some("notyet") => Answer::NotYet(n()?),
                Some("never") => Answer::Never,
                Some("other") => Answer::Other(n()?),
                Some("notsure") => Answer::NotSure,
                other => return Err(bad(format!("gone answer {other:?}"))),
            })
        }
        "die" => Step::Die,
        "hang" => Step::Hang,
        "fail_first" => {
            let n = v.get("n").and_then(Value::as_u64).and_then(|n| u32::try_from(n).ok()).ok_or_else(|| bad("fail_first has no n".into()))?;
            // a name alone: nothing is written outside the run's folder
            let file = text(v, "file").filter(|f| std::path::Path::new(f).file_name() == Some(f.as_ref())).ok_or_else(|| bad("fail_first takes a plain file name".into()))?;
            Step::FailFirst(n, file)
        }
        other => return Err(bad(format!("unknown event {other:?}"))),
    };
    Ok((after, step))
}

fn parse(script: &str, resume: &Option<String>) -> Result<Vec<(u64, Step)>, RuntimeError> {
    let v: Value = serde_json::from_str(script).map_err(|e| RuntimeError::Invalid(format!("the script is not JSON: {e}")))?;
    let steps = v.as_array().ok_or_else(|| RuntimeError::Invalid("the script is a JSON list of steps".into()))?;
    if steps.len() > MAX_STEPS {
        return Err(RuntimeError::Invalid(format!("a script has at most {MAX_STEPS} steps")));
    }
    steps.iter().map(|v| parse_step(v, resume)).collect()
}

struct Cancel(Arc<AtomicBool>);

impl RunHandle for Cancel {
    fn cancel(&self) {
        self.0.store(true, Ordering::Relaxed);
    }
}

/// Adds a line to `path` and answers how many it holds.
fn lines_with_one_more(path: &std::path::Path) -> std::io::Result<usize> {
    use std::io::Write;
    writeln!(std::fs::OpenOptions::new().create(true).append(true).open(path)?, "tried")?;
    Ok(std::fs::read_to_string(path)?.lines().count())
}

/// Waits `ms`, in short slices; false when the run was cancelled meanwhile.
fn wait(ms: u64, cancelled: &AtomicBool) -> bool {
    let mut left = ms;
    while left > 0 {
        if cancelled.load(Ordering::Relaxed) {
            return false;
        }
        let slice = left.min(10);
        std::thread::sleep(Duration::from_millis(slice));
        left -= slice;
    }
    !cancelled.load(Ordering::Relaxed)
}

/// How the words `steprun::fix_text` writes begin, and where the task of the run follows in them.
const FIX_START: &str = "The steps of the stage \"";
const FIX_TASK: &str = "The task of the whole run: ";

impl RuntimeAdapter for FakeAdapter {
    fn kind(&self) -> &'static str {
        "fake"
    }

    fn caps(&self) -> AdapterCaps {
        AdapterCaps { modes: vec![RunMode::Headless, RunMode::Interactive], resume: true, structured_usage: true, permission_rules: true, transcript: true }
    }

    fn start(&self, req: RunRequest, sink: Arc<dyn RunSink>) -> Result<Arc<dyn RunHandle>, RuntimeError> {
        // A run that proposes a Plan has the host's instructions after the Task's prompt; the script is the prompt before them.
        // A step that depends on others has their results after its prompt, the same way.
        // A step of a workflow has the script between two marks, with the role's words before it and the host's request after it.
        use crate::host::steprun::{TASK_END, TASK_MARK};
        // (a role with no words has nothing before the mark, so the prompt starts with it, without its first newlines)
        let own = match req.prompt.split_once(TASK_MARK.trim_start()) {
            Some((_, rest)) => rest.split(TASK_END).next().unwrap_or(""),
            None => req.prompt.split(crate::host::plan::PROPOSAL_MARK).next().unwrap_or("").split(crate::host::plan::RESULTS_MARK).next().unwrap_or(""),
        };
        // A fixer of a workflow has no script of its own: the host writes its words, which end with the task of the run. The script is that task.
        let own = match own.strip_prefix(FIX_START).and_then(|t| t.split_once(FIX_TASK)) {
            Some((_, task)) => task.split("\nTicket: ").next().unwrap_or(""),
            None => own,
        };
        let mut steps = parse(own, &req.resume)?;
        let (mut held, mut answer) = (false, Answer::NotYet(0));
        steps.retain(|(_, step)| match step {
            Step::Fence(h) => {
                held = *h;
                false
            }
            Step::Gone(a) => {
                answer = *a;
                false
            }
            _ => true,
        });
        let execution = req.execution.clone();
        if req.track {
            followed().insert(execution.clone(), Followed { ended: false, answer });
        } else {
            followed().remove(&execution);
        }
        let folder = std::path::PathBuf::from(&req.cwd);
        let cancelled = Arc::new(AtomicBool::new(false));
        let flag = cancelled.clone();
        std::thread::Builder::new()
            .name(format!("fake-run-{}", req.execution))
            .spawn(move || {
                let end = |e: RunEvent| {
                    if matches!(e, RunEvent::Finished { .. })
                        && let Some(run) = followed().get_mut(&execution)
                    {
                        run.ended = true;
                    }
                    sink.event(e);
                };
                let cancel = || end(RunEvent::Finished { outcome: Outcome::Cancelled, result: None, exit_code: None });
                sink.event(RunEvent::Fence { held });
                for (after, step) in steps {
                    if !wait(after, &flag) {
                        return cancel();
                    }
                    match step {
                        Step::Say(e) => end(e),
                        Step::Die => return,
                        Step::Fence(_) | Step::Gone(_) => {}
                        Step::FailFirst(n, file) => {
                            let failed = |why: &str| RunEvent::Finished { outcome: Outcome::Failed(why.into()), result: None, exit_code: None };
                            match lines_with_one_more(&folder.join(file)) {
                                Ok(lines) if lines > n as usize => {}
                                Ok(_) => return end(failed("failed")),
                                Err(e) => return end(failed(&format!("fail_first: {e}"))),
                            }
                        }
                        Step::Hang => {
                            while wait(50, &flag) {}
                            return cancel();
                        }
                    }
                }
                // a script that ends without a `finished` is a run that ended without saying how: the guard says it
            })
            .map_err(|e| RuntimeError::Spawn(e.to_string()))?;
        Ok(Arc::new(Cancel(cancelled)))
    }

    fn gone(&self, execution: &str) -> Gone {
        let mut runs = followed();
        match runs.get_mut(execution) {
            Some(Followed { ended: true, answer }) => match answer {
                Answer::NotYet(0) => Gone::Yes,
                Answer::NotYet(n) => {
                    *n -= 1;
                    Gone::NotYet { other: None }
                }
                Answer::Never => Gone::NotYet { other: None },
                Answer::Other(n) => Gone::NotYet { other: Some(*n) },
                Answer::NotSure => Gone::NotSure,
            },
            _ => Gone::NotSure,
        }
    }

    fn confirms_ends(&self) -> bool {
        true
    }
}
