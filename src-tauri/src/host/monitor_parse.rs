//! What a host monitor makes of the output of its fetch (IKE-208): the items, the changes since the last run, which of them the user
//! asked to hear about, and one line for each. The same rules as `items`, `wants` and `describe` of the templates in
//! `src/lib/monitor.ts`; `src/lib/monitor.fixtures.json` holds the cases both sides are checked against, so the two cannot drift.
use crate::host::runtime::cut_text;
use crate::lang::tr;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap, HashSet};

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
pub struct Item {
    pub id: String,
    pub state: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub author: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct Seen {
    pub state: String,
    pub title: String,
}

/// What the last run saw, by item id.
pub type Snapshot = BTreeMap<String, Seen>;

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
pub struct Change {
    pub item: Item,
    /// The state the last run saw; none: the item is new.
    pub from: Option<String>,
}

/// What a monitor is, as far as reading its output goes: its `kind`, `tool` and `params`, and the Jira site its links go to.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Kind {
    pub kind: String,
    pub tool: String,
    #[serde(default)]
    pub params: HashMap<String, String>,
    #[serde(default)]
    pub jira_host: Option<String>,
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum T {
    Jira,
    Linear,
    GitlabIssue,
    GitlabReview,
    GitlabCi,
    GithubIssue,
    GithubReview,
    GithubCi,
    Sentry,
    Log,
    Health,
    Custom,
    Cron,
}

impl Kind {
    fn param(&self, k: &str) -> &str {
        self.params.get(k).map(String::as_str).unwrap_or("")
    }

    fn events(&self) -> HashSet<&str> {
        self.param("events").split(',').filter(|e| !e.is_empty()).collect()
    }

    /// The template of the monitor, or why it cannot run on a host (`agent`: the app watches its own tabs).
    fn template(&self) -> Result<T, String> {
        Ok(match (self.kind.as_str(), self.tool.as_str()) {
            ("cron", _) => T::Cron,
            ("custom", _) => T::Custom,
            ("local", _) if self.param("mode") == "health" => T::Health,
            ("local", _) => T::Log,
            ("error", _) => T::Sentry,
            ("issue", "jira") => T::Jira,
            ("issue", "linear") => T::Linear,
            ("issue", "gitlab") => T::GitlabIssue,
            ("review", "gitlab") => T::GitlabReview,
            ("ci", "gitlab") => T::GitlabCi,
            ("issue", "github") => T::GithubIssue,
            ("review", "github") => T::GithubReview,
            ("ci", "github") => T::GithubCi,
            (k, t) => return Err(format!("no host template for {t}:{k}")),
        })
    }

    /// Whether this monitor can run on a host at all.
    pub fn check(&self) -> Result<(), String> {
        self.template().map(|_| ())
    }

    /// The items in the outputs of the fetch, one output per request, in their order.
    pub fn items(&self, outputs: &[String]) -> Result<Vec<Item>, String> {
        let t = self.template()?;
        let raw = matches!(t, T::Log | T::Health | T::Cron);
        let json: Vec<Value> = if raw { vec![] } else { outputs.iter().map(|o| parse_output(o)).collect::<Result<_, _>>()? };
        let arr = |i: usize| json.get(i).and_then(Value::as_array).cloned().unwrap_or_default();
        let out = |i: usize| outputs.get(i).cloned().unwrap_or_default();
        let branch = |default: &str| Some(self.param("branch")).filter(|b| !b.is_empty()).unwrap_or(default).to_string();
        Ok(match t {
            T::Jira => json.first().and_then(|o| o["issues"].as_array().cloned()).unwrap_or_default().iter().map(|i| {
                let key = s(&i["key"]);
                let r = &i["fields"]["reporter"];
                Item {
                    state: s(&i["fields"]["status"]["name"]),
                    title: format!("{key} {}", s(&i["fields"]["summary"])),
                    url: self.jira_host.as_ref().map(|h| format!("https://{h}/browse/{key}")),
                    author: [&r["emailAddress"], &r["name"], &r["displayName"]].into_iter().find_map(|v| v.as_str().map(String::from)),
                    id: key,
                }
            }).collect(),
            T::Linear => {
                let o = json.first().cloned().unwrap_or(Value::Null);
                if let Some(e) = o["errors"].as_array().and_then(|e| e.first()) {
                    return Err(Some(s(&e["message"])).filter(|m| !m.is_empty()).unwrap_or_else(|| "Linear error".into()));
                }
                let d = &o["data"];
                let nodes = [&d["viewer"]["assignedIssues"]["nodes"], &d["viewer"]["createdIssues"]["nodes"], &d["issues"]["nodes"]].into_iter().find_map(|n| n.as_array().cloned()).unwrap_or_default();
                nodes.iter().filter(|n| n["identifier"].is_string()).map(|n| {
                    let key = s(&n["identifier"]);
                    let who = Some(s(&n["assignee"]["displayName"])).filter(|x| !x.is_empty()).unwrap_or_else(|| s(&n["assignee"]["name"]));
                    Item { state: s(&n["state"]["name"]), title: format!("{key} {}", s(&n["title"])), url: some(s(&n["url"])), author: some(who), id: key }
                }).collect()
            }
            T::GitlabIssue => arr(0).iter().map(|i| {
                let n = num(&i["iid"]);
                let mut labels: Vec<String> = i["labels"].as_array().map(|l| l.iter().map(s).collect()).unwrap_or_default();
                labels.sort();
                Item { id: format!("#{n}"), state: format!("{}|{}", labels.join(", "), count(&i["user_notes_count"])), title: format!("#{n} {}", s(&i["title"])), url: some(s(&i["web_url"])), author: opt(&i["author"]["username"]) }
            }).collect(),
            T::GitlabReview => arr(0).iter().map(|r| {
                let n = num(&r["iid"]);
                Item { id: format!("!{n}"), state: format!("{}|{}", s(&r["detailed_merge_status"]), count(&r["user_notes_count"])), title: format!("!{n} {}", s(&r["title"])), url: some(s(&r["web_url"])), author: opt(&r["author"]["username"]) }
            }).collect(),
            T::GitlabCi => {
                let b = branch("develop");
                let mut v: Vec<Item> = arr(0).iter().filter(|p| s(&p["ref"]) != b).map(|p| {
                    let id = num(&p["id"]);
                    Item { id: format!("p{id}"), state: s(&p["status"]), title: format!("Pipeline #{id} ({})", s(&p["ref"])), url: some(s(&p["web_url"])), author: opt(&p["user"]["username"]) }
                }).collect();
                v.extend(arr(1).iter().map(|r| {
                    let n = num(&r["iid"]);
                    Item { id: format!("m{n}"), state: "merged".into(), title: format!("!{n} {}", s(&r["title"])), url: some(s(&r["web_url"])), author: opt(&r["author"]["username"]) }
                }));
                v.extend(arr(2).iter().map(|p| {
                    let id = num(&p["id"]);
                    let title = tr(format!("Pipeline #{id} trên {b}"), format!("Pipeline #{id} on {b}"));
                    Item { id: format!("t{id}"), state: s(&p["status"]), title, url: some(s(&p["web_url"])), author: opt(&p["user"]["username"]) }
                }));
                v
            }
            T::GithubIssue => arr(0).iter().map(|i| {
                let n = num(&i["number"]);
                let mut labels: Vec<String> = i["labels"].as_array().map(|l| l.iter().map(|x| s(&x["name"])).collect()).unwrap_or_default();
                labels.sort();
                let comments = i["comments"].as_array().map_or(0, Vec::len);
                Item { id: format!("#{n}"), state: format!("{}|{comments}", labels.join(", ")), title: format!("#{n} {}", s(&i["title"])), url: some(s(&i["url"])), author: opt(&i["author"]["login"]) }
            }).collect(),
            T::GithubReview => arr(0).iter().map(|p| {
                let n = num(&p["number"]);
                Item { id: format!("#{n}"), state: s(&p["reviewDecision"]), title: format!("#{n} {}", s(&p["title"])), url: some(s(&p["url"])), author: opt(&p["author"]["login"]) }
            }).collect(),
            T::GithubCi => {
                let b = branch("main");
                let mut v: Vec<Item> = arr(0).iter().map(|p| {
                    let n = num(&p["number"]);
                    Item { id: format!("p{n}"), state: rollup(&p["statusCheckRollup"]), title: format!("#{n} {}", s(&p["title"])), url: some(s(&p["url"])), author: None }
                }).collect();
                v.extend(arr(1).iter().map(|p| {
                    let n = num(&p["number"]);
                    Item { id: format!("m{n}"), state: "merged".into(), title: format!("#{n} {}", s(&p["title"])), url: some(s(&p["url"])), author: None }
                }));
                v.extend(arr(2).iter().map(|r| {
                    let state = Some(s(&r["conclusion"])).filter(|c| !c.is_empty()).unwrap_or_else(|| s(&r["status"]));
                    let t = s(&r["displayTitle"]);
                    Item { id: format!("t{}", num(&r["databaseId"])), state, title: tr(format!("{t} trên {b}"), format!("{t} on {b}")), url: some(s(&r["url"])), author: None }
                }));
                v
            }
            T::Sentry => arr(0).iter().map(|i| {
                let short = s(&i["shortId"]);
                Item {
                    id: Some(short.clone()).filter(|x| !x.is_empty()).unwrap_or_else(|| s(&i["id"])),
                    state: i["substatus"].as_str().map(String::from).unwrap_or_else(|| s(&i["status"])),
                    title: format!("{short} {}", s(&i["title"])),
                    url: some(s(&i["permalink"])),
                    author: None,
                }
            }).collect(),
            T::Log => {
                let mut seen = HashSet::new();
                out(0).lines().filter(|l| !l.trim().is_empty() && seen.insert(l.to_string())).map(|l| Item { id: l.into(), state: "seen".into(), title: cut_text(l, 500), url: None, author: None }).collect()
            }
            T::Health => {
                let code = Some(out(0).trim().to_string()).filter(|c| !c.is_empty()).unwrap_or_else(|| "000".into());
                let state = if code.starts_with(['2', '3']) { "up".to_string() } else { format!("down {code}") };
                vec![Item { id: "health".into(), state, title: self.param("url").into(), url: some(self.param("url").into()), author: None }]
            }
            T::Custom => arr(0).iter().filter_map(|i| {
                let id = text(&i["id"]);
                (!id.is_empty()).then(|| Item {
                    state: text(&i["state"]),
                    title: if i["title"].is_null() { id.clone() } else { text(&i["title"]) },
                    url: some(text(&i["url"])),
                    author: some(text(&i["author"])),
                    id,
                })
            }).collect(),
            T::Cron => vec![],
        })
    }

    /// Whether the user asked to hear about this change.
    pub fn wants(&self, c: &Change) -> bool {
        let Ok(t) = self.template() else { return false };
        let e = self.events();
        let new_or_status = || if c.from.is_none() { e.contains("new") } else { e.contains("status") };
        match t {
            T::Jira | T::Linear | T::GithubReview => new_or_status(),
            T::GitlabIssue | T::GitlabReview | T::GithubIssue => match &c.from {
                None => e.contains("new"),
                Some(from) => {
                    let ((la, na), (lb, nb)) = (split(from), split(&c.item.state));
                    (la != lb && e.contains("status")) || (na != nb && e.contains("comment"))
                }
            },
            T::GitlabCi => ci_wants(c, &e, "failed", "success"),
            T::GithubCi => ci_wants(c, &e, "failure", "success"),
            T::Sentry => match c.from {
                None => e.contains("new"),
                Some(_) => (c.item.state == "regressed" && e.contains("regressed")) || (c.item.state == "escalating" && e.contains("escalating")),
            },
            T::Log => c.from.is_none(),
            T::Health => c.from.as_ref().is_some_and(|f| f.starts_with("down") != c.item.state.starts_with("down")),
            T::Custom | T::Cron => true,
        }
    }

    /// One line for a change, for the proposal and the log.
    pub fn describe(&self, c: &Change) -> String {
        let title = &c.item.title;
        let comments = |na: &str, nb: &str| {
            let n = nb.parse::<i64>().unwrap_or(0) - na.parse::<i64>().unwrap_or(0);
            tr(format!("{title}: {n} comment mới"), if n == 1 { format!("{title}: {n} new comment") } else { format!("{title}: {n} new comments") })
        };
        let Ok(t) = self.template() else { return title.clone() };
        match (t, &c.from) {
            (T::Jira | T::Linear, None) => tr(format!("Mới: {title} [{}]", c.item.state), format!("New: {title} [{}]", c.item.state)),
            (T::Jira | T::Linear, Some(f)) => format!("{title}: {f} → {}", c.item.state),
            (T::GitlabIssue | T::GithubIssue, None) => tr(format!("Mới: {title}"), format!("New: {title}")),
            (T::GitlabIssue | T::GithubIssue, Some(f)) => {
                let ((la, na), (lb, nb)) = (split(f), split(&c.item.state));
                if la != lb {
                    let (from, to) = (dash(la), dash(lb));
                    tr(format!("{title}: nhãn {from} → {to}"), format!("{title}: labels {from} → {to}"))
                } else {
                    comments(na, nb)
                }
            }
            (T::GitlabReview | T::GithubReview, None) => tr(format!("{title}: bạn được giao review"), format!("{title}: you are asked to review")),
            (T::GitlabReview, Some(f)) => {
                let ((sa, na), (sb, nb)) = (split(f), split(&c.item.state));
                if na != nb { comments(na, nb) } else { format!("{title}: {sa} → {sb}") }
            }
            (T::GithubReview, Some(f)) => format!("{title}: {} → {}", dash(f), dash(&c.item.state)),
            (T::GitlabCi | T::GithubCi, _) => match c.item.id.chars().next() {
                Some('m') => tr(format!("{title}: đã merge"), format!("{title}: merged")),
                Some('t') => tr(format!("{title}: success (đã deploy)"), format!("{title}: success (deployed)")),
                _ => format!("{title}: {}", c.item.state),
            },
            (T::Sentry, None) => tr(format!("Lỗi mới: {title}"), format!("New error: {title}")),
            (T::Sentry, Some(_)) if c.item.state == "regressed" => tr(format!("Lỗi quay lại: {title}"), format!("Error back: {title}")),
            (T::Sentry, Some(_)) => tr(format!("Lỗi tăng mạnh: {title}"), format!("Error escalating: {title}")),
            (T::Log, _) => title.clone(),
            (T::Health, _) if c.item.state == "up" => tr(format!("{title} trả lời lại"), format!("{title} answers again")),
            (T::Health, _) => {
                let code = c.item.state.replace("down ", "");
                tr(format!("{title} không trả lời ({code})"), format!("{title} does not answer ({code})"))
            }
            (T::Custom | T::Cron, Some(f)) if !f.is_empty() => format!("{title} ({f} → {})", c.item.state),
            (T::Custom | T::Cron, _) if !c.item.state.is_empty() => format!("{title} [{}]", c.item.state),
            (T::Custom | T::Cron, _) => title.clone(),
        }
    }

    /// The changes whose author is on the monitor's list (`authors`, without `@` and case); every change when the list is empty.
    pub fn by_author(&self, changes: Vec<Change>) -> Vec<Change> {
        let clean = |a: &str| a.trim().trim_start_matches('@').to_lowercase();
        let allowed: Vec<String> = self.param("authors").split(',').map(clean).filter(|a| !a.is_empty()).collect();
        if allowed.is_empty() {
            return changes;
        }
        changes.into_iter().filter(|c| c.item.author.as_deref().is_some_and(|a| allowed.contains(&clean(a)))).collect()
    }
}

/// New and changed items. With no snapshot this run is the baseline: it reports nothing.
pub fn diff(prev: Option<&Snapshot>, items: &[Item]) -> (Snapshot, Vec<Change>) {
    let next: Snapshot = items.iter().map(|i| (i.id.clone(), Seen { state: i.state.clone(), title: i.title.clone() })).collect();
    let Some(prev) = prev else { return (next, vec![]) };
    let changes = items.iter().filter(|i| prev.get(&i.id).map(|p| &p.state) != Some(&i.state)).map(|i| Change { item: i.clone(), from: prev.get(&i.id).map(|p| p.state.clone()) }).collect();
    (next, changes)
}

/// A fetch's stdout as JSON; anything else is an error with the start of what came back.
fn parse_output(out: &str) -> Result<Value, String> {
    serde_json::from_str(out).map_err(|_| {
        let start = cut_text(out.trim(), 160);
        let start = if start.is_empty() { tr("(trống)", "(empty)") } else { start };
        tr(format!("Không đọc được kết quả: {start}"), format!("Cannot read the output: {start}"))
    })
}

/// Sum of a PR's checks: failure wins over pending, pending over success.
fn rollup(checks: &Value) -> String {
    let states: Vec<String> = checks.as_array().map(|c| c.iter().map(|x| [&x["conclusion"], &x["state"], &x["status"]].into_iter().map(s).find(|v| !v.is_empty()).unwrap_or_default().to_uppercase()).collect()).unwrap_or_default();
    if states.iter().any(|s| ["FAILURE", "ERROR", "CANCELLED", "TIMED_OUT"].contains(&s.as_str())) {
        "failure"
    } else if states.iter().any(|s| !["SUCCESS", "NEUTRAL", "SKIPPED"].contains(&s.as_str())) {
        "pending"
    } else if states.is_empty() {
        "none"
    } else {
        "success"
    }
    .into()
}

fn ci_wants(c: &Change, e: &HashSet<&str>, fail: &str, pass: &str) -> bool {
    let st = c.item.state.as_str();
    match c.item.id.chars().next() {
        Some('p') => (st == fail && e.contains("fail")) || (st == pass && e.contains("pass")),
        Some('m') => c.from.is_none() && e.contains("merged"),
        _ => st == pass && e.contains("deployed"),
    }
}

/// Labels (or merge state) and comment count, kept in one state as `a|n`.
fn split(st: &str) -> (&str, &str) {
    st.rsplit_once('|').unwrap_or(("", st))
}

fn dash(s: &str) -> &str {
    if s.is_empty() { "—" } else { s }
}

fn s(v: &Value) -> String {
    v.as_str().unwrap_or_default().to_string()
}

fn opt(v: &Value) -> Option<String> {
    v.as_str().map(String::from)
}

fn some(v: String) -> Option<String> {
    Some(v).filter(|x| !x.is_empty())
}

/// A number or a string as JavaScript's template literal writes it.
fn num(v: &Value) -> String {
    match v {
        Value::String(x) => x.clone(),
        Value::Null => "undefined".into(),
        other => other.to_string(),
    }
}

fn count(v: &Value) -> String {
    if v.is_null() { "0".into() } else { num(v) }
}

/// `String(x ?? "")` of JavaScript, for the plain values a custom command prints.
fn text(v: &Value) -> String {
    match v {
        Value::Null => String::new(),
        Value::String(x) => x.clone(),
        other => other.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const FIXTURES: &str = include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/../src/lib/monitor.fixtures.json"));

    #[derive(Deserialize)]
    struct ItemsCase {
        name: String,
        monitor: Kind,
        outputs: Vec<Value>,
        items: Vec<Item>,
    }

    #[derive(Deserialize)]
    struct ChangeCase {
        name: String,
        monitor: Kind,
        change: Change,
        wants: bool,
        describe: String,
    }

    #[derive(Deserialize)]
    struct Fixtures {
        items: Vec<ItemsCase>,
        changes: Vec<ChangeCase>,
    }

    /// An output is the stdout of a fetch: a JSON fixture is the text of that JSON, a string fixture the text itself.
    fn stdout(v: &Value) -> String {
        v.as_str().map(String::from).unwrap_or_else(|| v.to_string())
    }

    #[test]
    fn every_template_reads_its_fixtures_as_monitor_ts_does() {
        let f: Fixtures = serde_json::from_str(FIXTURES).unwrap();
        assert!(f.items.len() >= 12 && f.changes.len() >= 20, "the fixtures cover every template");
        for c in &f.items {
            let outputs: Vec<String> = c.outputs.iter().map(stdout).collect();
            assert_eq!(c.monitor.items(&outputs).unwrap(), c.items, "{}", c.name);
        }
        for c in &f.changes {
            assert_eq!((c.monitor.wants(&c.change), c.monitor.describe(&c.change)), (c.wants, c.describe.clone()), "{}", c.name);
        }
    }

    #[test]
    fn the_first_run_is_a_baseline_and_a_later_one_reports_new_and_changed_items() {
        let it = |id: &str, st: &str| Item { id: id.into(), state: st.into(), title: id.into(), ..Default::default() };
        let (first, none) = diff(None, &[it("A", "To Do"), it("B", "In QA")]);
        assert!(none.is_empty());
        let (next, changes) = diff(Some(&first), &[it("B", "Reopened"), it("C", "To Do")]);
        assert_eq!(changes.iter().map(|c| (c.item.id.as_str(), c.from.as_deref())).collect::<Vec<_>>(), [("B", Some("In QA")), ("C", None)]);
        assert_eq!(next.keys().collect::<Vec<_>>(), ["B", "C"], "a vanished item leaves the snapshot");
        let k = Kind { kind: "issue".into(), tool: "github".into(), params: HashMap::from([("authors".into(), "@Alice, bob".into())]), jira_host: None };
        let by = |a: Option<&str>| Change { item: Item { author: a.map(String::from), ..it("X", "s") }, from: None };
        assert_eq!(k.by_author(vec![by(Some("alice")), by(Some("carol")), by(None), by(Some("@BOB"))]).len(), 2);
        assert!(Kind { kind: "agent".into(), tool: "agent".into(), ..Default::default() }.check().is_err(), "an agent monitor watches the app's tabs");
        assert!(Kind { kind: "issue".into(), tool: "jira".into(), ..Default::default() }.items(&["<html>".into()]).unwrap_err().contains("<html>"));
    }

    #[test]
    fn a_line_or_an_output_cut_short_ends_in_a_mark() {
        let log: Kind = serde_json::from_value(serde_json::json!({ "kind": "local", "tool": "log" })).unwrap();
        let title = log.items(&["é".repeat(600)]).unwrap().remove(0).title;
        assert!(title.ends_with("… [cut]") && title.len() <= 500, "{}", title.len());
        let why = parse_output(&"x".repeat(300)).unwrap_err();
        assert!(why.ends_with("… [cut]") && why.len() < 220, "{why}");
    }
}
