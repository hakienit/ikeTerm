//! The agent library: the workflows, skills, agents and rules Claude Code uses, by scope (a repo's own, or global
//! `~/.claude`). Read only: nothing in a repo or in `~/.claude` is written. Any repo works: nothing here knows a
//! particular framework. A repo that seems to orchestrate its own agents (hooks that police the Workflow or Agent tools
//! or every prompt, commands only a person may type) is told apart by those signs, so the app can offer to hand it a plain
//! request instead of naming a workflow, and never types a mode command or an approval for the user.

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::Value;

#[derive(Serialize, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Phase {
    pub title: String,
    pub detail: String,
}

#[derive(Serialize, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct LibItem {
    /// "workflow", "skill", "command", "agent", "rule" or "mcp".
    pub kind: &'static str,
    pub name: String,
    pub description: String,
    /// A workflow's `meta.whenToUse`: when to run it and the args it takes.
    pub when_to_use: Option<String>,
    pub phases: Vec<Phase>,
    pub path: String,
}

/// Signs that a repo runs its agents by itself, in words for the user to read.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Orchestration {
    pub signals: Vec<String>,
}

#[derive(Serialize, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Library {
    pub items: Vec<LibItem>,
    pub orchestration: Option<Orchestration>,
}

/// Files in `dir` ending in `suffix`, sorted, hidden ones left out.
fn files(dir: &Path, suffix: &str) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = fs::read_dir(dir)
        .map(|d| d.flatten().map(|e| e.path()).filter(|p| p.is_file()).collect::<Vec<_>>())
        .unwrap_or_default()
        .into_iter()
        .filter(|p: &PathBuf| p.file_name().and_then(|n| n.to_str()).is_some_and(|n| !n.starts_with('.') && n.ends_with(suffix)))
        .collect();
    out.sort();
    out
}

fn stem(p: &Path) -> String {
    p.file_stem().and_then(|s| s.to_str()).unwrap_or_default().to_string()
}

/// Reads one JS string literal ('…', "…" or `…` without `${}`) at `i`, and any literals joined to it with `+`.
fn string_expr(s: &[char], mut i: usize) -> Option<(String, usize)> {
    let mut out = String::new();
    loop {
        while i < s.len() && s[i].is_whitespace() {
            i += 1;
        }
        let quote = *s.get(i).filter(|c| matches!(c, '"' | '\'' | '`'))?;
        i += 1;
        while i < s.len() && s[i] != quote {
            if s[i] == '\\' && i + 1 < s.len() {
                i += 1;
                out.push(match s[i] {
                    'n' => '\n',
                    't' => '\t',
                    c => c,
                });
            } else {
                out.push(s[i]);
            }
            i += 1;
        }
        i += 1;
        let mut j = i;
        while j < s.len() && s[j].is_whitespace() {
            j += 1;
        }
        if s.get(j) != Some(&'+') {
            return Some((out, i));
        }
        i = j + 1;
    }
}

/// The end (exclusive) of the bracketed span opening at `open`, skipping strings and comments.
fn span_end(s: &[char], open: usize) -> Option<usize> {
    let (o, c) = (s[open], if s[open] == '{' { '}' } else { ']' });
    let (mut depth, mut i) = (0, open);
    while i < s.len() {
        match s[i] {
            '"' | '\'' | '`' => i = string_expr(s, i)?.1 - 1,
            '/' if s.get(i + 1) == Some(&'/') => {
                while i < s.len() && s[i] != '\n' {
                    i += 1;
                }
            }
            ch if ch == o => depth += 1,
            ch if ch == c => {
                depth -= 1;
                if depth == 0 {
                    return Some(i + 1);
                }
            }
            _ => {}
        }
        i += 1;
    }
    None
}

/// The value of `key: '…'` at the top level of an object literal's text, keys bare or quoted.
fn field(s: &[char], key: &str) -> Option<String> {
    let mut depth = 0;
    let mut i = 1; // past the opening brace
    while i < s.len() {
        match s[i] {
            '{' | '[' => {
                i = span_end(s, i)?;
                continue;
            }
            '"' | '\'' | '`' if depth == 0 => {
                // a quoted key, or a value we skip
                let (text, end) = string_expr(s, i)?;
                let mut j = end;
                while j < s.len() && s[j].is_whitespace() {
                    j += 1;
                }
                if text == key && s.get(j) == Some(&':') {
                    return string_expr(s, j + 1).map(|v| v.0);
                }
                i = end;
                continue;
            }
            c if c.is_alphabetic() || c == '_' => {
                let start = i;
                while i < s.len() && (s[i].is_alphanumeric() || s[i] == '_') {
                    i += 1;
                }
                let word: String = s[start..i].iter().collect();
                let mut j = i;
                while j < s.len() && s[j].is_whitespace() {
                    j += 1;
                }
                if word == key && s.get(j) == Some(&':') {
                    return string_expr(s, j + 1).map(|v| v.0);
                }
                continue;
            }
            '}' => depth -= 1,
            _ => {}
        }
        i += 1;
    }
    None
}

/// The span of the array at `key:` in an object literal's text.
fn array_field(s: &[char], key: &str) -> Option<Vec<char>> {
    let text: String = s.iter().collect();
    let at = text.find(&format!("{key}:")).or_else(|| text.find(&format!("\"{key}\":")))?;
    let open = s.iter().enumerate().skip(text[..at].chars().count()).find(|(_, c)| **c == '[')?.0;
    Some(s[open..span_end(s, open)?].to_vec())
}

/// `export const meta = {…}` of a Workflow script: name, description, whenToUse and phases. None without a meta.
pub fn workflow_meta(source: &str) -> Option<(String, String, Option<String>, Vec<Phase>)> {
    let at = source.find("export const meta")?;
    let s: Vec<char> = source[at..].chars().collect();
    let open = s.iter().position(|c| *c == '{')?;
    let meta = s[open..span_end(&s, open)?].to_vec();
    let mut phases = vec![];
    if let Some(list) = array_field(&meta, "phases") {
        let mut i = 1;
        while i < list.len() {
            if list[i] == '{' {
                let end = span_end(&list, i)?;
                let obj = &list[i..end];
                phases.push(Phase { title: field(obj, "title").unwrap_or_default(), detail: field(obj, "detail").unwrap_or_default() });
                i = end;
            } else {
                i += 1;
            }
        }
    }
    Some((field(&meta, "name")?, field(&meta, "description").unwrap_or_default(), field(&meta, "whenToUse"), phases))
}

/// `name` and `description` from a Markdown file's front matter. A folded (`>`) or literal (`|`) value is joined into one line.
pub fn front_matter(text: &str) -> (Option<String>, Option<String>) {
    let mut lines = text.lines();
    if lines.next().map(str::trim) != Some("---") {
        return (None, None);
    }
    let (mut name, mut description) = (None, None);
    let body: Vec<&str> = lines.take_while(|l| l.trim() != "---").collect();
    let mut i = 0;
    while i < body.len() {
        let line = body[i];
        i += 1;
        let Some((key, value)) = line.split_once(':').filter(|_| !line.starts_with(' ')) else { continue };
        let mut value = value.trim().to_string();
        if matches!(value.as_str(), ">" | "|" | ">-" | "|-" | "") {
            let mut parts = vec![];
            while i < body.len() && (body[i].starts_with(' ') || body[i].trim().is_empty()) {
                parts.push(body[i].trim());
                i += 1;
            }
            value = parts.join(" ").trim().to_string();
        }
        let value = value.trim_matches(|c| c == '"' || c == '\'').to_string();
        match key.trim() {
            "name" => name = Some(value),
            "description" => description = Some(value),
            _ => {}
        }
    }
    (name, description)
}

/// The first line of prose in a Markdown file: not a heading, not front matter, at most 160 characters.
fn first_line(text: &str) -> String {
    let body = text.strip_prefix("---").and_then(|t| t.split_once("\n---").map(|(_, rest)| rest)).unwrap_or(text);
    let line = body.lines().map(str::trim).find(|l| !l.is_empty() && !l.starts_with('#') && !l.starts_with("<!--") && !l.starts_with('@')).unwrap_or("");
    line.chars().take(160).collect()
}

fn read(p: &Path) -> String {
    fs::read_to_string(p).unwrap_or_default()
}

/// Workflows, skills, commands and agents under a `.claude` folder (a repo's `<repo>/.claude`, or `~/.claude`).
fn claude_folder(dir: &Path, items: &mut Vec<LibItem>) {
    for p in files(&dir.join("workflows"), ".js") {
        if let Some((name, description, when_to_use, phases)) = workflow_meta(&read(&p)) {
            items.push(LibItem { kind: "workflow", name, description, when_to_use, phases, path: p.display().to_string() });
        }
    }
    let mut skills: Vec<PathBuf> = fs::read_dir(dir.join("skills")).map(|d| d.flatten().map(|e| e.path()).collect()).unwrap_or_default();
    skills.sort();
    for path in skills {
        let file = path.join("SKILL.md");
        if file.is_file() {
            let (name, description) = front_matter(&read(&file));
            items.push(LibItem { kind: "skill", name: name.unwrap_or_else(|| stem(&path)), description: description.unwrap_or_default(), path: file.display().to_string(), ..Default::default() });
        }
    }
    for p in files(&dir.join("commands"), ".md") {
        let (_, description) = front_matter(&read(&p));
        items.push(LibItem { kind: "command", name: format!("/{}", stem(&p)), description: description.unwrap_or_default(), path: p.display().to_string(), ..Default::default() });
    }
    for p in files(&dir.join("agents"), ".md") {
        let (name, description) = front_matter(&read(&p));
        items.push(LibItem { kind: "agent", name: name.unwrap_or_else(|| stem(&p)), description: description.unwrap_or_default(), path: p.display().to_string(), ..Default::default() });
    }
    for p in files(&dir.join("rules"), ".md") {
        rule(&p, items);
    }
}

fn rule(p: &Path, items: &mut Vec<LibItem>) {
    let name = p.file_name().and_then(|n| n.to_str()).unwrap_or_default().to_string();
    items.push(LibItem { kind: "rule", name, description: first_line(&read(p)), path: p.display().to_string(), ..Default::default() });
}

/// Hook events and matchers of a settings file, as "Event" or "Event Matcher".
fn hooks(settings: &Path) -> Vec<(String, String)> {
    let Some(Value::Object(hooks)) = fs::read_to_string(settings).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).and_then(|v| v.get("hooks").cloned()) else {
        return vec![];
    };
    hooks
        .iter()
        .flat_map(|(event, list)| list.as_array().into_iter().flatten().map(move |m| (event.clone(), m.get("matcher").and_then(Value::as_str).unwrap_or("").to_string())))
        .collect()
}

/// Whether a repo seems to orchestrate its own agents: a hook that polices the Workflow or Agent tools or every prompt,
/// or a command that only a person may type (`disable-model-invocation`). No file or folder name is assumed.
pub fn orchestration(repo: &Path) -> Option<Orchestration> {
    let mut signals = vec![];
    for file in ["settings.json", "settings.local.json"] {
        for (event, matcher) in hooks(&repo.join(".claude").join(file)) {
            let polices = event == "PreToolUse" && ["Workflow", "Agent", "Task"].iter().any(|t| matcher.split('|').any(|m| m.trim() == *t));
            if polices || event == "UserPromptSubmit" {
                signals.push(format!("hook {event}{}", if matcher.is_empty() { String::new() } else { format!(" {matcher}") }));
            }
        }
    }
    for p in files(&repo.join(".claude").join("commands"), ".md") {
        let text = read(&p);
        let head = text.strip_prefix("---").and_then(|t| t.split_once("\n---")).map_or("", |(h, _)| h);
        if head.lines().any(|l| l.trim() == "disable-model-invocation: true") {
            signals.push(format!("/{} chỉ người gõ", stem(&p)));
        }
    }
    (!signals.is_empty()).then_some(Orchestration { signals })
}

/// MCP servers of a `mcpServers` object: name and transport only. A command, URL, argument, env or header never leaves here.
fn mcp_servers(servers: Option<&Value>, path: &Path, items: &mut Vec<LibItem>) {
    let Some(Value::Object(servers)) = servers else { return };
    for (name, s) in servers {
        let transport = s.get("type").and_then(Value::as_str).unwrap_or(if s.get("url").is_some() { "http" } else { "stdio" });
        items.push(LibItem { kind: "mcp", name: name.clone(), description: transport.to_string(), path: path.display().to_string(), ..Default::default() });
    }
}

fn json_file(path: &Path) -> Option<Value> {
    serde_json::from_str(&fs::read_to_string(path).ok()?).ok()
}

/// A repo's library: its `.claude` folder, its instruction files, its rules folders, its MCP servers and how it orchestrates.
/// `home` is where `.claude.json` keeps the MCP servers Claude Code stores for one project.
pub fn repo_library(repo: &Path, home: Option<&Path>) -> Library {
    let mut items = vec![];
    claude_folder(&repo.join(".claude"), &mut items);
    for name in ["CLAUDE.md", "AGENTS.md", "LES-AGENT.md", ".claude/CLAUDE.md"] {
        let p = repo.join(name);
        if p.is_file() {
            rule(&p, &mut items);
        }
    }
    // a framework's own rules folder, such as `.hba-agents/rules`
    let mut dirs: Vec<PathBuf> = fs::read_dir(repo).map(|d| d.flatten().map(|e| e.path()).collect()).unwrap_or_default();
    dirs.sort();
    for dir in dirs {
        let hidden = dir.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with('.') && n != ".claude" && n != ".git");
        if hidden && dir.join("rules").is_dir() {
            for p in files(&dir.join("rules"), ".md") {
                rule(&p, &mut items);
            }
        }
    }
    mcp_servers(json_file(&repo.join(".mcp.json")).as_ref().and_then(|v| v.get("mcpServers")), &repo.join(".mcp.json"), &mut items);
    if let Some(home) = home {
        let file = home.join(".claude.json");
        let key = repo.display().to_string();
        mcp_servers(json_file(&file).as_ref().and_then(|v| v.get("projects")?.get(&key)?.get("mcpServers")), &file, &mut items);
    }
    Library { items, orchestration: orchestration(repo) }
}

/// The global library: `~/.claude`.
pub fn global_library(home: &Path) -> Library {
    let dir = home.join(".claude");
    let mut items = vec![];
    claude_folder(&dir, &mut items);
    let instructions = dir.join("CLAUDE.md");
    if instructions.is_file() {
        rule(&instructions, &mut items);
    }
    let file = home.join(".claude.json");
    mcp_servers(json_file(&file).as_ref().and_then(|v| v.get("mcpServers")), &file, &mut items);
    Library { items, orchestration: None }
}

/// The library of one scope: "repo" with its path, or "global". ikeTerm's own scope is empty until it can make items.
#[tauri::command(async)]
pub fn library_list(app: tauri::AppHandle, scope: String, repo: Option<String>) -> Result<Library, String> {
    use tauri::Manager;
    match (scope.as_str(), repo) {
        ("repo", Some(repo)) => Ok(repo_library(Path::new(&repo), app.path().home_dir().ok().as_deref())),
        ("global", _) => Ok(global_library(&app.path().home_dir().map_err(|e| e.to_string())?)),
        _ => Ok(Library::default()),
    }
}

/// The gate rules the user declared, as the page wrote them (JSON text). They live in ikeTerm's data folder and are
/// never written into a repo.
#[tauri::command(async)]
pub fn gates_load(app: tauri::AppHandle) -> Result<Option<String>, String> {
    Ok(fs::read_to_string(crate::state::data_dir(&app)?.join("gate-rules.json")).ok())
}

// Sync on purpose, like monitors_save: writes keep their order.
#[tauri::command]
pub fn gates_save(app: tauri::AppHandle, json: String) -> Result<(), String> {
    crate::state::write_atomic(&crate::state::data_dir(&app)?.join("gate-rules.json"), &json)
}

/// ikeTerm's own framework (roles, workflows and the per-repo bindings), as the page wrote it (JSON text). It is the
/// same for every repo and is never written into one.
#[tauri::command(async)]
pub fn framework_load(app: tauri::AppHandle) -> Result<Option<String>, String> {
    Ok(fs::read_to_string(crate::state::data_dir(&app)?.join("framework.json")).ok())
}

// Sync on purpose, like monitors_save: writes keep their order.
#[tauri::command]
pub fn framework_save(app: tauri::AppHandle, json: String) -> Result<(), String> {
    crate::state::write_atomic(&crate::state::data_dir(&app)?.join("framework.json"), &json)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("iketerm-library-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn reads_a_workflow_meta_with_joined_strings_quotes_and_nested_phases() {
        let src = r#"export const meta = {
  name: "hba-deliver",
  description:
    "HBA team delivery after Gate 1: build, verify, " +
    'fix until no blocker {or} high finding is left',
  "whenToUse": `Team mode ON. Args: task, risk`,
  phases: [
    { title: "Build", detail: "frontend-engineer and qa-engineer, each with its own files" },
    { title: 'Verify', detail: "qa tiers, code-reviewer [cold] review" },
    // a comment with a } brace
    { title: "Fix" },
  ],
};
const name = "not this";"#;
        let (name, description, when, phases) = workflow_meta(src).unwrap();
        assert_eq!(name, "hba-deliver");
        assert_eq!(description, "HBA team delivery after Gate 1: build, verify, fix until no blocker {or} high finding is left");
        assert_eq!(when.as_deref(), Some("Team mode ON. Args: task, risk"));
        let titles: Vec<_> = phases.iter().map(|p| (p.title.as_str(), p.detail.as_str())).collect();
        assert_eq!(
            titles,
            [("Build", "frontend-engineer and qa-engineer, each with its own files"), ("Verify", "qa tiers, code-reviewer [cold] review"), ("Fix", "")]
        );
        assert!(workflow_meta("const x = 1;").is_none());
    }

    #[test]
    fn reads_front_matter_with_a_folded_description() {
        let text = "---\nname: ticket\ndescription: >\n  Opens a ticket from a PM request.\n  Stops at Gate 1.\nallowed-tools: Read\n---\n\nYou are the EM.";
        assert_eq!(front_matter(text), (Some("ticket".into()), Some("Opens a ticket from a PM request. Stops at Gate 1.".into())));
        assert_eq!(front_matter("# no front matter"), (None, None));
        assert_eq!(first_line(text), "You are the EM.");
    }

    #[test]
    fn a_repo_library_lists_its_items_and_tells_how_it_orchestrates() {
        let repo = temp("repo");
        let c = repo.join(".claude");
        fs::create_dir_all(c.join("workflows")).unwrap();
        fs::write(c.join("workflows/feature.js"), "export const meta = { name: 'feature', description: 'Build a ticket', phases: [{ title: 'Plan' }] };").unwrap();
        fs::write(c.join("workflows/helper.js"), "export const x = 1;").unwrap();
        fs::create_dir_all(c.join("skills/ticket")).unwrap();
        fs::write(c.join("skills/ticket/SKILL.md"), "---\nname: ticket\ndescription: Opens a ticket\n---\n").unwrap();
        fs::create_dir_all(c.join("agents")).unwrap();
        fs::write(c.join("agents/qa.md"), "---\nname: qa-engineer\ndescription: Tests\n---\n").unwrap();
        fs::create_dir_all(c.join("commands")).unwrap();
        fs::write(c.join("commands/team.md"), "---\ndescription: PM only\ndisable-model-invocation: true\n---\nbody").unwrap();
        fs::write(repo.join("CLAUDE.md"), "# Repo\n\nThe EM is the lead.").unwrap();
        fs::create_dir_all(repo.join(".framework/rules")).unwrap();
        fs::write(repo.join(".framework/rules/git.md"), "# Git\nOne worktree per session.").unwrap();
        let lib = repo_library(&repo, None);
        let got: Vec<_> = lib.items.iter().map(|i| (i.kind, i.name.as_str(), i.description.as_str())).collect();
        assert_eq!(
            got,
            [
                ("workflow", "feature", "Build a ticket"),
                ("skill", "ticket", "Opens a ticket"),
                ("command", "/team", "PM only"),
                ("agent", "qa-engineer", "Tests"),
                ("rule", "CLAUDE.md", "The EM is the lead."),
                ("rule", "git.md", "One worktree per session."),
            ]
        );
        assert_eq!(lib.orchestration.unwrap().signals, ["/team chỉ người gõ"]);
        let _ = fs::remove_dir_all(&repo);
    }

    #[test]
    fn mcp_servers_list_their_transport_and_never_a_command_url_or_secret() {
        let home = temp("mcp-home");
        let repo = temp("mcp-repo");
        fs::write(
            home.join(".claude.json"),
            format!(
                r#"{{"mcpServers":{{"figma":{{"type":"http","url":"https://secret.example","headers":{{"Authorization":"secret"}}}}}},
                    "projects":{{"{}":{{"mcpServers":{{"gitlab":{{"command":"npx","args":["secret-arg"],"env":{{"TOKEN":"secret"}}}}}}}}}}}}"#,
                repo.display()
            ),
        )
        .unwrap();
        fs::write(repo.join(".mcp.json"), r#"{"mcpServers":{"playwright":{"command":"npx","args":["@playwright/mcp"]}}}"#).unwrap();
        let global = global_library(&home);
        assert_eq!(global.items.iter().map(|i| (i.kind, i.name.as_str(), i.description.as_str())).collect::<Vec<_>>(), [("mcp", "figma", "http")]);
        let lib = repo_library(&repo, Some(&home));
        let got: Vec<_> = lib.items.iter().filter(|i| i.kind == "mcp").map(|i| (i.name.as_str(), i.description.as_str())).collect();
        assert_eq!(got, [("playwright", "stdio"), ("gitlab", "stdio")]);
        assert!(!format!("{global:?}{lib:?}").contains("secret"));
        let _ = fs::remove_dir_all(&home);
        let _ = fs::remove_dir_all(&repo);
    }

    #[test]
    fn hooks_on_workflow_or_prompts_mark_a_repo_as_orchestrating_itself_and_a_plain_repo_does_not() {
        // a framework's own file names prove nothing: only the hooks and the person-only commands count
        let named = temp("named");
        fs::create_dir_all(named.join(".hba-agents")).unwrap();
        fs::write(named.join("LES-AGENT.md"), "# LES").unwrap();
        assert!(orchestration(&named).is_none());
        let hooks = temp("hooks");
        fs::create_dir_all(hooks.join(".claude")).unwrap();
        fs::write(hooks.join(".claude/settings.json"), r#"{"hooks":{"PreToolUse":[{"matcher":"Bash|Workflow","hooks":[]}],"Stop":[{"hooks":[]}]}}"#).unwrap();
        assert_eq!(orchestration(&hooks).unwrap().signals, ["hook PreToolUse Bash|Workflow"]);
        let plain = temp("plain");
        fs::create_dir_all(plain.join(".claude")).unwrap();
        fs::write(plain.join(".claude/settings.json"), r#"{"hooks":{"PreToolUse":[{"matcher":"Bash","hooks":[]}]}}"#).unwrap();
        assert!(orchestration(&plain).is_none());
        for d in [named, hooks, plain] {
            let _ = fs::remove_dir_all(d);
        }
    }
}

/// Reads real repos named in IKETERM_LIBRARY_REPOS (colon separated). Run: `cargo test real_library -- --ignored --nocapture`.
#[cfg(test)]
#[test]
#[ignore]
fn real_library_reads_the_repos_on_this_machine() {
    for repo in std::env::var("IKETERM_LIBRARY_REPOS").unwrap_or_default().split(':').filter(|r| !r.is_empty()) {
        let lib = repo_library(Path::new(repo), None);
        println!("== {repo}: {:?}", lib.orchestration);
        for i in &lib.items {
            println!("  {:8} {:28} {} | {:?} | {}", i.kind, i.name, i.description.chars().take(60).collect::<String>(), i.when_to_use.as_deref().map(|w| w.chars().take(40).collect::<String>()), i.phases.iter().map(|p| p.title.as_str()).collect::<Vec<_>>().join(">"));
        }
    }
}
