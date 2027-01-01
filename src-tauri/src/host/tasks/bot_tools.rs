//! What the bot is told of this host (IKE-514): which records are in scope, and the rows built from them. Every row is a type of its
//! own that names each field it gives; none is made from a host type, so a field a record gets later is not given by itself.
use super::transcripts::text_out;
use super::{from_store, Tasks};
use crate::host::redact::{self, Filter};
use crate::host::repoid::{path_ok, repo_id, repo_key};
use crate::host::runtime::drop_cut_words;
use crate::host::store::bot::{BotRun, BotTask};
use crate::host_proto::*;
use serde::Serialize;
use serde_json::Value;
use std::collections::{HashMap, HashSet};

/// The most records looked at for one list.
pub(super) const LOOKED: usize = 500;
/// The most runs, and Tasks, of the overview.
const RUNS_GIVEN: usize = 20;
const TASKS_GIVEN: usize = 30;
const NAME_MAX: usize = 120;
pub(super) const UNREADABLE: &str = "unreadable";

/// Where a folder is, found once for each folder of one command.
#[derive(Clone)]
enum Folder {
    Repo(String),
    Gone,
    Out,
}

/// The repos an answer may speak of, asked before a record is projected.
pub(super) struct Scope {
    /// The key of each repo, and the string the app named it by.
    repos: HashMap<String, String>,
    folders: HashMap<String, Folder>,
    /// The repo id of each repo in scope, read on the first Đội that lists one.
    ids: Option<HashSet<String>>,
}

impl Scope {
    /// `repos` as the app sent them, each by the path of its main worktree; an entry outside any repo, or on another machine, is
    /// dropped.
    pub(super) fn new(repos: &[String]) -> Scope {
        let mut keys = HashMap::new();
        for repo in repos {
            if let Some(key) = repo_key(repo) {
                keys.entry(key).or_insert_with(|| repo.clone());
            }
        }
        Scope { repos: keys, folders: HashMap::new(), ids: None }
    }

    /// A Đội may be named when it lists no repo, or every repo it lists is open in the app. A Đội keeps repo ids, so the ids are compared,
    /// for this one thing: whether its id and name are given, never whether a record is in scope (`repoid`). A repo with no id matches nothing.
    fn names_team(&mut self, listed: &[String]) -> bool {
        if listed.is_empty() {
            return true;
        }
        let ids = self.ids.get_or_insert_with(|| self.repos.keys().filter_map(|key| repo_id(std::path::Path::new(key))).collect());
        listed.iter().all(|id| ids.contains(id))
    }

    #[cfg(test)]
    pub(super) fn ids_read(&self) -> bool {
        self.ids.is_some()
    }

    /// The app's own string for a stored repo in scope.
    pub(super) fn given(&self, repo: &str) -> Option<&str> {
        self.repos.get(repo).map(String::as_str)
    }

    fn folder(&mut self, path: &str) -> Folder {
        self.folders
            .entry(path.to_string())
            .or_insert_with(|| match repo_key(path) {
                Some(k) => Folder::Repo(k),
                None if path_ok(path) && std::fs::metadata(path).is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound) => Folder::Gone,
                None => Folder::Out,
            })
            .clone()
    }

    /// A Việc with this stored repo: one with none is in.
    pub(super) fn has_item(&self, repo: Option<&str>) -> bool {
        repo.is_none_or(|r| self.repos.contains_key(r))
    }

    /// A Task in `cwd`: the repo of the folder; when the folder is gone, the repo of its Việc; else out.
    pub(super) fn has_task(&mut self, cwd: &str, item_repo: Option<&str>) -> bool {
        match self.folder(cwd) {
            Folder::Repo(k) => self.repos.contains_key(&k),
            Folder::Gone => item_repo.is_some_and(|r| self.repos.contains_key(r)),
            Folder::Out => false,
        }
    }

    /// A use may be named when it has no folder, or one of its folders is of a repo in scope.
    fn names(&mut self, folders: &[String]) -> bool {
        folders.is_empty() || folders.iter().any(|f| matches!(self.folder(f), Folder::Repo(k) if self.repos.contains_key(&k)))
    }
}

/// The Đội, departments and uses that may be named, by id.
pub(super) struct Units {
    pub(super) teams: HashSet<String>,
    departments: HashSet<String>,
    pub(super) uses: HashSet<String>,
}

pub(super) struct Item {
    id: String,
    key: String,
    repo: Option<String>,
}

fn is_hidden(c: char) -> bool {
    redact::hidden(c) || c.is_control()
}

/// `text` with every hidden or control character written as its code, and at most `max` characters long; a code is never cut.
pub(super) fn coded(text: &str, max: usize) -> String {
    let mut out = String::new();
    let mut left = max;
    for c in text.chars() {
        let piece = if is_hidden(c) { format!("\\u{{{:x}}}", u32::from(c)) } else { c.to_string() };
        let Some(rest) = left.checked_sub(if is_hidden(c) { piece.len() } else { 1 }) else { break };
        left = rest;
        out.push_str(&piece);
    }
    out
}

/// Letters, digits, `-` and `_`, 1 to 64: the rule for an id a file can choose, and for a turn.
pub(super) fn is_id(s: &str) -> bool {
    (1..=64).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

pub(super) fn id(s: &str) -> String {
    if is_id(s) { s.into() } else { UNREADABLE.into() }
}

pub(super) fn opt_id(s: Option<&str>) -> Option<String> {
    s.map(id)
}

/// A tracker's key, or the word `other`.
pub(super) fn key_word(s: &str) -> String {
    let is_key = s.split_once('-').is_some_and(|(p, n)| {
        p.len() <= 16 && p.starts_with(|c: char| c.is_ascii_alphabetic()) && p.bytes().all(|b| b.is_ascii_alphanumeric()) && (1..=9).contains(&n.len()) && n.bytes().all(|b| b.is_ascii_digit())
    });
    if is_key { s.into() } else { "other".into() }
}

/// A stored time; anything that is not the shape of one is left out.
pub(super) fn time(s: &str) -> Option<String> {
    (!s.is_empty() && s.len() <= 40 && s.bytes().all(|b| b.is_ascii_digit() || b"-:.+TZ".contains(&b))).then(|| s.into())
}

/// Who decided, or where it came from, as one word: what follows a colon is not given.
pub(super) fn who(s: &str) -> &'static str {
    match s.split_once(':').map_or(s, |(word, _)| word) {
        "desktop" => "desktop",
        "phone" | "phone-web" | "phone-bot" => "phone",
        "chat" | "discord" => "chat",
        "api" => "api",
        "monitor" => "monitor",
        "rule" => "rule",
        "extension" => "extension",
        "plan" => "plan",
        "agent" => "agent",
        _ => UNREADABLE,
    }
}

/// A name from outside: filtered, coded, cut; the record's id when nothing of it is left.
pub(super) fn name(filter: &Filter, text: &str, id: &str) -> String {
    coded(&text_out(filter, text).unwrap_or_else(|| id.into()), NAME_MAX)
}

pub(super) fn seen(out: &mut Vec<BotSeen>, kind: &str, id: Option<&str>) {
    if let Some(id) = id.filter(|id| *id != UNREADABLE) {
        out.push(BotSeen { kind: kind.into(), id: id.into() });
    }
}

#[derive(Serialize)]
pub(super) struct WorkflowRow {
    id: String,
    name: String,
    kind: &'static str,
    stages: u32,
    builtin: bool,
    extension: bool,
}

#[derive(Serialize)]
pub(super) struct ProgressRow {
    done: u32,
    total: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct RunRow {
    pub(super) id: String,
    workflow_id: String,
    name: String,
    state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    ticket: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    created_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    ended_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    end_reason: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    progress: Option<ProgressRow>,
    #[serde(skip_serializing_if = "Option::is_none")]
    workflow_use: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    department: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    team: Option<String>,
    decided_by: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    origin: Option<&'static str>,
}

#[derive(Serialize)]
pub(super) struct ItemRefRow {
    id: String,
    key: String,
}

/// A Task is named by its id; its title is not a field here.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct TaskRow {
    pub(super) id: String,
    desired: &'static str,
    state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    created_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    updated_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    plan: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    run: Option<String>,
    run_root: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    decided_by: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    origin: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    item: Option<ItemRefRow>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GateRow {
    id: String,
    kind: &'static str,
    task: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    run: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    created_at: Option<String>,
}

/// The `untrusted` part of one answer.
pub(super) trait Body {
    /// Takes out the record that goes first when the answer is too long, and gives about its size. `None`: nothing more to take.
    fn pop(&mut self) -> Option<usize>;
    fn count(&self) -> usize;
    /// The keys of the Việc of the records given.
    fn keys(&self) -> Vec<String> {
        vec![]
    }
    fn seen(&self, out: &mut Vec<BotSeen>);
    fn value(&self) -> Value;
    /// For a list, the place it goes on from, when more are there. `None` for what is not a list.
    fn next(&self) -> Option<Option<String>> {
        None
    }
}

/// One record of an answer: what it names.
pub(super) trait Row: Serialize {
    fn seen(&self, out: &mut Vec<BotSeen>);
    fn key(&self) -> Option<&str> {
        None
    }
}

pub(super) fn size(row: &impl Serialize) -> usize {
    serde_json::to_string(row).map_or(0, |s| s.len() + 1)
}

pub(super) fn value(body: &impl Serialize) -> Value {
    serde_json::to_value(body).unwrap_or(Value::Null)
}

/// Takes the last of `rows`, and gives its size.
pub(super) fn drop_last<R: Serialize>(rows: &mut Vec<R>) -> Option<usize> {
    rows.pop().map(|r| size(&r))
}

/// Each key once, at most 10.
pub(super) fn keys_once<'a>(keys: impl Iterator<Item = &'a str>) -> Vec<String> {
    let mut once = HashSet::new();
    keys.filter(|k| once.insert(*k)).take(10).map(String::from).collect()
}

/// A list of records under one name, newest first, each with its place.
pub(super) struct List<R: Row> {
    pub(super) name: &'static str,
    pub(super) rows: Vec<(String, R)>,
    /// The place of the last record looked at, when more are there.
    pub(super) more: Option<String>,
    pub(super) cut: bool,
}

impl<R: Row> Body for List<R> {
    fn pop(&mut self) -> Option<usize> {
        let (_, row) = self.rows.pop()?;
        self.cut = true;
        Some(size(&row))
    }

    fn count(&self) -> usize {
        self.rows.len()
    }

    fn keys(&self) -> Vec<String> {
        keys_once(self.rows.iter().filter_map(|(_, r)| r.key()))
    }

    fn seen(&self, out: &mut Vec<BotSeen>) {
        self.rows.iter().for_each(|(_, r)| r.seen(out));
    }

    fn value(&self) -> Value {
        let rows: Vec<Value> = self.rows.iter().map(|(_, r)| value(r)).collect();
        Value::Object([(self.name.to_string(), Value::Array(rows))].into_iter().collect())
    }

    fn next(&self) -> Option<Option<String>> {
        // what was cut off comes after the last one kept
        Some(if self.cut { self.rows.last().map(|(at, _)| at.clone()) } else { self.more.clone() })
    }
}

impl Row for WorkflowRow {
    fn seen(&self, out: &mut Vec<BotSeen>) {
        seen(out, "workflow", Some(&self.id));
    }
}

impl Row for RunRow {
    fn seen(&self, out: &mut Vec<BotSeen>) {
        seen(out, "run", Some(&self.id));
        seen(out, "workflow", Some(&self.workflow_id));
        seen(out, "workflow_use", self.workflow_use.as_deref());
        seen(out, "team", self.team.as_deref());
    }
}

impl Row for TaskRow {
    fn seen(&self, out: &mut Vec<BotSeen>) {
        seen(out, "task", Some(&self.id));
        seen(out, "plan", self.plan.as_deref());
        seen(out, "run", self.run.as_deref());
        seen(out, "item", self.item.as_ref().map(|i| i.id.as_str()));
    }

    fn key(&self) -> Option<&str> {
        self.item.as_ref().map(|i| i.key.as_str())
    }
}

impl Row for GateRow {
    fn seen(&self, out: &mut Vec<BotSeen>) {
        seen(out, "gate", Some(&self.id));
        seen(out, "task", Some(&self.task));
        seen(out, "run", self.run.as_deref());
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Overview {
    repos: Vec<String>,
    workflows: Vec<WorkflowRow>,
    runs: Vec<RunRow>,
    tasks: Vec<TaskRow>,
    gates: Vec<GateRow>,
    #[serde(skip_serializing_if = "Option::is_none")]
    needs_you: Option<u32>,
}

impl Body for Overview {
    /// The oldest Task goes first, then the oldest run, gate and workflow, and only then a repo.
    fn pop(&mut self) -> Option<usize> {
        None.or_else(|| drop_last(&mut self.tasks))
            .or_else(|| drop_last(&mut self.runs))
            .or_else(|| drop_last(&mut self.gates))
            .or_else(|| drop_last(&mut self.workflows))
            .or_else(|| drop_last(&mut self.repos))
    }

    fn count(&self) -> usize {
        self.workflows.len() + self.runs.len() + self.tasks.len() + self.gates.len()
    }

    fn keys(&self) -> Vec<String> {
        keys_once(self.tasks.iter().filter_map(Row::key))
    }

    fn seen(&self, out: &mut Vec<BotSeen>) {
        self.workflows.iter().for_each(|r| r.seen(out));
        self.runs.iter().for_each(|r| r.seen(out));
        self.tasks.iter().for_each(|r| r.seen(out));
        self.gates.iter().for_each(|r| r.seen(out));
    }

    fn value(&self) -> Value {
        value(self)
    }
}

impl Tasks {
    pub(super) fn bot_item_of(&self, task: &str) -> Result<Option<Item>, ErrorBody> {
        let Some(id) = self.store.item_of_task(task).map_err(from_store)? else { return Ok(None) };
        Ok(self.store.bot_item(&id).map_err(from_store)?.map(|(key, repo)| Item { id, key, repo }))
    }

    /// Whether the Task `id` is in scope. One that is not there is not.
    pub(super) fn bot_task_in(&self, scope: &mut Scope, id: &str) -> Result<bool, ErrorBody> {
        let Some(cwd) = self.store.bot_task_cwd(id).map_err(from_store)? else { return Ok(false) };
        let item = self.bot_item_of(id)?;
        Ok(scope.has_task(&cwd, item.as_ref().and_then(|i| i.repo.as_deref())))
    }

    pub(super) fn bot_units(&self, scope: &mut Scope) -> Result<Units, ErrorBody> {
        let (teams, departments) = self.unit_ids(|repos| scope.names_team(repos))?;
        let uses = self.use_ids_where(|folders| scope.names(folders))?;
        Ok(Units { teams, departments, uses })
    }

    pub(super) fn bot_workflows(&self, filter: &Filter) -> Result<Vec<WorkflowRow>, ErrorBody> {
        let row = |kind: &'static str| {
            move |w: WorkflowSummary| {
                let id = id(&w.id);
                WorkflowRow { name: name(filter, &w.name, &id), id, kind, stages: w.stages, builtin: w.builtin, extension: w.extension.is_some() }
            }
        };
        let mut all: Vec<WorkflowRow> = self.workflow_list()?.into_iter().map(row("stages")).collect();
        all.extend(self.graph_list()?.into_iter().filter(|g| g.stages > 0).map(row("graph")));
        Ok(all)
    }

    /// How many Việc in scope wait for the owner, and whether one that waits was left out. No number when the board cannot be read,
    /// or holds more than were looked at.
    fn bot_needs_you(&self, scope: &Scope) -> (Option<u32>, bool) {
        // no number when a word the count rests on is not known
        if !self.store.bot_signal_words(None).is_ok_and(|words| super::bot_work::signals_known(&words)) {
            return (None, false);
        }
        let (mut n, mut hidden, mut looked, mut before) = (0, false, 0, None::<String>);
        loop {
            let limit = 200.min(LOOKED - looked);
            let Ok(page) = self.store.item_board(None, None, limit as u32, before.as_deref()) else { return (None, hidden) };
            for card in page.iter().filter(|c| c.needs_you) {
                if scope.has_item(card.item.repo.as_deref()) {
                    n += 1;
                } else {
                    hidden = true;
                }
            }
            looked += page.len();
            if page.len() < limit {
                return (Some(n), hidden);
            }
            before = page.last().map(|c| c.item.id.clone());
            if looked >= LOOKED {
                let all = self.store.item_board(None, None, 1, before.as_deref()).is_ok_and(|more| more.is_empty());
                return (all.then_some(n), hidden);
            }
        }
    }

    /// The row of a run whose root Task is in scope; `None`, and `hidden`, for another.
    pub(super) fn bot_run_row(&self, scope: &mut Scope, filter: &Filter, units: &Units, r: BotRun, hidden: &mut bool) -> Result<Option<RunRow>, ErrorBody> {
        if !self.bot_task_in(scope, &r.task_id)? {
            *hidden = true;
            return Ok(None);
        }
        let named = |value: Option<String>, of: &HashSet<String>| value.filter(|v| of.contains(v)).map(|v| id(&v));
        let run_id = id(&r.id);
        Ok(Some(RunRow {
            workflow_id: id(&r.workflow_id),
            name: name(filter, &r.name, &run_id),
            state: RunState::parse(&r.state).map_or(UNREADABLE, RunState::as_str),
            ticket: (!r.ticket.is_empty()).then(|| key_word(&filter.tail(&drop_cut_words(&r.ticket), 0))),
            created_at: time(&r.created_at),
            ended_at: r.ended_at.as_deref().and_then(time),
            end_reason: r.end_reason.as_deref().map(|w| if w == "stop" { "stop" } else { UNREADABLE }),
            progress: r.progress.map(|p| ProgressRow { done: p.done, total: p.total }),
            workflow_use: named(r.workflow_use, &units.uses),
            department: named(r.department, &units.departments),
            team: named(r.team, &units.teams),
            decided_by: who(&r.decided_by),
            origin: r.origin.as_deref().map(who),
            id: run_id,
        }))
    }

    /// The row of a Task in scope; `None`, and `hidden`, for another. Its Việc is named only when that is in scope too.
    pub(super) fn bot_task_row(&self, scope: &mut Scope, t: BotTask, hidden: &mut bool) -> Result<Option<TaskRow>, ErrorBody> {
        let item = self.bot_item_of(&t.id)?;
        if !scope.has_task(&t.cwd, item.as_ref().and_then(|i| i.repo.as_deref())) {
            *hidden = true;
            return Ok(None);
        }
        // its Việc can be of another repo than its folder
        let item = item.filter(|i| {
            let given = scope.has_item(i.repo.as_deref());
            *hidden |= !given;
            given
        });
        Ok(Some(TaskRow {
            id: id(&t.id),
            desired: TaskDesired::parse(&t.desired).map_or(UNREADABLE, TaskDesired::as_str),
            state: TaskObserved::parse(&t.observed).map_or(UNREADABLE, TaskObserved::as_str),
            created_at: time(&t.created_at),
            updated_at: time(&t.updated_at),
            plan: opt_id(t.plan.as_deref()),
            run: opt_id(t.run.as_deref()),
            run_root: t.run_root,
            decided_by: t.decided_by.as_deref().map(who),
            origin: t.origin.as_deref().map(who),
            item: item.map(|i| ItemRefRow { id: id(&i.id), key: key_word(&i.key) }),
        }))
    }

    /// What `overview` gives, and whether a record was left out by scope.
    pub(super) fn bot_overview(&self, repos: &[String], scope: &mut Scope, filter: &Filter) -> Result<(Overview, bool), ErrorBody> {
        let mut hidden = false;
        let workflows = self.bot_workflows(filter)?;

        let mut runs = vec![];
        let units = self.bot_units(scope)?;
        for r in self.store.bot_runs(Tasks::RUNS_KEPT).map_err(from_store)? {
            if runs.len() == RUNS_GIVEN {
                break;
            }
            runs.extend(self.bot_run_row(scope, filter, &units, r, &mut hidden)?);
        }

        let mut tasks = vec![];
        for (_, t) in self.store.bot_tasks(None, None, LOOKED as u32).map_err(from_store)? {
            if tasks.len() == TASKS_GIVEN {
                break;
            }
            tasks.extend(self.bot_task_row(scope, t, &mut hidden)?);
        }

        let mut gates = vec![];
        for g in self.store.bot_pending_gates(LOOKED as u32).map_err(from_store)? {
            if !self.bot_task_in(scope, &g.task_id)? {
                hidden = true;
                continue;
            }
            gates.push(GateRow { id: id(&g.id), kind: GateKind::parse(&g.kind).map_or(UNREADABLE, GateKind::as_str), task: id(&g.task_id), run: opt_id(g.run.as_deref()), created_at: time(&g.created_at) });
        }

        let (needs_you, left_out) = self.bot_needs_you(scope);
        let repos = repos.iter().map(|r| coded(&filter.tail(r, 0), usize::MAX)).collect();
        Ok((Overview { repos, workflows, runs, tasks, gates, needs_you }, hidden || left_out))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_key_a_decider_and_a_code_are_words_of_a_fixed_shape() {
        for key in ["IKE-1", "a1-999999999"] {
            assert_eq!(key_word(key), key);
        }
        for not in ["", "IKE", "1KE-1", "IKE-", "IKE-1x", "IKE-1234567890", "ABCDEFGHIJKLMNOPQ-1", "I E-1"] {
            assert_eq!(key_word(not), "other", "{not}");
        }
        assert_eq!((who("phone-web:d1"), who("phone-bot"), who("discord"), who("agent:tk-1"), who("host"), who("")), ("phone", "phone", "chat", "agent", UNREADABLE, UNREADABLE));
        // a code is whole or not there
        assert_eq!(coded("ab\u{200d}c", 3), "ab");
        assert_eq!(coded("ab\u{200d}c", 11), "ab\\u{200d}c");
        assert!(time("2026-03-01T10:00:00Z").is_some() && time("yesterday").is_none());
    }

    #[test]
    fn a_use_is_named_only_with_no_folder_or_one_in_scope() {
        let d = std::env::temp_dir().join(format!("iketerm-botunit-{}", std::process::id()));
        for repo in ["in", "out"] {
            std::fs::create_dir_all(d.join(repo).join(".git")).unwrap();
            std::fs::write(d.join(repo).join(".git").join("config"), "").unwrap();
        }
        let (within, without) = (d.join("in").to_string_lossy().into_owned(), d.join("out").to_string_lossy().into_owned());
        let mut scope = Scope::new(std::slice::from_ref(&within));
        assert!(scope.names(&[]) && scope.names(&[without.clone(), within]));
        assert!(!scope.names(&[without]) && !scope.names(&[d.join("gone").to_string_lossy().into_owned()]) && !scope.names(&["relative".into()]));
        std::fs::remove_dir_all(&d).unwrap();
    }
}
