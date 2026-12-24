//! The delegation contract (Phase 3, docs/p3-orchestrator-spec.md section 4; Linear IKE-135): what a Grant may hold, and how a run's own
//! request is brought under it. A request that goes over the Grant is refused with the reason; it is never trimmed silently, except where
//! the rule says so (a tool list is cut to the allowed tools, a limit is the smaller one).
use crate::host::store::PATH_MAX;
use crate::host_proto::*;
use std::path::{Component, Path, PathBuf};

/// A Grant is carried by every `task.get`: it is kept small.
const GRANT_MAX_BYTES: usize = 4096;
pub(in crate::host) const LIST_MAX: usize = 32;
const WORD_MAX: usize = 128;

/// What a run is allowed after the Grant is applied: what the host gives the adapter.
#[derive(Debug, Clone, PartialEq)]
pub struct Effective {
    pub permissions: PermissionsArg,
    pub limits: LimitsArg,
    pub model: Option<String>,
    pub cwd: String,
}

fn plain(s: &str) -> bool {
    !s.is_empty() && s.len() <= WORD_MAX && !s.chars().any(|c| c.is_control())
}

/// Checks a Grant at `task.create`: sizes, and nothing that would make a ceiling meaningless.
pub fn validate(g: &Grant) -> Result<(), String> {
    let lists = [&g.runtimes, &g.permission_modes, &g.allow, &g.deny];
    if lists.iter().any(|l| l.len() > LIST_MAX || l.iter().any(|w| !plain(w))) || g.dirs.len() > LIST_MAX || g.modes.len() > 3 || g.gates.len() > 2 {
        return Err(format!("a grant holds lists of at most {LIST_MAX} plain words of at most {WORD_MAX} bytes"));
    }
    // an allow word that is not one rule could carry a second one onto the command line, and every run of the grant would fail at its start
    if let Some(w) = g.allow.iter().find(|w| !crate::host::runtime::claude::sandbox::one_rule(w)) {
        return Err(crate::host::runtime::claude::sandbox::not_one_rule_text(w));
    }
    if g.gates.contains(&GateKind::Stage) {
        return Err("a grant has no stage gate: a workflow asks for those".into());
    }
    if g.model.as_deref().is_some_and(|m| !plain(m)) {
        return Err("the model of a grant is a plain word".into());
    }
    if g.permission_modes.iter().any(|m| m == "bypassPermissions") {
        return Err("a grant never allows bypassPermissions".into());
    }
    if let Some(d) = g.dirs.iter().find(|d| d.len() > PATH_MAX || !absolute(d)) {
        return Err(format!("a folder of a grant is an absolute path without .. (got {d:?})"));
    }
    if g.limits.max_budget_usd.is_some_and(|b| !(b.is_finite() && b > 0.0)) || g.limits.max_turns == Some(0) || g.limits.max_seconds == Some(0) {
        return Err("the limits of a grant are above zero".into());
    }
    if serde_json::to_string(g).map_err(|e| e.to_string())?.len() > GRANT_MAX_BYTES {
        return Err(format!("a grant is at most {GRANT_MAX_BYTES} bytes"));
    }
    Ok(())
}

fn absolute(p: &str) -> bool {
    let p = Path::new(p);
    p.is_absolute() && !p.components().any(|c| matches!(c, Component::ParentDir))
}

/// `dir` is `root` or inside it. A folder that exists is compared as the file system resolves it (a link that leads out is out);
/// one that does not is compared as written, without `..`.
fn within(dir: &str, root: &str) -> bool {
    if !absolute(dir) || !absolute(root) {
        return false;
    }
    let real = |p: &str| -> Option<PathBuf> { std::fs::canonicalize(p).ok() };
    match real(dir) {
        Some(d) => real(root).map_or_else(|| d.starts_with(root), |r| d.starts_with(r)),
        None => Path::new(dir).starts_with(root),
    }
}

/// An absolute path for a test: `/r/app` is not absolute on Windows, where a path needs a drive.
#[cfg(test)]
pub(crate) fn abs(p: &str) -> String {
    if cfg!(windows) { format!("C:{p}") } else { p.to_string() }
}

fn smaller<T: PartialOrd + Copy>(a: Option<T>, b: Option<T>) -> Option<T> {
    match (a, b) {
        (Some(x), Some(y)) => Some(if y < x { y } else { x }),
        (x, None) | (None, x) => x,
    }
}

fn union(a: &[String], b: &[String]) -> Vec<String> {
    let mut out = a.to_vec();
    out.extend(b.iter().filter(|x| !out.contains(x)).cloned().collect::<Vec<_>>());
    out
}

/// Brings a run's request under the Task's Grant. `runtime` is `terminal` for a host session.
pub fn compose(task: &Task, g: &Grant, a: &ExecutionStart, runtime: &str, mode: RunMode) -> Result<Effective, String> {
    let modes: &[RunMode] = if g.modes.is_empty() { &[RunMode::Headless] } else { &g.modes };
    if !modes.contains(&mode) {
        return Err(format!("the grant of task {} does not allow {} runs", task.id, mode.as_str()));
    }
    if !g.runtimes.is_empty() && runtime != "terminal" && !g.runtimes.iter().any(|r| r == runtime) {
        return Err(format!("the grant of task {} does not allow the {runtime} runtime", task.id));
    }
    let cwd = a.cwd.clone().or_else(|| (mode != RunMode::Terminal).then(|| task.cwd.clone()));
    let Some(cwd) = cwd else {
        return Err("a terminal run under a grant names its folder".into());
    };
    // A terminal or interactive run in a folder that is not there would start in the home folder instead.
    if mode != RunMode::Headless && !Path::new(&cwd).is_dir() {
        return Err(format!("the folder {cwd} is not there"));
    }
    // What the run starts with is not the Grant's to limit one by one, but these change which program or which settings it runs with.
    if a.account.is_some() {
        return Err("an account is outside a grant".into());
    }
    if let Some(k) = a.env.keys().find(|k| {
        let k = k.to_ascii_uppercase();
        // home and the config folders (IKE-274): Claude would load the user scope, hooks and MCP servers of a folder a run can write
        let home = ["HOME", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME"].contains(&k.as_str());
        home || k == "PATH" || k == "LD_PRELOAD" || k.starts_with("NODE_") || k.starts_with("DYLD_") || k.starts_with("CLAUDE") || k.starts_with("ANTHROPIC") || k.starts_with("IKETERM_")
    }) {
        return Err(format!("the variable {k} is outside a grant"));
    }
    if !std::iter::once(&task.cwd).chain(g.dirs.iter()).any(|root| within(&cwd, root)) {
        return Err(format!("the folder {cwd} is outside the grant of task {}", task.id));
    }
    let limited = g.model.is_some() || !g.permission_modes.is_empty() || !g.allow.is_empty() || !g.deny.is_empty() || g.limits != LimitsArg::default();
    if mode == RunMode::Interactive && limited {
        return Err("an interactive run runs a command the host cannot limit: the grant limits the model, permissions or limits".into());
    }
    // IKE-274: the command of an interactive run under a grant names no permission of its own: a grant never allows bypassing them, and
    // its permissions are the default ones (`permission_modes` empty)
    if mode == RunMode::Interactive
        && let Some(f) = a.argv.iter().enumerate().find_map(|(i, x)| {
            let name = x.split('=').next().unwrap_or(x);
            let own = ["--dangerously-skip-permissions", "--allow-dangerously-skip-permissions", "--permission-mode", "--allowedTools", "--allowed-tools"];
            let settings = name == "--settings" && {
                let raw = x.strip_prefix("--settings=").map(String::from).or_else(|| a.argv.get(i + 1).cloned()).unwrap_or_default();
                // not JSON is refused later; a JSON naming permissions is refused here
                serde_json::from_str::<serde_json::Value>(&raw).map_or(raw.contains("permissions"), |v| v.get("permissions").is_some())
            };
            (own.contains(&name) || settings).then(|| name.to_string())
        })
    {
        return Err(format!("{f} is outside a grant: an interactive run under a grant keeps the default permissions"));
    }
    let asked = a.permissions.clone().unwrap_or_default();
    let mode_asked = asked.mode.clone().unwrap_or_else(|| "default".into());
    let allowed_modes: Vec<&str> = if g.permission_modes.is_empty() { vec!["default"] } else { g.permission_modes.iter().map(String::as_str).collect() };
    if mode_asked == "bypassPermissions" || !allowed_modes.contains(&mode_asked.as_str()) {
        return Err(format!("the permission mode {mode_asked} is outside the grant of task {}", task.id));
    }
    let allow = if g.allow.is_empty() {
        asked.allow
    } else if asked.allow.is_empty() {
        g.allow.clone()
    } else {
        let cut: Vec<String> = asked.allow.iter().filter(|t| g.allow.contains(t)).cloned().collect();
        if cut.is_empty() {
            return Err(format!("none of the allowed tools asked for is in the grant of task {}", task.id));
        }
        cut
    };
    let model = match (&g.model, &a.model) {
        (Some(m), Some(x)) if m != x => return Err(format!("the model of the run is outside the grant of task {}", task.id)),
        (Some(m), _) => Some(m.clone()),
        (None, x) => x.clone(),
    };
    let asked_limits = a.limits.clone().unwrap_or_default();
    Ok(Effective {
        permissions: PermissionsArg { mode: asked.mode, allow, deny: union(&g.deny, &asked.deny) },
        limits: LimitsArg {
            max_turns: smaller(g.limits.max_turns, asked_limits.max_turns),
            max_budget_usd: smaller(g.limits.max_budget_usd, asked_limits.max_budget_usd),
            max_seconds: smaller(g.limits.max_seconds, asked_limits.max_seconds),
        },
        model,
        cwd,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn task() -> Task {
        Task {
            id: "tk-1".into(),
            title: "t".into(),
            prompt: String::new(),
            cwd: abs("/r/app"),
            repo: None,
            desired: TaskDesired::Active,
            observed: TaskObserved::New,
            created_at: String::new(),
            updated_at: String::new(),
            legacy: None,
            grant: None,
            plan: None,
            run: None,
            run_root: false,
            decided_by: None,
            origin: None,
        }
    }

    fn start() -> ExecutionStart {
        ExecutionStart { task: "tk-1".into(), ..Default::default() }
    }

    fn words(w: &[&str]) -> Vec<String> {
        w.iter().map(|s| s.to_string()).collect()
    }

    fn headless(g: &Grant, a: &ExecutionStart) -> Result<Effective, String> {
        compose(&task(), g, a, "claude", RunMode::Headless)
    }

    fn perms(mode: Option<&str>, allow: &[&str], deny: &[&str]) -> Option<PermissionsArg> {
        Some(PermissionsArg { mode: mode.map(String::from), allow: words(allow), deny: words(deny) })
    }

    #[test]
    fn an_empty_grant_is_the_least_a_run_can_do() {
        let g = Grant::default();
        let e = headless(&g, &start()).unwrap();
        assert_eq!((e.cwd.as_str(), e.model, e.permissions.mode), (abs("/r/app").as_str(), None, None));
        // modes: headless only; permission modes: default only
        assert!(compose(&task(), &g, &start(), "claude", RunMode::Interactive).is_err());
        assert!(compose(&task(), &g, &start(), "terminal", RunMode::Terminal).is_err());
        let plan = ExecutionStart { permissions: perms(Some("plan"), &[], &[]), ..start() };
        assert!(headless(&g, &plan).unwrap_err().contains("plan"));
        let bypass = ExecutionStart { permissions: perms(Some("bypassPermissions"), &[], &[]), ..start() };
        assert!(headless(&g, &bypass).is_err());
    }

    #[test]
    fn permissions_deny_is_the_union_and_allow_is_the_cut() {
        let g = Grant { allow: words(&["Read", "Grep"]), deny: words(&["Bash"]), permission_modes: words(&["default", "plan"]), ..Default::default() };
        let a = ExecutionStart { permissions: perms(Some("plan"), &["Read", "Write"], &["Edit", "Bash"]), ..start() };
        let e = headless(&g, &a).unwrap();
        assert_eq!(e.permissions.allow, ["Read"]);
        assert_eq!(e.permissions.deny, ["Bash", "Edit"]);
        // a run that asks for nothing gets the grant's list
        assert_eq!(headless(&g, &start()).unwrap().permissions.allow, ["Read", "Grep"]);
        // a run that asks only for tools the grant does not hold has nothing left: refused
        let only_write = ExecutionStart { permissions: perms(None, &["Write"], &[]), ..start() };
        assert!(headless(&g, &only_write).is_err());
        // no ceiling on allow: the run's own list stands
        let own = ExecutionStart { permissions: perms(None, &["Read", "Write"], &[]), ..start() };
        assert_eq!(headless(&Grant::default(), &own).unwrap().permissions.allow, ["Read", "Write"]);
    }

    #[test]
    fn limits_are_the_smaller_and_the_model_is_fixed() {
        let g = Grant { limits: LimitsArg { max_turns: Some(10), max_budget_usd: Some(1.0), max_seconds: None }, model: Some("claude-haiku-5-5".into()), ..Default::default() };
        let a = ExecutionStart { limits: Some(LimitsArg { max_turns: Some(50), max_budget_usd: Some(0.5), max_seconds: Some(60) }), ..start() };
        let e = headless(&g, &a).unwrap();
        assert_eq!((e.limits.max_turns, e.limits.max_budget_usd, e.limits.max_seconds), (Some(10), Some(0.5), Some(60)));
        assert_eq!(e.model.as_deref(), Some("claude-haiku-5-5"), "a run that names none gets the grant's");
        let other = ExecutionStart { model: Some("claude-opus-5-5".into()), ..start() };
        assert!(headless(&g, &other).is_err());
    }

    #[test]
    fn the_folder_must_be_the_tasks_or_a_granted_one() {
        let g = Grant { dirs: words(&[&abs("/r/lib")]), ..Default::default() };
        for ok in ["/r/app", "/r/app/sub", "/r/lib", "/r/lib/x"].map(abs) {
            let a = ExecutionStart { cwd: Some(ok.clone()), ..start() };
            assert_eq!(headless(&g, &a).unwrap().cwd, ok);
        }
        for bad in ["/r", "/r/application", "/r/app/../secret", "/etc"].map(abs).into_iter().chain(["relative".to_string()]) {
            let a = ExecutionStart { cwd: Some(bad.clone()), ..start() };
            assert!(headless(&g, &a).is_err(), "{bad}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_link_that_leads_out_of_the_folder_is_out() {
        let d = std::env::temp_dir().join(format!("iketerm-grant-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("in")).unwrap();
        std::fs::create_dir_all(d.join("out")).unwrap();
        std::os::unix::fs::symlink(d.join("out"), d.join("in/link")).unwrap();
        let mut t = task();
        t.cwd = d.join("in").to_string_lossy().into_owned();
        let a = ExecutionStart { cwd: Some(d.join("in/link").to_string_lossy().into_owned()), ..start() };
        assert!(compose(&t, &Grant::default(), &a, "claude", RunMode::Headless).is_err());
        let fine = ExecutionStart { cwd: Some(d.join("in").to_string_lossy().into_owned()), ..start() };
        assert!(compose(&t, &Grant::default(), &fine, "claude", RunMode::Headless).is_ok());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn interactive_and_terminal_runs_need_the_mode_and_no_limit_the_host_cannot_keep() {
        let here = std::env::temp_dir();
        let mut t = task();
        t.cwd = here.to_string_lossy().into_owned();
        let open = Grant { modes: vec![RunMode::Interactive, RunMode::Terminal], ..Default::default() };
        assert!(compose(&t, &open, &start(), "claude", RunMode::Interactive).is_ok());
        let limited = Grant { allow: words(&["Read"]), ..open.clone() };
        assert!(compose(&t, &limited, &start(), "claude", RunMode::Interactive).unwrap_err().contains("interactive"));
        // a terminal run says where it goes, and that is checked
        assert!(compose(&t, &open, &start(), "terminal", RunMode::Terminal).is_err());
        let there = ExecutionStart { cwd: Some(t.cwd.clone()), ..start() };
        assert!(compose(&t, &open, &there, "terminal", RunMode::Terminal).is_ok());
        // a folder that is not there would start in the home folder, so a terminal run is refused for it, and a headless run is left to its adapter
        let nope = ExecutionStart { cwd: Some(here.join("iketerm-not-there").to_string_lossy().into_owned()), ..start() };
        assert!(compose(&t, &open, &nope, "terminal", RunMode::Terminal).unwrap_err().contains("not there"));
        assert!(compose(&t, &Grant::default(), &nope, "claude", RunMode::Headless).is_ok());
    }

    #[test]
    fn an_account_and_the_variables_that_change_what_runs_are_outside_a_grant() {
        let g = Grant::default();
        let with = |k: &str| ExecutionStart { env: [(k.to_string(), "x".to_string())].into(), ..start() };
        for k in ["PATH", "path", "NODE_OPTIONS", "CLAUDE_CONFIG_DIR", "ANTHROPIC_API_KEY", "LD_PRELOAD", "DYLD_INSERT_LIBRARIES", "HOME", "home", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME", "IKETERM_HOOK_CREDENTIAL", "IKETERM_HOST_DIR", "iketerm_x"] {
            assert!(compose(&task(), &g, &with(k), "claude", RunMode::Headless).unwrap_err().contains("outside a grant"), "{k}");
        }
        assert!(compose(&task(), &g, &with("MY_FLAG"), "claude", RunMode::Headless).is_ok());
        let account = ExecutionStart { account: Some("work".into()), ..start() };
        assert!(compose(&task(), &g, &account, "claude", RunMode::Headless).unwrap_err().contains("account"));
    }

    /// IKE-274: under a grant, an interactive command names no permission of its own; without one (the Desktop by hand) it may.
    #[test]
    fn an_interactive_command_under_a_grant_names_no_permission_of_its_own() {
        let open = Grant { modes: vec![RunMode::Interactive], ..Default::default() };
        let mut t = task();
        t.cwd = std::env::temp_dir().to_string_lossy().into_owned();
        let task = || t.clone();
        let with = |argv: &[&str]| ExecutionStart { argv: argv.iter().map(|x| x.to_string()).collect(), ..start() };
        for argv in [
            &["claude", "--dangerously-skip-permissions"][..],
            &["claude", "--allow-dangerously-skip-permissions"],
            &["claude", "--permission-mode", "bypassPermissions"],
            &["claude", "--permission-mode=acceptEdits"],
            &["claude", "--allowedTools", "Bash"],
            &["claude", "--settings", r#"{"permissions":{"defaultMode":"bypassPermissions"}}"#],
            &["claude", r#"--settings={"permissions":{"allow":["Bash"]}}"#],
        ] {
            assert!(compose(&task(), &open, &with(argv), "claude", RunMode::Interactive).unwrap_err().contains("outside a grant"), "{argv:?}");
        }
        assert!(compose(&task(), &open, &with(&["claude", "--model", "x", "--settings", r#"{"model":"x"}"#]), "claude", RunMode::Interactive).is_ok());
    }

    #[test]
    fn a_grant_with_a_field_it_does_not_know_is_refused_not_read_as_open() {
        for typo in [r#"{"gate":["before_run"]}"#, r#"{"disallow":["Bash"]}"#, r#"{"deny":["Bash"],"maxBudget":1}"#] {
            assert!(serde_json::from_str::<Grant>(typo).is_err(), "{typo}");
        }
        assert!(serde_json::from_str::<Grant>(r#"{"deny":["Bash"],"gates":["before_run"]}"#).is_ok());
    }

    #[test]
    fn the_runtime_must_be_listed_when_the_grant_lists_any() {
        let g = Grant { runtimes: words(&["claude"]), ..Default::default() };
        assert!(compose(&task(), &g, &start(), "claude", RunMode::Headless).is_ok());
        assert!(compose(&task(), &g, &start(), "fake", RunMode::Headless).is_err());
    }

    #[test]
    fn a_grant_that_makes_no_sense_is_refused_at_creation() {
        assert!(validate(&Grant::default()).is_ok());
        let bypass = Grant { permission_modes: words(&["bypassPermissions"]), ..Default::default() };
        assert!(validate(&bypass).unwrap_err().contains("bypassPermissions"));
        assert!(validate(&Grant { dirs: words(&["relative"]), ..Default::default() }).is_err());
        assert!(validate(&Grant { dirs: words(&["/a/../b"]), ..Default::default() }).is_err());
        assert!(validate(&Grant { allow: vec!["x".repeat(WORD_MAX + 1)], ..Default::default() }).is_err());
        assert!(validate(&Grant { deny: vec!["a\nb".into()], ..Default::default() }).is_err());
        // an allow word that is not one rule (a second pair of parentheses, a separator outside them) is refused; a deny word is not judged
        for w in ["Bash(a (b))", "Bash(a(b),Read(//x/**),c)", "Edit Read", "Bash(ls),Read"] {
            let e = validate(&Grant { allow: vec![w.into()], ..Default::default() }).unwrap_err();
            assert!(!e.contains("Read(//") && !e.contains("(b)"), "{e}");
            assert!(validate(&Grant { deny: vec![w.into()], ..Default::default() }).is_ok(), "{w}");
        }
        assert!(validate(&Grant { allow: words(&["Bash(git log:*)", "Edit", "Read"]), ..Default::default() }).is_ok());
        assert!(validate(&Grant { limits: LimitsArg { max_budget_usd: Some(f64::NAN), ..Default::default() }, ..Default::default() }).is_err());
        assert!(validate(&Grant { limits: LimitsArg { max_turns: Some(0), ..Default::default() }, ..Default::default() }).is_err());
        let big = Grant { allow: (0..LIST_MAX).map(|i| format!("{i:0>120}")).collect(), ..Default::default() };
        assert!(validate(&big).unwrap_err().contains("bytes"));
    }
}
