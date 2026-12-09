//! What the bot may read (IKE-258). The tools are Read, Grep and Glob, nothing else: no Bash, no edit, no web. They work only inside the
//! folders given, and `--permission-mode dontAsk` makes the tool, not the model, refuse any other path. Both bots (the app's and the phone's)
//! build their `claude -p` arguments here.

use std::path::{Path, PathBuf};

/// Files whose content the bot is never shown, by name. The tools refuse them. A list of names is no guarantee: a secret in a file with
/// another name can be read, which is why the bot is also told never to repeat one.
const DENY: &[&str] = &["**/.env*", "**/*.pem", "**/*.key", "**/*.p12", "**/id_*", "**/credentials*", "**/secrets*", "**/.npmrc", "**/.netrc"];

/// `args` with its `--tools ""` pair replaced by the read tools on `repos`, and the folder `claude` is to run in: the first of `repos` that
/// is a folder, the others added. With no such folder, `args` stays as it is (no tools) and the folder is `None`.
pub fn with_read_tools(args: &[&str], repos: &[String]) -> (Vec<String>, Option<PathBuf>) {
    let dirs: Vec<&String> = repos.iter().filter(|r| Path::new(r.as_str()).is_absolute() && Path::new(r.as_str()).is_dir()).collect();
    let Some(first) = dirs.first() else { return (args.iter().map(|a| a.to_string()).collect(), None) };
    let mut read: Vec<String> = vec!["--tools".into(), "Read,Grep,Glob".into(), "--permission-mode".into(), "dontAsk".into(), "--disallowedTools".into()];
    read.extend(DENY.iter().map(|p| format!("Read({p})")));
    for d in &dirs[1..] {
        read.extend(["--add-dir".into(), d.to_string()]);
    }
    let mut out = vec![];
    let mut i = 0;
    while i < args.len() {
        if args[i] == "--tools" && args.get(i + 1) == Some(&"") {
            out.extend(read.clone());
            i += 2;
        } else {
            out.push(args[i].to_string());
            i += 1;
        }
    }
    (out, Some(PathBuf::from(first.as_str())))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_read_tools_replace_the_empty_tool_list_and_only_for_folders_that_exist() {
        let base = ["-p", "--tools", "", "--system-prompt", "S"];
        let d = std::env::temp_dir();
        let (args, cwd) = with_read_tools(&base, &[d.to_string_lossy().into(), "/no/such/folder".into(), "relative".into()]);
        assert_eq!(cwd, Some(d.clone()));
        let at = args.iter().position(|a| a == "--tools").unwrap();
        assert_eq!(args[at + 1], "Read,Grep,Glob");
        assert!(args.contains(&"dontAsk".into()) && args.contains(&"Read(**/.env*)".into()));
        assert!(!args.contains(&"--add-dir".into()), "a folder that is not there is not added");
        assert_eq!(&args[args.len() - 2..], ["--system-prompt", "S"], "the rest is untouched, in order");
        let (kept, none) = with_read_tools(&base, &["/no/such/folder".into()]);
        assert_eq!((kept, none), (base.iter().map(|a| a.to_string()).collect::<Vec<_>>(), None), "no folder: no tools");
        let two = std::env::temp_dir().join("iketerm-botread-two");
        std::fs::create_dir_all(&two).unwrap();
        let (args, _) = with_read_tools(&base, &[d.to_string_lossy().into(), two.to_string_lossy().into()]);
        let add = args.iter().position(|a| a == "--add-dir").unwrap();
        assert_eq!(args[add + 1], two.to_string_lossy());
    }
}
