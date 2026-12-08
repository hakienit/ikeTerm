//! Sub-tasks an agent proposes at the end of its run (P9 C3; Linear IKE-234): what it is told, how its answer is read, and the ceiling a
//! sub-task runs under. Pure text in and out: `tasks/subtask.rs` files the proposals and approves them.
//!
//! What an agent proposes is data: it is checked and cut here, and the host writes every other field of the proposal (the folder, the
//! parent, the ceiling). Nothing runs until the user approves it on the Desktop.
use crate::host::grant::{self, Effective};
use crate::host::runtime::{NOTES_FENCE, SUBTASKS_FENCE};
use crate::host::steprun::is_format;
use crate::host::store::PROMPT_MAX;
use crate::host_proto::*;
use serde_json::Value;

/// Proposals kept of one run; more are dropped and logged.
pub const MAX: usize = 5;
const TITLE_MAX: usize = 200;
/// Notes kept of one run (IKE-242), and the characters of one note.
pub const NOTES_MAX: usize = 3;
pub const NOTE_CHARS: usize = 1000;

/// Added to the instructions of a plain headless run.
pub const PLAIN_PROMPT: &str = "If work you found should be done later as a separate task, you may propose up to 5 such tasks. \
To propose them, end your final answer with one block that starts with the line ```iketerm-subtasks and holds a JSON array of objects \
with a short \"title\" and a self-contained \"prompt\", then the line ```. The user reads each one and decides whether it runs. \
Propose nothing when nothing is needed. \
If you learned something about this repository that later runs here should know (a command, a convention, a trap), you may propose up \
to 3 short notes for the repository: end your final answer with one block that starts with the line ```iketerm-notes and holds a JSON \
array of strings of at most 1000 characters, then the line ```. The user reads each note and decides whether later runs get it.";

/// Added to the instructions of a step of a workflow run, which answers in JSON.
pub const STEP_PROMPT: &str = "If work you found should be done later as a separate task, outside this workflow, you may propose up to 5 \
such tasks in the \"subtasks\" field of your answer: objects with a short \"title\" and a self-contained \"prompt\". The user reads each \
one and decides whether it runs. Leave the field out when nothing is needed. If you learned something about this repository that later \
runs here should know, you may propose up to 3 short notes in the \"notes\" field: strings of at most 1000 characters. The user decides \
whether later runs get them.";

/// One proposal, checked.
#[derive(Debug, Clone, PartialEq)]
pub struct Proposed {
    pub title: String,
    pub prompt: String,
}

/// Text an agent wrote, kept as it is but for control and format characters (a new line and a tab stay). Unlike `steprun::clean`, no line
/// is quoted: the prompt becomes a Task's own prompt.
pub fn plain_text(s: &str) -> String {
    s.chars().filter(|c| (!c.is_control() || matches!(c, '\n' | '\t')) && !is_format(*c)).collect::<String>().trim().to_string()
}

/// The last proposal block of sub-tasks of a plain run's answer: its items, and the answer without it (a line the agent wrote after it
/// stays). `None` when it has none, or one that is not closed. The list is read as one JSON value, so a prompt that holds a fenced code
/// block does not end the block early.
pub fn from_plain(text: &str) -> Option<(Vec<Value>, String)> {
    block(text, SUBTASKS_FENCE)
}

/// The same for the block of notes.
pub fn notes_from_plain(text: &str) -> Option<(Vec<Value>, String)> {
    block(text, NOTES_FENCE)
}

fn block(text: &str, fence: &str) -> Option<(Vec<Value>, String)> {
    let at = text.rfind(fence)?;
    let inner = &text[at + fence.len()..];
    let mut values = serde_json::Deserializer::from_str(inner).into_iter::<Value>();
    let (items, rest) = match values.next() {
        Some(Ok(v)) => (v.as_array().cloned().unwrap_or_default(), &inner[values.byte_offset()..]),
        // not JSON: the block ends at its closing fence, and holds nothing
        _ => (vec![], &inner[inner.find("```")?..]),
    };
    let after = rest.trim_start().strip_prefix("```")?.trim();
    let before = text[..at].trim_end();
    Some((items, if after.is_empty() { before.to_string() } else { format!("{before}\n\n{after}") }))
}

/// The `subtasks` of a step's JSON answer (fenced or not).
pub fn from_step(text: &str) -> Vec<Value> {
    step_field(text, "subtasks")
}

/// The `notes` of a step's JSON answer.
pub fn notes_from_step(text: &str) -> Vec<Value> {
    step_field(text, "notes")
}

fn step_field(text: &str, field: &str) -> Vec<Value> {
    let t = text.trim();
    let t = t.strip_prefix("```").map(|r| r.strip_prefix("json").unwrap_or(r).trim().strip_suffix("```").unwrap_or(r)).unwrap_or(t);
    serde_json::from_str::<Value>(t.trim()).ok().and_then(|v| v.get(field).and_then(Value::as_array).cloned()).unwrap_or_default()
}

/// The first `NOTES_MAX` notes that hold up, and how many were dropped (over the count, empty, too long, or not a string).
pub fn read_notes(items: &[Value]) -> (Vec<String>, usize) {
    let mut kept: Vec<String> = vec![];
    for item in items {
        let text = item.as_str().map(plain_text).unwrap_or_default();
        if kept.len() < NOTES_MAX && !text.is_empty() && text.chars().count() <= NOTE_CHARS && !kept.contains(&text) {
            kept.push(text);
        }
    }
    let dropped = items.len() - kept.len();
    (kept, dropped)
}

/// The first `MAX` items that hold up, and how many were dropped (over the count, or not a title and a prompt of a sound size).
pub fn read(items: &[Value]) -> (Vec<Proposed>, usize) {
    let mut kept = vec![];
    for item in items {
        let field = |k: &str| item.get(k).and_then(Value::as_str).map(plain_text).unwrap_or_default();
        let (title, prompt) = (field("title"), field("prompt"));
        if kept.len() < MAX && !title.is_empty() && title.chars().count() <= TITLE_MAX && !prompt.is_empty() && prompt.len() <= PROMPT_MAX {
            kept.push(Proposed { title, prompt });
        }
    }
    let dropped = items.len() - kept.len();
    (kept, dropped)
}

/// The most a sub-task may do: what its parent's run was given, as a Grant on the sub-task. A parent that could use any tool has a
/// ceiling of the tools that only read; one in `bypassPermissions` has `default`. Refused when it is not a sound Grant (lists too long).
pub fn ceiling(runtime: &str, parent: &Effective) -> Result<Grant, String> {
    let mode = parent.permissions.mode.clone().filter(|m| m != "bypassPermissions").unwrap_or_else(|| "default".into());
    let allow = if parent.permissions.allow.is_empty() { ["Read", "Grep", "Glob"].map(String::from).to_vec() } else { parent.permissions.allow.clone() };
    let g = Grant {
        runtimes: vec![runtime.into()],
        modes: vec![RunMode::Headless],
        model: parent.model.clone(),
        permission_modes: vec![mode],
        allow,
        deny: parent.permissions.deny.clone(),
        limits: parent.limits.clone(),
        dirs: vec![],
        gates: vec![],
    };
    grant::validate(&g)?;
    Ok(g)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_plain_answer_proposes_with_a_block_at_its_end_and_the_block_is_taken_out() {
        let text = "Done.\n\n```iketerm-subtasks\n[{\"title\":\"Add tests\",\"prompt\":\"Write tests for x\"}]\n```\n";
        let (items, rest) = from_plain(text).unwrap();
        assert_eq!((items.len(), rest.as_str()), (1, "Done."));
        assert!(from_plain("Done, nothing more.").is_none());
        // a block that is not a list is read as none, and still taken out of the answer
        assert_eq!(from_plain("ok\n```iketerm-subtasks\n{oops}\n```").unwrap(), (vec![], "ok".into()));
        // one that is not closed is not a block
        assert!(from_plain("ok\n```iketerm-subtasks\n[]").is_none());
        // a prompt with a fenced code block in it does not end the block
        let fenced = format!("ok\n```iketerm-subtasks\n{}\n```", json!([{ "title": "t", "prompt": "run ```sh\nls\n``` now" }]));
        let (items, rest) = from_plain(&fenced).unwrap();
        assert_eq!((items[0]["prompt"].as_str(), rest.as_str()), (Some("run ```sh\nls\n``` now"), "ok"));
        // a line after it stays in the answer
        let (items, rest) = from_plain("ok\n```iketerm-subtasks\n[{\"title\":\"t\",\"prompt\":\"p\"}]\n```\nThat is all.").unwrap();
        assert_eq!((items.len(), rest.as_str()), (1, "ok\n\nThat is all."));
    }

    #[test]
    fn notes_come_in_their_own_block_or_field_and_three_sound_ones_are_kept() {
        let text = "Done.\n```iketerm-subtasks\n[{\"title\":\"t\",\"prompt\":\"p\"}]\n```\n```iketerm-notes\n[\"Run npm test with --workers=1\"]\n```";
        let (notes, rest) = notes_from_plain(text).unwrap();
        let (tasks, rest) = from_plain(&rest).unwrap();
        assert_eq!((notes.len(), tasks.len(), rest.as_str()), (1, 1, "Done."));
        assert_eq!(notes_from_step(&json!({ "summary": "s", "findings": [], "notes": ["a"] }).to_string()).len(), 1);
        let items = vec![json!("one"), json!(""), json!(5), json!("x".repeat(NOTE_CHARS + 1)), json!("one"), json!("two"), json!("three"), json!("four")];
        let (kept, dropped) = read_notes(&items);
        assert_eq!((kept, dropped), (vec!["one".to_string(), "two".into(), "three".into()], 5));
    }

    #[test]
    fn a_step_proposes_in_its_json_answer() {
        let a = json!({ "summary": "s", "findings": [], "subtasks": [{ "title": "t", "prompt": "p" }] }).to_string();
        assert_eq!(from_step(&a).len(), 1);
        assert_eq!(from_step(&format!("```json\n{a}\n```")).len(), 1);
        assert!(from_step("{\"summary\":\"s\",\"findings\":[]}").is_empty() && from_step("not json").is_empty());
    }

    #[test]
    fn five_sound_proposals_are_kept_and_the_rest_counted_as_dropped() {
        let ok = |i: usize| json!({ "title": format!("t{i}"), "prompt": "## Goal\nfix \u{202e}it" });
        let mut items: Vec<Value> = (0..7).map(ok).collect();
        items.insert(1, json!({ "title": "", "prompt": "p" }));
        items.insert(2, json!({ "title": "x".repeat(TITLE_MAX + 1), "prompt": "p" }));
        items.insert(3, json!("not an object"));
        let (kept, dropped) = read(&items);
        assert_eq!((kept.len(), dropped), (MAX, 5));
        // a markdown heading stays as it is; a format character goes
        assert_eq!(kept[0].prompt, "## Goal\nfix it");
    }

    fn parent(mode: Option<&str>, allow: &[&str]) -> Effective {
        Effective {
            permissions: PermissionsArg { mode: mode.map(String::from), allow: allow.iter().map(|s| s.to_string()).collect(), deny: vec!["WebFetch".into()] },
            limits: LimitsArg { max_turns: Some(20), max_budget_usd: Some(1.0), max_seconds: None },
            model: Some("claude-haiku-5-5".into()),
            cwd: "/r".into(),
        }
    }

    #[test]
    fn the_ceiling_is_what_the_parent_had_and_an_open_tool_list_is_read_only() {
        let g = ceiling("claude", &parent(Some("acceptEdits"), &["Read", "Edit"])).unwrap();
        assert_eq!((g.runtimes, g.modes, g.permission_modes), (vec!["claude".to_string()], vec![RunMode::Headless], vec!["acceptEdits".to_string()]));
        assert_eq!((g.allow, g.deny, g.limits.max_turns, g.model.as_deref()), (vec!["Read".to_string(), "Edit".into()], vec!["WebFetch".to_string()], Some(20), Some("claude-haiku-5-5")));
        let open = ceiling("claude", &parent(None, &[])).unwrap();
        assert_eq!((open.allow, open.permission_modes), (vec!["Read".to_string(), "Grep".into(), "Glob".into()], vec!["default".to_string()]));
        assert_eq!(ceiling("claude", &parent(Some("bypassPermissions"), &[])).unwrap().permission_modes, ["default"]);
        // a parent list too long for a Grant gives no ceiling, so that run proposes nothing
        let long: Vec<String> = (0..40).map(|i| format!("Tool{i}")).collect();
        assert!(ceiling("claude", &parent(None, &long.iter().map(String::as_str).collect::<Vec<_>>())).is_err());
    }
}
