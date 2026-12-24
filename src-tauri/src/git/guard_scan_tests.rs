//! IKE-399 (AC10): the places that start git, that act for a press, and that start the guard are these and no others. A new one fails here
//! until it is added on purpose.

use std::path::Path;

/// Every source file of the crate that is not a test file, with its test module cut off.
fn sources() -> Vec<(String, String)> {
    fn walk(dir: &Path, root: &Path, out: &mut Vec<(String, String)>) {
        for entry in std::fs::read_dir(dir).unwrap().flatten() {
            let path = entry.path();
            if path.is_dir() {
                walk(&path, root, out);
                continue;
            }
            let name = path.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/");
            let file = name.rsplit('/').next().unwrap_or("");
            if !name.ends_with(".rs") || file.ends_with("tests.rs") || name.contains("/tests/") {
                continue;
            }
            let text = std::fs::read_to_string(&path).unwrap().replace("\r\n", "\n");
            // a test module sits at the end of its file
            let end = text.match_indices("\n#[cfg(").find(|(i, _)| text[*i + 1..].lines().nth(1).is_some_and(|l| l.starts_with("mod ") && l.ends_with('{'))).map_or(text.len(), |(i, _)| i);
            out.push((name, text[..end].to_owned()));
        }
    }
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut out = vec![];
    walk(&root, &root, &mut out);
    out.sort();
    out
}

/// The files in which `needle` is written, comments aside, each with how often.
fn count(needles: &[&str]) -> Vec<(String, usize)> {
    sources()
        .into_iter()
        .map(|(name, text)| (name, text.lines().filter(|l| !l.trim_start().starts_with("//")).map(|l| needles.iter().map(|n| l.matches(n).count()).sum::<usize>()).sum::<usize>()))
        .filter(|(_, n)| *n > 0)
        .collect()
}

fn files(found: Vec<(String, usize)>) -> Vec<String> {
    found.into_iter().map(|(name, _)| name).collect()
}

#[test]
fn git_is_started_from_these_files_only() {
    // the guard's builder, the host's hardened reads and push, the clone of an extension, one config read of the fence
    let allowed = ["extensions.rs", "git/hardened.rs", "git/mod.rs", "host/runtime/claude/sandbox.rs"];
    assert_eq!(files(count(&["new(\"git\")", "command(\"git\")", "program(\"git\")"])), allowed);
    // and the builder, which every module under `git` can name, is called by the guard alone
    let callers: Vec<String> = sources().into_iter().filter(|(name, text)| text.lines().any(|l| calls_the_builder(l, name.starts_with("git/")))).map(|(name, _)| name).collect();
    assert_eq!(callers, ["git/guard.rs"]);
    let renamed = |l: &str| l.trim_start().starts_with("use ") && l.contains("command as ");
    assert!(!sources().iter().any(|(_, text)| text.lines().any(renamed)));
}

/// Whether `line` calls `git::command`, by its path, or (`inside` the `git` module) by a shorter name.
fn calls_the_builder(line: &str, inside: bool) -> bool {
    !line.trim_start().starts_with("//")
        && line.match_indices("command(").any(|(i, _)| {
            let before = &line[..i];
            if before.ends_with("::") {
                return before.ends_with("git::") || inside && (before.ends_with("super::") || before.ends_with("self::"));
            }
            inside && !before.ends_with("fn ") && !before.ends_with(|c: char| c.is_alphanumeric() || c == '_' || c == '.')
        })
}

#[test]
fn a_press_is_written_at_these_calls_only() {
    let found = count(&["press(", "press_env(", "Who::Press"]);
    // `guard.rs`: what a page's `auto: false` says. `mod.rs`: the two helpers.
    let want = [("branches", 10), ("commit", 12), ("guard", 1), ("history", 2), ("mod", 4), ("rebase", 13), ("stash", 3), ("worktrees", 5)];
    let want: Vec<(String, usize)> = want.into_iter().map(|(f, n)| (format!("git/{f}.rs"), n)).collect();
    assert_eq!(found, want);
    assert!(count(&["press as ", "press_env as "]).is_empty());
}

#[test]
fn every_process_that_starts_git_starts_the_guard_first() {
    let sources = sources();
    let body = |file: &str, head: &str| {
        let text = &sources.iter().find(|(name, _)| name == file).unwrap_or_else(|| panic!("{file}")).1;
        let from = text.find(head).unwrap_or_else(|| panic!("{head} in {file}"));
        text[from..].split("\n}\n").next().unwrap_or("").to_owned()
    };
    // the app, `--host` and `iketerm-host run`, the hook of a Claude tab
    for (file, head, call) in [("lib.rs", "pub fn run() {", "git::guard::start_app()"), ("host/lifecycle.rs", "pub fn run_cli(", "git::guard::start("), ("primary.rs", "pub fn hook(", "guard::start_app()")] {
        assert!(body(file, head).contains(call), "{file}: {head}");
    }
    // the two programs of the crate reach git through those only
    assert_eq!(files(count(&["fn main("])), ["bin/iketerm-host.rs", "main.rs"]);
}
