//! A repo agent for a headless run. Runs use `--setting-sources user` so that a cloned repo's settings never apply, and under it Claude does
//! not find `<repo>/.claude/agents/<name>.md` by name (`--agent 'x' not found`, exit 1: checked with the real `claude`, QA of Phase 4).
//! So the host reads the file and hands Claude only what a prompt needs, through `--agents`: the description, the body and, to narrow it,
//! the tools the agent names. Nothing else in the file applies: no hooks, permission mode, MCP servers or model.
use serde_json::{json, Value};
use std::io::Read;
use std::path::Path;

const MAX_BYTES: u64 = 64 * 1024;
const MAX_TOOLS: usize = 50;

/// The `--agents` JSON for repo agent `name` in `cwd`, or none when the repo has no such file (a user-level or built-in agent is found by name).
/// This is the read of a Role with no definition, as it always was.
pub fn inline(cwd: &str, name: &str) -> Option<String> {
    let path = Path::new(cwd).join(".claude").join("agents").join(format!("{name}.md"));
    // a link could point anywhere: only a plain file of the repo is read
    let meta = std::fs::symlink_metadata(&path).ok()?;
    if !meta.is_file() || meta.len() > MAX_BYTES {
        return None;
    }
    parse(name, &std::fs::read_to_string(path).ok()?)
}

/// The same read for a Role with a definition (V2-2, AC74), which is stricter: `.claude` or `agents` may be links too, so the file by its real
/// path must be inside the real folder of the run, and what is read is bounded again after the open (a file that grows meanwhile is not read whole).
/// A Role with no definition keeps `inline`, byte for byte as before.
pub fn inline_pinned(cwd: &str, name: &str) -> Option<String> {
    let path = Path::new(cwd).join(".claude").join("agents").join(format!("{name}.md"));
    let meta = std::fs::symlink_metadata(&path).ok()?;
    if !meta.is_file() || meta.len() > MAX_BYTES {
        return None;
    }
    let real = std::fs::canonicalize(&path).ok()?;
    if !real.starts_with(std::fs::canonicalize(cwd).ok()?) {
        return None;
    }
    let file = std::fs::File::open(&real).ok()?;
    // the path must still lead to the file that was opened: a link swapped in between the check and the open is refused
    if std::fs::canonicalize(&path).ok()? != real || !same_file(&file, &real) {
        return None;
    }
    let mut text = String::new();
    file.take(MAX_BYTES + 1).read_to_string(&mut text).ok()?;
    if text.len() as u64 > MAX_BYTES {
        return None;
    }
    parse(name, &text)
}

/// Whether `open` is the file at `path` now (device and inode on Unix). Elsewhere the canonical path compared by the caller is the check.
#[cfg(unix)]
fn same_file(open: &std::fs::File, path: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    matches!((open.metadata(), std::fs::metadata(path)), (Ok(a), Ok(b)) if a.dev() == b.dev() && a.ino() == b.ino())
}

#[cfg(not(unix))]
fn same_file(_open: &std::fs::File, _path: &Path) -> bool {
    true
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

    /// The open file is checked against the path again: a file that is not the one at the path is refused.
    #[cfg(unix)]
    #[test]
    fn an_open_file_is_the_one_at_the_path_only_when_device_and_inode_agree() {
        let d = std::env::temp_dir().join(format!("iketerm-agentfile-same-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let (a, b) = (d.join("a.md"), d.join("b.md"));
        std::fs::write(&a, "a").unwrap();
        std::fs::write(&b, "b").unwrap();
        let open_a = std::fs::File::open(&a).unwrap();
        assert!(same_file(&open_a, &a), "the file it was opened from");
        assert!(!same_file(&open_a, &b), "another file at the path now");
        assert!(!same_file(&open_a, &d.join("gone.md")), "no file at the path now");
        // the file replaced after the open (a rename over the path): the old handle is not the file there
        std::fs::rename(&b, &a).unwrap();
        assert!(!same_file(&open_a, &a));
        let _ = std::fs::remove_dir_all(&d);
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
            // `.claude` itself a link to a folder outside the run's: a plain file there is not read
            let out = std::env::temp_dir().join(format!("iketerm-agentfile-out-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&out);
            std::fs::create_dir_all(out.join("agents")).unwrap();
            std::fs::write(out.join("agents/far.md"), "---\ndescription: d\n---\nYou are far.").unwrap();
            let repo = d.join("repo");
            std::fs::create_dir_all(&repo).unwrap();
            std::os::unix::fs::symlink(&out, repo.join(".claude")).unwrap();
            assert!(inline_pinned(&repo.to_string_lossy(), "far").is_none(), "a linked .claude is not the repo's, for a Role with a definition");
            assert!(inline(&repo.to_string_lossy(), "far").is_some(), "and a Role with none reads as it always did");
            let _ = std::fs::remove_dir_all(&out);
        }
        let _ = std::fs::remove_dir_all(&d);
    }
}
