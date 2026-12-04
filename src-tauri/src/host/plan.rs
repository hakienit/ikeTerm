//! A Plan for a Task (Phase 3, docs/p3-orchestrator-spec.md section 5; Linear IKE-136).
//!
//! An agent proposes the Plan as JSON; the host does not trust it. `parse` reads that text and keeps it only when it is a list of steps
//! that can be run: bounded, with unique keys, with dependencies that exist and no cycle. A Plan that fails any of it is not made, and the
//! run of the agent that proposed it ends as failed, with the reason.
//!
//! The shape has no grant: a step runs as a Task under the grant of the Task the Plan is for, so no Plan can ask for more than that.
use crate::host_proto::Step;
use serde::Deserialize;
use std::collections::{HashMap, HashSet};

pub const MAX_STEPS: usize = 20;
pub const KEY_MAX: usize = 32;
pub const TITLE_MAX: usize = 120;
/// A step's prompt. The whole answer must fit `runtime::RESULT_MAX` (16 KiB), which is what a run keeps of its final text, so a Plan that
/// is larger could not be read back and is refused there.
pub const STEP_PROMPT_MAX: usize = 8 * 1024;

/// Where the host's instructions start in the prompt of the run that proposes: the Task's own prompt comes before it.
pub const PROPOSAL_MARK: &str = "\n\n--- host instructions: propose a plan ---\n";
/// Where the results of the steps a step depends on start in its prompt for a run (the `fake` runtime reads its script before it).
pub const RESULTS_MARK: &str = "\n\n--- host: what the steps this one depends on said ---\n";

/// The shape of a Plan, one source for the host's check and for the agent (`--json-schema`).
pub const SCHEMA: &str = r#"{"type":"object","additionalProperties":false,"required":["steps"],"properties":{"steps":{"type":"array","minItems":1,"maxItems":20,"items":{"type":"object","additionalProperties":false,"required":["key","title","prompt","dependsOn","gate"],"properties":{"key":{"type":"string","pattern":"^[A-Za-z0-9_-]{1,32}$"},"title":{"type":"string","maxLength":120},"prompt":{"type":"string","maxLength":8192},"dependsOn":{"type":"array","items":{"type":"string"}},"gate":{"type":"boolean"}}}}}}"#;

/// The prompt of the run that proposes: what the Task asks for, then what the host asks of the agent.
pub fn proposal_prompt(task_prompt: &str) -> String {
    format!(
        "{task_prompt}{PROPOSAL_MARK}Do not do the work above. Read what you need to plan it, then answer with a plan and nothing else, as JSON of the given schema.\n\
         A plan is a list of steps. Each step is a piece of work one agent run can finish alone, and its prompt says everything that run needs, because it sees nothing else.\n\
         `key` is a short name for the step (letters, digits, - and _). `dependsOn` lists the keys of the steps that must succeed first; a step with none can start at once.\n\
         Set `gate` to true on a step the user should approve before it runs (something hard to undo, or that spends money or sends something out).\n\
         At most {MAX_STEPS} steps. Keep the whole answer under 12000 characters."
    )
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Proposal {
    steps: Vec<Raw>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Raw {
    key: String,
    title: String,
    prompt: String,
    #[serde(default)]
    depends_on: Vec<String>,
    #[serde(default)]
    gate: bool,
}

fn plain_key(k: &str) -> bool {
    !k.is_empty() && k.len() <= KEY_MAX && k.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// The steps of a Plan from the text an agent answered, or why it is not one. The reason is short and holds nothing of the prompts.
pub fn parse(text: &str) -> Result<Vec<Step>, String> {
    let p: Proposal = serde_json::from_str(text.trim()).map_err(|e| format!("the answer is not a plan (line {}, column {})", e.line(), e.column()))?;
    if p.steps.is_empty() || p.steps.len() > MAX_STEPS {
        return Err(format!("a plan has 1 to {MAX_STEPS} steps, this has {}", p.steps.len()));
    }
    let mut seen = HashSet::new();
    for s in &p.steps {
        if !plain_key(&s.key) {
            return Err(format!("a key is letters, digits, - and _ (1 to {KEY_MAX}), got {:?}", s.key.chars().take(40).collect::<String>()));
        }
        if !seen.insert(s.key.as_str()) {
            return Err(format!("the key {} is used twice", s.key));
        }
        let title = s.title.trim();
        if title.is_empty() || title.chars().count() > TITLE_MAX || title.chars().any(char::is_control) {
            return Err(format!("the title of step {} is 1 to {TITLE_MAX} characters on one line", s.key));
        }
        if s.prompt.trim().is_empty() || s.prompt.len() > STEP_PROMPT_MAX {
            return Err(format!("the prompt of step {} is 1 to {STEP_PROMPT_MAX} bytes", s.key));
        }
    }
    for s in &p.steps {
        let mut deps = HashSet::new();
        for d in &s.depends_on {
            if d == &s.key {
                return Err(format!("step {} depends on itself", s.key));
            }
            if !seen.contains(d.as_str()) {
                return Err(format!("step {} depends on {}, which is not in the plan", s.key, if plain_key(d) { d.as_str() } else { "(not a key)" }));
            }
            if !deps.insert(d) {
                return Err(format!("step {} names {d} twice", s.key));
            }
        }
    }
    if let Some(k) = in_a_cycle(&p.steps) {
        return Err(format!("the steps depend on each other in a circle (at {k})"));
    }
    Ok(p.steps.into_iter().map(|s| Step::new(&s.key, s.title.trim(), &s.prompt, s.depends_on, s.gate)).collect())
}

/// A step that cannot be reached by taking away, again and again, the steps with nothing left to wait for.
fn in_a_cycle(steps: &[Raw]) -> Option<&str> {
    let mut waiting: HashMap<&str, usize> = steps.iter().map(|s| (s.key.as_str(), s.depends_on.len())).collect();
    let mut ready: Vec<&str> = waiting.iter().filter(|(_, n)| **n == 0).map(|(k, _)| *k).collect();
    while let Some(k) = ready.pop() {
        waiting.remove(k);
        for s in steps.iter().filter(|s| s.depends_on.iter().any(|d| d == k)) {
            if let Some(n) = waiting.get_mut(s.key.as_str()) {
                *n -= 1;
                if *n == 0 {
                    ready.push(&s.key);
                }
            }
        }
    }
    steps.iter().map(|s| s.key.as_str()).find(|k| waiting.contains_key(k))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn step(key: &str, deps: &[&str]) -> serde_json::Value {
        json!({ "key": key, "title": format!("Do {key}"), "prompt": format!("Do {key} now"), "dependsOn": deps, "gate": false })
    }

    fn plan(steps: Vec<serde_json::Value>) -> String {
        json!({ "steps": steps }).to_string()
    }

    fn why(steps: Vec<serde_json::Value>) -> String {
        parse(&plan(steps)).unwrap_err()
    }

    #[test]
    fn a_plan_of_steps_that_can_run_is_kept_in_order() {
        let got = parse(&plan(vec![step("a", &[]), step("b", &["a"]), json!({ "key": "c", "title": "  Ship  ", "prompt": "p", "dependsOn": ["a", "b"], "gate": true })])).unwrap();
        assert_eq!(got.iter().map(|s| s.key.as_str()).collect::<Vec<_>>(), ["a", "b", "c"]);
        assert_eq!((got[2].title.as_str(), got[2].depends_on.clone(), got[2].gate), ("Ship", vec!["a".to_string(), "b".to_string()], true));
        // what the schema asks for and the host does not need to be told is allowed to be left out
        let lean = parse(r#"{"steps":[{"key":"x","title":"T","prompt":"P"}]}"#).unwrap();
        assert_eq!((lean[0].depends_on.len(), lean[0].gate), (0, false));
    }

    #[test]
    fn what_is_not_a_plan_is_refused_with_a_reason() {
        for (text, part) in [("not json", "not a plan"), ("[]", "not a plan"), ("{}", "not a plan"), (r#"{"steps":[]}"#, "1 to 20 steps"), (r#"{"steps":"x"}"#, "not a plan")] {
            let m = parse(text).unwrap_err();
            assert!(m.contains(part), "{text}: {m}");
        }
        let many: Vec<_> = (0..21).map(|i| step(&format!("s{i}"), &[])).collect();
        assert!(why(many).contains("1 to 20 steps"));
        let twenty: Vec<_> = (0..20).map(|i| step(&format!("s{i}"), &[])).collect();
        assert_eq!(parse(&plan(twenty)).unwrap().len(), 20);
    }

    #[test]
    fn a_step_cannot_carry_what_the_shape_does_not_have_so_it_cannot_ask_for_a_wider_grant() {
        for extra in [("grant", json!({ "allow": ["Bash"] })), ("permissions", json!({ "mode": "bypassPermissions" })), ("model", json!("x"))] {
            let mut s = step("a", &[]);
            s[extra.0] = extra.1;
            assert!(why(vec![s]).contains("not a plan"), "{}", extra.0);
        }
        let with_extra = json!({ "steps": [step("a", &[])], "grant": {} }).to_string();
        assert!(parse(&with_extra).is_err());
    }

    #[test]
    fn keys_titles_and_prompts_are_bounded() {
        for key in ["", "has space", "a/b", "ké", &"k".repeat(KEY_MAX + 1)] {
            let mut s = step("a", &[]);
            s["key"] = json!(key);
            assert!(why(vec![s]).contains("a key is"), "{key:?}");
        }
        assert!(parse(&plan(vec![step(&"k".repeat(KEY_MAX), &[])])).is_ok());
        for title in ["", "   ", "two\nlines", &"t".repeat(TITLE_MAX + 1)] {
            let mut s = step("a", &[]);
            s["title"] = json!(title);
            assert!(why(vec![s]).contains("the title"), "{title:?}");
        }
        for prompt in ["", "  \n ", &"p".repeat(STEP_PROMPT_MAX + 1)] {
            let mut s = step("a", &[]);
            s["prompt"] = json!(prompt);
            assert!(why(vec![s]).contains("the prompt"), "{}", prompt.len());
        }
        let mut full = step("a", &[]);
        full["prompt"] = json!("p".repeat(STEP_PROMPT_MAX));
        assert!(parse(&plan(vec![full])).is_ok());
    }

    #[test]
    fn dependencies_must_exist_once_and_not_loop() {
        assert!(why(vec![step("a", &[]), step("a", &[])]).contains("used twice"));
        assert!(why(vec![step("a", &["a"])]).contains("itself"));
        assert!(why(vec![step("a", &["ghost"])]).contains("not in the plan"));
        assert!(why(vec![step("a", &[]), step("b", &["a", "a"])]).contains("twice"));
        // a circle of two, of three, and one with a clean step beside it
        assert!(why(vec![step("a", &["b"]), step("b", &["a"])]).contains("circle"));
        assert!(why(vec![step("a", &["c"]), step("b", &["a"]), step("c", &["b"])]).contains("circle"));
        assert!(why(vec![step("ok", &[]), step("a", &["b"]), step("b", &["a"])]).contains("circle"));
        // a diamond is not a circle
        assert!(parse(&plan(vec![step("a", &[]), step("b", &["a"]), step("c", &["a"]), step("d", &["b", "c"])])).is_ok());
    }

    #[test]
    fn the_schema_is_json_that_names_the_same_limits_as_the_check() {
        let s: serde_json::Value = serde_json::from_str(SCHEMA).unwrap();
        assert_eq!(s["properties"]["steps"]["maxItems"], MAX_STEPS);
        assert_eq!(s["properties"]["steps"]["items"]["properties"]["title"]["maxLength"], TITLE_MAX);
        assert_eq!(s["properties"]["steps"]["items"]["properties"]["prompt"]["maxLength"], STEP_PROMPT_MAX);
        assert!(s["properties"]["steps"]["items"]["properties"]["key"]["pattern"].as_str().unwrap().contains(&format!("{{1,{KEY_MAX}}}")));
        // the host's instructions come after the Task's own prompt, where the fake adapter and a reader look for them
        assert!(proposal_prompt("Fix it").starts_with("Fix it"));
        assert!(proposal_prompt("Fix it").contains(PROPOSAL_MARK));
    }
}
