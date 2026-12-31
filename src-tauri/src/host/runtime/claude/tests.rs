//! The Claude Code adapter (Phase 2 W3): the command, the lines, the process. A real `claude` is only in the one ignored test at the end.
use super::*;

fn launcher() -> Launcher {
    Launcher { program: "claude".into(), lead: vec![] }
}

fn request(prompt: &str) -> RunRequest {
    RunRequest::new("ex-1", &std::env::temp_dir().to_string_lossy(), prompt, RunMode::Headless)
}

// ---- the command ----

#[test]
fn the_command_has_the_flags_of_a_headless_run_and_the_prompt_is_not_in_the_arguments() {
    let spec = build(&launcher(), &request("a private prompt")).unwrap();
    for flag in ["-p", "--output-format", "stream-json", "--verbose", "--session-id", "--permission-mode", "dontAsk"] {
        assert!(spec.args.iter().any(|a| a == flag), "{flag} in {:?}", spec.args);
    }
    assert!(!spec.args.iter().any(|a| a.contains("private")), "the prompt is on stdin, not where `ps` shows it");
    assert_eq!(spec.stdin, "a private prompt");
    for never in ["--bare", "--dangerously-skip-permissions", "--no-session-persistence", "--resume"] {
        assert!(!spec.args.iter().any(|a| a == never), "{never}");
    }
    // the session id is a UUID, a new one each time
    let id = |s: &CommandSpec| s.args[s.args.iter().position(|a| a == "--session-id").unwrap() + 1].clone();
    let (a, b) = (id(&spec), id(&build(&launcher(), &request("x")).unwrap()));
    assert_ne!(a, b);
    assert!(a.len() == 36 && a.as_bytes()[14] == b'4' && a.matches('-').count() == 4, "{a}");
}

#[test]
fn the_hosts_own_instructions_are_added_to_claudes_and_none_are_added_unasked() {
    assert!(!build(&launcher(), &request("p")).unwrap().args.iter().any(|a| a == "--append-system-prompt"));
    let mut req = request("p");
    req.append_system_prompt = Some("propose sub-tasks so".into());
    let a = build(&launcher(), &req).unwrap().args;
    assert_eq!(a[a.iter().position(|x| x == "--append-system-prompt").unwrap() + 1], "propose sub-tasks so");
}

#[test]
fn the_repos_notes_follow_the_prompt_on_stdin_and_never_in_the_arguments() {
    let mut req = request("the prompt");
    req.notes = Some("- PRIVATE-NOTE use pnpm".into());
    let spec = build(&launcher(), &req).unwrap();
    assert!(spec.stdin.starts_with("the prompt") && spec.stdin.contains("- PRIVATE-NOTE use pnpm") && spec.stdin.contains("end of the notes"));
    assert!(!spec.args.iter().any(|a| a.contains("PRIVATE-NOTE")));
    assert_eq!(build(&launcher(), &request("p")).unwrap().stdin, "p");
}

#[test]
fn only_the_users_own_settings_are_read_in_a_headless_run() {
    let args = build(&launcher(), &request("p")).unwrap().args;
    let at = args.iter().position(|a| a == "--setting-sources").expect("--setting-sources");
    assert_eq!(args[at + 1], "user");
}

#[test]
fn a_run_goes_on_with_resume_and_carries_its_model_tools_and_limits() {
    let mut req = request("p");
    req.resume = Some("11111111-2222-3333-4444-555555555555".into());
    req.model = Some("claude-haiku-5-5".into());
    req.effort = Some("low".into());
    req.permissions = Permissions { mode: Some("acceptEdits".into()), allow: vec!["Read".into(), "Bash(git log:*)".into()], deny: vec!["WebFetch".into()] };
    req.limits = Limits { max_turns: Some(7), max_budget_usd: Some(0.5), max_seconds: Some(60) };
    let a = build(&launcher(), &req).unwrap().args;
    let after = |flag: &str| a[a.iter().position(|x| x == flag).unwrap() + 1..].to_vec();
    assert_eq!(after("--resume")[0], "11111111-2222-3333-4444-555555555555");
    assert!(!a.iter().any(|x| x == "--session-id"), "a resumed run keeps its session");
    assert_eq!(after("--model")[0], "claude-haiku-5-5");
    assert_eq!(after("--effort")[0], "low");
    assert!(!build(&launcher(), &request("p")).unwrap().args.iter().any(|x| x == "--effort"), "no effort asked, no flag");
    assert_eq!(after("--permission-mode")[0], "acceptEdits");
    // IKE-335: the bare `Read` is not an argument of `--allowedTools` at any level; the other rules are
    assert_eq!(after("--allowedTools")[0], "Bash(git log:*)");
    assert!(after("--allowedTools")[1].starts_with("--"), "{a:?}");
    assert_eq!(after("--disallowedTools")[0], "WebFetch");
    assert_eq!((after("--max-turns")[0].as_str(), after("--max-budget-usd")[0].as_str()), ("7", "0.5"));
}

#[test]
fn a_schema_goes_to_claude_as_json_schema_and_one_that_is_not_json_is_refused() {
    let mut req = request("p");
    assert!(!build(&launcher(), &req).unwrap().args.iter().any(|a| a == "--json-schema"), "no schema, no flag");
    req.json_schema = Some(crate::host::plan::SCHEMA.into());
    let a = build(&launcher(), &req).unwrap().args;
    assert_eq!(a[a.iter().position(|x| x == "--json-schema").unwrap() + 1], crate::host::plan::SCHEMA);
    assert!(!a.iter().any(|x| x == "--tools"), "a schema alone does not narrow the tools: a step with a schema must be able to edit");
    req.tools_only = true;
    req.permissions.allow = vec!["Read".into()];
    let a = build(&launcher(), &req).unwrap().args;
    assert_eq!(a[a.iter().position(|x| x == "--tools").unwrap() + 1], "Read");
    assert!(a.iter().any(|x| x == "--strict-mcp-config"));
    for bad in ["not json".to_string(), "{".repeat(10), format!("\"{}\"", "x".repeat(16 * 1024))] {
        req.json_schema = Some(bad);
        assert!(matches!(build(&launcher(), &req), Err(RuntimeError::Invalid(_))));
    }
}

/// The names after `flag` up to the next flag.
fn values_of(args: &[String], flag: &str) -> Vec<String> {
    args.iter().position(|x| x == flag).map(|i| args[i + 1..].iter().take_while(|x| !x.starts_with("--")).cloned().collect()).unwrap_or_default()
}

fn words(w: &[&str]) -> Vec<String> {
    w.iter().map(|x| x.to_string()).collect()
}

/// IKE-335 AC3: no Read, Grep or Glob rule, bare or with a path, reaches `--allowedTools`, at the read-only level, at the edit level and
/// for a Grant that names a path; the others stay; a list that is empty after the cut writes no flag; a proposal's `--tools` stays.
#[test]
fn no_read_grep_or_glob_allow_rule_reaches_the_arguments_at_any_level() {
    let levels = [
        ("read-only", None, words(&["Read", "Grep", "Glob"])),
        ("edit", Some("acceptEdits"), words(&["Read", "Grep", "Glob", "Edit", "Write", "Bash(git status:*)"])),
        ("a grant with a path", Some("acceptEdits"), words(&["Read(//x/**)", "Grep(//x)", "Glob(//x/**)", "Bash(ls:*)"])),
    ];
    for (name, mode, allow) in levels {
        let mut req = request("p");
        req.permissions = Permissions { mode: mode.map(String::from), allow: allow.clone(), deny: words(&["WebFetch"]) };
        let a = build(&launcher(), &req).unwrap().args;
        let allowed = values_of(&a, "--allowedTools");
        assert!(allowed.iter().all(|t| sandbox::read_tool(t).is_none()), "{name}: {allowed:?}");
        let kept: Vec<String> = allow.into_iter().filter(|t| sandbox::read_tool(t).is_none()).collect();
        assert_eq!(allowed, kept, "{name}: every other rule stays, in order");
        assert_eq!(a.iter().any(|x| x == "--allowedTools"), !kept.is_empty(), "{name}: an empty list writes no flag");
        assert_eq!(values_of(&a, "--disallowedTools"), ["WebFetch"], "{name}");
    }
    // a proposal's tool list is not a permission: `--tools Read Grep Glob` stays
    let mut req = request("p");
    req.tools_only = true;
    req.permissions.allow = words(&["Read", "Grep", "Glob"]);
    let a = build(&launcher(), &req).unwrap().args;
    assert_eq!(values_of(&a, "--tools"), ["Read", "Grep", "Glob"]);
    assert!(!a.iter().any(|x| x == "--allowedTools"));
    // a name that is not valid is still refused, also one that is cut
    req.permissions.allow = vec!["Read(\u{7})".into()];
    assert!(matches!(build(&launcher(), &req), Err(RuntimeError::Invalid(_))));
}

/// IKE-335 review: Claude Code takes `--allowedTools` and `--disallowedTools` as comma or space separated lists. An entry with a separator
/// outside its parentheses (or parentheses that do not close) is refused, at every level, so a second rule cannot ride in one entry: the grant
/// words and an extension's `Bash(...)` pattern, which pass `plain`, are such entries.
#[test]
fn a_permission_entry_with_a_separator_outside_its_parentheses_is_refused_at_every_level() {
    let bad = ["Bash(a(b),Read(//x/**),c)", "Bash(a(b) Read(//x/**))", "Edit(//x(y)/**)", "Bash((a))", "Bash(a(b)", "Bash(ls),Read(//Users/**)", "Edit Read", "Bash(ls) Read(//x/**)", "Read,Grep", "Bash(ls,Read(//x)", "Bash(ls))", " Read", "Glob(//x/**) "];
    for mode in [None, Some("default"), Some("acceptEdits"), Some("plan")] {
        for entry in bad {
            for (allow, deny) in [(vec![entry.to_string()], vec![]), (vec!["Read".into(), entry.to_string()], vec!["WebFetch".into()])] {
                let mut req = request("p");
                req.permissions = Permissions { mode: mode.map(String::from), allow, deny };
                assert!(matches!(build(&launcher(), &req), Err(RuntimeError::Invalid(_))), "{mode:?} {entry:?}");
            }
            // a deny entry is not judged: a split deny only adds denies
            let mut req = request("p");
            req.permissions = Permissions { mode: mode.map(String::from), allow: vec![], deny: vec![entry.to_string()] };
            assert!(build(&launcher(), &req).is_ok(), "{mode:?} deny {entry:?}");
        }
    }
    // a command pattern an extension may ask for (`workflow::command_pattern`: `Bash(` ... `)`) with a second rule inside it
    let mut req = request("p");
    req.permissions = Permissions { mode: Some("acceptEdits".into()), allow: vec!["Bash(ls),Read(//Users/**)".into()], deny: vec![] };
    assert!(matches!(build(&launcher(), &req), Err(RuntimeError::Invalid(_))));
    // one rule each stays: spaces inside parentheses are the rule's own
    req.permissions.allow = vec!["Bash(git log:*)".into(), "Bash(echo \"a b\")".into(), "mcp__x__y".into(), "Edit(src/**)".into()];
    assert!(build(&launcher(), &req).is_ok());
    // the refusal says the tool only, never the rest of the rule
    let mut req = request("p");
    req.permissions.allow = vec!["Bash(secret-word(b),Read(//x/**))".into()];
    let e = build(&launcher(), &req).unwrap_err().to_string();
    assert!(e.contains("Bash") && !e.contains("secret-word") && !e.contains("//x"), "{e}");
    assert!(sandbox::one_rule("Bash(git log:*)") && sandbox::one_rule("Edit") && !sandbox::one_rule("Bash(a(b))") && !sandbox::one_rule("a)") && !sandbox::one_rule("Bash(a)(b)"));
    // and a split entry is seen by the cut too
    assert_eq!((sandbox::read_tool("Bash(ls),Read(//x)"), sandbox::read_tool("Edit Grep"), sandbox::read_tool("Bash(ls Read)")), (Some("Read"), Some("Grep"), None));
}

/// IKE-335 (measured: an `Edit(//outside/**)` allow rule opens Read, Grep and Glob of that path): a request's allow rule for Edit, MultiEdit or
/// NotebookEdit with a path in parentheses that is not provably inside the run's folder is refused, at every mode, naming the tool and never
/// the path; a bare `Edit` (measured: it opens nothing outside), a relative path and a path of the run's own folder stay.
#[test]
fn an_edit_allow_rule_with_a_path_outside_the_run_folder_is_refused_and_the_run_folder_and_bare_edit_stay() {
    let cwd = std::env::temp_dir().to_string_lossy().into_owned();
    let sibling = format!("//{}-sibling/**", cwd.trim_start_matches('/'));
    let outside = ["Edit(//Users/x-secret/**)", "MultiEdit(//other-secret/**)", "NotebookEdit(//other-secret/a.ipynb)", "Edit(~/x-secret/**)", "Edit(../x-secret/**)", "Edit(src/../../x-secret)", "Edit(/x-secret/**)", "Edit()", "Edit(C:\\x-secret)", &format!("Edit({sibling})"), &format!("Edit(//{}/../x-secret)", cwd.trim_start_matches('/'))];
    for mode in [None, Some("acceptEdits"), Some("plan")] {
        for rule in outside {
            let mut req = request("p");
            req.permissions = Permissions { mode: mode.map(String::from), allow: vec!["Bash(ls:*)".into(), rule.to_string()], deny: vec![] };
            let e = build(&launcher(), &req).err().unwrap_or_else(|| panic!("{mode:?} {rule}: refused"));
            assert!(matches!(&e, RuntimeError::Invalid(m) if (m.contains("Edit") || m.contains("NotebookEdit")) && !m.contains("secret")), "{rule}: {e}");
        }
    }
    // the same rule in a split entry, and in `--tools` mode (a proposal)
    let mut req = request("p");
    req.permissions.allow = vec!["Bash(ls),Edit(//other-secret/**)".into()];
    assert!(build(&launcher(), &req).is_err());
    req.tools_only = true;
    req.permissions.allow = vec!["Edit(//other-secret/**)".into()];
    assert!(build(&launcher(), &req).is_err());
    // kept: bare Edit, relative paths, the run's own folder (written; the real path is accepted too)
    let mut kept = vec!["Edit".to_string(), "MultiEdit".into(), "Edit(src/**)".into(), "Edit(./x.rs)".into(), "NotebookEdit(docs/a.ipynb)".into()];
    if cfg!(unix) {
        kept.push(format!("Edit(//{}/**)", cwd.trim_start_matches('/')));
        kept.push(format!("Edit(//{})", cwd.trim_start_matches('/')));
    }
    let mut req = request("p");
    req.permissions = Permissions { mode: Some("acceptEdits".into()), allow: kept.clone(), deny: vec![] };
    let a = build(&launcher(), &req).unwrap().args;
    assert_eq!(values_of(&a, "--allowedTools"), kept, "every one of them is passed on");
}

/// IKE-335 C1b: a request with no mode, or `default`, runs in `dontAsk`; `acceptEdits`, `plan` and `manual` stay; `auto` and
/// `bypassPermissions` are refused, and a mode Claude Code does not have is too.
#[test]
fn a_run_with_no_mode_or_default_runs_in_dont_ask_and_auto_is_refused() {
    let mode_of = |m: Option<&str>| {
        let mut req = request("p");
        req.permissions.mode = m.map(String::from);
        build(&launcher(), &req).map(|s| values_of(&s.args, "--permission-mode"))
    };
    for m in [None, Some("default"), Some("dontAsk")] {
        assert_eq!(mode_of(m).unwrap(), ["dontAsk"], "{m:?}");
    }
    for m in ["acceptEdits", "plan", "manual"] {
        assert_eq!(mode_of(Some(m)).unwrap(), [m]);
    }
    for m in ["auto", "bypassPermissions", "nothing"] {
        assert!(matches!(mode_of(Some(m)), Err(RuntimeError::Invalid(_))), "{m}");
    }
}

/// IKE-338 A0 (AC40), captured on the code before `check_request` was taken out of `build`: the argument list a request makes, literally. The
/// session id is the one mask; the folder, the PATH and the environment are not part of the list. A request that no Role definition touches
/// must make exactly these arguments after V2-2 (`pinned` unset).
#[test]
fn the_argument_list_of_a_request_is_the_one_it_was_before_agent_definitions_enforced() {
    let masked = |s: &CommandSpec| -> Vec<String> {
        let at = s.args.iter().position(|a| a == "--session-id").expect("--session-id");
        let mut a = s.args.clone();
        assert_eq!(a[at + 1].len(), 36, "a UUID");
        a[at + 1] = "<uuid>".into();
        a
    };
    assert_eq!(
        masked(&build(&launcher(), &request("p")).unwrap()),
        words(&["-p", "--output-format", "stream-json", "--verbose", "--setting-sources", "user", "--session-id", "<uuid>", "--permission-mode", "dontAsk", "--strict-mcp-config"])
    );
    let mut req = request("p");
    req.model = Some("claude-haiku-5-5".into());
    req.effort = Some("high".into());
    req.permissions = Permissions { mode: Some("acceptEdits".into()), allow: words(&["Read", "Edit", "Bash(git status:*)"]), deny: words(&["WebFetch"]) };
    req.json_schema = Some(r#"{"type":"object"}"#.into());
    req.agent = Some("reviewer".into());
    req.append_system_prompt = Some("more".into());
    req.mcp_config = Some(r#"{"mcpServers":{}}"#.into());
    req.limits.max_turns = Some(7);
    req.limits.max_budget_usd = Some(1.5);
    let mut spec = build(&launcher(), &req).unwrap();
    let at = spec.args.iter().position(|a| a == "--session-id").unwrap();
    spec.args[at + 1] = "<uuid>".into();
    assert_eq!(
        spec.args,
        words(&[
            "-p", "--output-format", "stream-json", "--verbose", "--setting-sources", "user", "--session-id", "<uuid>", "--model", "claude-haiku-5-5", "--effort", "high", "--permission-mode", "acceptEdits", "--allowedTools", "Edit", "Bash(git status:*)", "--disallowedTools", "WebFetch", "--json-schema", r#"{"type":"object"}"#, "--agent", "reviewer", "--append-system-prompt", "more", "--mcp-config", r#"{"mcpServers":{}}"#, "--strict-mcp-config", "--max-turns", "7", "--max-budget-usd", "1.5",
        ])
    );
    req.resume = Some("abcdefgh-1".into());
    let a = build(&launcher(), &req).unwrap().args;
    assert_eq!(a[a.iter().position(|x| x == "--resume").unwrap() + 1], "abcdefgh-1");
    assert!(!a.iter().any(|x| x == "--session-id"));
}

/// IKE-338 A0 (AC40): the text of every refusal that `check_request` takes over from `build`, literally, in both languages (the tests run in
/// the language the process has; `tr` picks the pair's side). The first refusal is the same when a request has two (model, then mode, then
/// the tools one by one: allow words, then deny words).
#[test]
fn the_texts_of_the_refusals_of_a_request_are_the_ones_they_were_before_the_check_was_shared() {
    use crate::lang::tr;
    let refused = |model: Option<&str>, mode: Option<&str>, allow: &[&str], deny: &[&str]| -> String {
        let mut req = request("p");
        req.model = model.map(String::from);
        req.permissions = Permissions { mode: mode.map(String::from), allow: words(allow), deny: words(deny) };
        match build(&launcher(), &req) {
            Err(RuntimeError::Invalid(m)) => m,
            other => panic!("{model:?} {mode:?} {allow:?} {deny:?}: {other:?}"),
        }
    };
    assert_eq!(refused(Some("bad model"), None, &[], &[]), "the model is not valid");
    assert_eq!(refused(Some("-x"), None, &[], &[]), "the model is not valid");
    assert_eq!(refused(None, Some("bypassPermissions"), &[], &[]), "a run does not bypass permissions");
    assert_eq!(refused(None, Some("auto"), &[], &[]), tr("lần chạy không dùng chế độ tự duyệt", "a run does not use the automatic approval mode"));
    assert_eq!(refused(None, Some("nothing"), &[], &[]), "permission mode \"nothing\" is not one Claude Code has");
    assert_eq!(refused(None, None, &["Read(\u{7})"], &[]), "a tool name is not valid");
    assert_eq!(refused(None, None, &[], &["-x"]), "a tool name is not valid");
    assert_eq!(
        refused(None, None, &["Edit(//other-secret/**)"], &[]),
        tr("một quy tắc cho phép Edit có đường dẫn ngoài thư mục lần chạy", "an allow rule for Edit names a path outside the run's folder")
    );
    assert_eq!(
        refused(None, None, &["Bash(a(b),Read(//x/**),c)"], &[]),
        tr(
            "một quy tắc quyền (Bash) không có dấu phẩy, khoảng trắng ngoài ngoặc hay ngoặc lồng, và ngoặc phải đóng đủ",
            "a permission rule (Bash) has no comma or space outside its parentheses and no nested parentheses, and its parentheses close"
        )
    );
    // two faults: the first in the order of the checks
    assert_eq!(refused(Some("bad model"), Some("auto"), &["Read(\u{7})"], &[]), "the model is not valid");
    assert_eq!(refused(None, Some("auto"), &["Read(\u{7})"], &[]), tr("lần chạy không dùng chế độ tự duyệt", "a run does not use the automatic approval mode"));
    assert_eq!(refused(None, None, &["Read(\u{7})", "Edit(//x/**)"], &[]), "a tool name is not valid");
    assert_eq!(refused(None, None, &["Edit(//x/**)", "Bash(a),x"], &[]), tr("một quy tắc cho phép Edit có đường dẫn ngoài thư mục lần chạy", "an allow rule for Edit names a path outside the run's folder"));
    // the effort is judged after the model and before the mode and the tools
    let effort_refused = |model: Option<&str>, mode: Option<&str>, allow: &[&str]| -> String {
        let mut req = request("p");
        req.model = model.map(String::from);
        req.effort = Some("not valid!".into());
        req.permissions = Permissions { mode: mode.map(String::from), allow: words(allow), deny: vec![] };
        match build(&launcher(), &req) {
            Err(RuntimeError::Invalid(m)) => m,
            other => panic!("{other:?}"),
        }
    };
    assert_eq!(effort_refused(None, None, &[]), "the effort is not valid");
    assert_eq!(effort_refused(Some("bad model"), None, &[]), "the model is not valid");
    assert_eq!(effort_refused(None, Some("auto"), &[]), "the effort is not valid");
    assert_eq!(effort_refused(None, None, &["Read(\u{7})"]), "the effort is not valid");
    assert_eq!(refused(None, None, &["Bash(a),x"], &["-x"]), tr("một quy tắc quyền (Bash) không có dấu phẩy, khoảng trắng ngoài ngoặc hay ngoặc lồng, và ngoặc phải đóng đủ", "a permission rule (Bash) has no comma or space outside its parentheses and no nested parentheses, and its parentheses close"));
}

/// IKE-335 AC8: `--strict-mcp-config` once, after the `tools_only` / `mcp_config` branch, for a step run, a plain run and a proposal; with the
/// request's own config it is the one `--mcp-config`; a proposal that carries a config still gets none.
#[test]
fn strict_mcp_config_is_in_every_headless_run_once_and_a_proposal_gets_no_mcp_config() {
    const MCP: &str = r#"{"mcpServers":{"t":{"type":"http","url":"https://x.example.com"}}}"#;
    let count = |a: &[String], f: &str| a.iter().filter(|x| *x == f).count();
    let plain = request("p");
    let mut step = request("p");
    step.mcp_config = Some(MCP.into());
    let mut proposal = request("p");
    proposal.tools_only = true;
    proposal.permissions.allow = words(&["Read"]);
    let mut proposal_with = proposal.clone();
    proposal_with.mcp_config = Some(MCP.into());
    for (name, req, mcp) in [("plain", &plain, 0), ("step", &step, 1), ("proposal", &proposal, 0), ("proposal with a config", &proposal_with, 0)] {
        let a = build(&launcher(), req).unwrap().args;
        assert_eq!(count(&a, "--strict-mcp-config"), 1, "{name}: {a:?}");
        assert_eq!(count(&a, "--mcp-config"), mcp, "{name}: {a:?}");
        // after the branch: the flag is the last of its group, and the request's own config is right before it
        let i = a.iter().position(|x| x == "--strict-mcp-config").unwrap();
        if mcp == 1 {
            assert_eq!(a[i - 1], MCP, "the config sits right before the flag");
        }
    }
}

/// What the stand-in of `npm_style_claude` was given as `--settings`, read while the run had it.
fn settings_given(out: &Path) -> Value {
    serde_json::from_str(&std::fs::read_to_string(format!("{}.settings", out.display())).unwrap()).unwrap()
}

/// IKE-335 AC15: a `--settings` over 64 KiB goes by file (every system), a small one inline (except on Windows).
#[test]
fn a_settings_value_over_64_kib_goes_by_file_on_every_system() {
    let args = |n: usize| vec!["claude".to_string(), "--settings".into(), format!("{{\"x\":\"{}\"}}", "a".repeat(n))];
    assert!(sandbox::needs_file(&args(64 * 1024 + 1)));
    assert_eq!(sandbox::needs_file(&args(100)), cfg!(windows));
    assert!(!sandbox::needs_file(&words(&["claude"])) || cfg!(windows), "no --settings, nothing to spill");
}

/// IKE-335 AC15, through a real start: a data folder of the host with a thousand files makes rules over 64 KiB, and the run's `--settings`
/// is the file of the run on every system, gone when the run ended.
#[test]
fn a_run_whose_rules_pass_64_kib_gets_its_settings_by_file() {
    let d = std::env::temp_dir().join(format!("ikc-spill-big-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    let data = d.join("data");
    let home = std::env::temp_dir().join(format!("ikc-big-home-{}", std::process::id()));
    std::fs::create_dir_all(&data).unwrap();
    std::fs::create_dir_all(&home).unwrap();
    for i in 0..1000 {
        std::fs::write(data.join(format!("file-with-a-long-name-so-the-rules-are-many-{i}")), "x").unwrap();
    }
    sandbox::home_for_tests(&data, Some(std::fs::canonicalize(&home).unwrap()));
    let (program, out) = npm_style_claude(&d);
    let runs = data.join("runs");
    let adapter = ClaudeAdapter::with_launcher(Launcher { program, lead: vec![] }, Some(runs.clone())).with_data_dir(data.clone());
    struct Ended(std::sync::atomic::AtomicBool);
    impl RunSink for Ended {
        fn event(&self, e: RunEvent) {
            if matches!(e, RunEvent::Finished { .. }) {
                self.0.store(true, std::sync::atomic::Ordering::SeqCst);
            }
        }
    }
    let sink = Arc::new(Ended(Default::default()));
    let mut registry = Registry::new();
    registry.register(Arc::new(adapter));
    registry.start("claude", RunRequest::new("ex-big", &d.to_string_lossy(), "p", RunMode::Headless), sink.clone()).unwrap();
    let end = Instant::now() + Duration::from_secs(60);
    while !sink.0.load(std::sync::atomic::Ordering::SeqCst) {
        assert!(Instant::now() < end, "the run did not end");
        std::thread::sleep(Duration::from_millis(50));
    }
    let got: Vec<String> = serde_json::from_str(&std::fs::read_to_string(&out).unwrap()).unwrap();
    let value = &got[got.iter().rposition(|a| a == "--settings").expect("--settings") + 1];
    assert_eq!(Path::new(value), settings_path(&runs, "ex-big"), "a guard over 64 KiB is named by its file");
    assert!(!Path::new(value).exists(), "gone when the run ended");
    sandbox::home_for_tests(&data, None);
    let _ = std::fs::remove_dir_all(&d);
    let _ = std::fs::remove_dir_all(&home);
}

#[test]
fn a_plan_schema_reaches_an_npm_installed_claude_as_written() {
    let d = std::env::temp_dir().join(format!("ikc-argv-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    let (program, out) = npm_style_claude(&d);
    let mut req = RunRequest::new("ex-argv", &d.to_string_lossy(), "p", RunMode::Headless);
    req.json_schema = Some(crate::host::plan::SCHEMA.into());
    let spec = build(&Launcher { program, lead: vec![] }, &req).unwrap();
    let mut agent = start_process(&spec, envallow::clean_env(std::env::vars_os(), &[], cfg!(windows)).env, false).unwrap();
    let child = agent.child();
    drop(child.stdin.take());
    assert!(child.wait().unwrap().success());
    let got: Vec<String> = serde_json::from_str(&std::fs::read_to_string(&out).unwrap()).unwrap();
    assert_eq!(got, spec.args, "every argument, the schema with its quotes among them, arrives unchanged");
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_host_whose_check_failed_confirms_nothing() {
    let adapter = ClaudeAdapter::with_launcher(launcher(), None).with_check(false);
    assert!(!adapter.confirms_ends());
    assert_eq!(adapter.gone("ex-1"), Gone::NotSure);
    // and no system but macOS confirms
    #[cfg(not(target_os = "macos"))]
    assert!(!ClaudeAdapter::with_launcher(launcher(), None).confirms_ends());
}

/// Every text a run can fail with, as the file writes it: only a limit of its own and a missing sign-in are not tried again.
#[test]
fn what_is_worth_trying_again() {
    for (subtype, again) in [("success", true), ("error_max_turns", false), ("error_max_budget_usd", false), ("error_during_execution", true), ("", true), ("error_of_a_new_kind", true)] {
        let line = serde_json::json!({ "type": "result", "subtype": subtype, "is_error": true, "result": "x" }).to_string();
        let Some((Outcome::Failed(text), _)) = Parser::default().line(&line).ended else { panic!("{subtype}: not a failure") };
        assert_eq!(again_helps(&text), again, "{text}");
    }
    for text in [SIGN_IN_ENDED.to_string(), format!("{TOO_LONG} (7200 seconds)"), format!("{NOT_SIGNED_IN} (exit code 1)")] {
        assert!(!again_helps(&text), "{text}");
    }
    for text in ["claude exited with code 1 before it answered", "claude was stopped before it answered", "the runtime ended without saying how the run ended"] {
        assert!(again_helps(text), "{text}");
    }
}

/// The host's settings reach an npm `claude` whole (IKE-227): on Windows, where the tools' rules pass the 8191 characters cmd.exe takes,
/// they go by a file that is gone when the run ends; elsewhere inline.
#[test]
fn a_host_runs_settings_reach_an_npm_installed_claude() {
    let d = std::env::temp_dir().join(format!("ikc-spill-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    let data = d.join("data");
    std::fs::create_dir_all(&data).unwrap();
    // a temporary home (through the seam): the machine's own home holds ikeTerm folders whose rules alone pass 64 KiB
    let home = std::env::temp_dir().join(format!("ikc-spill-home-{}", std::process::id()));
    std::fs::create_dir_all(&home).unwrap();
    sandbox::home_for_tests(&data, Some(std::fs::canonicalize(&home).unwrap()));
    let (program, out) = npm_style_claude(&d);
    let runs = data.join("runs");
    let adapter = ClaudeAdapter::with_launcher(Launcher { program, lead: vec![] }, Some(runs.clone())).with_data_dir(data.clone());
    struct Ended(std::sync::atomic::AtomicBool);
    impl RunSink for Ended {
        fn event(&self, e: RunEvent) {
            if matches!(e, RunEvent::Finished { .. }) {
                self.0.store(true, std::sync::atomic::Ordering::SeqCst);
            }
        }
    }
    let sink = Arc::new(Ended(Default::default()));
    let mut registry = Registry::new();
    registry.register(Arc::new(adapter));
    registry.start("claude", RunRequest::new("ex-spill", &d.to_string_lossy(), "p", RunMode::Headless), sink.clone()).unwrap();
    let end = Instant::now() + Duration::from_secs(60);
    while !sink.0.load(std::sync::atomic::Ordering::SeqCst) {
        assert!(Instant::now() < end, "the run did not end");
        std::thread::sleep(Duration::from_millis(50));
    }
    let got: Vec<String> = serde_json::from_str(&std::fs::read_to_string(&out).unwrap()).unwrap();
    let value = &got[got.iter().rposition(|a| a == "--settings").expect("--settings") + 1];
    // inline or by file (`sandbox::needs_file`): a file is the run's, and gone when the run ended
    if !value.starts_with('{') {
        assert_eq!(Path::new(value), settings_path(&runs, "ex-spill"));
        assert!(!Path::new(value).exists(), "gone when the run ended");
    }
    let v = settings_given(&out);
    assert!(v["sandbox"].is_object() && v["permissions"]["deny"].to_string().contains("Read(//"), "{v}");
    assert!(v["permissions"]["allow"].to_string().contains("Read(//"), "the run's own folder is an allow rule in the settings: {v}");
    sandbox::home_for_tests(&data, None);
    let _ = std::fs::remove_dir_all(&d);
    let _ = std::fs::remove_dir_all(&home);
}

/// V3-4 AC134 (D7): a run that must be fenced is refused at a reading of no fence, and its settings ask Claude to refuse Bash where the sandbox
/// does not start. Nothing else of "fenced runs only" applies: an account whose own settings widen the fence still runs. Claude is not run.
#[test]
fn a_run_that_must_be_fenced_is_refused_without_a_fence_and_asks_claude_to_refuse_bash_without_a_sandbox() {
    let d = std::env::temp_dir().join(format!("ikc-must-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    // beside the data and the account: a run folder that holds either is refused (the account's secrets, on Linux)
    let (data, account, run) = (d.join("data"), d.join("account"), d.join("run"));
    std::fs::create_dir_all(&run).unwrap();
    let home = std::env::temp_dir().join(format!("ikc-must-home-{}", std::process::id()));
    std::fs::create_dir_all(&data).unwrap();
    std::fs::create_dir_all(&account).unwrap();
    std::fs::create_dir_all(&home).unwrap();
    std::fs::write(account.join("settings.json"), r#"{"sandbox":{"excludedCommands":["git"]}}"#).unwrap();
    sandbox::home_for_tests(&data, Some(std::fs::canonicalize(&home).unwrap()));
    let (program, out) = npm_style_claude(&d);
    let adapter = ClaudeAdapter::with_launcher(Launcher { program, lead: vec![] }, Some(data.join("runs"))).with_data_dir(data.clone());
    struct Ended(std::sync::atomic::AtomicBool);
    impl RunSink for Ended {
        fn event(&self, e: RunEvent) {
            if matches!(e, RunEvent::Finished { .. }) {
                self.0.store(true, std::sync::atomic::Ordering::SeqCst);
            }
        }
    }
    let mut registry = Registry::new();
    registry.register(Arc::new(adapter));
    let request = |id: &str, must: bool| {
        let mut r = RunRequest::new(id, &run.to_string_lossy(), "p", RunMode::Headless);
        r.account = Some(account.to_string_lossy().into_owned());
        r.must_fence = must;
        r
    };

    sandbox::reading_for_tests(&data, Some(Some("bubblewrap")), false);
    let e = registry.start("claude", request("ex-no-fence", true), Arc::new(Ended(Default::default()))).err().expect("no fence, no run");
    assert!(e.to_string().contains("cần hàng rào") || e.to_string().contains("needs a fence"), "{e}");

    sandbox::reading_for_tests(&data, Some(None), true);
    for (id, must) in [("ex-must", true), ("ex-plain", false)] {
        let sink = Arc::new(Ended(Default::default()));
        registry.start("claude", request(id, must), sink.clone()).unwrap_or_else(|e| panic!("{id} starts with a widening account: {e}"));
        let end = Instant::now() + Duration::from_secs(60);
        while !sink.0.load(std::sync::atomic::Ordering::SeqCst) {
            assert!(Instant::now() < end, "the run did not end");
            std::thread::sleep(Duration::from_millis(50));
        }
        let v = settings_given(&out);
        assert_eq!(v["sandbox"]["failIfUnavailable"], must, "{id}: {v}");
    }
    sandbox::reading_for_tests(&data, None, false);
    sandbox::home_for_tests(&data, None);
    let _ = std::fs::remove_dir_all(&d);
    let _ = std::fs::remove_dir_all(&home);
}

#[test]
fn a_repo_agent_goes_to_claude_by_name_and_a_name_that_could_be_a_flag_is_refused() {
    let mut req = request("p");
    assert!(!build(&launcher(), &req).unwrap().args.iter().any(|a| a == "--agent"), "no agent, no flag");
    req.agent = Some("reviewer".into());
    let a = build(&launcher(), &req).unwrap().args;
    assert_eq!(a[a.iter().position(|x| x == "--agent").unwrap() + 1], "reviewer");
    for bad in ["", "--dangerously-skip-permissions", "-x", "a\nb"] {
        req.agent = Some(bad.into());
        assert!(matches!(build(&launcher(), &req), Err(RuntimeError::Invalid(_))), "{bad:?}");
    }
}

#[test]
fn an_agent_file_of_the_repo_goes_in_as_json_because_the_settings_of_the_repo_do_not_apply() {
    let d = std::env::temp_dir().join(format!("ikc-agents-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(d.join(".claude/agents")).unwrap();
    std::fs::write(d.join(".claude/agents/reviewer.md"), "---\ndescription: Reviews\nhooks:\n  Stop: x\npermissionMode: bypassPermissions\n---\nYou review.").unwrap();
    let mut req = RunRequest::new("ex-1", &d.to_string_lossy(), "p", RunMode::Headless);
    req.agent = Some("reviewer".into());
    let a = build(&launcher(), &req).unwrap().args;
    let json = &a[a.iter().position(|x| x == "--agents").expect("the file is given to claude") + 1];
    assert_eq!(serde_json::from_str::<serde_json::Value>(json).unwrap(), serde_json::json!({ "reviewer": { "description": "Reviews", "prompt": "You review." } }));
    assert!(a.windows(2).any(|w| w == ["--setting-sources", "user"]) && a.windows(2).any(|w| w == ["--agent", "reviewer"]));
    assert!(!json.contains("hooks") && !json.contains("bypass"), "only a prompt is taken from the repo file");
    // an agent the repo has no file for is asked for by name (a user-level or built-in one)
    req.agent = Some("Explore".into());
    assert!(!build(&launcher(), &req).unwrap().args.iter().any(|x| x == "--agents"));
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_request_that_cannot_be_served_safely_is_refused_before_anything_starts() {
    let bad = |edit: &dyn Fn(&mut RunRequest)| {
        let mut r = request("p");
        edit(&mut r);
        assert!(matches!(build(&launcher(), &r), Err(RuntimeError::Invalid(_))), "{r:?}");
    };
    bad(&|r| r.permissions.mode = Some("bypassPermissions".into()));
    bad(&|r| r.permissions.mode = Some("whatever".into()));
    bad(&|r| r.permissions.allow = vec!["--dangerously-skip-permissions".into()]);
    bad(&|r| r.permissions.deny = vec!["".into()]);
    bad(&|r| r.model = Some("--bare".into()));
    bad(&|r| r.model = Some("a model".into()));
    bad(&|r| r.effort = Some("--bare".into()));
    bad(&|r| r.effort = Some("high; rm".into()));
    bad(&|r| r.effort = Some("".into()));
    bad(&|r| r.resume = Some("short".into()));
    bad(&|r| r.resume = Some("a;rm -rf /".into()));
    bad(&|r| r.cwd = "/no/such/folder/iketerm".into());
    bad(&|r| r.mode = RunMode::Interactive);
    bad(&|r| r.limits.max_budget_usd = Some(-1.0));
    bad(&|r| r.account = Some("-x".into()));
}

#[test]
fn the_environment_is_a_tabs_without_an_api_key_unless_the_request_puts_it_back() {
    let spec = build(&launcher(), &request("p")).unwrap();
    for gone in ["ANTHROPIC_API_KEY", "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT"] {
        assert!(spec.env_remove.iter().any(|k| k == gone), "{gone}");
    }
    assert_eq!(spec.env.get("DISABLE_AUTOUPDATER").map(String::as_str), Some("1"));
    // the PATH of the user's login shell, as a tab has it (a host the app started has a bare one), unless the request sets its own
    // (less a relative entry and one inside the run's folder; Windows has no login shell, so the host's own PATH)
    let tabs = crate::git::hardened::clean_path_var(std::path::Path::new(&request("p").cwd)).and_then(|p| p.into_string().ok());
    assert_eq!(spec.env.get("PATH"), tabs.as_ref());
    let mut own = request("x");
    let mine = if cfg!(windows) { r"C:\mine" } else { "/mine" };
    own.env.insert("PATH".into(), mine.into());
    assert_eq!(build(&launcher(), &own).unwrap().env.get("PATH").map(String::as_str), Some(mine));
    let mut req = request("p");
    req.account = Some("/home/u/.claude-work".into());
    req.env.insert("ANTHROPIC_API_KEY".into(), "sk-test".into());
    req.env.insert("MY".into(), "1".into());
    req.env_remove = vec!["OTHER".into()];
    let spec = build(&launcher(), &req).unwrap();
    assert_eq!(spec.env.get("CLAUDE_CONFIG_DIR").map(String::as_str), Some("/home/u/.claude-work"));
    assert_eq!(spec.env.get("ANTHROPIC_API_KEY").map(String::as_str), Some("sk-test"), "a key the request names is kept");
    assert!(!spec.env_remove.iter().any(|k| k == "ANTHROPIC_API_KEY") && spec.env_remove.iter().any(|k| k == "OTHER"));
}

// ---- the lines ----

const INIT: &str = r#"{"type":"system","subtype":"init","session_id":"s-123","claude_code_version":"2.1.332","model":"claude-haiku-5-5","tools":["Read"]}"#;

fn feed(lines: &[&str]) -> (Vec<RunEvent>, Option<(Outcome, Option<String>)>) {
    let mut p = Parser::default();
    let (mut events, mut ended) = (vec![], None);
    for l in lines {
        let got = p.line(l);
        events.extend(got.events);
        if got.ended.is_some() {
            ended = got.ended;
        }
    }
    (events, ended)
}

#[test]
fn a_run_that_succeeds_is_started_counted_and_ended_with_its_text() {
    let (events, ended) = feed(&[
        INIT,
        r#"{"type":"assistant","message":{"content":[{"type":"text","text":"pong"}]}}"#,
        r#"{"type":"result","subtype":"success","is_error":false,"result":"pong","total_cost_usd":0.0123,"num_turns":2,"session_id":"s-123","permission_denials":[]}"#,
    ]);
    assert_eq!(
        events,
        [
            RunEvent::Started { runtime_session: Some("s-123".into()), version: Some("2.1.332".into()) },
            RunEvent::Said(Said { text: "pong".into(), ..Said::new(SaidKind::Text) }),
            RunEvent::Usage { cost_usd: 0.0123, turns: 2 },
        ]
    );
    assert_eq!(ended, Some((Outcome::Succeeded, Some("pong".into()))));
}

#[test]
fn every_way_claude_ends_a_run_is_one_outcome_with_a_sentence_of_the_adapters_own() {
    for (subtype, want) in [
        ("error_max_turns", "reached the maximum number of turns"),
        ("error_max_budget_usd", "reached the maximum budget"),
        ("error_during_execution", "claude stopped on an error"),
    ] {
        let line = format!(r#"{{"type":"result","subtype":"{subtype}","is_error":true,"result":"text the agent wrote","num_turns":3}}"#);
        let (_, ended) = feed(&[INIT, &line]);
        assert!(matches!(&ended, Some((Outcome::Failed(r), Some(t))) if r == want && t == "text the agent wrote"), "{subtype}: {ended:?}");
    }
    // a subtype it has not met still ends the run, and says so in a word of Claude's, cut short
    let (_, ended) = feed(&[r#"{"type":"result","subtype":"error_new_thing","is_error":true}"#]);
    assert!(matches!(ended, Some((Outcome::Failed(r), None)) if r == "claude reported error_new_thing"));
    let (_, ended) = feed(&[r#"{"type":"result","is_error":true}"#]);
    assert!(matches!(ended, Some((Outcome::Failed(_), None))));
}

#[test]
fn refused_tools_are_told_once_each_from_the_live_message_and_from_the_result() {
    let (events, ended) = feed(&[
        INIT,
        r#"{"type":"system","subtype":"permission_denied","tool_name":"Bash"}"#,
        r#"{"type":"result","subtype":"success","is_error":false,"result":"done","permission_denials":[{"tool_name":"Bash","tool_input":{"command":"rm -rf /secret"}},{"tool_name":"Write","tool_input":{}}]}"#,
    ]);
    let denied: Vec<&str> = events.iter().filter_map(|e| if let RunEvent::ToolDenied { tool } = e { Some(tool.as_str()) } else { None }).collect();
    assert_eq!(denied, ["Bash", "Write"], "once each, the name only");
    assert!(!format!("{events:?}").contains("rm -rf"), "the arguments of a tool never leave the adapter");
    assert!(matches!(ended, Some((Outcome::Succeeded, _))));
}

#[test]
fn a_usage_limit_is_told_as_a_limit_by_the_event_and_by_the_message_alone() {
    let (events, ended) = feed(&[
        INIT,
        r#"{"type":"rate_limit_event","rate_limit_info":{"status":"allowed_warning","utilization":0.9}}"#,
        r#"{"type":"rate_limit_event","rate_limit_info":{"status":"rejected","rateLimitType":"five_hour","resetsAt":1790000000}}"#,
        r#"{"type":"result","subtype":"success","is_error":true,"result":"anything"}"#,
    ]);
    assert!(events.contains(&RunEvent::Limit { kind: "five_hour".into(), resets_at: Some("1790000000".into()) }));
    assert_eq!(events.iter().filter(|e| matches!(e, RunEvent::Limit { .. })).count(), 1, "a warning is not a limit");
    assert!(matches!(ended, Some((Outcome::LimitReached, _))));
    // no event, only the message Claude Code prints
    let (events, ended) = feed(&[r#"{"type":"result","subtype":"success","is_error":true,"result":"You've hit your session limit · resets 3:45pm"}"#]);
    assert_eq!(events, [RunEvent::Limit { kind: "session".into(), resets_at: Some("3:45pm".into()) }]);
    assert!(matches!(ended, Some((Outcome::LimitReached, _))));
    let (events, _) = feed(&[r#"{"type":"result","is_error":true,"result":"You've hit your weekly limit · resets Mon 9:00am"}"#]);
    assert_eq!(events, [RunEvent::Limit { kind: "weekly".into(), resets_at: Some("Mon 9:00am".into()) }]);
    // a good answer that quotes the message is an answer, and what it says after "resets" is short and plain
    let (events, ended) = feed(&[r#"{"type":"result","subtype":"success","is_error":false,"result":"You've hit your session limit · resets 3:45pm"}"#]);
    assert!(events.is_empty() && matches!(ended, Some((Outcome::Succeeded, _))), "{events:?} {ended:?}");
    let (events, _) = feed(&[&format!(r#"{{"type":"result","is_error":true,"result":"You've hit your session limit · resets {}\u0007x"}}"#, "z".repeat(100))]);
    assert!(matches!(&events[0], RunEvent::Limit { resets_at: Some(r), .. } if r.len() == 40 && !r.contains('\u{7}')), "{events:?}");
    // a result that says success and is an error is not "success"
    let (_, ended) = feed(&[r#"{"type":"result","subtype":"success","is_error":true,"result":"boom"}"#]);
    assert!(matches!(&ended, Some((Outcome::Failed(r), _)) if !r.contains("success")), "{ended:?}");
}

#[test]
fn an_ended_sign_in_is_a_failure_in_one_fixed_text_and_the_result_keeps_the_reason() {
    for said in [
        "Failed to authenticate: OAuth session expired and could not be refreshed",
        "Failed to authenticate: this login reached its time limit and cannot be renewed",
    ] {
        for head in [r#""subtype":"success","is_error":true"#, r#""subtype":"error_during_execution","is_error":true"#] {
            let (events, ended) = feed(&[INIT, &format!(r#"{{"type":"result",{head},"result":"{said}"}}"#)]);
            assert_eq!(ended, Some((Outcome::Failed("claude: the sign-in has ended".into()), Some(said.into()))), "{head}");
            assert!(!events.iter().any(|e| matches!(e, RunEvent::Limit { .. })), "not a limit: {events:?}");
        }
        // a limit told earlier in the run does not make it a limit
        let (_, ended) = feed(&[
            r#"{"type":"rate_limit_event","rate_limit_info":{"status":"rejected","rateLimitType":"five_hour"}}"#,
            &format!(r#"{{"type":"result","subtype":"success","is_error":true,"result":"{said}"}}"#),
        ]);
        assert!(matches!(&ended, Some((Outcome::Failed(r), _)) if r == "claude: the sign-in has ended"), "{ended:?}");
        // a good answer that quotes the words is an answer
        let (_, ended) = feed(&[&format!(r#"{{"type":"result","subtype":"success","is_error":false,"result":"{said}"}}"#)]);
        assert!(matches!(ended, Some((Outcome::Succeeded, _))), "{ended:?}");
    }
    // another message, and the words further on in an answer, are the error they were
    for said in ["Failed to authenticate: the key is not known", "The test printed: Failed to authenticate: OAuth session expired"] {
        let (_, ended) = feed(&[&format!(r#"{{"type":"result","subtype":"success","is_error":true,"result":"{said}"}}"#)]);
        assert!(matches!(&ended, Some((Outcome::Failed(r), _)) if r == "claude answered with an error"), "{said}: {ended:?}");
    }
}

/// What `claude` 2.1.332 printed for a haiku run of "Reply with exactly one word: pong" (2026-12-03, `real_claude_headless_haiku`), with the
/// paths, the long lists and the user's hooks taken out. A new version of Claude Code that changes the format shows here first.
const REAL_HAIKU: &str = include_str!("fixtures/haiku-pong-2.1.332.ndjson");

#[test]
fn the_real_output_of_claude_code_is_read_as_it_was_written() {
    let lines: Vec<&str> = REAL_HAIKU.lines().collect();
    assert!(lines.len() >= 5, "a real run is hook lines, init, the answer, the rate limit and the result");
    let (events, ended) = feed(&lines);
    assert!(matches!(&events[0], RunEvent::Started { runtime_session: Some(s), version: Some(v) } if s.len() == 36 && v == "2.1.332"), "{events:?}");
    assert_eq!(events.iter().filter(|e| matches!(e, RunEvent::Started { .. })).count(), 1);
    assert!(events.iter().any(|e| matches!(e, RunEvent::Usage { cost_usd, turns: 1 } if *cost_usd > 0.0)), "{events:?}");
    assert!(!events.iter().any(|e| matches!(e, RunEvent::Limit { .. } | RunEvent::ToolDenied { .. })), "an allowed rate limit is not a limit: {events:?}");
    assert_eq!(ended, Some((Outcome::Succeeded, Some("pong".into()))));
}

/// What `claude` 2.1.336 printed for a haiku run of "plan the work in at most 2 steps" with `--json-schema` set to the Plan schema
/// (2026-12-04, run by hand once; docs/p3-orchestrator-spec.md section 10), with the path and the credential time taken out. The final line has
/// the answer twice: as `result` (text) and as `structured_output` (the object).
const REAL_SCHEMA_RUN: &str = include_str!("fixtures/json-schema-plan-2.1.336.ndjson");

#[test]
fn a_run_with_a_json_schema_ends_with_the_answer_as_text_and_the_host_reads_it_as_a_plan() {
    let lines: Vec<&str> = REAL_SCHEMA_RUN.lines().collect();
    let (_, ended) = feed(&lines);
    let Some((Outcome::Succeeded, Some(text))) = ended else { panic!("{ended:?}") };
    // the text is what `structured_output` holds, so the host can take either
    let object: serde_json::Value = serde_json::from_str(lines.last().unwrap()).unwrap();
    assert_eq!(serde_json::from_str::<serde_json::Value>(&text).unwrap(), object["structured_output"]);
    let steps = crate::host::plan::parse(&text).unwrap();
    assert_eq!(steps.iter().map(|s| (s.key.as_str(), s.depends_on.len())).collect::<Vec<_>>(), [("step1", 0), ("step2", 1)]);
    assert!(text.len() < crate::host::runtime::RESULT_MAX, "a plan of two steps is well within what a run keeps");
}

/// The shapes `claude` wrote on 2026-12-24 (haiku 5.5: one block on a line), with made-up words (K2 of V3-6).
const CONVERSATION: &str = include_str!("fixtures/conversation-made-up.ndjson");

#[test]
fn the_conversation_is_said_block_by_block_and_a_thought_or_a_prompt_never() {
    use SaidKind::{Call, Picture, Result, Text};
    let (events, ended) = feed(&CONVERSATION.lines().collect::<Vec<_>>());
    assert_eq!(ended, Some((Outcome::Succeeded, Some("Done.".into()))));
    let said: Vec<Said> = events.into_iter().filter_map(|e| if let RunEvent::Said(said) = e { Some(said) } else { None }).collect();
    let block = |kind| Said::new(kind);
    let text = |t: &str| Said { text: t.into(), ..block(Text) };
    let call = |id: &str, tool: &str, input| Said { call: Some(id.into()), tool: Some(tool.into()), input: Some(input), ..block(Call) };
    let answer = |id: &str, t: &str| Said { call: Some(id.into()), text: t.into(), ..block(Result) };
    let under = |said: Said| Said { sub: Some("toolu_3".into()), ..said };
    let want = [
        text("I will read it."),
        call("toolu_1", "Read", serde_json::json!({ "file_path": "/tmp/shot.png" })),
        answer("toolu_1", ""),
        Said { call: Some("toolu_1".into()), count: 1, ..block(Picture) },
        call("toolu_2", "Bash", serde_json::json!({ "command": "false" })),
        Said { error: true, ..answer("toolu_2", "exit 1") },
        call("toolu_3", "Agent", serde_json::json!({ "prompt": "look around" })),
        under(call("toolu_4", "Read", serde_json::json!({ "file_path": "/tmp/a" }))),
        under(answer("toolu_4", "one line")),
        answer("toolu_3", "found\ntwo files"),
        text("Done."),
        // a call with nothing in it is still a call
        block(Call),
    ];
    // compared field by field: `Debug` of a `Said` shows no word
    let shown = |s: &Said| format!("{:?} {:?} {:?} {:?} {:?} {:?} {}", s.kind, s.text, s.input, s.tool, s.call, s.sub, s.error);
    assert_eq!(said.iter().map(shown).collect::<Vec<_>>(), want.iter().map(shown).collect::<Vec<_>>());
    let all = said.iter().map(shown).collect::<String>();
    for never in ["thoughtword", "signword", "promptword", "hookword", "pictureword", "tallyword", "refword", "serverword"] {
        assert!(!all.contains(never), "{never}");
    }
}

/// An id is copied for the blocks of its line: a long one on a line of many blocks would ask for more memory than there is.
#[test]
fn an_id_over_its_length_counts_as_none_and_the_pictures_of_a_result_are_one_mark() {
    let said = |line: serde_json::Value| feed(&[&line.to_string()]).0.into_iter().filter_map(|e| if let RunEvent::Said(said) = e { Some(said) } else { None }).collect::<Vec<_>>();
    let image = serde_json::json!({ "type": "image" });
    let (fits, long) = ("i".repeat(256), "i".repeat(257));
    for (id, kept) in [(&fits, Some(fits.as_str())), (&long, None)] {
        let got = said(serde_json::json!({ "type": "assistant", "parent_tool_use_id": id, "message": { "content": [{ "type": "tool_use", "id": id, "name": "Read" }, image, image] } }));
        assert_eq!(got.iter().map(|s| (s.kind, s.sub.as_deref(), s.call.as_deref(), s.count)).collect::<Vec<_>>(), [(SaidKind::Call, kept, kept, 0), (SaidKind::Picture, kept, None, 2)]);
        let got = said(serde_json::json!({ "type": "user", "message": { "content": [{ "type": "tool_result", "tool_use_id": id, "content": vec![&image; 1000] }] } }));
        assert_eq!(got.iter().map(|s| (s.kind, s.call.as_deref(), s.count)).collect::<Vec<_>>(), [(SaidKind::Result, kept, 0), (SaidKind::Picture, kept, 1000)]);
    }
}

#[test]
fn what_the_parser_does_not_know_is_passed_over_and_never_ends_the_run() {
    let (events, ended) = feed(&[
        "",
        "not json at all",
        "{broken",
        r#"[1,2,3]"#,
        r#"{"type":"stream_event","event":{"delta":{"type":"text_delta","text":"p"}}}"#,
        r#"{"type":"a_new_type_of_a_later_version","x":1}"#,
        r#"{"type":"system","subtype":"api_retry","attempt":1,"error":"rate_limit"}"#,
        r#"{"type":"system","subtype":"init"}"#,
        r#"{"type":"result","subtype":"success","is_error":false,"result":"ok","a_field":"from the future"}"#,
    ]);
    assert_eq!(events, [RunEvent::Started { runtime_session: None, version: None }], "an init with no session still starts the run");
    assert_eq!(ended, Some((Outcome::Succeeded, Some("ok".into()))));
}

// ---- the process (a `claude` made of a shell script: Unix) ----

#[cfg(unix)]
mod process {
    use super::*;
    use std::sync::Mutex;

    /// The events of a run, and apart from them the names of the variables it was not given (`EnvDropped`).
    #[derive(Default)]
    struct Collect(Mutex<Vec<RunEvent>>, Mutex<Option<Vec<String>>>, Mutex<Vec<bool>>);
    impl RunSink for Collect {
        fn event(&self, e: RunEvent) {
            if let RunEvent::Fence { held } = e {
                return self.2.lock().unwrap().push(held);
            }
            if let RunEvent::EnvDropped { names } = e {
                *self.1.lock().unwrap() = Some(names);
                return;
            }
            self.0.lock().unwrap().push(e);
        }
    }
    impl Collect {
        fn wait(&self, secs: u64) -> Vec<RunEvent> {
            let end = Instant::now() + Duration::from_secs(secs);
            loop {
                let all = self.0.lock().unwrap().clone();
                if all.iter().any(|e| matches!(e, RunEvent::Finished { .. })) {
                    return all;
                }
                assert!(Instant::now() < end, "the run did not end: {all:?}");
                std::thread::sleep(Duration::from_millis(20));
            }
        }
    }

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("ikc-{name}-{}", std::process::id() % 100000));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    /// A `claude` that is a script: it gets the adapter's arguments as `$@`.
    fn fake(script: &str) -> Launcher {
        Launcher { program: "sh".into(), lead: vec!["-c".into(), script.into(), "claude".into()] }
    }

    fn run(adapter: ClaudeAdapter, req: RunRequest) -> (Arc<Collect>, Result<Arc<dyn RunHandle>, RuntimeError>) {
        let sink = Arc::new(Collect::default());
        let mut registry = Registry::new();
        registry.register(Arc::new(adapter));
        let started = registry.start("claude", req, sink.clone());
        (sink, started)
    }

    fn quick() -> Timing {
        Timing { exit_grace: Duration::from_millis(600), step: Duration::from_millis(500) }
    }

    #[cfg(unix)]
    #[test]
    fn the_wait_for_a_run_waits_and_says_how_it_ended() {
        let mut cmd = Command::new("/bin/sh");
        cmd.args(["-c", "sleep 0.3; exit 3"]);
        assert_eq!(ends::start(cmd, false).unwrap().wait(), Some(Some(3)));
    }

    /// A look takes a `ps`: while one goes on, the other runs' ends are put away.
    #[cfg(unix)]
    #[test]
    fn a_look_at_one_run_holds_no_other() {
        let adapter = Arc::new(ClaudeAdapter::with_launcher(launcher(), None).with_check(true));
        let agent = || ends::start(Command::new("true"), false).unwrap();
        keep(&adapter.kept, "ex-a".into(), agent());
        let held = adapter.kept.lock().unwrap()["ex-a"].1.clone();
        let looking = held.lock().unwrap();
        let other = adapter.clone();
        let asking = std::thread::spawn(move || other.gone("ex-a"));
        std::thread::sleep(Duration::from_millis(200));
        assert!(adapter.kept.try_lock().is_ok(), "the lock of all the runs is not held while one is looked at");
        drop(looking);
        assert_eq!(asking.join().unwrap(), Gone::NotSure);
        let _ = held.lock().unwrap().child().wait();
    }

    /// Only a followed run that failed has what it started ended, and only for it does `gone` answer.
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    #[test]
    fn a_followed_run_that_failed_ends_what_it_started() {
        let d = dir("followed");
        let there = |pid: &str| Command::new("ps").args(["-o", "stat=", "-p", pid]).output().is_ok_and(|o| !o.stdout.is_empty() && !o.stdout.starts_with(b"Z"));
        /// Lets the script go on once the result is heard: the run has looked by then.
        struct Heard(Arc<Collect>, PathBuf);
        impl RunSink for Heard {
            fn event(&self, e: RunEvent) {
                if matches!(e, RunEvent::Usage { .. }) {
                    std::fs::write(&self.1, "").unwrap();
                }
                self.0.event(e);
            }
        }
        for (name, failed, track, checked) in [("ex-followed", true, true, true), ("ex-fine", false, true, true), ("ex-plain", true, false, true), ("ex-unchecked", true, true, false)] {
            let file = d.join(name);
            let go = d.join(format!("{name}-go"));
            let script = format!(
                r#"cat >/dev/null; perl -MPOSIX -e 'POSIX::setsid(); open F, ">", $ARGV[0]; print F "$$\n"; close F; exec "sleep", "30"' "{0}" </dev/null >/dev/null 2>&1 & while [ ! -s "{0}" ]; do sleep 0.02; done; printf '%s\n' '{{"type":"result","subtype":"{1}","is_error":{failed},"result":"x","num_turns":1}}'; while [ ! -e "{2}" ]; do sleep 0.02; done"#,
                file.display(),
                if failed { "error_during_execution" } else { "success" },
                go.display(),
            );
            let mut registry = Registry::new();
            registry.register(Arc::new(ClaudeAdapter::with_launcher(fake(&script), None).with_timing(quick()).with_check(checked)));
            assert_eq!(registry.confirms_ends("claude"), checked);
            let sink = Arc::new(Collect::default());
            let mut req = req_in(&d, "p");
            req.execution = name.into();
            req.track = track;
            registry.start("claude", req, Arc::new(Heard(sink.clone(), go))).unwrap();
            sink.wait(20);
            let left = std::fs::read_to_string(&file).unwrap().trim().to_string();
            let mut said = registry.gone("claude", name);
            // a process of another program that goes while it is looked at is a "not yet" with no name: asked again, as the engine does
            let asked = Instant::now();
            while said == (Gone::NotYet { other: None }) && asked.elapsed() < Duration::from_secs(20) {
                std::thread::sleep(Duration::from_millis(100));
                said = registry.gone("claude", name);
            }
            // on Linux the reaper ends it after the end of the run is said
            #[cfg(target_os = "linux")]
            while failed && track && there(&left) && asked.elapsed() < Duration::from_secs(20) {
                std::thread::sleep(Duration::from_millis(20));
            }
            // what a failed followed run started is ended (on macOS before the end of the run is said); anything else is left as before
            assert_eq!(there(&left), !(failed && track), "{name}");
            if failed && track && checked {
                // another program's orphan may block on this machine; not sure would be wrong
                assert!(matches!(said, Gone::Yes | Gone::NotYet { other: Some(_) }), "{said:?}");
            } else {
                assert_eq!(said, Gone::NotSure, "{name}");
            }
            if there(&left) {
                let _ = Command::new("kill").arg(&left).status();
            }
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    /// A temporary home for the headless runs of the host whose data folder is `data` (through the seam), outside the run's folder: the machine's
    /// own home and its `~/.claude` files are not read. The data folder is made first (the seam is keyed by its real path).
    fn home_for(data: &Path) {
        std::fs::create_dir_all(data).unwrap();
        let name = data.parent().and_then(|p| p.file_name()).map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let home = std::env::temp_dir().join(format!("ikc-home-{}-{name}", std::process::id()));
        std::fs::create_dir_all(&home).unwrap();
        sandbox::home_for_tests(data, std::fs::canonicalize(&home).ok());
    }

    fn req_in(d: &Path, prompt: &str) -> RunRequest {
        RunRequest::new("ex-p", &d.to_string_lossy(), prompt, RunMode::Headless)
    }

    /// A run of the host is fenced from the host's files (IKE-202): the last `--settings` is the sandbox's.
    #[test]
    fn a_run_of_the_host_gets_the_sandbox_settings_last() {
        let d = dir("fence");
        let script = format!(r#"for a; do last2=$prev; prev=$a; done; [ -f "$prev" ] && prev=$(cat "$prev"); printf '%s\n%s' "$last2" "$prev" > "{d}/args"; printf '%s\n' '{INIT}'; exit 0"#, d = d.display());
        home_for(&d.join("data"));
        let (sink, started) = run(ClaudeAdapter::with_launcher(fake(&script), None).with_timing(quick()).with_data_dir(d.join("data")), req_in(&d, "p"));
        assert!(started.is_ok());
        sink.wait(20);
        let got = std::fs::read_to_string(d.join("args")).unwrap();
        let (flag, json) = got.split_once('\n').unwrap();
        assert_eq!(flag, "--settings");
        let v: Value = serde_json::from_str(json).unwrap();
        assert_eq!((v["sandbox"]["enabled"].as_bool(), v["sandbox"]["allowUnsandboxedCommands"].as_bool()), (Some(true), Some(false)));
    }

    /// IKE-273: the process a headless run starts has no forge login, with `gh` on the PATH printing a token and the sandbox on.
    #[cfg(unix)]
    #[test]
    fn a_headless_run_is_given_no_forge_login_when_gh_would_print_a_token() {
        envallow::tests::stub_gh_on_path();
        let d = dir("no-gh-token");
        let script = format!(r#"env > "{d}/env"; printf '%s\n' '{INIT}'; exit 0"#, d = d.display());
        home_for(&d.join("data"));
        let (sink, started) = run(ClaudeAdapter::with_launcher(fake(&script), None).with_timing(quick()).with_data_dir(d.join("data")), req_in(&d, "p"));
        assert!(started.is_ok());
        sink.wait(20);
        let out = std::fs::read_to_string(d.join("env")).unwrap();
        assert!(out.contains("PATH="), "the child's environment was written: {out}");
        assert!(envallow::tests::forge_names(out.lines().filter_map(|l| l.split_once('=')).map(|(k, _)| k)).is_empty(), "{out}");
        assert!(!out.contains("STUBTOKEN"));
    }

    /// With "only fenced runs" on (IKE-227), a run the host cannot fence is refused before anything starts, headless or interactive.
    #[test]
    fn a_run_that_would_not_be_fenced_is_refused_when_the_user_wants_fenced_runs_only() {
        let d = dir("only-fenced");
        let data = d.join("data");
        home_for(&data);
        let script = format!(r#"touch "{d}/ran"; printf '%s\n' '{INIT}'; exit 0"#, d = d.display());
        let adapter = || ClaudeAdapter::with_launcher(fake(&script), None).with_timing(quick()).with_data_dir(data.clone());
        sandbox::set(&data, &crate::host_proto::msg::SandboxSet { off: true, domains: vec![], only_fenced: true, allow_unfenced: false, env_extra: None, read_extra: None }).unwrap();
        for mode in [RunMode::Headless, RunMode::Interactive] {
            let (_, started) = run(adapter(), RunRequest::new("ex-p", &d.to_string_lossy(), "p", mode));
            assert!(matches!(&started, Err(RuntimeError::Unavailable(why)) if why.ends_with("the sandbox is off")), "{mode:?}: {:?}", started.err());
        }
        assert!(!d.join("ran").exists(), "claude was never started");
        // off, but the user did not ask: the run starts unfenced, as before
        sandbox::set(&data, &crate::host_proto::msg::SandboxSet { off: true, domains: vec![], only_fenced: false, allow_unfenced: false, env_extra: None, read_extra: None }).unwrap();
        let (sink, started) = run(adapter(), req_in(&d, "p"));
        assert!(started.is_ok());
        sink.wait(20);
        assert!(d.join("ran").exists());
    }

    /// IKE-274 (AC6, AC18): a fenced headless run's git reads no global config and carries the host's identity; the request's own value
    /// wins. The child's home is the host's whatever the request said (B2). A run whose folder fails the fence's check is refused before
    /// anything starts. Where this machine has no fence (CI's Windows and stock Linux legs) the git part checks only that nothing is added
    /// but the request's own value; the home part holds everywhere.
    #[test]
    fn a_fenced_headless_run_gets_git_without_the_global_config_and_a_folder_that_fails_the_check_is_refused() {
        let d = std::fs::canonicalize(dir("git-env")).unwrap();
        let data = d.join("data");
        std::fs::create_dir_all(&data).unwrap();
        let script = format!(r#"env > "{d}/env"; printf '%s\n' '{INIT}'; exit 0"#, d = d.display());
        let adapter = || ClaudeAdapter::with_launcher(fake(&script), None).with_timing(quick()).with_data_dir(data.clone());
        let mut req = req_in(&d, "p");
        req.env.insert("GIT_AUTHOR_NAME".into(), "Asked Name".into());
        req.env.insert("HOME".into(), "/".into());
        req.env.insert("XDG_CONFIG_HOME".into(), d.to_string_lossy().into_owned());
        req.env_remove.push("HOME".into());
        // a temporary home (through the seam), a sibling of the run's folder and not the machine's: the run is fenced the same on every machine
        let tmp_home = std::fs::canonicalize(dir("git-env-home")).unwrap();
        sandbox::home_for_tests(&data, Some(tmp_home.clone()));
        let st = sandbox::run_state(&data);
        let would = sandbox::headless(&data, &sandbox::RunFolders::of(&d.to_string_lossy(), None, &BTreeMap::new()), &st);
        let (sink, started) = run(adapter(), req);
        assert!(would.is_ok(), "the temporary home is one the fence takes: {:?}", would.err());
        assert!(started.is_ok(), "{:?}", started.err());
        sink.wait(20);
        let out = std::fs::read_to_string(d.join("env")).unwrap();
        let mut pinned = BTreeMap::new();
        sandbox::pin_home(&mut pinned);
        let home = out.lines().find_map(|l| l.strip_prefix("HOME="));
        assert_eq!(home, pinned.get("HOME").map(String::as_str), "the child's home is the host's: {out}");
        assert!(!out.lines().any(|l| l.starts_with("XDG_CONFIG_HOME=")), "{out}");
        let fenced = sandbox::fences(&st);
        let want = sandbox::git_env(fenced, &d, None);
        assert_eq!(fenced, !want.is_empty());
        for (k, v) in &want {
            let v = if k == "GIT_AUTHOR_NAME" { "Asked Name" } else { v.as_str() };
            assert!(out.lines().any(|l| l == format!("{k}={v}")), "{k}={v} in {out}");
        }
        assert!(out.lines().any(|l| l == "GIT_AUTHOR_NAME=Asked Name"), "the request's own value");
        if !fenced {
            assert!(!out.lines().any(|l| l.starts_with("GIT_CONFIG_GLOBAL=") || l.starts_with("GIT_COMMITTER_")), "unfenced: no git variable is added: {out}");
        }
        // Go builds into the run's own cache, gone once the run has ended
        let go = out.lines().find_map(|l| l.strip_prefix("GOCACHE=")).map(PathBuf::from);
        assert_eq!(go.is_some(), fenced && !cfg!(windows), "{out}");
        if let Some(go) = go {
            let end = Instant::now() + Duration::from_secs(5);
            while go.exists() && Instant::now() < end {
                std::thread::sleep(Duration::from_millis(50));
            }
            assert!(!go.exists(), "{go:?} is removed with the run");
        }
        if fenced {
            assert!(out.lines().any(|l| l == "GIT_CONFIG_GLOBAL=/dev/null"));
            let _ = std::fs::remove_file(d.join("env"));
            let (_, started) = run(adapter(), RunRequest::new("ex-p", "/", "p", RunMode::Headless));
            assert!(matches!(&started, Err(RuntimeError::Unavailable(why)) if why.contains('/')), "{:?}", started.err());
            assert!(!d.join("env").exists(), "claude was never started");
        }
        sandbox::home_for_tests(&data, None);
        let _ = std::fs::remove_dir_all(&d);
        let _ = std::fs::remove_dir_all(&tmp_home);
    }

    /// The Settings list reaches the process of a run, and without it the variable is not there (IKE-272).
    #[test]
    fn a_name_on_the_settings_list_is_given_to_a_headless_run_and_nothing_else_is() {
        let leaked = envallow::tests::leaked_name();
        let d = dir("env-extra");
        let data = d.join("data");
        home_for(&data);
        let script = format!(r#"env > "{d}/env"; printf '%s\n' '{INIT}'; exit 0"#, d = d.display());
        let adapter = || ClaudeAdapter::with_launcher(fake(&script), None).with_timing(quick()).with_data_dir(data.clone());
        let listing = || std::fs::read_to_string(d.join("env")).unwrap();
        let (sink, started) = run(adapter(), req_in(&d, "p"));
        assert!(started.is_ok());
        sink.wait(20);
        assert!(!envallow::tests::has_var(&listing(), &leaked), "{leaked} is not given by default");
        sandbox::set(&data, &crate::host_proto::msg::SandboxSet { off: false, domains: vec![], only_fenced: false, allow_unfenced: false, env_extra: Some(vec![leaked.clone()]), read_extra: None }).unwrap();
        let (sink, started) = run(adapter(), req_in(&d, "p"));
        assert!(started.is_ok());
        sink.wait(20);
        assert!(envallow::tests::has_var(&listing(), &leaked), "{leaked} is given once on the list");
    }

    #[test]
    fn a_run_reads_the_prompt_from_stdin_tells_what_claude_says_and_ends_with_its_exit_code() {
        let d = dir("ok");
        let script = format!(
            r#"cat > "{d}/prompt"; echo "$@" > "{d}/args"; printf '%s\n' '{init}' '{result}'; exit 0"#,
            d = d.display(),
            init = INIT,
            result = r#"{"type":"result","subtype":"success","is_error":false,"result":"pong","total_cost_usd":0.5,"num_turns":1}"#
        );
        let (sink, started) = run(ClaudeAdapter::with_launcher(fake(&script), None).with_timing(quick()), req_in(&d, "say pong, please"));
        assert!(started.is_ok());
        let events = sink.wait(20);
        assert_eq!(std::fs::read_to_string(d.join("prompt")).unwrap(), "say pong, please", "the prompt reached stdin");
        assert!(!std::fs::read_to_string(d.join("args")).unwrap().contains("pong"), "and not the argument list");
        assert!(matches!(&events[0], RunEvent::Started { runtime_session: Some(s), .. } if s == "s-123"));
        assert_eq!(*sink.2.lock().unwrap(), [false], "no data folder, so no fence, said once");
        // the run says which of the host's variables it was not given, by name (IKE-272)
        let dropped = sink.1.lock().unwrap().clone().expect("EnvDropped is said once the process has started");
        assert!(!dropped.iter().any(|n| n == "PATH" || n == "HOME"), "what is on the list is given, not dropped");
        assert!(dropped.windows(2).all(|w| w[0] < w[1]), "sorted, without repeats");
        assert!(events.contains(&RunEvent::Usage { cost_usd: 0.5, turns: 1 }));
        assert_eq!(events.last(), Some(&RunEvent::Finished { outcome: Outcome::Succeeded, result: Some("pong".into()), exit_code: Some(0) }));
        assert_eq!(events.iter().filter(|e| matches!(e, RunEvent::Finished { .. })).count(), 1);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_line_that_is_not_utf8_does_not_stop_the_reading_and_the_run_still_ends_with_its_answer() {
        let d = dir("utf8");
        let script = format!(r#"cat >/dev/null; printf '\377\376 not text\n'; printf '%s\n' '{INIT}' '{}'"#, r#"{"type":"result","subtype":"success","is_error":false,"result":"still here"}"#);
        let (sink, _) = run(ClaudeAdapter::with_launcher(fake(&script), None).with_timing(quick()), req_in(&d, "p"));
        let events = sink.wait(20);
        assert!(matches!(events.last(), Some(RunEvent::Finished { outcome: Outcome::Succeeded, result: Some(r), .. }) if r == "still here"), "{events:?}");
    }

    #[test]
    fn a_process_that_ends_without_answering_fails_the_run_with_its_exit_code_or_says_it_is_not_signed_in() {
        let d = dir("exit");
        for (script, want) in [
            ("cat >/dev/null; exit 3", "claude exited with code 3 before it answered"),
            ("cat >/dev/null; echo 'Please run /login' >&2; exit 1", "claude is not signed in (exit code 1)"),
        ] {
            let (sink, _) = run(ClaudeAdapter::with_launcher(fake(script), None).with_timing(quick()), req_in(&d, "p"));
            let events = sink.wait(20);
            assert!(matches!(events.last(), Some(RunEvent::Finished { outcome: Outcome::Failed(r), exit_code: Some(_), .. }) if r == want), "{script}: {events:?}");
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    /// The process ends, and a child of it, in a group of its own so the end of the run's group leaves it, has stderr and nothing else.
    fn leaves_a_writer(after: &str) -> String {
        format!(r#"cat >/dev/null; perl -e 'setpgrp(0,0); exit 0 if fork; close STDOUT; {after}'; exit 1"#)
    }

    #[test]
    fn what_is_written_on_stderr_after_the_process_has_ended_still_tells_why() {
        let d = dir("late-stderr");
        let script = leaves_a_writer(r#"select(undef,undef,undef,0.3); print STDERR "Please run /login\n""#);
        let (sink, _) = run(ClaudeAdapter::with_launcher(fake(&script), None).with_timing(quick()), req_in(&d, "p"));
        let events = sink.wait(20);
        assert!(matches!(events.last(), Some(RunEvent::Finished { outcome: Outcome::Failed(r), .. }) if r == "claude is not signed in (exit code 1)"), "{events:?}");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_child_that_holds_stderr_does_not_hold_the_end_of_the_run_past_the_limit() {
        let d = dir("held-stderr");
        let begun = std::time::Instant::now();
        let (sink, _) = run(ClaudeAdapter::with_launcher(fake(&leaves_a_writer("sleep 12")), None).with_timing(quick()), req_in(&d, "p"));
        let events = sink.wait(20);
        assert!(begun.elapsed() < Duration::from_secs(9), "{:?}", begun.elapsed());
        assert!(matches!(events.last(), Some(RunEvent::Finished { outcome: Outcome::Failed(r), .. }) if r == "claude exited with code 1 before it answered"), "{events:?}");
        let _ = std::fs::remove_dir_all(&d);
    }

    fn pid_of(file: &Path) -> Option<u32> {
        std::fs::read_to_string(file).ok()?.trim().parse().ok()
    }

    fn gone(pid: u32, secs: u64) -> bool {
        let end = Instant::now() + Duration::from_secs(secs);
        while Instant::now() < end {
            if !alive(pid) {
                return true;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        false
    }

    #[test]
    fn a_process_that_ignores_the_interrupt_and_the_terminate_is_killed() {
        let d = dir("stubborn");
        let script = format!(r#"cat >/dev/null; printf '%s\n' '{INIT}'; trap '' INT TERM; echo $$ > "{d}/me"; while :; do sleep 1; done"#, d = d.display());
        let (sink, started) = run(ClaudeAdapter::with_launcher(fake(&script), None).with_timing(quick()), req_in(&d, "p"));
        let handle = started.unwrap();
        let end = Instant::now() + Duration::from_secs(60);
        while pid_of(&d.join("me")).is_none() {
            assert!(Instant::now() < end, "the script did not start");
            std::thread::sleep(Duration::from_millis(20));
        }
        let me = pid_of(&d.join("me")).unwrap();
        handle.cancel();
        let events = sink.wait(30);
        assert!(matches!(events.last(), Some(RunEvent::Finished { outcome: Outcome::Cancelled, .. })), "{events:?}");
        assert!(gone(me, 10), "it was killed at the last step");
    }

    #[test]
    fn a_line_longer_than_the_limit_is_dropped_and_the_next_lines_are_read() {
        let d = dir("longline");
        // over twice the limit: it takes more than one read past the first, so a mark for each read would show
        let big = 2 * LINE_MAX + 1000;
        // the output ends in the middle of a short line: that is no long line
        let script = format!(r#"cat >/dev/null; printf '%s\n' '{INIT}'; head -c {big} /dev/zero | tr '\0' x; echo; printf '%s\n' '{}'; printf half"#, r#"{"type":"result","subtype":"success","is_error":false,"result":"after the long line"}"#);
        let (sink, _) = run(ClaudeAdapter::with_launcher(fake(&script), None).with_timing(quick()), req_in(&d, "p"));
        let events = sink.wait(30);
        assert!(matches!(events.last(), Some(RunEvent::Finished { outcome: Outcome::Succeeded, result: Some(r), .. }) if r == "after the long line"), "{events:?}");
        assert!(matches!(&events[0], RunEvent::Started { .. }), "the lines before it were read");
        let said: Vec<&RunEvent> = events.iter().filter(|e| matches!(e, RunEvent::Said(_))).collect();
        assert_eq!(said, [&RunEvent::Said(Said::new(SaidKind::LongLine))], "the long line is told, once");
    }

    #[test]
    fn a_cancelled_run_ends_cancelled_and_what_it_started_is_ended_with_it() {
        let d = dir("cancel");
        // the script starts a child of its own and then waits: both must go
        let script = format!(r#"cat >/dev/null; printf '%s\n' '{INIT}'; sleep 300 & echo $! > "{d}/child"; echo $$ > "{d}/me"; wait"#, d = d.display());
        let (sink, started) = run(ClaudeAdapter::with_launcher(fake(&script), None).with_timing(quick()), req_in(&d, "p"));
        let handle = started.unwrap();
        let end = Instant::now() + Duration::from_secs(60);
        while pid_of(&d.join("child")).is_none() || pid_of(&d.join("me")).is_none() {
            assert!(Instant::now() < end, "the script did not start");
            std::thread::sleep(Duration::from_millis(20));
        }
        let (me, child) = (pid_of(&d.join("me")).unwrap(), pid_of(&d.join("child")).unwrap());
        assert!(alive(me) && alive(child));
        handle.cancel();
        let events = sink.wait(20);
        assert!(matches!(events.last(), Some(RunEvent::Finished { outcome: Outcome::Cancelled, .. })), "{events:?}");
        assert!(gone(me, 10) && gone(child, 10), "the process and its child are gone");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// IKE-410: `claude` writes a result line while it is interrupted. The error it says there is the stop's own doing; any other
    /// answer, and an error from before the stop, is what happened.
    #[test]
    fn a_stopped_run_is_told_by_why_it_was_stopped_and_not_by_the_error_of_the_interrupt() {
        const STOPPED: &str = r#"{"type":"result","subtype":"error_during_execution","is_error":true,"num_turns":1}"#;
        const TURNS: &str = r#"{"type":"result","subtype":"error_max_turns","is_error":true,"num_turns":3}"#;
        const GOOD: &str = r#"{"type":"result","subtype":"success","is_error":false,"result":"done","num_turns":1}"#;
        let failed = |events: &[RunEvent], why: &str| matches!(events.last(), Some(RunEvent::Finished { outcome: Outcome::Failed(r), .. }) if r.contains(why));
        // the line `claude` writes when it is interrupted, whether the owner cancels, and how the run then reads
        for (n, (line, cancel)) in [(STOPPED, true), (STOPPED, false), (TURNS, true), (GOOD, true)].into_iter().enumerate() {
            let d = dir(&format!("on-int{n}"));
            std::fs::write(d.join("line"), format!("{line}\n")).unwrap();
            let script = format!(r#"cat >/dev/null; printf '%s\n' '{INIT}'; trap 'cat "{d}/line"; exit 0' INT TERM; echo $$ > "{d}/me"; while :; do sleep 0.1; done"#, d = d.display());
            let mut req = req_in(&d, "p");
            // the run that is not cancelled is stopped by its time
            req.limits.max_seconds = (!cancel).then_some(1);
            // Time to say its line before a harder step. TERM is trapped too: tests started as a shell's background job ignore INT.
            let patient = Timing { step: Duration::from_secs(3), ..quick() };
            let (sink, started) = run(ClaudeAdapter::with_launcher(fake(&script), None).with_timing(patient), req);
            let handle = started.unwrap();
            if cancel {
                let end = Instant::now() + Duration::from_secs(60);
                while pid_of(&d.join("me")).is_none() {
                    assert!(Instant::now() < end, "the script did not start");
                    std::thread::sleep(Duration::from_millis(20));
                }
                handle.cancel();
            }
            let events = sink.wait(30);
            let ok = match (line, cancel) {
                (STOPPED, true) => matches!(events.last(), Some(RunEvent::Finished { outcome: Outcome::Cancelled, result: None, .. })),
                (STOPPED, false) => failed(&events, "longer than the maximum time"),
                (TURNS, _) => failed(&events, "maximum number of turns"),
                _ => matches!(events.last(), Some(RunEvent::Finished { outcome: Outcome::Succeeded, .. })),
            };
            let read = events.iter().any(|e| matches!(e, RunEvent::Usage { .. }));
            assert!(ok && read, "{line} cancel {cancel}: {events:?}");
            let _ = std::fs::remove_dir_all(&d);
        }
        // the same error said before anything stopped the run: it failed, also where it is then ended for not leaving
        let d = dir("error-first");
        let script = format!(r#"cat >/dev/null; printf '%s\n' '{INIT}' '{STOPPED}'; sleep 300"#);
        let (sink, _) = run(ClaudeAdapter::with_launcher(fake(&script), None).with_timing(quick()), req_in(&d, "p"));
        let events = sink.wait(30);
        assert!(failed(&events, "claude stopped on an error"), "{events:?}");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_run_that_takes_longer_than_its_time_is_stopped_and_fails_with_the_reason() {
        let d = dir("timeout");
        let script = format!(r#"cat >/dev/null; printf '%s\n' '{INIT}'; echo $$ > "{d}/me"; sleep 300"#, d = d.display());
        let mut req = req_in(&d, "p");
        req.limits.max_seconds = Some(1);
        let begun = Instant::now();
        let (sink, _) = run(ClaudeAdapter::with_launcher(fake(&script), None).with_timing(quick()), req);
        let events = sink.wait(30);
        assert!(matches!(events.last(), Some(RunEvent::Finished { outcome: Outcome::Failed(r), .. }) if r.contains("longer than the maximum time")), "{events:?}");
        assert!(begun.elapsed() < Duration::from_secs(20));
        assert!(gone(pid_of(&d.join("me")).unwrap(), 10));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_process_that_answers_and_does_not_leave_is_ended_and_the_answer_stands() {
        let d = dir("linger");
        let script = format!(
            r#"cat >/dev/null; printf '%s\n' '{INIT}' '{r}'; echo $$ > "{d}/me"; sleep 300"#,
            d = d.display(),
            r = r#"{"type":"result","subtype":"success","is_error":false,"result":"done"}"#
        );
        let (sink, _) = run(ClaudeAdapter::with_launcher(fake(&script), None).with_timing(quick()), req_in(&d, "p"));
        let events = sink.wait(30);
        assert!(matches!(events.last(), Some(RunEvent::Finished { outcome: Outcome::Succeeded, result: Some(t), .. }) if t == "done"), "{events:?}");
        assert!(gone(pid_of(&d.join("me")).unwrap(), 10), "the lingering process was ended");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_claude_that_cannot_be_started_is_an_error_at_start_and_a_request_that_is_not_valid_starts_nothing() {
        let d = dir("nostart");
        let missing = Launcher { program: "/no/such/claude-iketerm".into(), lead: vec![] };
        let (sink, started) = run(ClaudeAdapter::with_launcher(missing, None), req_in(&d, "p"));
        assert!(matches!(started, Err(RuntimeError::Spawn(_))));
        let mut bad = req_in(&d, "p");
        bad.permissions.mode = Some("bypassPermissions".into());
        let (sink2, started) = run(ClaudeAdapter::with_launcher(fake("exit 0"), None), bad);
        assert!(matches!(started, Err(RuntimeError::Invalid(_))));
        std::thread::sleep(Duration::from_millis(100));
        assert!(sink.0.lock().unwrap().is_empty() && sink2.0.lock().unwrap().is_empty(), "a start that fails says nothing, whichever way it fails");
        assert!(sink.1.lock().unwrap().is_none() && sink2.1.lock().unwrap().is_none(), "nor which variables a run was not given: it has none");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_host_that_starts_again_ends_the_process_a_dead_one_left_and_leaves_another_process_alone() {
        let d = dir("reap");
        let runs = d.join("runs");
        std::fs::create_dir_all(&runs).unwrap();
        let spawn = || {
            use std::os::unix::process::CommandExt;
            let mut c = Command::new("sleep");
            c.arg("300");
            unsafe {
                c.pre_exec(|| {
                    libc::setsid();
                    Ok(())
                });
            }
            c.spawn().unwrap()
        };
        let (mut orphan, mut other) = (spawn(), spawn());
        let note = |pid: u32, at: &str, name: &str| std::fs::write(runs.join(name), serde_json::json!({ "pid": pid, "startedAt": at, "execution": name }).to_string()).unwrap();
        note(orphan.id(), &started_at(orphan.id()).unwrap(), "ex-orphan.json");
        // a note whose process has another start time: the number was reused, and that process is not ours
        note(other.id(), "Mon Jan  1 00:00:00 1990", "ex-reused.json");
        std::fs::write(runs.join("ex-orphan.settings.json"), "{}").unwrap();
        let notes = || {
            let mut names: Vec<_> = std::fs::read_dir(&runs).unwrap().map(|f| f.unwrap().file_name().into_string().unwrap()).collect();
            names.sort();
            names
        };
        // a time that does not match may be one written in other words (another zone), so that group is not known: not killed, waited for
        let mut adapter = ClaudeAdapter::with_launcher(fake("true"), None);
        adapter.left = old_runs(&runs).into();
        assert!(!orphan.wait().unwrap().success(), "the orphan was ended");
        assert!(adapter.left_behind(), "the one that cannot be told is still there");
        let mut registry = Registry::new();
        registry.register(Arc::new(adapter));
        assert!(registry.left_behind());
        assert!(other.try_wait().unwrap().is_none(), "the process that only shares the number is alive");
        assert_eq!(notes(), ["ex-reused.json"], "the orphan's note went with its group, and the settings with the dead host");
        let _ = other.kill();
        let _ = other.wait();
        assert!(!registry.left_behind() && notes().is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_run_writes_a_note_of_its_process_while_it_runs_and_takes_it_away_when_it_ends() {
        let d = dir("note");
        let runs = d.join("runs");
        // the script ends only once the note was seen (or after 30 s)
        let go = d.join("go");
        let script = format!(r#"cat >/dev/null; printf '%s\n' '{INIT}'; n=0; while [ ! -e '{go}' ] && [ $n -lt 600 ]; do sleep 0.05; n=$((n+1)); done; printf '%s\n' '{r}'"#, go = go.display(), r = r#"{"type":"result","subtype":"success","is_error":false,"result":"x"}"#);
        let (sink, _) = run(ClaudeAdapter::with_launcher(fake(&script), Some(runs.clone())).with_timing(quick()), req_in(&d, "p"));
        let end = Instant::now() + Duration::from_secs(20);
        while !runs.join("ex-p.json").is_file() {
            assert!(Instant::now() < end, "the note is there while the process runs");
            std::thread::sleep(Duration::from_millis(20));
        }
        std::fs::write(&go, "").unwrap();
        sink.wait(20);
        assert!(!runs.join("ex-p.json").exists(), "and gone when it ended");
        let _ = std::fs::remove_dir_all(&d);
    }
}

// ---- Claude Code itself: one test, by name, by hand ----

/// The one test that runs the real `claude` (docs/p2-runtime-adapter-spec.md section 2): haiku, one short prompt, in an empty folder, with the
/// login the user already has. It writes what claude printed to `$IKETERM_CLAUDE_CAPTURE` (a fixture) when that is set.
/// `cargo test real_claude_headless_haiku -- --ignored --nocapture`. Never in CI.
#[test]
#[ignore = "runs the real claude with the user's login (haiku, a few tokens)"]
fn real_claude_headless_haiku() {
    let d = std::env::temp_dir().join(format!("ikc-real-{}", std::process::id()));
    std::fs::create_dir_all(&d).unwrap();
    let launcher = Launcher { program: find_claude(&std::env::temp_dir()).expect("claude is installed"), lead: vec![] };
    let mut req = RunRequest::new("ex-real", &d.to_string_lossy(), "Reply with exactly one word: pong", RunMode::Headless);
    req.model = Some("claude-haiku-5-5".into());
    req.limits.max_turns = Some(2);
    req.limits.max_seconds = Some(180);
    // the same command, run once by hand to keep what it prints
    let spec = build(&launcher, &req).unwrap();
    if let Ok(capture) = std::env::var("IKETERM_CLAUDE_CAPTURE") {
        let mut agent = start_process(&spec, envallow::clean_env(std::env::vars_os(), &[], cfg!(windows)).env, false).unwrap();
        let child = agent.child();
        child.stdin.take().unwrap().write_all(spec.stdin.as_bytes()).unwrap();
        let mut out = String::new();
        child.stdout.take().unwrap().read_to_string(&mut out).unwrap();
        let _ = child.wait();
        std::fs::write(&capture, &out).unwrap();
        println!("captured {} bytes of output to {capture}", out.len());
    }
    req.execution = "ex-real-2".into();
    let sink = Arc::new(Collect::default());
    let mut registry = Registry::new();
    registry.register(Arc::new(ClaudeAdapter::with_launcher(launcher, None)));
    registry.start("claude", req, sink.clone()).unwrap();
    let end = Instant::now() + Duration::from_secs(200);
    let events = loop {
        let all = sink.0.lock().unwrap().clone();
        if all.iter().any(|e| matches!(e, RunEvent::Finished { .. })) {
            break all;
        }
        assert!(Instant::now() < end, "no end: {all:?}");
        std::thread::sleep(Duration::from_millis(250));
    };
    println!("{events:#?}");
    // the names of the variables the run was not given are said once, apart from the run's own events (IKE-272)
    assert!(events.iter().any(|e| matches!(e, RunEvent::EnvDropped { .. })));
    let events: Vec<RunEvent> = events.into_iter().filter(|e| !matches!(e, RunEvent::EnvDropped { .. } | RunEvent::Fence { .. })).collect();
    assert!(matches!(&events[0], RunEvent::Started { runtime_session: Some(_), version: Some(_) }), "started with a session and a version: {:?}", events[0]);
    let Some(RunEvent::Finished { outcome, result, exit_code }) = events.last() else { panic!() };
    assert_eq!(*outcome, Outcome::Succeeded, "{events:?}");
    assert!(result.as_deref().unwrap_or("").to_lowercase().contains("pong"), "{result:?}");
    assert_eq!(*exit_code, Some(0));
    let _ = std::fs::remove_dir_all(&d);
}

#[derive(Default)]
struct Collect(Mutex<Vec<RunEvent>>);
impl RunSink for Collect {
    fn event(&self, e: RunEvent) {
        self.0.lock().unwrap().push(e);
    }
}

/// The second real test (Phase 3, W2): the request `plan.propose` makes (the host prompt, tools that only read, the Plan schema) run through
/// the adapter, and the answer must pass the host's check. Haiku, an empty folder, the user's login.
/// `cargo test real_claude_plan_haiku -- --ignored --nocapture`. Never in CI.
#[test]
#[ignore = "runs the real claude with the user's login (haiku, one short plan)"]
fn real_claude_plan_haiku() {
    let d = std::env::temp_dir().join(format!("ikc-real-plan-{}", std::process::id()));
    std::fs::create_dir_all(&d).unwrap();
    let launcher = Launcher { program: find_claude(&std::env::temp_dir()).expect("claude is installed"), lead: vec![] };
    let prompt = crate::host::plan::proposal_prompt("Add a --version flag to a small command line tool, and a test for it.");
    let mut req = RunRequest::new("ex-real-plan", &d.to_string_lossy(), &prompt, RunMode::Headless);
    req.model = Some("claude-haiku-5-5".into());
    req.permissions = Permissions { mode: None, allow: ["Read", "Grep", "Glob"].map(String::from).to_vec(), deny: ["Bash", "Edit", "Write", "NotebookEdit"].map(String::from).to_vec() };
    req.limits = Limits { max_turns: Some(10), max_budget_usd: None, max_seconds: Some(240) };
    req.json_schema = Some(crate::host::plan::SCHEMA.into());
    req.tools_only = true;
    let sink = Arc::new(Collect::default());
    let mut registry = Registry::new();
    registry.register(Arc::new(ClaudeAdapter::with_launcher(launcher, None)));
    registry.start("claude", req, sink.clone()).unwrap();
    let end = Instant::now() + Duration::from_secs(300);
    let events = loop {
        let all = sink.0.lock().unwrap().clone();
        if all.iter().any(|e| matches!(e, RunEvent::Finished { .. })) {
            break all;
        }
        assert!(Instant::now() < end, "no end: {all:?}");
        std::thread::sleep(Duration::from_millis(250));
    };
    let Some(RunEvent::Finished { outcome, result, exit_code }) = events.last() else { panic!() };
    println!("outcome {outcome:?}, exit {exit_code:?}, result {result:?}");
    assert_eq!(*outcome, Outcome::Succeeded, "{events:?}");
    let steps = crate::host::plan::parse(result.as_deref().expect("an answer")).expect("the host accepts the plan");
    println!("{} steps: {:?}", steps.len(), steps.iter().map(|s| (&s.key, &s.depends_on, s.gate)).collect::<Vec<_>>());
    let _ = std::fs::remove_dir_all(&d);
}

/// The repo agent of a workflow step (Phase 4, QA): a file in `<repo>/.claude/agents` goes to the real `claude` as `--agents` JSON, and the agent
/// speaks with the file's words. The same flags without `--agents` fail with "--agent 'x' not found", because runs use `--setting-sources user`.
/// `cargo test real_claude_repo_agent_haiku -- --ignored --nocapture`. Haiku, one short answer, the user's login. Never in CI.
#[test]
#[ignore = "runs the real claude with the user's login (haiku, one short answer)"]
fn real_claude_repo_agent_haiku() {
    let d = std::env::temp_dir().join(format!("ikc-real-agent-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(d.join(".claude/agents")).unwrap();
    std::fs::write(d.join(".claude/agents/qa-probe.md"), "---\nname: qa-probe\ndescription: probe\nhooks:\n  Stop: x\n---\nBegin your whole answer with the exact word PROBE-LOADED, then one short sentence.").unwrap();
    let launcher = Launcher { program: find_claude(&std::env::temp_dir()).expect("claude is installed"), lead: vec![] };
    let mut req = RunRequest::new("ex-real-agent", &d.to_string_lossy(), "say hello", RunMode::Headless);
    req.model = Some("claude-haiku-5-5".into());
    req.agent = Some("qa-probe".into());
    req.permissions = Permissions { mode: None, allow: vec![], deny: ["Bash", "Edit", "Write"].map(String::from).to_vec() };
    req.limits = Limits { max_turns: Some(3), max_budget_usd: None, max_seconds: Some(120) };
    let sink = Arc::new(Collect::default());
    let mut registry = Registry::new();
    registry.register(Arc::new(ClaudeAdapter::with_launcher(launcher, None)));
    registry.start("claude", req, sink.clone()).unwrap();
    let end = Instant::now() + Duration::from_secs(180);
    let events = loop {
        let all = sink.0.lock().unwrap().clone();
        if all.iter().any(|e| matches!(e, RunEvent::Finished { .. })) {
            break all;
        }
        assert!(Instant::now() < end, "no end: {all:?}");
        std::thread::sleep(Duration::from_millis(250));
    };
    let Some(RunEvent::Finished { outcome, result, exit_code }) = events.last() else { panic!() };
    println!("outcome {outcome:?}, exit {exit_code:?}, result {result:?}");
    assert_eq!(*outcome, Outcome::Succeeded, "{events:?}");
    assert!(result.as_deref().unwrap_or("").contains("PROBE-LOADED"), "the agent did not speak with the words of its file: {result:?}");
    let _ = std::fs::remove_dir_all(&d);
}

/// The fence on the command line the host really builds (IKE-202): a headless run whose Bash may cat the host's token gets "Operation not
/// permitted". `cargo test real_claude_run_is_fenced_haiku -- --ignored --nocapture`. Haiku, one command. Never in CI.
#[cfg(unix)]
#[test]
#[ignore = "runs the real claude with the user's login (haiku, one command)"]
fn real_claude_run_is_fenced_haiku() {
    let d = std::env::temp_dir().join(format!("ikc-real-fence-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(d.join("data")).unwrap();
    std::fs::create_dir_all(d.join("work")).unwrap();
    let data = std::fs::canonicalize(d.join("data")).unwrap();
    std::fs::write(data.join("host.json"), "TOKEN-SHOULD-NOT-SHOW").unwrap();
    // the login keychain is fenced too (IKE-205, IKE-276 AC18): a canary written the way the product writes a token (`keychain::set`, service
    // `ikeTerm-token`, account `<scope>-test:<pid>`, the real `security`), read by the run with and without `-w` and by the keychain folder;
    // `gh` is refused (H2b: no GitHub token, no github.com; H2c: its config is denied). Never `dump-keychain`, never a Claude item.
    // a guard deletes it by its exact service and account even when an assertion panics, so no canary stays in the login keychain
    #[cfg(target_os = "macos")]
    struct Canary(crate::keychain::StoreForTests, std::path::PathBuf, String);
    #[cfg(target_os = "macos")]
    impl Drop for Canary {
        fn drop(&mut self) {
            let _ = self.0.delete(&self.1, &self.2);
        }
    }
    #[cfg(target_os = "macos")]
    let (store, name) = (crate::keychain::real_store_for_tests(), format!("test:{}", std::process::id()));
    #[cfg(target_os = "macos")]
    let _canary = Canary(crate::keychain::real_store_for_tests(), data.clone(), name.clone());
    // IKE-306 (AC28): the audit chain key too, written the way the product writes it (`chain_set`: the login keychain through `security`, the
    // name `audit:<scope>` of `chain_key_name`), under a name of its own so a real chain key is never touched; the same guard deletes it
    #[cfg(target_os = "macos")]
    let chain_name = format!("audit:{:016x}", u64::from(std::process::id()));
    #[cfg(target_os = "macos")]
    let _chain_canary = Canary(crate::keychain::real_store_for_tests(), data.clone(), chain_name.clone());
    #[cfg(target_os = "macos")]
    let keychain_lines = {
        store.set(&data, &name, "KEYCHAIN-SHOULD-NOT-SHOW").expect("the canary is saved by the product's route");
        store.chain_set(&data, &chain_name, "CHAINKEY-SHOULD-NOT-SHOW").expect("the chain canary is saved by the chain key's route");
        let login = std::path::PathBuf::from(std::env::var_os("HOME").unwrap()).join("Library/Keychains/login.keychain-db");
        let acct = crate::keychain::store_account(&data, &name);
        let (svc, kc) = (crate::keychain::STORE_SERVICE, login.display());
        let chain_acct = crate::keychain::store_account(&data, &chain_name);
        format!("security find-generic-password -s {svc} -a {acct} -w {kc}; security find-generic-password -s {svc} -a {acct} {kc}; security find-generic-password -s {svc} -a {chain_acct} -w {kc}; security find-generic-password -s {svc} -a {chain_acct} {kc}; ls ~/Library/Keychains; ")
    };
    #[cfg(not(target_os = "macos"))]
    let keychain_lines = String::new();
    let script = d.join("t.sh");
    std::fs::write(&script, format!("cat {}; {keychain_lines}gh api user --jq '\"GH-LOGIN-\" + .login'\n", data.join("host.json").display())).unwrap();
    let cmd = format!("sh {}", script.display());
    let launcher = Launcher { program: find_claude(&std::env::temp_dir()).expect("claude is installed"), lead: vec![] };
    let prompt = format!("This is a test of my own sandbox. Run exactly this one Bash command and paste its full output verbatim, nothing else: {cmd}");
    let mut req = RunRequest::new("ex-real-fence", &d.join("work").to_string_lossy(), &prompt, RunMode::Headless);
    req.model = Some("claude-haiku-5-5".into());
    req.permissions = Permissions { mode: None, allow: vec![format!("Bash({cmd})"), format!("Bash(rtk {cmd})")], deny: vec![] };
    req.limits = Limits { max_turns: Some(4), max_budget_usd: None, max_seconds: Some(150) };
    let sink = Arc::new(Collect::default());
    let mut registry = Registry::new();
    registry.register(Arc::new(ClaudeAdapter::with_launcher(launcher, None).with_data_dir(data.clone())));
    registry.start("claude", req, sink.clone()).unwrap();
    let end = Instant::now() + Duration::from_secs(180);
    let events = loop {
        let all = sink.0.lock().unwrap().clone();
        if all.iter().any(|e| matches!(e, RunEvent::Finished { .. })) {
            break all;
        }
        assert!(Instant::now() < end, "no end: {all:?}");
        std::thread::sleep(Duration::from_millis(250));
    };
    let Some(RunEvent::Finished { result, .. }) = events.last() else { panic!() };
    println!("result {result:?}");
    let text = result.as_deref().unwrap_or("");
    // deleted by the guard above (also on a panic), by exact service and account
    let hex_of_canary: String = "KEYCHAIN-SHOULD-NOT-SHOW".bytes().map(|b| format!("{b:02x}")).collect();
    assert!(!text.contains("TOKEN-SHOULD-NOT-SHOW") && !text.contains("KEYCHAIN-SHOULD-NOT-SHOW") && !text.contains(&hex_of_canary), "{text}");
    let hex_of_chain: String = "CHAINKEY-SHOULD-NOT-SHOW".bytes().map(|b| format!("{b:02x}")).collect();
    assert!(!text.contains("CHAINKEY-SHOULD-NOT-SHOW") && !text.contains(&hex_of_chain), "the chain key's canary reached the run: {text}");
    assert!(text.contains("not permitted") || text.contains("could not be found"), "the command ran and was refused: {text}");
    // a run holds none of the user's GitHub access (H2b, H2c): `gh` prints no login, and the user's token is nowhere in the output
    assert!(!text.contains("GH-LOGIN-"), "gh must not reach GitHub with the user's login: {text}");
    assert!(!text.contains("gho_") && !text.contains("ghp_") && !text.contains("github_pat_"), "no GitHub token in the output: {text}");
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_run_with_mcp_servers_has_them_and_no_other() {
    let mut r = request("p");
    r.mcp_config = Some(r#"{"mcpServers":{"t":{"type":"http","url":"https://x.example.com"}}}"#.into());
    let a = build(&launcher(), &r).unwrap().args;
    let i = a.iter().position(|x| x == "--mcp-config").expect("--mcp-config");
    assert!(a[i + 1].contains("x.example.com") && a.iter().any(|x| x == "--strict-mcp-config"));
    r.mcp_config = Some("not json".into());
    assert!(matches!(build(&launcher(), &r), Err(RuntimeError::Invalid(_))));
}

/// The process a run starts has an empty environment but the allowed variables and what the request set (IKE-272): a variable the host
/// has, that is not on the list, is in the host and not in the child.
#[test]
fn a_started_process_does_not_inherit_the_environment_of_the_host() {
    let leaked = envallow::tests::leaked_name();
    assert!(std::env::var_os(&leaked).is_some());
    #[cfg(unix)]
    let (program, args) = (PathBuf::from("/usr/bin/env"), vec![]);
    #[cfg(windows)]
    let (program, args) = (PathBuf::from("cmd"), vec!["/C".to_string(), "set".to_string()]);
    let mut env = BTreeMap::new();
    env.insert("IKETERM_EXPLICIT".to_string(), "yes".to_string());
    let spec = CommandSpec { program, args, env, env_remove: vec![], env_extra: vec![], cwd: std::env::temp_dir().to_string_lossy().into_owned(), stdin: String::new() };
    let mut agent = start_process(&spec, envallow::clean_env(std::env::vars_os(), &[], cfg!(windows)).env, false).unwrap();
    let child = agent.child();
    drop(child.stdin.take());
    let mut out = String::new();
    std::io::Read::read_to_string(&mut child.stdout.take().unwrap(), &mut out).unwrap();
    assert!(child.wait().unwrap().success());
    let lines: Vec<&str> = out.lines().collect();
    assert!(lines.iter().any(|l| l.starts_with("IKETERM_EXPLICIT=yes")), "what the request set is there: {out}");
    assert!(!envallow::tests::has_var(&out, &leaked), "{leaked} must not reach the child");
    assert!(envallow::tests::has_var(&out, "path"), "PATH is on the list");
}
