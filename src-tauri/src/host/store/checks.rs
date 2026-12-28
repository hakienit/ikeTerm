//! Check lists in the store (V4-1, IKE-411, docs/v4-quality-gates-spec.md 11.2): the rows of `check_lists`. The store keeps the body and the hash
//! as the caller made them and reads neither. A row is written by a save that approves (`check_list_save`), loses its approval to the fence
//! (`fence_void` in `switch.rs`) and goes by `check_list_remove`; nothing else writes it. Each audit row is in the transaction of its write.
//!
//! The rows of `check_runs` (V4-2, 10.6) are the runs: asked, running, ended. A row changes only while it is open (`waiting`, `running`), and
//! what ended is kept to the ten newest of a check in a folder and to thirty days.
use super::*;
use crate::host::runtime::claude::sandbox::{by_hand, by_hand_sql};
use crate::host_proto::StageCheck;

/// What a stage asked, as `wf_run_stages.checks` keeps it (13.4). A key this host does not know is passed over.
#[derive(serde::Deserialize, Default)]
struct Asked {
    #[serde(default)]
    rows: Vec<AskedRow>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct AskedRow {
    name: String,
    id: Option<String>,
    /// Set once, when the stage is answered.
    state: Option<String>,
    exit_code: Option<i32>,
    flagged: Option<Vec<String>>,
    fenced: Option<bool>,
}

/// The stored text; one that does not read is a stage that asked nothing, never an error of the whole run.
fn asked(text: Option<String>) -> Vec<AskedRow> {
    text.and_then(|t| serde_json::from_str::<Asked>(&t).ok()).unwrap_or_default().rows
}

/// The checks of a stage as a run shows them (13.5). `state` is the stored one, else the row's own; `never` when there is no row.
pub(super) fn stage_checks(c: &Connection, text: Option<String>) -> Result<Vec<StageCheck>, String> {
    asked(text)
        .into_iter()
        .map(|a| {
            let row = match (&a.state, &a.id) {
                (None, Some(id)) => c.query_row(&format!("SELECT {RUN_COLUMNS} FROM check_runs WHERE id = ?1"), [id], run_of).optional().map_err(db_err)?,
                _ => None,
            };
            let row = row.as_ref();
            Ok(StageCheck {
                state: a.state.or_else(|| row.map(|r| r.state.clone())).unwrap_or_else(|| "never".into()),
                exit_code: a.exit_code.or_else(|| row.and_then(|r| r.exit_code)),
                flagged: a.flagged.or_else(|| row.map(|r| r.flagged.clone())).unwrap_or_default(),
                fenced: a.fenced.or_else(|| row.and_then(|r| r.fenced)).filter(|fenced| !fenced),
                name: a.name,
                id: a.id,
            })
        })
        .collect()
}

/// The names that did not pass, of an answered stage.
pub(super) fn stage_failed(text: Option<String>) -> Vec<String> {
    asked(text).into_iter().filter(|a| a.state.as_deref() != Some("passed")).map(|a| a.name).collect()
}

impl Store {
    /// What a stage of a run asked of its checks, as it is stored.
    pub(in crate::host) fn stage_checks_text(&self, run: &str, stage: &str) -> Result<Option<String>, String> {
        let c = self.conn.lock().unwrap();
        c.query_row("SELECT checks FROM wf_run_stages WHERE run_id = ?1 AND stage = ?2", [run, stage], |r| r.get(0)).optional().map(Option::flatten).map_err(db_err)
    }

    /// Writes it over the text `was`, while the run is running; `false`: one of the two is no more so, and nothing changed.
    pub(in crate::host) fn stage_checks_put(&self, run: &str, stage: &str, was: Option<&str>, now: &str) -> Result<bool, String> {
        let c = self.conn.lock().unwrap();
        c.execute(
            "UPDATE wf_run_stages SET checks = ?4 WHERE run_id = ?1 AND stage = ?2 AND checks IS ?3 AND EXISTS (SELECT 1 FROM wf_runs WHERE id = ?1 AND state = 'running')",
            params![run, stage, was, now],
        )
        .map(|n| n == 1)
        .map_err(db_err)
    }

    /// The stored texts of the stages of a run.
    pub(in crate::host) fn stage_checks_of_run(&self, run: &str) -> Result<Vec<String>, String> {
        let c = self.conn.lock().unwrap();
        let mut st = c.prepare("SELECT checks FROM wf_run_stages WHERE run_id = ?1 AND checks IS NOT NULL ORDER BY ord").map_err(db_err)?;
        let rows = st.query_map([run], |r| r.get(0)).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// The runs with a stage that shows the check run `id` as it stands: asked by it and not answered.
    pub(in crate::host) fn runs_showing_check(&self, id: &str) -> Result<Vec<String>, String> {
        let c = self.conn.lock().unwrap();
        let mut st = c
            .prepare("SELECT DISTINCT s.run_id FROM wf_run_stages s, json_each(CASE WHEN json_valid(s.checks) THEN s.checks ELSE '{}' END, '$.rows') r WHERE json_extract(r.value, '$.id') = ?1 AND json_extract(r.value, '$.state') IS NULL")
            .map_err(db_err)?;
        let rows = st.query_map([id], |r| r.get(0)).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }
}

/// One run as it is stored.
#[derive(Clone, Default, PartialEq)]
pub(in crate::host) struct CheckRunRow {
    pub id: String,
    pub repo: String,
    pub folder: String,
    /// The creation time of the folder when the run was asked; `None`: the system gives none.
    pub folder_made: Option<String>,
    /// Empty: the preparing command.
    pub name: String,
    pub command: String,
    /// The hash of the approved list it was asked by, or pressed under last while it waited.
    pub approval: String,
    pub by: String,
    pub item_id: Option<String>,
    pub execution_id: Option<String>,
    pub state: String,
    pub reason: Option<String>,
    pub fenced: Option<bool>,
    pub no_network: bool,
    pub asked_at: String,
    pub started_at: Option<String>,
    pub ended_at: Option<String>,
    pub exit_code: Option<i32>,
    pub stamp: Option<String>,
    /// `self` or `run`: what changed the content while it ran.
    pub changed: Option<String>,
    pub flagged: Vec<String>,
    pub out_hash: Option<String>,
    pub out_bytes: Option<u64>,
    /// The end of the output, already filtered.
    pub out_tail: Option<String>,
    /// The owner pressed for this row (12.2).
    pub pressed: bool,
    /// The owner pressed "Dừng" on it while it was open. Written by `check_run_stop_asked` alone.
    pub stop_asked: bool,
}

/// The command, the folders and the output are never printed.
impl std::fmt::Debug for CheckRunRow {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("CheckRunRow")
            .field("id", &self.id)
            .field("name", &self.name)
            .field("state", &self.state)
            .field("reason", &self.reason)
            .field("fenced", &self.fenced)
            .field("no_network", &self.no_network)
            .field("exit_code", &self.exit_code)
            .field("changed", &self.changed)
            .finish_non_exhaustive()
    }
}

const RUN_COLUMNS: &str = "id, repo, folder, folder_made, name, command, approval, by, item_id, execution_id, state, reason, fenced, no_network, asked_at, started_at, ended_at, exit_code, stamp, changed, flagged, out_hash, out_bytes, out_tail, pressed, stop_asked";
const OPEN: &str = "state IN ('waiting', 'running')";
const KEPT_PER_CHECK: u32 = 10;
const KEPT_FOR: std::time::Duration = std::time::Duration::from_secs(30 * 24 * 60 * 60);

fn run_of(r: &rusqlite::Row) -> rusqlite::Result<CheckRunRow> {
    let flagged: Option<String> = r.get(20)?;
    Ok(CheckRunRow {
        id: r.get(0)?,
        repo: r.get(1)?,
        folder: r.get(2)?,
        folder_made: r.get(3)?,
        name: r.get(4)?,
        command: r.get(5)?,
        approval: r.get(6)?,
        by: r.get(7)?,
        item_id: r.get(8)?,
        execution_id: r.get(9)?,
        state: r.get(10)?,
        reason: r.get(11)?,
        fenced: r.get(12)?,
        no_network: r.get::<_, Option<bool>>(13)?.unwrap_or(false),
        asked_at: r.get(14)?,
        started_at: r.get(15)?,
        ended_at: r.get(16)?,
        exit_code: r.get(17)?,
        stamp: r.get(18)?,
        changed: r.get(19)?,
        flagged: flagged.and_then(|j| serde_json::from_str(&j).ok()).unwrap_or_default(),
        out_hash: r.get(21)?,
        out_bytes: r.get::<_, Option<i64>>(22)?.map(|n| n.max(0) as u64),
        out_tail: r.get(23)?,
        pressed: r.get(24)?,
        stop_asked: r.get(25)?,
    })
}

/// What `check_run_gate` found.
pub(in crate::host) enum CheckGate {
    /// The run may start; with a row to start as, it now reads so.
    Open,
    /// It may not: the row ended, and this is what was written.
    Ended(Box<CheckRunRow>),
    /// It does not wait any more.
    Moved,
}

/// `check_run_update` in the caller's transaction.
fn write_run(tx: &Connection, r: &CheckRunRow, from: &str) -> Result<bool, String> {
    let flagged = (!r.flagged.is_empty()).then(|| serde_json::json!(r.flagged).to_string());
    let n = tx
        .execute(
            &format!("UPDATE check_runs SET state = ?2, reason = ?3, fenced = ?4, no_network = ?5, started_at = ?6, ended_at = ?7, exit_code = ?8, stamp = ?9, changed = CASE WHEN ?2 = 'waiting' THEN NULL ELSE COALESCE(?10, changed) END, flagged = ?11, out_hash = ?12, out_bytes = ?13, out_tail = ?14 WHERE id = ?1 AND state = ?15 AND {OPEN}"),
            params![r.id, r.state, r.reason, r.fenced, r.no_network, r.started_at, r.ended_at, r.exit_code, r.stamp, r.changed, flagged, r.out_hash, r.out_bytes.map(|n| n.min(i64::MAX as u64) as i64), r.out_tail, from],
        )
        .map_err(db_err)?;
    if n == 1 && !matches!(r.state.as_str(), "waiting" | "running") {
        tx.execute(
            &format!("DELETE FROM check_runs WHERE folder = ?1 AND name = ?2 AND NOT {OPEN} AND seq NOT IN (SELECT seq FROM check_runs WHERE folder = ?1 AND name = ?2 ORDER BY seq DESC LIMIT {KEPT_PER_CHECK})"),
            [&r.folder, &r.name],
        )
        .map_err(db_err)?;
        let cutoff = crate::host::time::iso(std::time::SystemTime::now() - KEPT_FOR);
        tx.execute(&format!("DELETE FROM check_runs WHERE NOT {OPEN} AND COALESCE(ended_at, asked_at) < ?1"), [cutoff]).map_err(db_err)?;
    }
    Ok(n == 1)
}

/// Who is not by hand, as SQL over `check_runs` (`by_hand`: exact and case-sensitive).
const UNATTENDED: &str = concat!("NOT ", by_hand_sql!("by"));

/// The stop for all automatic work on the checks that wait (12.4), in the stop's or the re-arm's connection: those not by hand end
/// `stopped`, `stop`. A preparing row that a check by hand waits on counts as by hand first, so no stop takes it from that check (AC34).
/// The rows ended.
pub(super) fn stop_waiting(c: &Connection) -> Result<Vec<CheckRunRow>, String> {
    let waiter = concat!("FROM check_runs w WHERE w.folder = check_runs.folder AND w.name <> '' AND w.state = 'waiting' AND ", by_hand_sql!("w.by"));
    c.execute(&format!("UPDATE check_runs SET by = (SELECT w.by {waiter} LIMIT 1) WHERE name = '' AND {OPEN} AND {UNATTENDED} AND EXISTS (SELECT 1 {waiter})"), []).map_err(db_err)?;
    let mut st = c.prepare(&format!("SELECT {RUN_COLUMNS} FROM check_runs WHERE state = 'waiting' AND {UNATTENDED} ORDER BY seq")).map_err(db_err)?;
    let rows: Vec<CheckRunRow> = st.query_map([], run_of).map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)?;
    let mut ended = Vec::new();
    for row in rows {
        let row = CheckRunRow { state: "stopped".into(), reason: Some("stop".into()), ended_at: Some(now_iso()), ..row };
        write_run(c, &row, "waiting")?;
        ended.push(row);
    }
    Ok(ended)
}

/// The ids of the runs that go and are not by hand: what the stop ends through `check.stop`'s path, and what the re-arm waits for.
pub(super) fn running_unattended(c: &Connection) -> Result<Vec<String>, String> {
    let mut st = c.prepare(&format!("SELECT id FROM check_runs WHERE state = 'running' AND {UNATTENDED} ORDER BY seq")).map_err(db_err)?;
    let ids = st.query_map([], |r| r.get(0)).map_err(db_err)?;
    ids.collect::<Result<_, _>>().map_err(db_err)
}

impl Store {
    /// Puts a run in line, with an id of its own. While a run of this check in this folder is open, that row is the answer (`false`).
    ///
    /// Who an open run counts for goes one way only (12.2). A press raises it, and the folder's open preparing row, to the presser's
    /// `by` and `pressed`, and a row still waiting to the approval pressed under. Work by hand that is not a press raises `by` alone. Work
    /// not by hand changes nothing.
    pub(in crate::host) fn check_run_add(&self, a: &CheckRunRow) -> Result<(CheckRunRow, bool), String> {
        if a.pressed && !by_hand(&a.by) {
            return Err("a press is by hand".into());
        }
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        let reached = format!("folder = ?1 AND (name = ?2 OR name = '') AND {OPEN}");
        if a.pressed {
            tx.execute(&format!("UPDATE check_runs SET by = ?3, pressed = 1, approval = CASE state WHEN 'waiting' THEN ?4 ELSE approval END WHERE {reached}"), [&a.folder, &a.name, &a.by, &a.approval]).map_err(db_err)?;
        } else if by_hand(&a.by) {
            tx.execute(&format!("UPDATE check_runs SET by = ?3 WHERE {reached} AND NOT {}", by_hand_sql!("by")), [&a.folder, &a.name, &a.by]).map_err(db_err)?;
        }
        let open = tx.query_row(&format!("SELECT {RUN_COLUMNS} FROM check_runs WHERE folder = ?1 AND name = ?2 AND {OPEN}"), [&a.folder, &a.name], run_of).optional().map_err(db_err)?;
        if let Some(row) = open {
            tx.commit().map_err(db_err)?;
            return Ok((row, false));
        }
        let (mut by, mut pressed) = (a.by.clone(), a.pressed);
        // a preparing row made for the rows that wait (`pressed` false) takes who asked from them here: a press since the caller's look at
        // them is seen. Only from rows of the same approval in the same folder; a pressed one first, then one by hand. One the owner
        // pressed for keeps its own.
        if a.name.is_empty() && !a.pressed {
            let waiting = concat!("SELECT by, pressed FROM check_runs WHERE folder = ?1 AND name <> '' AND state = 'waiting' AND approval = ?2 AND folder_made IS ?3 ORDER BY pressed DESC, ", by_hand_sql!("by"), " DESC, seq LIMIT 1");
            if let Some((of_by, of_pressed)) = tx.query_row(waiting, params![a.folder, a.approval, a.folder_made], |r| Ok((r.get::<_, String>(0)?, r.get::<_, bool>(1)?))).optional().map_err(db_err)? {
                // never less by hand than the row that asks for it
                if by_hand(&of_by) || !by_hand(&by) {
                    by = of_by;
                }
                pressed = of_pressed;
            }
        }
        let id = new_id("ck")?;
        // asked again in the write that makes the row (12.1 step 5): none of work not by hand is made while automatic work is stopped
        if !by_hand(&by) && super::switch::stopped_in(&tx)? {
            return Err("automatic work is stopped".into());
        }
        tx.execute(
            "INSERT INTO check_runs (id, repo, folder, folder_made, name, command, approval, by, item_id, execution_id, state, asked_at, pressed) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
            params![id, a.repo, a.folder, a.folder_made, a.name, a.command, a.approval, by, a.item_id, a.execution_id, a.state, a.asked_at, pressed],
        )
        .map_err(db_err)?;
        let row = tx.query_row(&format!("SELECT {RUN_COLUMNS} FROM check_runs WHERE id = ?1"), [&id], run_of).map_err(db_err)?;
        tx.commit().map_err(db_err)?;
        Ok((row, true))
    }

    /// Writes where a run stands, if it still stands where the writer last saw it (`from`, an open state); `false`: it moved on or is not
    /// there, and nothing changed. What was marked as changed stays marked, until the row is put back to wait. A row that ends takes the rows past the kept ones with it.
    pub(in crate::host) fn check_run_update(&self, r: &CheckRunRow, from: &str) -> Result<bool, String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        let written = write_run(&tx, r, from)?;
        tx.commit().map_err(db_err)?;
        Ok(written)
    }

    /// The start of a waiting run, or a look ahead of it (`start` is `None`): who it counts for, `allowed` and the kill switch are read and
    /// the state written in one transaction (12.2 point 6), so a press or a stop is either seen or comes after. Not allowed: the row ends
    /// `refused`, `fence`. The host is stopped for it: `stopped`, `stop`. Else it is written as `start`, when there is one.
    pub(in crate::host) fn check_run_gate(&self, id: &str, allowed: impl Fn(&CheckRunRow) -> bool, start: Option<&CheckRunRow>) -> Result<CheckGate, String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        let row = tx.query_row(&format!("SELECT {RUN_COLUMNS} FROM check_runs WHERE id = ?1 AND state = 'waiting'"), [id], run_of).optional().map_err(db_err)?;
        let Some(row) = row else { return Ok(CheckGate::Moved) };
        let ended = if !allowed(&row) {
            Some(("refused", "fence"))
        } else if !by_hand(&row.by) && super::switch::stopped_in(&tx)? {
            Some(("stopped", "stop"))
        } else {
            None
        };
        let gate = match (ended, start) {
            (Some((state, reason)), _) => {
                let ended = CheckRunRow { state: state.into(), reason: Some(reason.into()), ended_at: Some(now_iso()), ..row };
                if !write_run(&tx, &ended, "waiting")? {
                    return Ok(CheckGate::Moved);
                }
                CheckGate::Ended(Box::new(ended))
            }
            (None, Some(start)) => {
                if !write_run(&tx, start, "waiting")? {
                    return Ok(CheckGate::Moved);
                }
                CheckGate::Open
            }
            (None, None) => CheckGate::Open,
        };
        tx.commit().map_err(db_err)?;
        Ok(gate)
    }

    /// The owner pressed "Dừng" on a row that is open: kept, should the host die before it writes the end of one that ran, and so that a
    /// stopped preparing command is not asked again for what waited then.
    pub(in crate::host) fn check_run_stop_asked(&self, id: &str) -> Result<(), String> {
        let c = self.conn.lock().unwrap();
        c.execute(&format!("UPDATE check_runs SET stop_asked = 1 WHERE id = ?1 AND {OPEN}"), [id]).map(drop).map_err(db_err)
    }

    /// After a restart nothing counts as by hand (12.2, C5): what waits reads `restart:<by>`, once, and was not pressed.
    pub(in crate::host) fn check_runs_restart(&self) -> Result<(), String> {
        let c = self.conn.lock().unwrap();
        c.execute("UPDATE check_runs SET by = CASE WHEN by LIKE 'restart:%' THEN by ELSE 'restart:' || by END, pressed = 0 WHERE state = 'waiting'", []).map(drop).map_err(db_err)
    }

    /// A lần chạy without a person at it started in the folder while this run was going.
    pub(in crate::host) fn check_run_changed_by_a_run(&self, id: &str) -> Result<bool, String> {
        let c = self.conn.lock().unwrap();
        c.execute("UPDATE check_runs SET changed = 'run' WHERE id = ?1 AND state = 'running' AND changed IS NULL", [id]).map(|n| n == 1).map_err(db_err)
    }

    pub(in crate::host) fn check_run(&self, id: &str) -> Result<Option<CheckRunRow>, String> {
        let c = self.conn.lock().unwrap();
        c.query_row(&format!("SELECT {RUN_COLUMNS} FROM check_runs WHERE id = ?1"), [id], run_of).optional().map_err(db_err)
    }

    /// The runs that wait or run, oldest first.
    pub(in crate::host) fn check_runs_open(&self) -> Result<Vec<CheckRunRow>, String> {
        self.check_run_rows(&format!("{OPEN} AND ?1 IS NULL ORDER BY seq"), None)
    }

    /// Every run kept of a folder, by the text it was asked with, newest first.
    pub(in crate::host) fn check_runs_of(&self, folder: &str) -> Result<Vec<CheckRunRow>, String> {
        self.check_run_rows("folder = ?1 ORDER BY seq DESC", Some(folder))
    }

    fn check_run_rows(&self, which: &str, arg: Option<&str>) -> Result<Vec<CheckRunRow>, String> {
        let c = self.conn.lock().unwrap();
        let mut st = c.prepare(&format!("SELECT {RUN_COLUMNS} FROM check_runs WHERE {which}")).map_err(db_err)?;
        let rows = st.query_map([arg], run_of).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }
}

/// One list as it is stored.
#[derive(Clone, Debug, PartialEq)]
pub(in crate::host) struct CheckRow {
    pub id: String,
    /// The path of the repo's main worktree.
    pub repo: String,
    /// The creation time of that folder at the approval; `None`: the system gives none.
    pub repo_made: Option<String>,
    pub body: String,
    /// What the question said.
    pub can_fence: bool,
    /// `None`: the approval was taken back.
    pub approved_hash: Option<String>,
    pub approved_at: String,
    /// When the fence took the approval back.
    pub fence_void: Option<String>,
}

/// What a save writes of an approval.
pub(in crate::host) struct CheckApproval<'a> {
    pub repo: &'a str,
    pub repo_made: Option<&'a str>,
    pub body: &'a str,
    pub can_fence: bool,
    pub hash: &'a str,
    /// The Desktop key's fingerprint.
    pub by: &'a str,
}

const COLUMNS: &str = "id, repo, repo_made, body, can_fence, approved_hash, approved_at, fence_void";

/// A body that is no text (a damaged row) reads as an empty one, which is no list: it must not take the other rows with it.
fn row_of(r: &rusqlite::Row) -> rusqlite::Result<CheckRow> {
    Ok(CheckRow { id: r.get(0)?, repo: r.get(1)?, repo_made: r.get(2)?, body: r.get(3).unwrap_or_default(), can_fence: r.get(4)?, approved_hash: r.get(5)?, approved_at: r.get(6)?, fence_void: r.get(7)? })
}

impl Store {
    /// Every list, by path; with `repo`, the one of exactly that stored path.
    pub(in crate::host) fn check_lists(&self, repo: Option<&str>) -> Result<Vec<CheckRow>, String> {
        let c = self.conn.lock().unwrap();
        let mut st = c.prepare(&format!("SELECT {COLUMNS} FROM check_lists WHERE ?1 IS NULL OR repo = ?1 ORDER BY repo")).map_err(db_err)?;
        let rows = st.query_map([repo], row_of).map_err(db_err)?;
        rows.collect::<Result<_, _>>().map_err(db_err)
    }

    /// Saves and approves the list of a repo, with the audit row `check_list.approved` whose `to_state` is the hash. The row opens (class
    /// `Refused`): a `Signer` that cannot write it fails the save and nothing changes. `None`: a new list and the host already holds `max`.
    pub(in crate::host) fn check_list_save(&self, a: &CheckApproval, max: usize, s: &Signer) -> Result<Option<CheckRow>, String> {
        let mut c = self.conn.lock().unwrap();
        let tx = c.transaction().map_err(db_err)?;
        let held: Option<String> = tx.query_row("SELECT id FROM check_lists WHERE repo = ?1", [a.repo], |r| r.get(0)).optional().map_err(db_err)?;
        let id = match held {
            Some(id) => id,
            None => {
                let n: i64 = tx.query_row("SELECT COUNT(*) FROM check_lists", [], |r| r.get(0)).map_err(db_err)?;
                if n >= max as i64 {
                    return Ok(None);
                }
                new_id("cl")?
            }
        };
        tx.execute(
            "INSERT INTO check_lists (id, repo, repo_made, body, can_fence, approved_hash, approved_by, approved_at, fence_void) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, NULL) \
             ON CONFLICT(id) DO UPDATE SET repo_made = ?3, body = ?4, can_fence = ?5, approved_hash = ?6, approved_by = ?7, approved_at = ?8, fence_void = NULL",
            params![id, a.repo, a.repo_made, a.body, a.can_fence, a.hash, a.by, now_iso()],
        )
        .map_err(db_err)?;
        let audit = NewRow { to_state: Some(a.hash.to_string()), ..NewRow::new("check_list.approved", "desktop", Some(a.by), "check_list", &id) };
        if let Err(e) = append(&tx, &audit, s) {
            drop(tx);
            s.abandon();
            return Err(e);
        }
        let row = tx.query_row(&format!("SELECT {COLUMNS} FROM check_lists WHERE id = ?1"), [&id], row_of).map_err(db_err)?;
        commit(tx, s)?;
        Ok(Some(row))
    }

    /// Removes the list of exactly the stored path `repo`, with the stop-class row `check_list.removed`. A list that goes does not wait for
    /// the audit: when the row cannot be written the transaction is run again without it. `Some((id, audit_failed))`; `None`: no such list.
    pub(in crate::host) fn check_list_remove(&self, repo: &str, by: &str, s: &Signer) -> Result<Option<(String, bool)>, String> {
        let mut c = self.conn.lock().unwrap();
        let mut audit_failed = false;
        loop {
            let tx = c.transaction().map_err(db_err)?;
            let Some(id) = tx.query_row("SELECT id FROM check_lists WHERE repo = ?1", [repo], |r| r.get::<_, String>(0)).optional().map_err(db_err)? else { return Ok(None) };
            tx.execute("DELETE FROM check_lists WHERE id = ?1", [&id]).map_err(db_err)?;
            if !audit_failed && append(&tx, &NewRow::new("check_list.removed", "desktop", Some(by), "check_list", &id), s).is_err() {
                drop(tx);
                s.abandon();
                audit_failed = true;
                continue;
            }
            commit(tx, s)?;
            return Ok(Some((id, audit_failed)));
        }
    }
}
