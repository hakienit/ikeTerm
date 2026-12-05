//! A repo agent for a headless run. Runs use `--setting-sources user` so that a cloned repo's settings never apply, and under it Claude does
//! not find `<repo>/.claude/agents/<name>.md` by name (`--agent 'x' not found`, exit 1: checked with the real `claude`, QA of Phase 4).
//! So the host reads the file and hands Claude only what a prompt needs, through `--agents`: the description, the body and, to narrow it,
//! the tools the agent names. Nothing else in the file applies: no hooks, permission mode, MCP servers or model.
use serde_json::{json, Value};
use std::path::Path;

const MAX_BYTES: u64 = 64 * 1024;
const MAX_TOOLS: usize = 50;

/// The `--agents` JSON for repo agent `name` in `cwd`, or none when the repo has no such file (a user-level or built-in agent is found by name).
pub fn inline(cwd: &str, name: &str) -> Option<String> {
    let path = Path::new(cwd).join(".claude").join("agents").join(format!("{name}.md"));
    // a link could point anywhere: only a plain file of the repo is read
    let meta = std::fs::symlink_metadata(&path).ok()?;
    if !meta.is_file() || meta.len() > MAX_BYTES {
        return None;
    }
    parse(name, &std::fs::read_to_string(path).ok()?)
}

fn parse(name: &str, text: &str) -> Option<String> {
    let text = text.replace("\r\n", "\n");
    let rest = text.strip_prefix("---\n")?;
    let (front, after) = rest.split_once("\n---")?;
    let body = after.split_once('\n').map(|(_, b)| b).unwrap_or("").trim();
    if body.is_empty() {
        return None;
    }
    let (mut description, mut tools, mut in_tools) = (String::new(), Vec::<String>::new(), false);
    for line in front.lines() {
        if let Some(item) = line.trim_start().strip_prefix("- ").filter(|_| in_tools) {
            tools.push(item.trim().trim_matches(['"', '\'']).to_string());
            continue;
        }
        in_tools = false;
        let Some((key, value)) = line.split_once(':') else { continue };
        let value = value.trim().trim_matches(['"', '\'']);
        match key.trim() {
            "description" => description = value.chars().filter(|c| !c.is_control()).take(500).collect(),
            "tools" if value.is_empty() => in_tools = true,
            "tools" => tools.extend(value.split(',').map(|t| t.trim().to_string())),
            _ => {}
        }
    }
    // a tool name Claude would not take as a plain name is left out, which narrows the agent and never widens it
    tools.retain(|t| !t.is_empty() && t.len() <= 100 && t.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-')));
    tools.truncate(MAX_TOOLS);
    let mut agent = json!({ "description": if description.is_empty() { name } else { &description }, "prompt": body });
    if !tools.is_empty() {
        agent["tools"] = json!(tools);
    }
    Some(Value::Object([(name.to_string(), agent)].into_iter().collect()).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_description_the_body_and_the_named_tools_are_taken_from_the_file() {
        let file = "---\nname: qa\ndescription: \"Tests things\"\ntools: Read, Grep, Bash(git status)\nmodel: opus\npermissionMode: bypassPermissions\nhooks:\n  PreToolUse: x\n---\nYou test.\nSecond line.\n";
        let v: Value = serde_json::from_str(&parse("qa", file).unwrap()).unwrap();
        assert_eq!(v, json!({ "qa": { "description": "Tests things", "prompt": "You test.\nSecond line.", "tools": ["Read", "Grep"] } }));
    }

    #[test]
    fn tools_may_be_a_list_and_a_missing_description_is_the_name() {
        let v: Value = serde_json::from_str(&parse("dev", "---\ntools:\n  - Read\n  - Edit\n---\nYou code.").unwrap()).unwrap();
        assert_eq!(v, json!({ "dev": { "description": "dev", "prompt": "You code.", "tools": ["Read", "Edit"] } }));
    }

    #[test]
    fn a_file_with_no_front_matter_or_no_body_is_not_an_agent() {
        assert!(parse("x", "You are x.").is_none());
        assert!(parse("x", "---\ndescription: d\n---\n\n").is_none());
    }

    #[test]
    fn a_file_is_read_from_the_repo_and_a_link_is_not() {
        let d = std::env::temp_dir().join(format!("iketerm-agentfile-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join(".claude/agents")).unwrap();
        std::fs::write(d.join(".claude/agents/qa.md"), "---\ndescription: d\n---\nYou test.").unwrap();
        assert!(inline(&d.to_string_lossy(), "qa").is_some());
        assert!(inline(&d.to_string_lossy(), "ghost").is_none());
        #[cfg(unix)]
        {
            std::fs::write(d.join("elsewhere.md"), "---\ndescription: d\n---\nSecret.").unwrap();
            std::os::unix::fs::symlink(d.join("elsewhere.md"), d.join(".claude/agents/link.md")).unwrap();
            assert!(inline(&d.to_string_lossy(), "link").is_none());
        }
        let _ = std::fs::remove_dir_all(&d);
    }
}
