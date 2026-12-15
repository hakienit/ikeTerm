//! What keeps a run away from the host (IKE-195 A, docs/desktop-identity-spec.md; Linear IKE-202). A run's agent has Bash and is the same
//! user as the host: with no fence it could read `host.json` and connect to the host as the Desktop, or write `host.db` and approve its own
//! gate. Every run the host starts gets Claude Code's sandbox in strict mode through `--settings` (a trusted scope a repo cannot loosen):
//! Bash reads nothing of the data folder, writes none of it, and reaches only the allowed domains; the Read and Edit tools, which the sandbox
//! does not cover, are denied the host's files by permission rules.
//!
//! The home folder (IKE-274, docs/h2c-read-fence-spec.md). Layer A: a fenced run's Bash reads nothing of the home folder but its own folder,
//! its worktree's common git folder, the built-in toolchain list (`READ`) and the folders of Settings; every one of them passes one folder
//! check (`Fence::refused`) on its real path, and one that fails refuses the run. No account folder is opened (M6: Bash runs with all of
//! `~/.claude` denied). Layer B: the named secrets (`SECRETS`) are denied to Bash where it is fenced and to the Read and Edit tools on every
//! OS, sandbox on or off. The scope guard: no run edits what widens the fence of a later run (a project's Claude settings, hooks, `.mcp.json`).
//! The lists come from the macOS measurement of the spec's section 7 (Claude Code 2.1.337, srt 0.0.83); Linux is from srt's source, not run.
//!
//! Hooks and MCP servers run outside the sandbox (Claude Code's rule). Windows has no sandbox: there only the Read and Edit rules hold
//! (IKE-227), and Bash reads and writes the host's files. The user may have the host start no run it cannot fence (`only_fenced`).
use crate::host_proto::msg::{SandboxSet, SandboxState};
use crate::lang::tr;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

/// The user's choice in the data folder: no run can write it, like the rest of the folder.
const CONFIG: &str = "sandbox.json";
/// Where it is written before it is renamed into place.
const CONFIG_TMP: &str = "sandbox.json.tmp";

/// The accounts' folders (`CLAUDE_CONFIG_DIR` of a run). Claude Code reads them outside the sandbox; Bash reads none of them (IKE-274).
const PROFILES: &str = "claude-profiles";
/// The host's and the Desktop's files, also when they do not exist yet as a run starts (the tools' rules name each one: a rule on the
/// whole folder would also take the accounts' folders).
// ponytail: a file the host starts writing later must be added here; what exists at a run's start is covered anyway
const HOST_FILES: &[&str] = &[
    "host.json", "host.db", "host.db-wal", "host.db-shm", "host.db-journal", "host.sock", "host.lock", "host.log", "events", "runs", "api.json", "voice", "config.json",
    "framework.json", "session.json", "state.json", "assignments.json", "monitors.json", "usage.json", "paste", "desktop.log", "panic.log", CONFIG, CONFIG_TMP, crate::keychain::FILE, crate::keychain::FILE_TMP, crate::keychain::FILE_LOCK, crate::keychain::FILE_MODE, crate::host::desktops::LIST, crate::host::desktops::LIST_TMP, crate::host_proto::proof::KEYS_DIR, "host.json.tmp", crate::host::lifecycle::UID_FILE, crate::host::lifecycle::UID_TMP,
];
/// Where Bash may reach (the user's choice, docs/desktop-identity-spec.md section 6).
pub const DOMAINS: &[&str] = &["codeload.github.com", "*.githubusercontent.com", "registry.npmjs.org", "pypi.org", "files.pythonhosted.org", "crates.io", "static.crates.io", "gitlab.com"];
/// Names that older versions allowed by default and a run no longer needs: it holds no credential for a forge (IKE-273). A saved list without
/// `domainsV` loses them once, in memory; the file is not rewritten until the user saves.
const DROPPED: &[&str] = &["github.com", "api.github.com"];
/// The key `set` writes into the file: the list was seen by a version that dropped `DROPPED`.
const DOMAINS_V: &str = "domainsV";
/// Package caches outside the working folder that installs write to: without them `npm install` and the like fail. Only the caches: a
/// folder that holds programs on the PATH (`~/.cargo/bin`, `~/go/bin`) or a tool's config (`~/.cargo/config.toml`) would let a run plant
/// what the host, or the next run, starts unfenced. `.cache` and `Library/Caches` left it (IKE-274): broad (a Hugging Face token), not
/// needed. Written only where a fenced run can fill it: npm's cache is content-addressed and checked on read. Read only: all of cargo's
/// (`registry`, `git`): the sources it unpacks are not checked again on use and the user's next unfenced build would run them (`build.rs`),
/// and a writable index or `.crate` cache would only let a run fill what that build reads; a crate that is not unpacked yet does not build
/// fenced (measured: one that is builds and tests, `--offline` or not). Read only: `go/pkg/mod` (no Go proxy is an allowed domain, so a new
/// module fails fenced all the same) and Playwright's browsers (no
/// download host is allowed either). Go's build cache is the run's own (`GOCACHE`, `RunFolders::go_cache`). `allowWrite` grants no read
/// (M3), so each one is also in `READ`.
const CACHES: &[&str] = &[".npm/_cacache", ".npm/_logs", ".bun/install/cache"];
/// What of an account's folder runs or configures Claude unfenced (hooks, MCP servers, plugins): the tools may not write it. Claude Code
/// keeps the run's own account folder; these cover the others too.
const PROFILE_CONFIG: &[&str] = &["settings.json", "settings.local.json", ".claude.json", "hooks/**", "plugins/**", "agents/**", "commands/**", "skills/**"];

/// What a fenced run's Bash reads in home, beside its folder (IKE-274, macOS and Linux): toolchain installs and package caches that hold no
/// credential file by the tool's own design. Needed on macOS by ikeTerm's build (M7, AC8): `.cargo/bin`, `.cargo/registry`, `.rustup`,
/// `.nvm`, `.local/bin`, `.npm/_cacache`. Kept narrow, not shown needed: `.npm/_logs`. For other toolchains, not measured: the rest. Not on
/// it, on purpose: `.gitconfig` and `.config/git` (tokens in `insteadOf`, `extraheader`), `.cargo/config.toml`, `.gem`, `.cache`,
/// `Library/Caches`, `.local/share/uv`.
const READ: &[&str] = &[
    ".cargo/bin", ".cargo/registry", ".cargo/git", ".rustup", ".nvm", ".local/bin", ".npm/_cacache", ".npm/_logs", ".volta/tools", ".fnm/node-versions", ".bun/bin",
    ".bun/install/cache", "go/bin", "go/pkg/mod", ".local/share/pnpm", ".cache/ms-playwright",
];
const READ_MACOS: &[&str] = &["Library/pnpm", "Library/Caches/ms-playwright"];
/// Layer B, relative to home: denied to Bash when fenced (those that exist) and to the Read and Edit tools always (IKE-274). Also the system
/// account's credentials and config, whatever the run's account.
const SECRETS: &[&str] = &[
    ".ssh", ".aws", ".gnupg", ".config/gcloud", ".azure", ".kube", ".docker", ".npmrc", ".netrc", ".git-credentials", ".config/git/credentials", ".pypirc", ".config/gh",
    ".terraform.d", ".tauri", ".cargo/credentials", ".cargo/credentials.toml", ".gradle/gradle.properties", ".m2/settings.xml", ".gem/credentials", ".cache/huggingface",
    ".zshrc", ".bashrc", ".zprofile", ".bash_profile", ".profile", ".zsh_history", ".bash_history", ".local/share/keyrings", ".mozilla", ".config/google-chrome",
    ".config/chromium", ".config/BraveSoftware", ".claude/.credentials.json", ".claude.json",
];
/// macOS: the login keychain, which `security` reads for anyone (Claude Code's own login is there), and the browsers' data.
const SECRETS_MACOS: &[&str] = &[
    "Library/Keychains", "Library/Safari", "Library/Cookies", "Library/Application Support/Google/Chrome", "Library/Application Support/Firefox",
    "Library/Application Support/BraveSoftware", "Library/Application Support/Microsoft Edge",
];
const SECRETS_WINDOWS: &[&str] = &["AppData/Roaming/GitHub CLI", "AppData/Roaming/gcloud"];
/// The host's own variables (never a request's) that name a secret's place, also outside home: their paths join layer B.
const SECRET_ENV: &[&str] = &["XDG_CONFIG_HOME", "GNUPGHOME", "KUBECONFIG", "AWS_SHARED_CREDENTIALS_FILE", "AWS_CONFIG_FILE", "TAURI_SIGNING_PRIVATE_KEY_PATH"];
/// What `XDG_CONFIG_HOME` holds of layer B.
const XDG_SECRETS: &[&str] = &["gh", "gcloud", "git/credentials"];
/// Of the run's own account folder, in layer B.
const ACCOUNT_SECRETS: &[&str] = &[".credentials.json", ".claude.json"];
/// The scope guard (B3a): of the run's folder, what a later run would take as settings, hooks, agents, commands, skills or MCP servers: the
/// whole `.claude` folder, so a file that is not there yet is covered by its folder. No tool edits it; a fenced run's Bash does not write
/// it. Linux, a `.claude` that is there: see `scope_write`.
const SCOPE_FILES: &[&str] = &[".claude", ".mcp.json"];
/// Linux, in a `.claude` that is there: the names Claude Code or ikeTerm loads or runs from it, denied each even when missing (with all it
/// holds already).
const SCOPE_NAMES: &[&str] = &[
    "settings.json", "settings.local.json", "hooks", "skills", "agents", "commands", "rules", "output-styles", "workflows", "plugins", "agent-memory",
    "agent-memory-local", "CLAUDE.md", "CLAUDE.local.md", "launch.json", "keybindings.json", "mcp.json", "scheduled_tasks.json", "statusline.sh",
    "statusline-command.sh", "statusline.js", "statusline.py",
];

/// What a fenced run's Bash may not write in its folder (`denyWrite`), and on Linux a folder it writes (`allowWrite`). bubblewrap makes a
/// mount point for each missing entry `srt` itself denies (`.claude/commands`, `.claude/agents`), and cannot inside a `.claude` made
/// read-only under the denied home: the sandbox would not start (measured in CI, IKE-274). So on Linux a `.claude` that is there is bound
/// writable on its own, which makes it a mount point (it cannot be renamed or removed, so no other `.claude` takes its place), and every
/// entry in it is denied, those it holds and the names of `SCOPE_NAMES`, each a mount point too. A new file of another name can be made;
/// no run loads one unless a denied file names it. A `.claude` that is a link, or none: the whole folder, as on the other systems.
fn scope_write(folder: &Path, by_entry: bool) -> Result<(Vec<PathBuf>, Option<PathBuf>), String> {
    let dir = folder.join(SCOPE_FILES[0]);
    let mut out: Vec<PathBuf> = SCOPE_FILES.iter().map(|f| folder.join(f)).collect();
    if !by_entry || !dir.symlink_metadata().is_ok_and(|m| m.is_dir()) {
        return Ok((out, None));
    }
    let held: Vec<PathBuf> = std::fs::read_dir(&dir).map_err(|e| format!("{}: {e}", dir.display()))?.take(WALK + 1).filter_map(|e| e.ok().map(|e| e.path())).collect();
    if held.len() > WALK {
        return Err(tr(format!("Lần chạy có hàng rào không bắt đầu: {} có hơn {WALK} mục", dir.display()), format!("a fenced run does not start: {} holds more than {WALK} entries", dir.display())));
    }
    out.retain(|p| *p != dir);
    for p in SCOPE_NAMES.iter().map(|n| dir.join(n)).chain(held) {
        if !out.contains(&p) {
            out.push(p);
        }
    }
    Ok((out, Some(dir)))
}
/// What a run may not write of its folder's git folder (IKE-312), by `git_dirs`' own rules: `(denyWrite paths, Edit-tool paths)`, the second
/// with whether the path is a folder (a rule for it and one for what is under it). `folder` is canonical. `by_entry` is Linux (as for
/// `scope_write`): Claude Code merges an `Edit` deny rule into `denyWrite`, and bubblewrap makes a mount point for a path that is missing, an
/// empty file or folder that git then reads (`.git/commondir` of a plain repo: "failed to read .git/commondir" in every git command). So
/// there a path is named only when it is there; the other systems name it either way (a seatbelt deny of a missing path only stops its
/// creation). The Linux cost: a hook folder, `config.worktree` or `commondir` that is not there yet can still be made by a run's Bash.
/// Per case:
/// - `.git` is a folder: `denyWrite` is `.git/hooks`; the tools also get `config`, `config.worktree`, `commondir` and `info` (a folder).
/// - `.git` is a file (a linked worktree): `denyWrite` is the common folder's `hooks` (through `git_common`, the one reading of the pointers,
///   only when it exists: a mount point cannot be made outside the run's folder) and the pointer file itself (no normal git command writes it,
///   only `git worktree repair` and `move`); the tools get the same. No `<folder>/.git/hooks` rule: a path under a file fails bubblewrap with
///   ENOTDIR. A pointer the hardened rules refuse adds only the pointer file.
/// - `.git` is a link: the hooks of the folder it leads to, when that is inside the run's folder (the only place a run writes), else nothing.
///   A fenced run is refused there anyway (`git_common`).
/// - no `.git`: nothing, on every system: a rule for `.git/hooks` could become a mount at `.git` and break `git init`. The Write tool could
///   create `.git/hooks` there; it is a folder that is not a repo yet.
///
/// Not a closed door: `.git/config` is not named in `denyWrite` here (measured with seatbelt: it stops `git config`, `git branch -u`, `git
/// remote add`, as git renames `config.lock` over it), only in the tools' rules. But Claude Code merges those into `denyWrite`, so in a real
/// run `config`, `commondir`, `config.worktree` and `info` are probably denied to Bash too: `git config`, `git branch -u`, `git remote add`
/// and `git push -u` may then fail in fenced runs (sandbox-runtime's `allowGitConfig` is off by default and may already do that today).
/// Unverified: no real Claude run, a measurement of `allowGitConfig` and of whether a linked worktree's common folder is writable to the
/// run is V1-9.
fn git_guard(folder: &Path, recorded: Option<&Path>, by_entry: bool) -> (Vec<PathBuf>, Vec<(PathBuf, bool)>) {
    let named = |p: PathBuf| p.symlink_metadata().is_ok() || !by_entry;
    let dot = folder.join(".git");
    let Ok(meta) = dot.symlink_metadata() else { return (vec![], vec![]) };
    if meta.is_dir() {
        let edit = [("hooks", true), ("config", false), ("config.worktree", false), ("commondir", false), ("info", true)];
        let edit = edit.into_iter().map(|(n, d)| (dot.join(n), d)).filter(|(p, _)| named(p.clone())).collect();
        return (Some(dot.join("hooks")).filter(|h| named(h.clone())).into_iter().collect(), edit);
    }
    if meta.file_type().is_symlink() {
        let hooks: Vec<PathBuf> = std::fs::canonicalize(&dot).ok().filter(|r| r.is_dir() && r.starts_with(folder)).map(|r| r.join("hooks")).filter(|h| named(h.clone())).into_iter().collect();
        return (hooks.clone(), hooks.into_iter().map(|h| (h, true)).collect());
    }
    let hooks: Vec<PathBuf> = match git_common(folder, recorded) {
        Ok(Some(c)) => std::fs::canonicalize(c.join("hooks")).ok().filter(|h| h.is_dir()).into_iter().collect(),
        _ => vec![],
    };
    let edit = hooks.iter().map(|h| (h.clone(), true)).chain([(dot.clone(), false)]).collect();
    (hooks.into_iter().chain([dot]).collect(), edit)
}
/// Of the system account's folder, the same.
const SCOPE_ACCOUNT: &[&str] = &[".claude/settings.json", ".claude/settings.local.json", ".claude/hooks"];
/// Where the worktrees of runs live (`config.rs`), relative to home: a run writes there, so no Settings folder is in it.
const WORKSPACES: &[&str] = &["iketerm/workspaces", "iketerm-dev/workspaces"];
/// The most folders the Settings list holds, and the longest one.
pub const MAX_READ: usize = 64;
/// The most entries looked at, of a request or of the file, before the cap: duplicates may pass `MAX_READ`, not this.
const WALK: usize = 4 * MAX_READ;
const MAX_PATH: usize = 1024;
/// Paths compare without regard to case where the file system does so by default.
const CI: bool = cfg!(any(target_os = "macos", windows));
/// A `readExtra` item that is not text, as `readDropped` names it.
const NOT_TEXT: &str = "(not text)";

/// The user's choice. A file that is missing or cannot be read is the default, fenced: never off by mistake.
pub fn load(data: &Path) -> SandboxSet {
    read_file(data, host_home().as_deref()).set
}

/// The file as `load` reads it, with what was left out of it.
struct Loaded {
    set: SandboxSet,
    /// Of `DROPPED`, what a list saved before `domainsV` lost.
    dropped: Vec<String>,
    /// Of `readExtra`, what was not honoured.
    read_dropped: Vec<String>,
}

fn read_file(data: &Path, home: Option<&Path>) -> Loaded {
    let mut file: Option<Value> = std::fs::read(data.join(CONFIG)).ok().and_then(|b| serde_json::from_slice(&b).ok());
    // read on its own, after the rest (IKE-274): a wrong type there never resets `onlyFenced` or the domains to the default
    let read = file.as_mut().and_then(Value::as_object_mut).and_then(|o| o.remove("readExtra"));
    let old = file.as_ref().is_some_and(|v| v.get(DOMAINS_V).is_none());
    let mut s: SandboxSet = file.and_then(|v| serde_json::from_value(v).ok()).unwrap_or_else(|| SandboxSet {
        off: false,
        domains: DOMAINS.iter().map(|d| d.to_string()).collect(),
        only_fenced: false,
        allow_unfenced: false,
        env_extra: None,
        read_extra: None,
    });
    let mut dropped = vec![];
    if old {
        s.domains.retain(|d| match DROPPED.iter().find(|n| d.trim().eq_ignore_ascii_case(n)) {
            Some(n) => {
                if !dropped.iter().any(|x: &String| x == n) {
                    dropped.push(n.to_string());
                }
                false
            }
            None => true,
        });
    }
    // the file can be edited by hand: a name that `set` would refuse is not honoured, and not given back to the Desktop to save again
    let mut extra = s.env_extra.take().unwrap_or_default();
    extra.retain(|n| super::envallow::denied(n).is_none());
    extra.truncate(super::envallow::MAX_EXTRA);
    s.env_extra = Some(extra);
    let (read_extra, read_dropped) = read_list(read, data, home);
    s.read_extra = Some(read_extra);
    Loaded { set: s, dropped, read_dropped }
}

/// `readExtra` of the file: the entries `set` would take, and the text of the rest. Never wider than what `set` saves.
fn read_list(v: Option<Value>, data: &Path, home: Option<&Path>) -> (Vec<String>, Vec<String>) {
    let items = match v {
        None => return (vec![], vec![]),
        Some(Value::Array(a)) => a,
        Some(_) => return (vec![], vec![NOT_TEXT.into()]),
    };
    let fence = home.map(|h| Fence::new(h, data, None, &host_env()));
    let (mut keep, mut keys, mut dropped) = (vec![], vec![], vec![]);
    // a hand-made file of any size: only so many items are looked at, and named
    for item in items.into_iter().take(WALK) {
        let Some(text) = item.as_str() else {
            dropped.push(NOT_TEXT.to_string());
            continue;
        };
        let checked = match &fence {
            Some(f) => f.entry(text).ok(),
            // no home: nothing reads it (a fenced run is refused), and nothing can be checked
            None => Some((text.to_string(), PathBuf::from(text))),
        };
        match checked {
            Some((stored, p)) if keep.len() < MAX_READ => {
                let k = key(&p, CI);
                if !keys.contains(&k) {
                    keys.push(k);
                    keep.push(stored);
                }
            }
            _ => dropped.push(text.chars().take(MAX_PATH).collect()),
        }
    }
    dropped.dedup();
    dropped.truncate(MAX_READ);
    (keep, dropped)
}

/// What Settings shows: `run_state` with the built-in list and the account files that widen the fence.
pub fn state(data: &Path) -> SandboxState {
    let mut st = run_state(data);
    st.read_builtin = builtin().iter().map(|r| r.to_string()).collect();
    st.widened_by = widened_by(data, host_home().as_deref());
    st
}

/// What a run start needs of the user's choice, read once per start: no scan of the accounts' folders.
pub fn run_state(data: &Path) -> SandboxState {
    run_state_probed(data).0
}

/// `run_state` and the number of the probe of the machine its `missing` came from (V1-7 12.9, m8): two readings with one number are one probe.
pub fn run_state_probed(data: &Path) -> (SandboxState, u64) {
    let l = read_file(data, host_home().as_deref());
    let (missing, probe) = reading(data);
    let st = SandboxState {
        set: l.set,
        defaults: DOMAINS.iter().map(|d| d.to_string()).collect(),
        missing: missing.map(String::from),
        dropped: l.dropped,
        read_builtin: vec![],
        read_dropped: l.read_dropped,
        widened_by: vec![],
    };
    (st, probe)
}

/// Saves the user's choice (whole, through a temporary file) after checking every domain.
pub fn set(data: &Path, a: &SandboxSet) -> Result<SandboxState, String> {
    let mut domains: Vec<String> = vec![];
    for d in &a.domains {
        let d = d.trim().trim_end_matches('.').to_ascii_lowercase();
        let host = d.strip_prefix("*.").unwrap_or(&d);
        let ok = host.contains('.') && host.len() <= 253 && host.split('.').all(|l| !l.is_empty() && l.len() <= 63 && l.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'));
        if !ok {
            return Err(format!("not a domain: {d}"));
        }
        if !domains.contains(&d) {
            domains.push(d);
        }
    }
    if domains.len() > 200 {
        return Err("at most 200 domains".into());
    }
    // the variables a run is given beside the built-in list (IKE-272): each checked, none that looks like a secret
    let mut env_extra: Vec<String> = vec![];
    let wanted = match &a.env_extra {
        Some(list) => list.clone(),
        None => load(data).env_extra.unwrap_or_default(),
    };
    for n in &wanted {
        let n = n.trim();
        if let Some(why) = super::envallow::denied(n) {
            return Err(crate::lang::tr(format!("Không thêm vào môi trường của lần chạy: {n} ({})", super::envallow::why_vi(why)), format!("not added to the environment of a run: {n} ({why})")));
        }
        if !env_extra.iter().any(|x| x == n) {
            env_extra.push(n.to_string());
        }
    }
    if env_extra.len() > super::envallow::MAX_EXTRA {
        return Err(crate::lang::tr(format!("Tối đa {} biến", super::envallow::MAX_EXTRA), format!("at most {} variables", super::envallow::MAX_EXTRA)));
    }
    // the folders a fenced run reads beside the built-in list (IKE-274)
    let read_extra = match &a.read_extra {
        Some(list) => check_read(data, host_home().as_deref(), list)?,
        None => load(data).read_extra.unwrap_or_default(),
    };
    let tmp = data.join(CONFIG_TMP);
    let mut body = serde_json::to_value(SandboxSet { off: a.off, domains, only_fenced: a.only_fenced, allow_unfenced: a.allow_unfenced, env_extra: Some(env_extra), read_extra: Some(read_extra) }).map_err(|e| e.to_string())?;
    body[DOMAINS_V] = json!(1);
    let body = serde_json::to_vec(&body).map_err(|e| e.to_string())?;
    std::fs::write(&tmp, body).and_then(|_| std::fs::rename(&tmp, data.join(CONFIG))).map_err(|e| format!("{CONFIG}: {e}"))?;
    Ok(state(data))
}

/// The Settings list as it is saved: each entry checked as written (after `~/` or home-relative is made absolute), the same folder once.
fn check_read(data: &Path, home: Option<&Path>, wanted: &[String]) -> Result<Vec<String>, String> {
    if wanted.is_empty() {
        return Ok(vec![]);
    }
    let cap = || tr(format!("Tối đa {MAX_READ} thư mục"), format!("at most {MAX_READ} folders"));
    if wanted.len() > WALK {
        return Err(cap());
    }
    let home = home.ok_or_else(|| tr("Không biết thư mục home của host", "the host's home folder is unknown"))?;
    let f = Fence::new(home, data, None, &host_env());
    let (mut out, mut keys) = (vec![], vec![]);
    for e in wanted {
        let e = e.trim();
        let (stored, p) = f.entry(e).map_err(|why| tr(format!("Không thêm vào danh sách thư mục được đọc: {e} ({})", why_vi(why)), format!("not added to the folders a run reads: {e} ({why})")))?;
        let k = key(&p, f.ci);
        if !keys.contains(&k) {
            keys.push(k);
            out.push(stored);
        }
    }
    if out.len() > MAX_READ {
        return Err(cap());
    }
    Ok(out)
}

/// Whether the runs of the host are fenced: its sandbox is on and this machine has one.
pub fn fences(s: &SandboxState) -> bool {
    !s.set.off && s.missing.is_none()
}

/// Why a run may not start (IKE-227): the user wants fenced runs only, and this one would not be.
pub fn refusal(s: &SandboxState) -> Option<String> {
    if !s.set.only_fenced || fences(s) {
        return None;
    }
    let why = if s.set.off { "the sandbox is off".to_string() } else { format!("this machine has no sandbox ({})", s.missing.as_deref().unwrap_or("os")) };
    Some(format!("the host only starts fenced runs (Settings › Agent), and {why}"))
}

/// Work the owner started by hand: the Desktop, or a step of a Plan the Desktop approved (`plan:<id>`). Exact, case-sensitive. The one line both
/// the fence's rule (`unattended_refusal`) and the kill switch (`Tasks::refuse_stopped`, V1-7) draw.
pub fn by_hand(by: &str) -> bool {
    by == crate::host_proto::msg::CLIENT_DESKTOP || by.starts_with("plan:")
}

/// Why work that nobody at the Desktop asked for by hand may not start (IKE-271): the host cannot fence a run (no sandbox on this machine, or
/// it is off), the owner has not allowed that, and `by` is not exactly the Desktop. `by` is who decided, as the host recorded it from the
/// path the start came in by (`desktop`, `rule:<id>`, `discord`, `phone:<name>`, `extension:<id>`, `bot`, ...): an empty or unknown one is refused.
/// `plan:<id>` is a step of a Plan, and only the Desktop approves a Plan (`decide_plan`), so it counts as by hand.
pub fn unattended_refusal(s: &SandboxState, by: &str) -> Option<String> {
    if s.set.allow_unfenced || fences(s) || by_hand(by) {
        return None;
    }
    let why = if s.set.off { "the sandbox is off".to_string() } else { format!("this machine has no sandbox ({})", s.missing.as_deref().unwrap_or("os")) };
    Some(format!("the host does not start this without the Desktop ({why}): Settings › Agent can allow unattended runs without a fence"))
}

/// For tests of what a rule, the phone or an extension starts: this machine may not fence a run (Windows CI), and these are not tests of that.
#[cfg(test)]
pub fn allow_unfenced_for_tests(data: &Path) {
    set(data, &SandboxSet { off: false, domains: vec![], only_fenced: false, allow_unfenced: true, env_extra: None, read_extra: None }).unwrap();
}

/// Why this machine cannot fence a run: Claude Code then runs it unfenced (`failIfUnavailable: false`). Found once, except what the user
/// can fix on Linux (installing a program, allowing user namespaces), which is looked at again a minute later, with no host restart.
pub fn missing() -> Option<&'static str> {
    missing_probed().0
}

/// `missing()` and the number of the real probe it comes from: 1 for the first, and one more for each probe after it.
fn missing_probed() -> (Option<&'static str>, u64) {
    use std::time::{Duration, Instant};
    static FOUND: std::sync::Mutex<Option<(Option<&'static str>, Instant, u64)>> = std::sync::Mutex::new(None);
    let mut found = FOUND.lock().unwrap_or_else(|e| e.into_inner());
    match *found {
        Some((why, at, n)) if !(cfg!(target_os = "linux") && why.is_some()) || at.elapsed() < Duration::from_secs(60) => (why, n),
        _ => {
            let why = find_missing();
            let n = found.map_or(0, |f| f.2) + 1;
            *found = Some((why, Instant::now(), n));
            (why, n)
        }
    }
}

/// The machine's reading `run_state` takes. In a test, a reading set for the data folder with `reading_for_tests` stands in for the real one,
/// so every reader of the fence (the look, the start check, the audit flag) sees the same answer on every OS.
fn reading(data: &Path) -> (Option<&'static str>, u64) {
    #[cfg(test)]
    if let Some(r) = test_reading(data) {
        return r;
    }
    let _ = data;
    missing_probed()
}

#[cfg(test)]
type Readings = Vec<(PathBuf, Option<&'static str>, u64)>;
#[cfg(test)]
static READINGS: std::sync::Mutex<Readings> = std::sync::Mutex::new(Vec::new());

#[cfg(test)]
fn reading_key(data: &Path) -> PathBuf {
    std::fs::canonicalize(data).unwrap_or_else(|_| data.to_path_buf())
}

#[cfg(test)]
fn test_reading(data: &Path) -> Option<(Option<&'static str>, u64)> {
    let k = reading_key(data);
    READINGS.lock().unwrap_or_else(|e| e.into_inner()).iter().find(|r| r.0 == k).map(|r| (r.1, r.2))
}

/// Tests only: what this data folder's machine reads as. `Some(None)` can fence, `Some(Some("windows"))` cannot, `None` the real reading again.
/// `fresh` is a new probe of the machine (a higher number); not fresh, the answer is the cached one (the same number).
#[cfg(test)]
pub fn reading_for_tests(data: &Path, missing: Option<Option<&'static str>>, fresh: bool) {
    let k = reading_key(data);
    let mut all = READINGS.lock().unwrap_or_else(|e| e.into_inner());
    let probe = all.iter().find(|r| r.0 == k).map_or(1, |r| if fresh { r.2 + 1 } else { r.2 });
    all.retain(|r| r.0 != k);
    if let Some(m) = missing {
        all.push((k, m, probe));
    }
}

fn find_missing() -> Option<&'static str> {
    if cfg!(windows) {
        Some("windows")
    } else if cfg!(target_os = "macos") {
        (!Path::new("/usr/bin/sandbox-exec").exists()).then_some("os")
    } else if cfg!(target_os = "linux") {
        // bubblewrap must start, not only be there: a kernel that restricts user namespaces stops it
        let runs = |program: &str, args: &[&str]| {
            std::process::Command::new(program).args(args).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status().is_ok_and(|s| s.success())
        };
        if !runs("bwrap", &["--ro-bind", "/", "/", "--dev", "/dev", "--unshare-all", "true"]) {
            Some("bubblewrap")
        } else if !runs("socat", &["-V"]) {
            Some("socat")
        } else if !runs("bwrap", &["--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--unshare-all", "unshare", "--user", "--map-root-user", "true"]) {
            // the seccomp filter starts in a user namespace of its own inside bubblewrap; Ubuntu 24.04's AppArmor takes that one's
            // capabilities (`kernel.apparmor_restrict_unprivileged_userns`), and the sandbox does not start (IKE-230)
            Some("userns")
        } else {
            None
        }
    } else {
        Some("os")
    }
}

/// The home folder, the host process's own (`HOME`, else `USERPROFILE`), as a real path. Never a request's or a grant's `HOME` (B2).
/// On Windows `USERPROFILE` first: an MSYS `HOME` (`/c/Users/a`) is no Windows path. A name whose value is no folder gives way to the next.
pub fn host_home() -> Option<PathBuf> {
    let names: &[&str] = if cfg!(windows) { &["USERPROFILE", "HOME"] } else { &["HOME", "USERPROFILE"] };
    names.iter().filter_map(std::env::var_os).filter(|h| !h.is_empty()).find_map(|h| std::fs::canonicalize(h).ok())
}

/// Variables that move what a program takes as home or as its config folders: only the host's own stand (B2).
const HOME_VARS: &[&str] = &["HOME", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME"];

/// The run's environment as the request built it, with home pinned to the host's (B2): a `HOME` of a request or a grant would have Claude
/// load the user scope (settings, hooks, `apiKeyHelper`, MCP servers of a `.claude.json`) from a folder a run can write, and that runs
/// outside the sandbox. Called before the fence is built, for headless and interactive runs alike; the child applies `env` last.
pub fn pin_home(env: &mut BTreeMap<String, String>) {
    env.retain(|k, _| !HOME_VARS.iter().any(|h| h.eq_ignore_ascii_case(k)));
    // the host's own values, as the host has them (on Windows Claude finds its login under `USERPROFILE`): set last, so a request's
    // `env_remove` cannot take them away either
    let own: &[&str] = if cfg!(windows) { &["USERPROFILE", "HOMEDRIVE", "HOMEPATH", "HOME"] } else { &["HOME"] };
    for n in own {
        if let Ok(v) = std::env::var(n) {
            env.insert(n.to_string(), v);
        }
    }
}

/// A run's own Go build cache, made empty, outside home and the data folder (both fenced): `GOCACHE` of a fenced run. The caller removes it
/// when the run ends. None: not fenced, or it could not be made (Go then fails to write its cache, as before).
pub fn go_cache(fenced: bool, execution: &str) -> Option<PathBuf> {
    let name: String = execution.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').take(64).collect();
    static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
    let n = N.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!("iketerm-go-{}-{n}-{name}", std::process::id()));
    // new and the user's own (0700 on unix): a folder already there, made by someone else in a shared /tmp, is not taken
    #[allow(unused_mut)] // only the unix branch below changes it
    let mut b = std::fs::DirBuilder::new();
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut b, 0o700);
    (fenced && !cfg!(windows) && !name.is_empty() && b.create(&dir).is_ok()).then_some(dir)
}

/// The host's own values of `SECRET_ENV`.
fn host_env() -> Vec<(String, String)> {
    SECRET_ENV.iter().filter_map(|n| std::env::var(n).ok().map(|v| (n.to_string(), v))).collect()
}

/// What a run's fence is built from (IKE-274).
#[derive(Debug, Clone)]
pub struct RunFolders {
    /// The run's working folder: the Task's worktree or the project folder.
    pub folder: PathBuf,
    /// The common git folder of a linked worktree, as the host recorded it (`recorded_git`).
    pub git_common: Option<PathBuf>,
    /// The run's account folder (`CLAUDE_CONFIG_DIR`), or the system account's.
    pub account: Option<PathBuf>,
    /// The host process's home folder (real path); none: unknown, and a fenced run is refused.
    pub home: Option<PathBuf>,
    /// The run's PATH: it adds nothing to the fence, its folders under home off the list are told in `host.log`.
    pub path: Vec<PathBuf>,
    /// The host's own `SECRET_ENV` values.
    pub host_env: Vec<(String, String)>,
    /// Go's build cache for this run only (`GOCACHE`): read and written by it, made and removed by the adapter.
    pub go_cache: Option<PathBuf>,
}

impl RunFolders {
    /// The folders of a run in `cwd` whose environment is `env`: the account and the PATH from it (the PATH else the login PATH); home and
    /// the secret paths from the host process only, never from `env`.
    pub fn of(cwd: &str, git_common: Option<&str>, env: &BTreeMap<String, String>) -> Self {
        let path = env.get("PATH").map(String::as_str).or_else(|| crate::pty::login_path()).map(|p| std::env::split_paths(p).collect()).unwrap_or_default();
        RunFolders { folder: cwd.into(), git_common: git_common.map(PathBuf::from), account: env.get("CLAUDE_CONFIG_DIR").map(PathBuf::from), home: host_home(), path, host_env: host_env(), go_cache: None }
    }
}

/// `p` as compared: lower case where paths are not case-sensitive; on Windows without the `\\?\` of a real path and with `\` only, so a
/// real path and a joined one compare part by part.
fn key(p: &Path, ci: bool) -> PathBuf {
    let mut t = s(p);
    if cfg!(windows) {
        if let Some(rest) = t.strip_prefix(r"\\?\").filter(|r| r.as_bytes().get(1) == Some(&b':')) {
            t = rest.to_string();
        }
        t = t.replace('/', "\\");
    }
    PathBuf::from(if ci { t.to_lowercase() } else { t })
}

/// What the folder check compares a path with.
struct Fence {
    home: PathBuf,
    /// The data folder as given and as a real path.
    data: Vec<PathBuf>,
    secrets: Vec<PathBuf>,
    ci: bool,
}

impl Fence {
    fn new(home: &Path, data: &Path, account: Option<&Path>, host_env: &[(String, String)]) -> Fence {
        let mut d = vec![data.to_path_buf()];
        d.extend(std::fs::canonicalize(data).ok().filter(|r| r != data));
        Fence { home: home.to_path_buf(), data: d, secrets: secret_paths(Some(home), account, host_env), ci: CI }
    }

    /// Why a fenced run may not read `p`, or none: the one folder check of every `allowRead` source (B1). `entry`: a folder of Settings,
    /// also refused in a folder a run writes. `holds_ok`: a folder that holds a layer B entry passes (the run's own folder on macOS, M2).
    fn refused(&self, p: &Path, entry: bool, holds_ok: bool) -> Option<&'static str> {
        let text = s(p);
        if text.trim().is_empty() {
            return Some("empty");
        }
        if text.chars().count() > MAX_PATH {
            return Some("too long");
        }
        if text.split(['/', '\\']).any(|c| c == "..") {
            return Some("has ..");
        }
        let k = |x: &Path| key(x, self.ci);
        let pk = k(p);
        if p.parent().is_none() || k(&self.home).starts_with(&pk) {
            return Some("the whole disk or home");
        }
        if self.data.iter().any(|d| pk.starts_with(k(d))) {
            return Some("ikeTerm's data");
        }
        // `holds_ok` lets a run's folder hold a layer B entry (M2), but never the keychain folder: a run that may read `~/Library` reads the
        // login keychain file, which is the only barrier between a run and every token ikeTerm keeps there (IKE-276, AC19)
        let keychains = k(&self.home.join("Library/Keychains"));
        if self.secrets.iter().map(|x| k(x)).any(|x| pk.starts_with(&x) || ((!holds_ok || x == keychains) && x.starts_with(&pk))) {
            return Some("a secret folder");
        }
        let writes = CACHES.iter().map(|c| k(&self.home.join(c))).any(|c| pk.starts_with(&c) && pk != c) || WORKSPACES.iter().any(|w| pk.starts_with(k(&self.home.join(w))));
        (entry && writes).then_some("a folder a run writes")
    }

    /// A Settings entry as written: as saved, and the folder it names.
    fn entry(&self, text: &str) -> Result<(String, PathBuf), &'static str> {
        let e = text.trim();
        if e.chars().count() > MAX_PATH {
            return Err("too long");
        }
        // checked as written: joined to a `\\?\` home, Windows takes the `..` out (`a/../b` would name `b`)
        if e.split(['/', '\\']).any(|c| c == "..") {
            return Err("has ..");
        }
        let (stored, p) = expand(e, &self.home);
        match self.refused(&p, true, false) {
            Some(why) => Err(why),
            None => Ok((stored, p)),
        }
    }
}

/// An entry of the Settings list as a folder: absolute, or relative to home (`~`, `$HOME` and `${HOME}` say home too).
fn expand(e: &str, home: &Path) -> (String, PathBuf) {
    if e.is_empty() {
        return (String::new(), PathBuf::new());
    }
    for pre in ["~", "$HOME", "${HOME}"] {
        if let Some(rest) = e.strip_prefix(pre) {
            if rest.is_empty() {
                return (e.to_string(), home.to_path_buf());
            }
            if let Some(r) = rest.strip_prefix(['/', '\\']) {
                return (r.to_string(), home.join(r));
            }
        }
    }
    (e.to_string(), home.join(e))
}

/// `Fence::refused`'s reason, in Vietnamese.
fn why_vi(why: &str) -> &'static str {
    match why {
        "empty" => "trống",
        "too long" => "quá dài",
        "has .." => "có ..",
        "the whole disk or home" => "cả ổ đĩa hoặc thư mục home",
        "ikeTerm's data" => "dữ liệu của ikeTerm",
        "a secret folder" => "thư mục bí mật",
        "a folder a run writes" => "thư mục lần chạy ghi được",
        "not text" => "đường dẫn không phải văn bản",
        _ => "không phải thư mục git của repo",
    }
}

/// The layer B names of this OS, relative to home.
fn secret_names() -> Vec<&'static str> {
    let os: &[&str] = if cfg!(target_os = "macos") {
        SECRETS_MACOS
    } else if cfg!(windows) {
        SECRETS_WINDOWS
    } else {
        &[]
    };
    [SECRETS, os].concat()
}

/// The built-in read list of this OS, relative to home: none on Windows, which has no fence.
fn builtin() -> Vec<&'static str> {
    if cfg!(windows) {
        vec![]
    } else if cfg!(target_os = "macos") {
        [READ, READ_MACOS].concat()
    } else {
        READ.to_vec()
    }
}

/// Layer B as paths: the names under home, the account's own credentials, the host's `SECRET_ENV` paths; and the real path of each one that
/// is a link (a link is judged by its target, M5).
fn secret_paths(home: Option<&Path>, account: Option<&Path>, host_env: &[(String, String)]) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = home.into_iter().flat_map(|h| secret_names().into_iter().map(move |n| h.join(n))).collect();
    out.extend(account.into_iter().flat_map(|a| ACCOUNT_SECRETS.iter().map(move |n| a.join(n))));
    for (k, v) in host_env.iter().filter(|(_, v)| !v.is_empty()) {
        let parts: Vec<PathBuf> = match k.as_str() {
            "KUBECONFIG" => std::env::split_paths(v).collect(),
            "XDG_CONFIG_HOME" => XDG_SECRETS.iter().map(|x| Path::new(v).join(x)).collect(),
            _ => vec![PathBuf::from(v)],
        };
        out.extend(parts.into_iter().filter(|p| p.is_absolute()));
    }
    let real: Vec<PathBuf> = out.iter().filter_map(|p| std::fs::canonicalize(p).ok()).collect();
    for r in real {
        if !out.contains(&r) {
            out.push(r);
        }
    }
    out
}

/// Whether one `worktrees/<n>/gitdir` of the common git folder `common` names `<folder>/.git`: the repo says `folder` is its worktree.
/// `<folder>/.git` must itself be a plain entry, not a link (a link would stand for another worktree's file), and the repo's files are read
/// as plain files: git never writes them as links. A back-reference is the repo's text (IKE-303): a UNC or device path is not opened, since
/// `canonicalize` would reach out to it.
fn points_back(common: &Path, folder: &Path) -> bool {
    let Ok(folder) = std::fs::canonicalize(folder) else { return false };
    let want = folder.join(".git");
    if !std::fs::symlink_metadata(&want).is_ok_and(|m| !m.file_type().is_symlink()) {
        return false;
    }
    std::fs::read_dir(common.join("worktrees")).into_iter().flatten().flatten().take(1000).any(|e| {
        crate::git::hardened::read_regular(&e.path().join("gitdir"), 64 * 1024, false)
            .map(|b| String::from_utf8_lossy(&b).into_owned())
            .filter(|t| crate::git::hardened::is_local_path(crate::git::hardened::line(t)))
            .and_then(|t| std::fs::canonicalize(e.path().join(crate::git::hardened::line(&t))).ok())
            .is_some_and(|p| p == want)
    })
}

/// The host's record of a run's common git folder (B1): `<repo>/.git` of the Task's repo when the repo itself lists `cwd` as one of its
/// worktrees (`.git/worktrees/<n>/gitdir`), never from what the worktree's own `.git` file says. None for the repo's own folder.
pub fn recorded_git(repo: &str, cwd: &str) -> Option<String> {
    let common = std::fs::canonicalize(Path::new(repo).join(".git")).ok().filter(|c| c.is_dir())?;
    points_back(&common, Path::new(cwd)).then(|| s(&common))
}

/// The common git folder a fenced run of `folder` reads (B1): the host's record; else, for a `.git` file in the folder itself (a `.git`
/// above it never widens the list), the folder it names when that is a `.git` whose `worktrees/<n>/gitdir` points back. The caller puts it
/// through the folder check. Err: the folder to name, a run is refused.
fn git_common(folder: &Path, recorded: Option<&Path>) -> Result<Option<PathBuf>, PathBuf> {
    if let Some(r) = recorded {
        return Ok(Some(r.to_path_buf()));
    }
    let dot = folder.join(".git");
    match std::fs::symlink_metadata(&dot) {
        // none, or a folder: the run's folder already holds it
        Err(_) => return Ok(None),
        Ok(m) if m.is_dir() => return Ok(None),
        // a link refuses a fenced run, on purpose (IKE-303): git never writes one, and a run could point its own at another worktree's file or
        // folder to get that repo into its reads
        Ok(m) if m.file_type().is_symlink() => return Err(dot),
        Ok(_) => {}
    }
    // the one reading of a worktree's pointers: local, no link below the user's own path, and the folder named points back
    let (_, _, common) = crate::git::hardened::git_dirs(folder).map_err(|_| dot.clone())?;
    let common = std::fs::canonicalize(&common).map_err(|_| dot.clone())?;
    if common.file_name().is_none_or(|n| n != ".git") || !points_back(&common, folder) {
        return Err(common);
    }
    Ok(Some(common))
}

/// What of an account's `settings.json` widens the fence (B3c): every `sandbox` key but `enabled: true`, nested ones by name.
/// Read size-capped, never written.
fn widens(file: &Path) -> Vec<String> {
    let Some(v) = std::fs::metadata(file).ok().filter(|m| m.is_file() && m.len() <= 1 << 20).and_then(|_| std::fs::read(file).ok()).and_then(|b| serde_json::from_slice::<Value>(&b).ok()) else {
        return vec![];
    };
    let name = |k: &str| k.chars().take(64).collect::<String>();
    let mut keys = vec![];
    // every key of the account's `sandbox` but `enabled: true`: it merges with the host's and any one may widen it (domains, sockets, ...)
    for (k, val) in v["sandbox"].as_object().into_iter().flatten().take(100) {
        match (k.as_str(), val) {
            ("enabled", Value::Bool(true)) => {}
            ("enabled", _) => keys.push(format!("sandbox.enabled: {}", name(&val.to_string()))),
            (_, Value::Object(o)) if !o.is_empty() => keys.extend(o.keys().take(100).map(|sub| format!("sandbox.{}.{}", name(k), name(sub)))),
            _ => keys.push(format!("sandbox.{}", name(k))),
        }
    }
    keys
}

/// The account settings files the host sees that widen the fence, as `<file>: <key>`: the system account's and each profile's.
fn widened_by(data: &Path, home: Option<&Path>) -> Vec<String> {
    let mut files: Vec<PathBuf> = home.map(|h| h.join(".claude").join("settings.json")).into_iter().collect();
    files.extend(std::fs::read_dir(data.join(PROFILES)).into_iter().flatten().flatten().take(100).map(|e| e.path().join("home").join("settings.json")));
    files.iter().flat_map(|f| widens(f).into_iter().map(move |k| format!("{}: {k}", f.display()))).collect()
}

/// When fenced (M17): git reads no global config (`~/.gitconfig` stays denied: it can hold `insteadOf` and `extraheader` secrets) and takes
/// the identity the run's folder had: the repo's own `user.name` and `user.email` first, then the host's global ones, each asked by the host
/// outside the fence. The repo's config is the one of the host's record or of a git folder that passed the checks of `git_common`; it is
/// read as a file (no includes, never git run in the folder). The caller adds each one the request did not set. Unfenced: nothing.
pub fn git_env(fenced: bool, folder: &Path, recorded: Option<&Path>) -> Vec<(String, String)> {
    if !fenced {
        return vec![];
    }
    let folder = std::fs::canonicalize(folder).unwrap_or_else(|_| folder.to_path_buf());
    let common = match git_common(&folder, recorded) {
        Ok(Some(c)) => Some(c),
        _ => Some(folder.join(".git")).filter(|g| g.symlink_metadata().is_ok_and(|m| m.is_dir())),
    };
    // a regular file only: a FIFO or a link there would hold or redirect the read
    let local = common.map(|c| c.join("config")).filter(|f| f.symlink_metadata().is_ok_and(|m| m.is_file() && m.len() <= 1 << 20));
    let get = |k: &str| local.as_deref().and_then(|f| git_config(Some(f), k)).or_else(|| git_config(None, k));
    identity(get("user.name"), get("user.email"))
}

/// One value of git's config: of `file` (its includes not followed), else of the user's global scope. Run by the host in its temp folder,
/// with a time cap: an include that names a FIFO must not hold a run's start.
fn git_config(file: Option<&Path>, key: &str) -> Option<String> {
    let mut c = std::process::Command::new("git");
    c.arg("config");
    match file {
        Some(f) => c.arg("--file").arg(f).arg("--no-includes"),
        None => c.arg("--global"),
    };
    c.args(["--get", key]).current_dir(std::env::temp_dir()).env("GIT_CONFIG_NOSYSTEM", "1");
    if let Some(p) = crate::pty::login_path() {
        c.env("PATH", p);
    }
    crate::platform::hide_window(&mut c);
    let out = crate::fetch::run_capped(c, None, std::time::Duration::from_secs(5)).ok()?;
    (out.code == Some(0)).then(|| out.stdout.trim().to_string()).filter(|v| !v.is_empty())
}

fn identity(name: Option<String>, email: Option<String>) -> Vec<(String, String)> {
    let mut v = vec![("GIT_CONFIG_GLOBAL".to_string(), "/dev/null".to_string())];
    for (value, names) in [(name, ["GIT_AUTHOR_NAME", "GIT_COMMITTER_NAME"]), (email, ["GIT_AUTHOR_EMAIL", "GIT_COMMITTER_EMAIL"])] {
        // a value git would not take whole, or that is not one line, is left out: git then says who is missing
        if let Some(x) = value.filter(|x| x.len() <= 256 && !x.contains(['\0', '\n', '\r'])) {
            v.extend(names.iter().map(|n| (n.to_string(), x.clone())));
        }
    }
    v
}

/// The PATH folders under home that the fence does not open (not inside an `allowRead` entry of `guard`): their programs do not run fenced.
/// Told in `host.log` by the caller, never a reason to refuse a run.
pub fn path_skipped(run: &RunFolders, guard: &Value) -> Vec<PathBuf> {
    let allowed: Vec<PathBuf> = guard["sandbox"]["filesystem"]["allowRead"].as_array().into_iter().flatten().filter_map(Value::as_str).map(|a| key(Path::new(a), CI)).collect();
    let Some(home) = run.home.as_deref().filter(|_| !allowed.is_empty()) else { return vec![] };
    let home = key(home, CI);
    let mut out: Vec<PathBuf> = vec![];
    for p in &run.path {
        let real = key(&std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf()), CI);
        if real.starts_with(&home) && !allowed.iter().any(|a| real.starts_with(a)) && !out.contains(p) {
            out.push(p.clone());
        }
    }
    out
}

/// `path_skipped` written to `host.log` (the host's stderr) as a run starts, names only.
pub fn log_skipped(execution: &str, run: &RunFolders, guard: &Value) {
    let skipped = path_skipped(run, guard);
    if !skipped.is_empty() {
        eprintln!("run {execution}: PATH folders the fence does not open, their programs do not run: {}", skipped.iter().map(|p| p.display().to_string()).collect::<Vec<_>>().join(", "));
    }
}

/// The settings for a run of the host whose data folder is `data`, for the folders of `run`. With the sandbox off they hold only the tools'
/// rules: the user's own sandbox settings, if any, then stand. Err: a fenced run that must not start (home unknown, a folder that fails the
/// check, an account whose settings widen the fence with `only_fenced` on), in the app's language. `st` is the start's `run_state`.
pub fn settings(data: &Path, run: &RunFolders, st: &SandboxState) -> Result<Value, String> {
    build(data, run, &st.set, fences(st))
}

/// `settings` for a fence the caller says holds or not.
fn build(data: &Path, run: &RunFolders, cfg: &SandboxSet, fenced: bool) -> Result<Value, String> {
    // the sandbox and the rules compare real paths: /tmp is /private/tmp on macOS
    let data = std::fs::canonicalize(data).unwrap_or_else(|_| data.to_path_buf());
    // no home, no layer B: every run is refused, fenced or not, on every OS (fail closed)
    let Some(home) = run.home.as_deref() else {
        return Err(tr("Lần chạy không bắt đầu: không biết thư mục home của host", "a run does not start: the host's home folder is unknown"));
    };
    let folder = std::fs::canonicalize(&run.folder).unwrap_or_else(|_| run.folder.clone());
    let secrets = secret_paths(Some(home), run.account.as_deref(), &run.host_env);
    let mut deny = vec![];
    let mut names: Vec<String> = HOST_FILES.iter().map(|n| n.to_string()).collect();
    for e in std::fs::read_dir(&data).into_iter().flatten().flatten() {
        let n = e.file_name().to_string_lossy().into_owned();
        if n != PROFILES && !names.contains(&n) {
            names.push(n);
        }
    }
    let both = |deny: &mut Vec<String>, p: &str| {
        for tool in ["Read", "Edit"] {
            deny.push(format!("{tool}({p})"));
            deny.push(format!("{tool}({p}/**)"));
        }
    };
    for n in &names {
        both(&mut deny, &rule_path(&data.join(n)));
    }
    let profiles = rule_path(&data.join(PROFILES));
    deny.extend(PROFILE_CONFIG.iter().map(|f| format!("Edit({profiles}/*/home/{f})")));
    // the system account's own: `~/.claude` and `~/.claude.json`
    let claude = rule_path(&home.join(".claude"));
    deny.extend(PROFILE_CONFIG.iter().map(|f| format!("Edit({claude}/{f})")));
    deny.push(format!("Edit({})", rule_path(&home.join(".claude.json"))));
    // layer B, for the tools: on every OS, the sandbox on or off (decision 5; Bash is not covered where nothing fences it)
    for p in &secrets {
        both(&mut deny, &rule_path(p));
    }
    // the scope guard (B3a): what would widen a later run's fence
    let at = rule_path(&folder);
    deny.extend(["Edit({at}/.claude)", "Edit({at}/.claude/**)", "Edit({at}/.mcp.json)"].map(|r| r.replace("{at}", &at)));
    // the git folder (IKE-312): the tools' rules and, below, the fenced run's `denyWrite`
    let (git_write, git_edit) = git_guard(&folder, run.git_common.as_deref(), cfg!(target_os = "linux"));
    for (p, dir) in &git_edit {
        let p = rule_path(p);
        deny.push(format!("Edit({p})"));
        if *dir {
            deny.push(format!("Edit({p}/**)"));
        }
    }
    let mut seen = std::collections::HashSet::new();
    deny.retain(|r| seen.insert(r.clone()));
    let mut v = json!({ "permissions": { "deny": deny } });
    if cfg.off {
        return Ok(v);
    }
    let refuse = |p: &Path, why: &str| tr(format!("Lần chạy có hàng rào không bắt đầu: {} ({})", p.display(), why_vi(why)), format!("a fenced run does not start: {} ({why})", p.display()));
    // the rules and the lists are text: a path that is not, would name another folder (fail closed)
    if fenced && let Some(p) = [home, folder.as_path()].into_iter().find(|p| p.to_str().is_none()) {
        return Err(refuse(p, "not text"));
    }
    let fence = Fence { home: home.to_path_buf(), data: vec![data.clone()], secrets: secrets.clone(), ci: CI };
    let mut deny_read = vec![s(&data)];
    let mut allow_read: Vec<String> = vec![];
    // Windows: no fence, the key stays as before (the data folder) with the named secrets; Bash is not covered there
    if !cfg!(windows) {
        deny_read.push(s(home));
        // every source on its real path, through the one check; one that fails refuses the fenced run
        let mut sources: Vec<(PathBuf, bool, bool)> = vec![(folder.clone(), false, cfg!(target_os = "macos"))];
        match git_common(&folder, run.git_common.as_deref()) {
            Ok(g) => sources.extend(g.map(|g| (g, false, false))),
            Err(p) if fenced => return Err(refuse(&p, "not the repo's git folder")),
            Err(_) => {}
        }
        sources.extend(builtin().into_iter().map(|r| (home.join(r), false, false)));
        let inside_run = |p: &Path| key(p, CI).starts_with(key(&folder, CI));
        for e in cfg.read_extra.iter().flatten() {
            let p = expand(e, home).1;
            // inside the run's folder it is read anyway, and the run could swap it for a link before the sandbox binds it: not added
            if inside_run(&p) || std::fs::canonicalize(&p).is_ok_and(|r| inside_run(&r)) {
                continue;
            }
            if let Some(why) = fence.refused(&p, true, false).filter(|_| fenced) {
                return Err(refuse(&p, why));
            }
            sources.push((p, true, false));
        }
        for (p, entry, holds_ok) in sources {
            // a folder that is not there has nothing to read
            let Ok(real) = std::fs::canonicalize(&p) else { continue };
            if fenced && real.to_str().is_none() {
                return Err(refuse(&p, "not text"));
            }
            match fence.refused(&real, entry, holds_ok) {
                None if !allow_read.contains(&s(&real)) => allow_read.push(s(&real)),
                None => {}
                Some(why) if fenced => return Err(refuse(&p, why)),
                Some(_) => {}
            }
        }
    }
    deny_read.extend(secrets.iter().filter(|p| p.symlink_metadata().is_ok()).map(|p| s(p)));
    let mut deny_write = vec![s(&data)];
    let (scope, scope_mount) = scope_write(&folder, cfg!(target_os = "linux"))?;
    deny_write.extend(scope.iter().chain(&git_write).map(|p| s(p)));
    deny_write.extend(SCOPE_ACCOUNT.iter().map(|f| s(&home.join(f))));
    let mut allow_write: Vec<String> = CACHES.iter().map(|c| home.join(c)).filter(|p| p.is_dir()).map(|p| s(&std::fs::canonicalize(&p).unwrap_or(p))).collect();
    allow_write.extend(scope_mount.map(|m| s(&std::fs::canonicalize(&m).unwrap_or(m))));
    if let Some(go) = run.go_cache.as_deref().and_then(|g| std::fs::canonicalize(g).ok()) {
        allow_read.push(s(&go));
        allow_write.push(s(&go));
    }
    // the user's choice of fenced runs only: an account whose own settings widen the fence does not run (B3c)
    if fenced && cfg.only_fenced {
        let file = run.account.clone().unwrap_or_else(|| home.join(".claude")).join("settings.json");
        if let Some(k) = widens(&file).first() {
            return Err(tr(format!("Lần chạy có hàng rào không bắt đầu: {} nới hàng rào ({k})", file.display()), format!("a fenced run does not start: {} widens the fence ({k})", file.display())));
        }
    }
    v["sandbox"] = sandbox_key(cfg, deny_read, allow_read, deny_write, allow_write);
    Ok(v)
}

fn sandbox_key(cfg: &SandboxSet, deny_read: Vec<String>, allow_read: Vec<String>, deny_write: Vec<String>, allow_write: Vec<String>) -> Value {
    json!({
        "enabled": true,
        // with only fenced runs, Claude Code is asked to refuse Bash where the sandbox does not start (M13, not measured); else the user's
        // choice: no sandbox (Windows, Linux without bubblewrap) runs anyway, and Settings says so
        "failIfUnavailable": cfg.only_fenced,
        "allowUnsandboxedCommands": false,
        // Bash stays what the run's permissions make it: a sandbox does not allow it by itself
        "autoAllowBashIfSandboxed": false,
        // macOS: lets Go programs (`gh`) reach the system's TLS trust service; without it their HTTPS fails certificate checks
        "enableWeakerNetworkIsolation": true,
        "filesystem": { "denyRead": deny_read, "allowRead": allow_read, "denyWrite": deny_write, "allowWrite": allow_write },
        "network": { "allowedDomains": cfg.domains, "strictAllowlist": true },
    })
}

fn s(p: &Path) -> String {
    p.to_string_lossy().into_owned()
}

/// An absolute path as a permission rule writes it: `//` and the path without its leading `/`.
fn rule_path(p: &Path) -> String {
    rule_of(&s(p), cfg!(windows))
}

/// Windows: Claude Code matches a rule on the path in POSIX form, `C:\Users\a` as `/c/Users/a` (its permissions docs); a canonical path
/// starts with `\\?\`. Not yet tried with a real Claude on Windows.
fn rule_of(p: &str, windows: bool) -> String {
    if !windows {
        return format!("/{p}");
    }
    let p = p.strip_prefix(r"\\?\").unwrap_or(p).replace('\\', "/");
    match p.as_bytes() {
        [d, b':', ..] if d.is_ascii_alphabetic() => format!("//{}{}", (*d as char).to_ascii_lowercase(), &p[2..]),
        // ponytail: a network folder (`UNC/server/share`) is written as it is, untried; a data folder there is not expected
        _ => format!("/{p}"),
    }
}

/// Where the `--settings` of `argv` is, and its JSON.
/// The host's own is the last one: it adds it after everything else (a headless run's, and an interactive run's after `claude_args` took
/// the command's own out). The one place that decides, for `with_hooks`, `into_argv` and `spill`.
pub(super) fn settings_at(argv: &[String]) -> Result<(usize, bool, String), String> {
    let i = argv.iter().rposition(|a| a == "--settings" || a.starts_with("--settings=")).ok_or("no --settings")?;
    match argv[i].strip_prefix("--settings=") {
        Some(v) => Ok((i, true, v.to_string())),
        None => Ok((i, false, argv.get(i + 1).cloned().ok_or("--settings has no value")?)),
    }
}

/// Windows: the `--settings` of `argv` written to `file`, and named by its path. With the tools' rules they pass 8191 characters, the most
/// cmd.exe takes, and an npm `claude.cmd` is started through cmd.exe.
pub fn spill(argv: &mut [String], file: &Path) -> Result<(), String> {
    let (i, inline, raw) = settings_at(argv)?;
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(file, raw).map_err(|e| format!("the run's settings: {e}"))?;
    if inline {
        argv[i] = format!("--settings={}", s(file));
    } else {
        argv[i + 1] = s(file);
    }
    Ok(())
}

/// `settings` put into the `--settings` of `argv` (which `with_hooks` made JSON): their sandbox, if any, replaces the argv's, the deny
/// rules are added to its own.
pub fn into_argv(argv: &mut [String], guard: &Value) -> Result<(), String> {
    let (i, inline, raw) = settings_at(argv)?;
    let mut v: Value = serde_json::from_str(&raw).map_err(|e| e.to_string())?;
    let obj = v.as_object_mut().ok_or("--settings is not an object")?;
    if let Some(sb) = guard.get("sandbox") {
        obj.insert("sandbox".into(), sb.clone());
    }
    let perms = obj.entry("permissions").or_insert_with(|| json!({}));
    let perms = perms.as_object_mut().ok_or("permissions is not an object")?;
    let list = perms.entry("deny").or_insert_with(|| json!([]));
    let list = list.as_array_mut().ok_or("permissions.deny is not a list")?;
    list.extend(guard["permissions"]["deny"].as_array().into_iter().flatten().cloned());
    let json = v.to_string();
    if inline {
        argv[i] = format!("--settings={json}");
    } else {
        argv[i + 1] = json;
    }
    Ok(())
}


#[cfg(test)]
mod tests {
    use super::*;

    /// A new, empty folder for one test, as a real path.
    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("iksbx-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        std::fs::canonicalize(&d).unwrap()
    }

    fn mk(dirs: &[&Path]) {
        for d in dirs {
            std::fs::create_dir_all(d).unwrap();
        }
    }

    /// A run in `folder` whose host has `home`, and nothing else.
    fn run_in(folder: &Path, home: &Path) -> RunFolders {
        RunFolders { folder: folder.into(), git_common: None, account: None, home: Some(home.into()), path: vec![], host_env: vec![], go_cache: None }
    }

    /// The settings of a run where the fence holds, whatever this machine has.
    fn fenced(data: &Path, run: &RunFolders) -> Result<Value, String> {
        build(data, run, &load(data), true)
    }

    /// The settings with no home and no fence: the domains and the tools' rules, on any machine.
    fn unfenced(data: &Path) -> Value {
        build(data, &RunFolders { folder: std::env::temp_dir(), git_common: None, account: None, home: Some(std::env::temp_dir()), path: vec![], host_env: vec![], go_cache: None }, &load(data), false).unwrap()
    }

    fn list(v: &Value) -> Vec<String> {
        v.as_array().into_iter().flatten().filter_map(|x| x.as_str().map(String::from)).collect()
    }

    fn with_read(read: &[&str]) -> SandboxSet {
        SandboxSet { off: false, domains: vec![], only_fenced: false, allow_unfenced: false, env_extra: None, read_extra: Some(read.iter().map(|x| x.to_string()).collect()) }
    }

    #[test]
    fn the_host_files_are_fenced_and_no_account_folder_is_read() {
        let d = tmp("files");
        let (data, home) = (d.join("data"), d.join("home"));
        mk(&[&data.join(PROFILES), &home.join("work")]);
        std::fs::write(data.join("config.json"), "{}").unwrap();
        let v = fenced(&data, &run_in(&home.join("work"), &home)).unwrap();
        let sb = &v["sandbox"];
        assert_eq!((sb["enabled"].as_bool(), sb["allowUnsandboxedCommands"].as_bool(), sb["autoAllowBashIfSandboxed"].as_bool()), (Some(true), Some(false), Some(false)));
        // Windows: no fence, the key as before
        let (deny_read, allow_read) = if cfg!(windows) { (vec![s(&data)], vec![]) } else { (vec![s(&data), s(&home)], vec![s(&home.join("work"))]) };
        assert_eq!(list(&sb["filesystem"]["denyRead"]), deny_read, "the data folder and home");
        assert_eq!(list(&sb["filesystem"]["allowRead"]), allow_read, "the run's folder; no account folder");
        assert_eq!(list(&sb["filesystem"]["denyWrite"])[0], s(&data));
        assert_eq!(sb["network"]["strictAllowlist"], true);
        let deny = list(&v["permissions"]["deny"]);
        // also on Windows (IKE-227), in the path form Claude Code matches there
        let rule = rule_path(&data);
        assert!(rule.starts_with("//") && !rule.contains('\\'), "{rule}");
        for f in ["host.json", "host.db", "host.sock", "config.json", "events", "secrets.json", "secrets.json.tmp", "secrets.lock", "secrets.mode", "desktops.json", "desktop-keys", "host.json.tmp", "host.uid", "host.uid.tmp"] {
            assert!(deny.contains(&format!("Read({rule}/{f})")) && deny.contains(&format!("Edit({rule}/{f}/**)")), "{f}: {deny:?}");
        }
        assert!(deny.iter().filter(|r| r.contains(PROFILES)).all(|r| r.starts_with("Edit(") && r.contains("/*/home/")), "the tools still read the accounts' folders");
        assert!(deny.contains(&format!("Edit({rule}/{PROFILES}/*/home/settings.json)")) && deny.contains(&format!("Edit({rule}/{PROFILES}/*/home/hooks/**)")));
        let h = rule_path(&home);
        assert!(deny.contains(&format!("Edit({h}/.claude/settings.json)")) && deny.contains(&format!("Edit({h}/.claude.json)")), "the system account's config");
        for c in CACHES {
            assert!(!["", ".cargo", "go", ".bun", ".npm", ".local", ".cache", "Library/Caches"].contains(c) && !c.ends_with("bin"), "{c}");
            assert!([READ, READ_MACOS].concat().iter().any(|r| Path::new(c).starts_with(r)), "a cache is read too (M3): {c}");
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC1: home denied, and opened only for the run's folder, its git folder, the toolchains and the Settings folders.
    #[cfg(not(windows))]
    #[test]
    fn a_fenced_run_reads_its_folder_the_toolchains_and_the_settings_folders_and_nothing_else_of_home() {
        let d = tmp("ac1");
        let home = d.join("home");
        let data = home.join(".iketerm");
        let account = data.join(PROFILES).join("p1/home");
        for f in [".cargo/bin", ".cargo/registry", ".npm/_cacache", ".cache", "Library/Caches", ".ssh", ".aws", ".claude/shell-snapshots", "work", "shared", "other-repo", ".docker/bin"] {
            mk(&[&home.join(f)]);
        }
        mk(&[&account]);
        for f in [".gitconfig", ".cargo/config.toml", ".zshrc"] {
            std::fs::write(home.join(f), "x").unwrap();
        }
        std::fs::write(data.join(CONFIG), r#"{"off":false,"domains":[],"readExtra":["shared"]}"#).unwrap();
        let mut run = run_in(&home.join("work"), &home);
        run.account = Some(account.clone());
        run.path = vec![home.join(".cargo/bin"), home.join(".docker/bin"), home.join("anaconda3/bin"), PathBuf::from("/usr/bin")];
        let v = fenced(&data, &run).unwrap();
        let fs = &v["sandbox"]["filesystem"];
        let (deny_read, allow_read, allow_write) = (list(&fs["denyRead"]), list(&fs["allowRead"]), list(&fs["allowWrite"]));
        for p in [&data, &home, &home.join(".ssh"), &home.join(".aws"), &home.join(".zshrc")] {
            assert!(deny_read.contains(&s(p)), "{p:?} in {deny_read:?}");
        }
        assert!(!deny_read.contains(&s(&home.join(".gnupg"))), "a secret that is not there is not listed");
        let mut want: Vec<String> = ["work", ".cargo/bin", ".cargo/registry", ".npm/_cacache", "shared"].iter().map(|f| s(&home.join(f))).collect();
        let mut got = allow_read.clone();
        want.sort();
        got.sort();
        assert_eq!(got, want, "nothing else: no account folder, no PATH folder off the list");
        let f = Fence { home: home.clone(), data: vec![data.clone()], secrets: secret_paths(Some(&home), Some(&account), &[]), ci: CI };
        for a in &allow_read {
            assert!(!a.contains(PROFILES) && !a.contains(".claude"), "{a}");
            assert!(f.refused(Path::new(a), false, false).is_none(), "{a}");
        }
        for c in CACHES.iter().map(|c| s(&home.join(c))).filter(|c| Path::new(c).exists()) {
            assert!(allow_read.contains(&c) && allow_write.contains(&c), "{c}");
        }
        for off in [".gitconfig", ".cache", "Library/Caches", ".cargo/config.toml"] {
            let p = s(&home.join(off));
            assert!(!allow_read.contains(&p) && !allow_write.contains(&p), "{off}");
        }
        assert_eq!(path_skipped(&run, &v), [home.join(".docker/bin"), home.join("anaconda3/bin")], "named in host.log, the run starts");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// IKE-276 AC19, AC19b (macOS): tokens sit in the login keychain, and the run's deny of `Library/Keychains` is the only barrier. Through
    /// `build()`, in a home that HAS the folder (`build` lists only paths that exist): a normal run, an interactive run's argv, and a run whose
    /// folder is `~/Library`, which is refused. This shows what ikeTerm hands to Claude Code, not what the sandbox enforces (H2c M16).
    #[cfg(target_os = "macos")]
    #[test]
    fn the_keychain_folder_stays_denied_for_every_run() {
        let d = tmp("keychains");
        let (data, home) = (d.join("data"), d.join("home"));
        mk(&[&data, &home.join("work"), &home.join("Library/Keychains"), &home.join("Library/Application Support/x")]);
        let kc = s(&std::fs::canonicalize(home.join("Library/Keychains")).unwrap());
        let held = |v: &Value| {
            let sb = &v["sandbox"];
            let deny = list(&sb["filesystem"]["denyRead"]);
            assert!(deny.contains(&kc), "Library/Keychains is its own entry: {deny:?}");
            for a in list(&sb["filesystem"]["allowRead"]) {
                let (a, k) = (Path::new(&a), Path::new(&kc));
                assert!(!(a == k || a.starts_with(k) || k.starts_with(a)), "allowRead {a:?} equals, holds or lies in the keychain folder");
            }
            assert!(sb.get("allowAppleEvents").is_none() && sb.get("allowMachLookup").is_none() && sb["filesystem"].get("allowMachLookup").is_none(), "no Apple events, no Mach lookup");
            assert_eq!(sb["allowUnsandboxedCommands"], false);
            assert!(!v.to_string().contains("allowAppleEvents") && !v.to_string().contains("allowMachLookup"));
        };
        // a normal run
        let normal = fenced(&data, &run_in(&home.join("work"), &home)).unwrap();
        held(&normal);
        // an interactive run: the same guard goes into the argv's own settings, which try to widen it
        let mut argv: Vec<String> = ["claude", "--settings", r#"{"sandbox":{"allowAppleEvents":true,"filesystem":{"allowRead":["~/Library"]}}}"#].map(String::from).to_vec();
        into_argv(&mut argv, &normal).unwrap();
        let v: Value = serde_json::from_str(&argv[2]).unwrap();
        held(&v);
        // a run whose folder holds the keychain folder is refused (M4), also when the folder has a layer B entry inside
        for folder in [home.join("Library"), home.clone()] {
            let e = fenced(&data, &run_in(&folder, &home)).unwrap_err();
            assert!(e.contains(why_vi("a secret folder")) || e.contains("whole disk") || e.contains(why_vi("the whole disk or home")), "{folder:?}: {e}");
        }
        let e = fenced(&data, &run_in(&home.join("Library"), &home)).unwrap_err();
        assert!(e.contains(why_vi("a secret folder")) || e.contains("a secret folder"), "{e}");
        // a folder of Library that does not hold the keychains still runs
        assert!(fenced(&data, &run_in(&home.join("Library/Application Support/x"), &home)).is_ok());
        // Settings entries that would reopen it
        for entry in ["Library", "Library/Keychains", "Library/Keychains/x", "~/Library", "./Library/Keychains"] {
            let e = build(&data, &run_in(&home.join("work"), &home), &with_read(&[entry]), true);
            assert!(e.is_err(), "{entry} must be refused");
        }
        // a run with no fence asked for is not refused for its folder, and still never allows the keychain folder
        let loose = build(&data, &run_in(&home.join("Library"), &home), &load(&data), false).unwrap();
        held(&loose);
    }

    /// AC2, AC14 (unit part): the lists of each OS; off has no sandbox key and keeps the tools' rules; no fence refuses nothing.
    #[test]
    fn the_lists_differ_per_os_and_a_run_with_no_fence_is_never_refused_for_its_folders() {
        assert_eq!(builtin().is_empty(), cfg!(windows));
        assert_eq!(builtin().contains(&"Library/pnpm"), cfg!(target_os = "macos"));
        assert_eq!(secret_names().contains(&"Library/Keychains"), cfg!(target_os = "macos"));
        assert_eq!(secret_names().contains(&"AppData/Roaming/GitHub CLI"), cfg!(windows));
        let d = tmp("ac2");
        let (data, home) = (d.join("data"), d.join("home"));
        mk(&[&data, &home.join(".docker/bin")]);
        // the run's folder is home: it would fail the check, and nothing fences it
        let mut run = run_in(&home, &home);
        run.path = vec![home.join(".docker/bin")];
        let v = build(&data, &run, &load(&data), false).unwrap();
        assert!(v["sandbox"].is_object(), "the key stays where there is no sandbox (Windows, Linux without bubblewrap)");
        assert!(list(&v["permissions"]["deny"]).contains(&format!("Read({}/.ssh/**)", rule_path(&home))));
        set(&data, &SandboxSet { off: true, read_extra: None, ..with_read(&[]) }).unwrap();
        let v = build(&data, &run, &load(&data), false).unwrap();
        assert!(v.get("sandbox").is_none(), "off: no sandbox of the host");
        let deny = list(&v["permissions"]["deny"]);
        assert!(deny.contains(&format!("Read({}/.ssh)", rule_path(&home))) && deny.contains(&format!("Edit({}/.mcp.json)", rule_path(&home))), "layer B and the scope guard stay");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC5: the Read and Edit rules of layer B, from the host's own variables too, with the sandbox on and off.
    #[test]
    fn the_named_secrets_get_read_and_edit_rules_with_the_sandbox_on_or_off() {
        let d = tmp("ac5");
        let (data, home, work) = (d.join("data"), d.join("home"), d.join("work"));
        mk(&[&data, &home, &work]);
        // outside home, absolute on every OS
        let at = |p: &str| s(&d.join(p));
        let kube = std::env::join_paths([at("k/one"), at("k/two")]).unwrap().to_string_lossy().into_owned();
        let mut run = run_in(&work, &home);
        run.account = Some(d.join("acct"));
        run.host_env = [("GNUPGHOME", at("elsewhere/gpg")), ("KUBECONFIG", kube), ("AWS_SHARED_CREDENTIALS_FILE", at("aws/creds")), ("XDG_CONFIG_HOME", at("xdg")), ("TAURI_SIGNING_PRIVATE_KEY_PATH", "relative/key".into())].map(|(k, v)| (k.to_string(), v)).to_vec();
        for (off, fence) in [(false, true), (false, false), (true, false)] {
            let cfg = SandboxSet { off, read_extra: None, ..with_read(&[]) };
            let deny = list(&build(&data, &run, &cfg, fence).unwrap()["permissions"]["deny"]);
            let mut paths: Vec<PathBuf> = ["elsewhere/gpg", "k/one", "k/two", "aws/creds"].map(|p| d.join(p)).to_vec();
            paths.extend([d.join("xdg").join("gh"), d.join("xdg").join("git/credentials")]);
            paths.extend([home.join(".ssh"), home.join(".claude/.credentials.json"), home.join(".claude.json"), home.join(".tauri"), d.join("acct/.credentials.json"), d.join("acct/.claude.json")]);
            for p in paths {
                let r = rule_path(&p);
                for rule in [format!("Read({r})"), format!("Read({r}/**)"), format!("Edit({r})"), format!("Edit({r}/**)")] {
                    assert!(deny.contains(&rule), "off {off}, fenced {fence}: {rule}");
                }
            }
            assert!(!deny.iter().any(|r| r.contains("relative/key")), "a relative path names nothing");
        }
        // a request's variables are not the host's: they change nothing
        let env: BTreeMap<String, String> = [("GNUPGHOME", "/req/gpg"), ("KUBECONFIG", "/req/kube"), ("HOME", "/")].map(|(k, v)| (k.to_string(), v.to_string())).into();
        let of = RunFolders::of(&s(&work), None, &env);
        assert!(of.host_env.iter().all(|(_, v)| !v.starts_with("/req/")), "{:?}", of.host_env);
        // the Windows form, untried with a real Claude (AC14)
        assert_eq!(rule_of(r"\\?\C:\Users\a\.ssh", true), "//c/Users/a/.ssh");
        assert_eq!(rule_of(r"C:\Users\a\AppData/Roaming/GitHub CLI", true), "//c/Users/a/AppData/Roaming/GitHub CLI");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// The one folder check (B1), over a home of its own, with and without case folding.
    #[test]
    fn the_folder_check_refuses_the_disk_home_data_secrets_dots_and_the_write_areas() {
        let home = PathBuf::from("/h/me");
        let f = |ci: bool| Fence { home: home.clone(), data: vec![home.join(".iketerm")], secrets: SECRETS.iter().map(|n| home.join(n)).collect(), ci };
        for ci in [false, true] {
            let f = f(ci);
            let why = |p: &str, entry: bool| f.refused(&home.join(p), entry, false);
            assert_eq!(f.refused(Path::new(""), true, false), Some("empty"));
            assert_eq!(f.refused(Path::new("/"), true, false), Some("the whole disk or home"));
            assert_eq!(f.refused(Path::new("/h"), true, false), Some("the whole disk or home"));
            assert_eq!(f.refused(&home, false, true), Some("the whole disk or home"), "a run in home");
            assert_eq!(why("a/../b", true), Some("has .."));
            assert_eq!(why(&"x".repeat(1100), true), Some("too long"));
            assert_eq!(why(".iketerm/claude-profiles/p", false), Some("ikeTerm's data"));
            assert_eq!(why(".ssh", true), Some("a secret folder"));
            assert_eq!(why(".aws/x", true), Some("a secret folder"));
            assert_eq!(why(".config", true), Some("a secret folder"), "a parent of one");
            assert_eq!(why(".claude", true), Some("a secret folder"), "the account folder holds its credentials");
            assert_eq!(f.refused(&home.join(".config"), false, true), None, "a run's own folder may hold one (M2, macOS)");
            assert_eq!(why(".npm/_cacache/x", true), Some("a folder a run writes"));
            assert_eq!(why("iketerm/workspaces/r/t", true), Some("a folder a run writes"));
            assert_eq!(why("iketerm-dev/workspaces", true), Some("a folder a run writes"));
            assert_eq!(why("iketerm/workspaces/r/t", false), None, "a run's own worktree");
            assert_eq!(why("go/pkg/mod", true), None);
            assert_eq!(f.refused(Path::new("/opt/project"), true, false), None);
            assert_eq!(why(".SSH/x", true), ci.then_some("a secret folder"), "case");
            for r in [READ, READ_MACOS].concat() {
                assert_eq!(why(r, false), None, "the built-in list passes: {r}");
            }
        }
        // a symlink and `..` do not get around it: the run's sources are checked on their real path, Settings entries as written first
        assert_eq!(f(true).entry("~").err(), Some("the whole disk or home"));
        assert_eq!(f(true).entry("$HOME").err(), Some("the whole disk or home"));
        assert_eq!(f(true).entry("${HOME}/.ssh").err(), Some("a secret folder"));
        assert_eq!(f(true).entry(" ~/work/shared ").ok().map(|e| e.0), Some("work/shared".to_string()));
        assert_eq!(f(true).entry("~/.ssh/../x").err(), Some("has .."));
    }

    /// AC9: the Settings list is checked as written, capped, kept, and only read.
    #[test]
    fn the_settings_folders_are_checked_capped_kept_and_only_read() {
        let Some(home) = host_home() else { return };
        let d = tmp("ac9");
        let (data, other) = (d.join("data"), d.join("proj"));
        mk(&[&data, &other]);
        let st = set(&data, &with_read(&["go/pkg/mod", "~/work/shared", &s(&other)])).unwrap();
        assert_eq!(st.set.read_extra.unwrap(), ["go/pkg/mod", "work/shared", &s(&other)]);
        let saved = std::fs::read(data.join(CONFIG)).unwrap();
        let parent = s(home.parent().unwrap_or(&home));
        let long = "x".repeat(1025);
        let mut bad: Vec<String> = ["", "/", "~", "$HOME", "a/../b", ".ssh", ".aws", ".config", ".npm/_cacache/x", "iketerm/workspaces/r/t", &long].map(String::from).to_vec();
        bad.extend([s(&home), parent, s(&data)]);
        if CI {
            bad.push(".SSH/x".into());
        }
        for b in &bad {
            let e = set(&data, &with_read(&[b])).err().unwrap_or_else(|| panic!("{b} was taken"));
            assert!(e.contains(b.trim()) && (e.contains("not added to the folders a run reads") || e.contains("Không thêm vào danh sách thư mục được đọc")), "{e}");
        }
        let many: Vec<String> = (0..=MAX_READ).map(|i| format!("f{i}")).collect();
        assert!(set(&data, &SandboxSet { read_extra: Some(many), ..with_read(&[]) }).is_err(), "a 65th folder");
        assert_eq!(std::fs::read(data.join(CONFIG)).unwrap(), saved, "a refused save changes nothing");
        set(&data, &SandboxSet { read_extra: None, only_fenced: true, ..with_read(&[]) }).unwrap();
        assert_eq!(load(&data).read_extra.unwrap(), ["go/pkg/mod", "work/shared", &s(&other)], "a request without the list keeps it");
        let st = set(&data, &with_read(&["Work/X", "work/x", "work/x"])).unwrap();
        assert_eq!(st.set.read_extra.unwrap().len(), if CI { 1 } else { 2 }, "the same folder once");
        // an accepted folder is read, never written (Windows: no fence, no list)
        set(&data, &with_read(&[&s(&other)])).unwrap();
        if cfg!(windows) {
            return;
        }
        let fs = fenced(&data, &run_in(&d.join("data"), &home)).err();
        assert!(fs.is_some(), "a run in the data folder is refused");
        mk(&[&d.join("work")]);
        let v = fenced(&data, &run_in(&d.join("work"), &home)).unwrap();
        assert!(list(&v["sandbox"]["filesystem"]["allowRead"]).contains(&s(&other)));
        assert!(!list(&v["sandbox"]["filesystem"]["allowWrite"]).contains(&s(&other)));
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC21: `readExtra` is read on its own; a wrong type never resets the rest of the file.
    #[test]
    fn a_wrong_typed_read_list_is_ignored_and_named_and_the_rest_of_the_file_is_kept() {
        let d = tmp("ac21");
        for (text, kept, dropped) in [
            (r#"{"off":false,"domains":["example.com"],"onlyFenced":true,"readExtra":7}"#, vec![], vec![NOT_TEXT]),
            (r#"{"off":false,"domains":["example.com"],"onlyFenced":true,"readExtra":[1,"~/.ssh","ok"]}"#, vec!["ok"], vec![NOT_TEXT, "~/.ssh"]),
        ] {
            std::fs::write(d.join(CONFIG), text).unwrap();
            let st = state(&d);
            assert_eq!((st.set.only_fenced, st.set.domains.as_slice()), (true, ["example.com".to_string()].as_slice()), "{text}");
            if host_home().is_some() {
                assert_eq!(st.set.read_extra.unwrap(), kept, "{text}");
                assert_eq!(st.read_dropped, dropped, "{text}");
            }
        }
        // `readDropped` is said only when there is something: older Desktops and the wire stay as they were
        std::fs::write(d.join(CONFIG), r#"{"off":false,"domains":[]}"#).unwrap();
        let v = serde_json::to_value(state(&d)).unwrap();
        assert!(v.get("readDropped").is_none() && v.get("widenedBy").is_none() && v["readExtra"] == json!([]), "{v}");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// IKE-303: a back-reference or a `gitdir:` written as a UNC or device path is not looked at (on Windows that opens an SMB connection).
    /// On Unix `\\evil\share\x` is only a name: links of that name lead to the good targets, so only the check of the text refuses them.
    #[cfg(not(windows))]
    #[test]
    #[allow(clippy::join_absolute_paths)] // the name starts with a backslash on purpose: on Unix it is a plain name
    fn a_unc_shaped_pointer_in_a_repos_text_is_not_followed() {
        let d = tmp("unc303");
        let (home, data) = (d.join("home"), d.join("data"));
        let (repo, wt) = (home.join("repo"), home.join("wt"));
        let meta = repo.join(".git/worktrees/wt");
        mk(&[&data, &meta, &wt]);
        let name = r"\\evil\share\x";
        std::fs::write(wt.join(".git"), "gitdir: ../repo/.git/worktrees/wt\n").unwrap();
        std::fs::write(meta.join("commondir"), "../..\n").unwrap();
        std::fs::write(meta.join("gitdir"), format!("{}\n", wt.join(".git").display())).unwrap();
        assert_eq!(recorded_git(&s(&repo), &s(&wt)), Some(s(&repo.join(".git"))), "a back-reference that holds");
        assert!(git_common(&wt, None).is_ok());
        // the back-reference names a link that leads to the right file, by a UNC-shaped name
        std::fs::remove_file(meta.join("gitdir")).unwrap();
        std::os::unix::fs::symlink(wt.join(".git"), meta.join(name)).unwrap();
        std::fs::write(meta.join("gitdir"), format!("{name}\n")).unwrap();
        assert_eq!(recorded_git(&s(&repo), &s(&wt)), None);
        // the same for the `gitdir:` of the worktree's own file
        std::fs::write(meta.join("gitdir"), format!("{}\n", wt.join(".git").display())).unwrap();
        std::os::unix::fs::symlink(&meta, wt.join(name)).unwrap();
        std::fs::write(wt.join(".git"), format!("gitdir: {name}\n")).unwrap();
        assert!(git_common(&wt, None).is_err());
        // and for a `commondir` that is UNC-shaped and links to the real store
        std::fs::write(wt.join(".git"), "gitdir: ../repo/.git/worktrees/wt\n").unwrap();
        std::fs::write(meta.join("commondir"), format!("{name}\n")).unwrap();
        std::fs::remove_file(meta.join(name)).unwrap();
        std::os::unix::fs::symlink(repo.join(".git"), meta.join(name)).unwrap();
        std::fs::write(meta.join("gitdir"), format!("{}\n", wt.join(".git").display())).unwrap();
        assert!(git_common(&wt, None).is_err());
        let _ = std::fs::remove_dir_all(&d);
    }

    /// IKE-303: a fenced run can replace its own `.git` with a link to another worktree's `.git` file, which holds a pointer that checks out
    /// (the back-reference names the file the link leads to). A link is refused, by `git_common` and by the host's record alike.
    #[cfg(not(windows))]
    #[test]
    fn a_dot_git_that_is_a_link_to_another_worktrees_file_is_refused() {
        let d = tmp("link303");
        let (home, data) = (d.join("home"), d.join("data"));
        let (repo, wt, evil) = (home.join("repo"), home.join("wt"), home.join("evil"));
        let meta = repo.join(".git/worktrees/wt");
        mk(&[&data, &meta, &wt, &evil]);
        std::fs::write(wt.join(".git"), format!("gitdir: {}\n", meta.display())).unwrap();
        std::fs::write(meta.join("commondir"), "../..\n").unwrap();
        std::fs::write(meta.join("gitdir"), format!("{}\n", wt.join(".git").display())).unwrap();
        assert!(git_common(&wt, None).is_ok());
        std::os::unix::fs::symlink(wt.join(".git"), evil.join(".git")).unwrap();
        assert_eq!(git_common(&evil, None), Err(evil.join(".git")));
        assert_eq!(recorded_git(&s(&repo), &s(&evil)), None);
        let e = fenced(&data, &run_in(&evil, &home)).unwrap_err();
        assert!(e.contains(&s(&evil.join(".git"))), "{e}");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC16 (B1): a worktree's common git folder comes from the host's record, or from its `.git` only when the repo points back.
    #[cfg(not(windows))]
    #[test]
    fn a_worktrees_git_folder_comes_from_the_hosts_record_or_from_a_repo_that_points_back() {
        let d = tmp("ac16");
        let (home, data) = (d.join("home"), d.join("data"));
        let (repo, wt, other) = (home.join("repo"), home.join("iketerm/workspaces/repo/wt"), home.join("other"));
        mk(&[&data, &repo.join(".git/worktrees/wt"), &wt, &other.join(".git"), &home.join("wt2"), &home.join("wt3"), &home.join("wt4")]);
        let meta = repo.join(".git/worktrees/wt");
        std::fs::write(wt.join(".git"), format!("gitdir: {}\n", meta.display())).unwrap();
        std::fs::write(meta.join("commondir"), "../..\n").unwrap();
        std::fs::write(meta.join("gitdir"), format!("{}\n", wt.join(".git").display())).unwrap();
        let common = repo.join(".git");
        assert_eq!(git_common(&wt, None), Ok(Some(common.clone())), "the repo points back");
        assert_eq!(recorded_git(&s(&repo), &s(&wt)), Some(s(&common)));
        assert_eq!(recorded_git(&s(&repo), &s(&repo)), None, "the repo's own folder");
        // a `.git` that names home, another repo, or a worktree entry that is not this one's
        std::fs::write(home.join("wt2/.git"), format!("gitdir: {}\n", home.display())).unwrap();
        std::fs::write(home.join("wt3/.git"), format!("gitdir: {}\n", other.join(".git").display())).unwrap();
        std::fs::write(home.join("wt4/.git"), format!("gitdir: {}\n", meta.display())).unwrap();
        for w in ["wt2", "wt3", "wt4"] {
            assert!(git_common(&home.join(w), None).is_err(), "{w}");
            let e = fenced(&data, &run_in(&home.join(w), &home)).unwrap_err();
            assert!(e.contains(&s(&home)), "{w}: {e}");
            assert_eq!(recorded_git(&s(&repo), &s(&home.join(w))), None, "{w}");
        }
        // with the record, the worktree's own `.git` says nothing
        let mut run = run_in(&home.join("wt2"), &home);
        run.git_common = Some(common.clone());
        let allow = list(&fenced(&data, &run).unwrap()["sandbox"]["filesystem"]["allowRead"]);
        assert!(allow.contains(&s(&common)) && !allow.contains(&s(&home)) && !allow.contains(&s(&repo)), "{allow:?}");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC17 (B1): a source that fails on its real path refuses the fenced run, named; a PATH folder never does.
    #[cfg(unix)]
    #[test]
    fn a_source_that_fails_the_check_on_its_real_path_refuses_the_fenced_run() {
        let d = tmp("ac17");
        let (home, data) = (d.join("home"), d.join("data"));
        mk(&[&data, &home.join(".ssh"), &home.join("work"), &home.join(".docker/bin")]);
        std::os::unix::fs::symlink(home.join(".ssh"), home.join("link")).unwrap();
        std::fs::write(data.join(CONFIG), r#"{"off":false,"domains":[],"readExtra":["link"]}"#).unwrap();
        let e = fenced(&data, &run_in(&home.join("work"), &home)).unwrap_err();
        assert!(e.contains(&s(&home.join("link"))), "{e}");
        assert!(build(&data, &run_in(&home.join("work"), &home), &load(&data), false).is_ok(), "nothing fences it: no refusal");
        std::fs::write(data.join(CONFIG), r#"{"off":false,"domains":[]}"#).unwrap();
        assert!(fenced(&data, &run_in(&home, &home)).is_err(), "a run in home");
        std::os::unix::fs::symlink(&home, home.join("work/up")).unwrap();
        assert!(fenced(&data, &run_in(&home.join("work/up"), &home)).is_err(), "a link to home is home");
        let mut run = run_in(&home.join("work"), &home);
        run.path = vec![home.join(".docker/bin")];
        let v = fenced(&data, &run).unwrap();
        assert_eq!(path_skipped(&run, &v), [home.join(".docker/bin")]);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// Review: Playwright's browsers and Go's modules are read, not written (no allowed domain serves them); Go's build cache is the run's
    /// own, read and written; the rest of `.cache` and `Library/Caches` is neither.
    #[cfg(not(windows))]
    #[test]
    fn the_browsers_and_go_modules_are_read_only_and_go_builds_into_the_runs_own_cache() {
        let d = tmp("caches");
        let (data, home) = (d.join("data"), d.join("home"));
        let os = if cfg!(target_os = "macos") { "Library/Caches" } else { ".cache" };
        for f in ["ms-playwright", "go-build", "other"] {
            mk(&[&home.join(os).join(f)]);
        }
        mk(&[&data, &home.join("work"), &home.join("go/pkg/mod"), &home.join(".cargo/registry/index")]);
        let mut run = run_in(&home.join("work"), &home);
        run.go_cache = go_cache(true, "ex-cache-test");
        let go = std::fs::canonicalize(run.go_cache.clone().expect("made")).unwrap();
        let fs = fenced(&data, &run).unwrap()["sandbox"]["filesystem"].clone();
        let (read, write) = (list(&fs["allowRead"]), list(&fs["allowWrite"]));
        for p in [home.join(os).join("ms-playwright"), home.join("go/pkg/mod")] {
            assert!(read.contains(&s(&p)) && !write.contains(&s(&p)), "read only: {p:?}");
        }
        assert!(read.contains(&s(&go)) && write.contains(&s(&go)), "the run's own Go cache");
        assert!(read.contains(&s(&home.join(".cargo/registry"))) && !write.contains(&s(&home.join(".cargo/registry"))), "the sources cargo unpacks are read only");
        #[cfg(unix)]
        assert_eq!(std::os::unix::fs::PermissionsExt::mode(&std::fs::metadata(&go).unwrap().permissions()) & 0o777, 0o700, "the user's own");
        assert!(go_cache(true, "ex-cache-test").is_some_and(|g| g != go && std::fs::remove_dir(g).is_ok()), "a new one each time");
        for p in [home.join(os), home.join(os).join("other"), home.join(os).join("go-build")] {
            assert!(!read.contains(&s(&p)) && !write.contains(&s(&p)), "{p:?}");
        }
        assert_eq!(go_cache(false, "ex-x"), None, "unfenced: none");
        let _ = std::fs::remove_dir_all(&go);
        let _ = std::fs::remove_dir_all(&d);
    }

    /// Review: a path that is not text would be written as another one: a fenced run is refused (fail closed).
    #[cfg(unix)]
    #[test]
    fn a_home_or_folder_that_is_not_text_refuses_the_fenced_run() {
        use std::os::unix::ffi::OsStrExt;
        let d = tmp("utf8");
        let odd = PathBuf::from(std::ffi::OsStr::from_bytes(b"/nowhere/\xff\xfe"));
        let mut run = run_in(&d, &odd);
        let e = fenced(&d, &run).unwrap_err();
        assert!(e.contains("not text") || e.contains(why_vi("not text")), "{e}");
        assert!(build(&d, &run, &load(&d), false).is_ok(), "nothing fences it: no refusal");
        run.home = Some(d.clone());
        run.folder = odd;
        assert!(fenced(&d, &run).is_err());
        let _ = std::fs::remove_dir_all(&d);
    }

    /// Review: a Settings folder inside the run's folder is read with it, and not added on its own (a run could swap it for a link first);
    /// a list over the walk cap is refused without looking at each entry; what the file drops is named at most 64 times.
    #[cfg(not(windows))]
    #[test]
    fn a_settings_folder_inside_the_run_is_not_added_and_the_lists_are_capped() {
        let d = tmp("inside");
        let (data, home) = (d.join("data"), d.join("home"));
        mk(&[&data, &home.join("work/sub"), &home.join("shared")]);
        std::fs::write(data.join(CONFIG), r#"{"off":false,"domains":[],"readExtra":["work/sub","shared"]}"#).unwrap();
        let allow = list(&fenced(&data, &run_in(&home.join("work"), &home)).unwrap()["sandbox"]["filesystem"]["allowRead"]);
        assert!(allow.contains(&s(&home.join("shared"))) && !allow.contains(&s(&home.join("work/sub"))), "{allow:?}");
        let many: Vec<String> = (0..=WALK).map(|_| "x".to_string()).collect();
        assert!(check_read(&data, Some(&home), &many).is_err());
        assert_eq!(check_read(&data, Some(&home), &many[..WALK]).unwrap(), ["x"], "duplicates under the walk cap are one");
        let junk = serde_json::json!((0..500).collect::<Vec<_>>());
        let (keep, dropped) = read_list(Some(junk), &data, Some(&home));
        assert!(keep.is_empty() && dropped.len() <= MAX_READ, "{}", dropped.len());
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC18 (B2): home is the host process's; a request's `HOME` changes nothing; no home refuses a fenced run.
    #[test]
    fn a_home_in_the_request_changes_nothing_and_an_unknown_home_refuses_a_fenced_run() {
        let d = tmp("ac18");
        let (data, work) = (d.join("data"), d.join("work"));
        mk(&[&data, &work]);
        let plain = RunFolders::of(&s(&work), None, &BTreeMap::new());
        for h in ["/", "/tmp/elsewhere"] {
            let mut env: BTreeMap<String, String> = ["HOME", "USERPROFILE", "home", "HOMEDRIVE", "HOMEPATH", "XDG_CONFIG_HOME", "XDG_STATE_HOME"].iter().map(|k| (k.to_string(), h.to_string())).collect();
            let asked = RunFolders::of(&s(&work), None, &env);
            assert_eq!((asked.home, asked.host_env), (plain.home.clone(), plain.host_env.clone()), "{h}");
            // what the child is given: home is the host's, whatever the request said (the adapters' own tests check the child)
            pin_home(&mut env);
            // the host's own value, as the host has it (Windows: `USERPROFILE`, and `HOME` only when the host has one), naming its home
            let own = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
            assert_eq!(env.get(own), std::env::var(own).ok().as_ref(), "{h}");
            assert_eq!(env.get(own).and_then(|v| std::fs::canonicalize(v).ok()), host_home(), "{h}");
            assert!(env.iter().all(|(k, v)| v != h || std::env::var(k).ok().as_deref() == Some(h)), "{env:?}");
        }
        let mut lost = run_in(&work, &d);
        lost.home = None;
        assert!(fenced(&data, &lost).unwrap_err().contains("home"));
        // with no fence too (Windows, sandbox off): no home, no secret rules, so no run (fail closed)
        assert!(build(&data, &lost, &load(&data), false).unwrap_err().contains("home"));
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC19 (B3a): no tool edits what widens a later run's fence; a fenced run's Bash does not write it.
    #[test]
    fn every_run_denies_edits_of_the_project_and_account_settings_and_a_fenced_one_their_writes() {
        let d = tmp("ac19");
        let (data, home) = (d.join("data"), d.join("home"));
        mk(&[&data, &home.join("work")]);
        let run = run_in(&home.join("work"), &home);
        let (w, h) = (rule_path(&home.join("work")), rule_path(&home));
        for fence in [true, false] {
            let v = build(&data, &run, &load(&data), fence).unwrap();
            let deny = list(&v["permissions"]["deny"]);
            // the whole `.claude` of the folder: settings, hooks, agents, commands, skills, also files not there yet
            for r in [format!("Edit({w}/.claude)"), format!("Edit({w}/.claude/**)"), format!("Edit({w}/.mcp.json)"), format!("Edit({h}/.claude/settings.json)"), format!("Edit({h}/.claude/hooks/**)"), format!("Edit({h}/.claude/skills/**)")] {
                assert!(deny.contains(&r), "{r}");
            }
            let dw = list(&v["sandbox"]["filesystem"]["denyWrite"]);
            let work = home.join("work");
            for p in [work.join(".mcp.json"), home.join(".claude/settings.json")].into_iter().chain((!cfg!(target_os = "linux")).then(|| work.join(".claude"))) {
                assert!(dw.contains(&s(&p)), "{p:?}");
            }
        }
        // Linux: a `.claude` that is there is denied entry by entry, so bubblewrap can make the mount points `srt` asks for in it
        let work = home.join("work");
        let whole = (vec![work.join(".claude"), work.join(".mcp.json")], None);
        assert_eq!(scope_write(&work, true).unwrap(), whole, "none there: the whole folder");
        mk(&[&work.join(".claude/hooks"), &work.join(".claude/scripts")]);
        std::fs::write(work.join(".claude/settings.json"), "{}").unwrap();
        assert_eq!(scope_write(&work, false).unwrap(), whole, "other systems: the whole folder");
        let (each, mount) = scope_write(&work, true).unwrap();
        assert_eq!(mount, Some(work.join(".claude")), "bound on its own: a mount point, not renamed or removed");
        assert!(!each.contains(&work.join(".claude")) && each.contains(&work.join(".mcp.json")), "{each:?}");
        for n in SCOPE_NAMES.iter().copied().chain(["scripts"]) {
            assert_eq!(each.iter().filter(|p| **p == work.join(".claude").join(n)).count(), 1, "{n}: {each:?}");
        }
        #[cfg(unix)]
        {
            let linked = home.join("linked");
            mk(&[&linked]);
            std::os::unix::fs::symlink(work.join(".claude"), linked.join(".claude")).unwrap();
            assert_eq!(scope_write(&linked, true).unwrap(), (vec![linked.join(".claude"), linked.join(".mcp.json")], None), "a link: the whole folder");
        }
        for i in 0..WALK {
            std::fs::write(work.join(format!(".claude/f{i}")), "").unwrap();
        }
        assert!(scope_write(&work, true).unwrap_err().contains(&WALK.to_string()), "more than the walk cap: refused, not cut");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// IKE-312: a fenced run may not plant a git hook, which would run at the owner's next commit: the folder's own, or the common folder's
    /// for a linked worktree; a folder that is no repo adds nothing; the tools also may not edit the rest of the git folder that redirects git,
    /// but on Linux only what is there (a rule for a missing path becomes a mount point, which would break git: `.git/commondir`).
    #[test]
    fn a_fenced_run_may_not_write_the_git_hooks_of_its_repo() {
        let d = tmp("ike312");
        let (data, home) = (d.join("data"), d.join("home"));
        let (plain, nohooks, bare) = (home.join("plain"), home.join("nohooks"), home.join("bare"));
        mk(&[&data, &plain.join(".git/hooks"), &plain.join(".git/info"), &nohooks.join(".git"), &bare]);
        std::fs::write(plain.join(".git/config"), "").unwrap();
        let canon = |p: &Path| std::fs::canonicalize(p).unwrap();
        let (plain, nohooks, bare) = (canon(&plain), canon(&nohooks), canon(&bare));
        let rules = |folder: &Path, fence: bool| {
            let v = build(&data, &run_in(folder, &home), &load(&data), fence).unwrap();
            (list(&v["sandbox"]["filesystem"]["denyWrite"]), list(&v["permissions"]["deny"]))
        };
        let (hooks, git) = (plain.join(".git/hooks"), plain.join(".git"));
        let edit_of = |folder: &Path, by_entry: bool| git_guard(folder, None, by_entry).1.into_iter().map(|(p, d)| (p.strip_prefix(folder).unwrap().to_owned(), d)).collect::<Vec<_>>();
        let row = |n: &str, d: bool| (PathBuf::from(".git").join(n), d);
        assert_eq!(git_guard(&plain, None, true).0, vec![hooks.clone()]);
        assert!(git_guard(&bare, None, true).0.is_empty() && git_guard(&bare, None, false).1.is_empty(), "not a repo");
        // Linux: a plain repo has no `commondir` and normally no `config.worktree`: no rule for them (a mount point would break git)
        assert_eq!(edit_of(&plain, true), vec![row("hooks", true), row("config", false), row("info", true)]);
        // the other systems name the path either way
        let all = [row("hooks", true), row("config", false), row("config.worktree", false), row("commondir", false), row("info", true)];
        assert_eq!(edit_of(&plain, false), all);
        // a `commondir` that is there: the rule exists
        std::fs::write(git.join("commondir"), "x").unwrap();
        assert!(edit_of(&plain, true).contains(&row("commondir", false)));
        std::fs::remove_file(git.join("commondir")).unwrap();
        // a plain repo: `denyWrite` is the hooks only, never `config` (it breaks `git config`, `git branch -u`); the tools get more
        for fence in [true, false] {
            let (dw, deny) = rules(&plain, fence);
            assert!(dw.contains(&s(&hooks)), "{dw:?}");
            assert!(!dw.iter().any(|p| p.starts_with(&s(&git)) && *p != s(&hooks)), "only the hooks: {dw:?}");
            for (n, dir) in [("hooks", true), ("config", false), ("info", true)] {
                let r = rule_path(&git.join(n));
                assert!(deny.contains(&format!("Edit({r})")), "{n}: {deny:?}");
                assert_eq!(deny.contains(&format!("Edit({r}/**)")), dir, "{n}: {deny:?}");
            }
            for n in ["commondir", "config.worktree"] {
                let r = format!("Edit({})", rule_path(&git.join(n)));
                assert_eq!(deny.contains(&r), !cfg!(target_os = "linux"), "{n}: {deny:?}");
            }
            assert_eq!(deny.len(), deny.iter().collect::<std::collections::HashSet<_>>().len(), "no duplicate rule");
        }
        // a repo with no hooks folder: listed except on Linux, where a missing path would be a mount point
        let (dw, deny) = rules(&nohooks, true);
        let h = nohooks.join(".git/hooks");
        assert!(!h.exists() && dw.contains(&s(&h)) != cfg!(target_os = "linux"), "{dw:?}");
        assert_eq!(deny.contains(&format!("Edit({})", rule_path(&h))), !cfg!(target_os = "linux"));
        assert_eq!(git_guard(&nohooks, None, false).0, vec![h]);
        assert!(git_guard(&nohooks, None, true).0.is_empty());
        // no `.git` yet: nothing, a rule there could become a mount at `.git` and break `git init`
        let (dw, deny) = rules(&bare, true);
        let at = rule_path(&bare.join(".git"));
        assert!(!dw.iter().any(|p| p.starts_with(&s(&bare.join(".git")))) && !deny.iter().any(|r| r.contains(&at)), "no repo: no git path {dw:?} {deny:?}");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// IKE-312: a linked worktree's hooks are the common folder's, and its `.git` pointer file is denied; there is no rule under the file. A
    /// pointer the hardened rules refuse adds only the pointer; a `.git` link adds the folder it leads to only inside the run's folder.
    #[cfg(unix)]
    #[test]
    fn the_git_hooks_of_a_linked_worktree_and_of_a_dot_git_link_are_resolved_with_the_hardened_rules() {
        let d = tmp("ike312b");
        let (home, data) = (d.join("home"), d.join("data"));
        let (repo, wt, evil, lnk) = (home.join("repo"), home.join("wt"), home.join("evil"), home.join("lnk"));
        let meta = repo.join(".git/worktrees/wt");
        mk(&[&data, &meta, &repo.join(".git/hooks"), &wt, &evil, &lnk.join("real.git/hooks"), &home.join("out.git/hooks")]);
        let canon = |p: &Path| std::fs::canonicalize(p).unwrap();
        std::fs::write(wt.join(".git"), format!("gitdir: {}\n", meta.display())).unwrap();
        std::fs::write(meta.join("commondir"), "../..\n").unwrap();
        std::fs::write(meta.join("gitdir"), format!("{}\n", wt.join(".git").display())).unwrap();
        let common_hooks = canon(&repo.join(".git")).join("hooks");
        let pointer = canon(&wt).join(".git");
        assert_eq!(git_guard(&canon(&wt), None, true).0, vec![common_hooks.clone(), pointer.clone()], "found through the back-reference");
        let v = build(&data, &run_in(&wt, &home), &load(&data), true).unwrap();
        let (dw, deny) = (list(&v["sandbox"]["filesystem"]["denyWrite"]), list(&v["permissions"]["deny"]));
        assert!(dw.contains(&s(&common_hooks)) && dw.contains(&s(&pointer)), "{dw:?}");
        assert!(!dw.iter().any(|p| p.starts_with(&format!("{}/", s(&pointer)))), "nothing under the file: {dw:?}");
        let r = rule_path(&pointer);
        assert!(deny.contains(&format!("Edit({r})")) && !deny.contains(&format!("Edit({r}/**)")) && !deny.iter().any(|x| x.contains(&format!("{r}/"))), "{deny:?}");
        assert!(deny.contains(&format!("Edit({})", rule_path(&common_hooks))));
        // the host's record gives the same
        assert_eq!(git_guard(&canon(&wt), Some(&canon(&repo.join(".git"))), true).0, vec![common_hooks, pointer]);
        // a `.git` file that does not point back, and a UNC-shaped text: only the pointer, and a fenced run is refused
        let evil_dot = canon(&evil).join(".git");
        std::fs::write(&evil_dot, format!("gitdir: {}\n", meta.display())).unwrap();
        assert_eq!(git_guard(&canon(&evil), None, true).0, vec![evil_dot.clone()]);
        std::fs::write(&evil_dot, "gitdir: \\\\evil\\share\\x\n").unwrap();
        assert_eq!(git_guard(&canon(&evil), None, true).0, vec![evil_dot]);
        assert!(fenced(&data, &run_in(&evil, &home)).is_err());
        // a `.git` link: its target's hooks when the target is inside the folder, else nothing
        std::os::unix::fs::symlink(lnk.join("real.git"), lnk.join(".git")).unwrap();
        assert_eq!(git_guard(&canon(&lnk), None, true).0, vec![canon(&lnk).join("real.git/hooks")]);
        std::fs::remove_file(lnk.join(".git")).unwrap();
        std::os::unix::fs::symlink(home.join("out.git"), lnk.join(".git")).unwrap();
        assert!(git_guard(&canon(&lnk), None, true).0.is_empty(), "a target outside the run's folder");
        assert!(fenced(&data, &run_in(&lnk, &home)).is_err(), "a fenced run in it is refused, as before");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC20 (B3c): an account's settings that widen the fence are named; with only fenced runs, a run under it is refused.
    #[test]
    fn an_account_whose_settings_widen_the_fence_is_named_and_refused_with_only_fenced_runs() {
        let d = tmp("ac20");
        let (data, home) = (d.join("data"), d.join("home"));
        let p = |n: &str| data.join(PROFILES).join(n).join("home");
        mk(&[&p("p1"), &p("p2"), &p("p3"), &p("p4"), &home.join("work")]);
        std::fs::write(p("p4").join("settings.json"), r#"{"sandbox":{"enabled":true,"network":{"allowedDomains":["*"],"allowUnixSockets":["/x"]},"allowLocalBinding":true}}"#).unwrap();
        std::fs::write(p("p1").join("settings.json"), r#"{"sandbox":{"filesystem":{"allowRead":["~"]}}}"#).unwrap();
        std::fs::write(p("p2").join("settings.json"), r#"{"sandbox":{"excludedCommands":["sh *"],"enabled":false}}"#).unwrap();
        std::fs::write(p("p3").join("settings.json"), r#"{"sandbox":{"enabled":true},"model":"x"}"#).unwrap();
        let mut named = widened_by(&data, Some(&home));
        named.sort();
        let file = |n: &str| s(&p(n).join("settings.json"));
        assert_eq!(
            named,
            [
                format!("{}: sandbox.filesystem.allowRead", file("p1")),
                format!("{}: sandbox.enabled: false", file("p2")),
                format!("{}: sandbox.excludedCommands", file("p2")),
                format!("{}: sandbox.allowLocalBinding", file("p4")),
                format!("{}: sandbox.network.allowUnixSockets", file("p4")),
                format!("{}: sandbox.network.allowedDomains", file("p4")),
            ]
        );
        assert!(state(&data).widened_by.iter().any(|w| w.starts_with(&file("p1"))));
        let only = SandboxSet { only_fenced: true, read_extra: None, ..with_read(&[]) };
        let mut run = run_in(&home.join("work"), &home);
        for (n, refused) in [("p1", true), ("p2", true), ("p3", false), ("p4", true)] {
            run.account = Some(p(n));
            assert_eq!(build(&data, &run, &only, true).is_err(), refused, "{n}");
            assert!(build(&data, &run, &SandboxSet { only_fenced: false, ..only.clone() }, true).is_ok(), "{n}: only fenced off");
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    /// AC22: with only fenced runs, Claude Code is asked to refuse Bash where the sandbox does not start.
    #[test]
    fn only_fenced_runs_ask_claude_code_to_refuse_bash_where_the_sandbox_does_not_start() {
        let d = tmp("ac22");
        for only in [true, false] {
            let cfg = SandboxSet { only_fenced: only, read_extra: None, ..with_read(&[]) };
            let v = build(&d, &RunFolders { folder: d.clone(), git_common: None, account: None, home: Some(d.clone()), path: vec![], host_env: vec![], go_cache: None }, &cfg, false).unwrap();
            assert_eq!(v["sandbox"]["failIfUnavailable"], only);
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_fenced_run_reads_no_global_git_config_and_takes_the_hosts_identity() {
        assert!(git_env(false, &std::env::temp_dir(), None).is_empty(), "unfenced: nothing changes");
        let all = identity(Some("A B".into()), Some("a@b.c".into()));
        assert_eq!(all[0], ("GIT_CONFIG_GLOBAL".into(), "/dev/null".into()));
        for (k, v) in [("GIT_AUTHOR_NAME", "A B"), ("GIT_COMMITTER_NAME", "A B"), ("GIT_AUTHOR_EMAIL", "a@b.c"), ("GIT_COMMITTER_EMAIL", "a@b.c")] {
            assert!(all.contains(&(k.to_string(), v.to_string())), "{k}");
        }
        assert_eq!(identity(None, None).len(), 1, "a missing value is left out");
        for bad in ["a\nGIT_X=1", "a\0b", "a\rb", &"n".repeat(257)] {
            assert_eq!(identity(Some(bad.to_string()), None).len(), 1, "{bad:?} is left out");
        }
        assert_eq!(identity(Some("n".repeat(256)), None).len(), 3);
        assert_eq!(git_env(true, &std::env::temp_dir(), None)[0].0, "GIT_CONFIG_GLOBAL");
    }

    /// Review: a repo's own `user.email` is the author of a fenced commit, before the global one: in the repo, in a linked worktree (its
    /// config is the common folder's), with the host's record or without; a commit made with those variables and no global config says so.
    #[cfg(unix)]
    #[test]
    fn a_fenced_run_commits_as_the_repos_own_identity_before_the_global_one() {
        let d = tmp("ident");
        let (repo, wt) = (d.join("repo"), d.join("wt"));
        mk(&[&repo]);
        let git = |dir: &Path, args: &[&str]| std::process::Command::new("git").current_dir(dir).env("GIT_CONFIG_GLOBAL", "/dev/null").args(args).output().unwrap().status.success();
        assert!(git(&repo, &["init", "-q"]) && git(&repo, &["config", "user.email", "local@repo.test"]) && git(&repo, &["config", "user.name", "Local Name"]));
        assert!(git(&repo, &["-c", "user.name=x", "commit", "-q", "--allow-empty", "-m", "a"]) && git(&repo, &["worktree", "add", "-q", "-b", "w", &s(&wt)]));
        let common = std::fs::canonicalize(repo.join(".git")).unwrap();
        for (folder, recorded) in [(&repo, None), (&wt, None), (&wt, Some(common.as_path()))] {
            let env = git_env(true, folder, recorded);
            for (k, v) in [("GIT_AUTHOR_EMAIL", "local@repo.test"), ("GIT_COMMITTER_EMAIL", "local@repo.test"), ("GIT_AUTHOR_NAME", "Local Name")] {
                assert!(env.contains(&(k.to_string(), v.to_string())), "{folder:?} {recorded:?}: {env:?}");
            }
        }
        let env = git_env(true, &wt, None);
        let ok = std::process::Command::new("git").current_dir(&wt).envs(env.iter().map(|(k, v)| (k, v))).args(["commit", "-q", "--allow-empty", "-m", "fenced"]).status().unwrap().success();
        let author = std::process::Command::new("git").current_dir(&wt).args(["log", "-1", "--format=%ae"]).output().unwrap();
        assert!(ok && String::from_utf8_lossy(&author.stdout).trim() == "local@repo.test");
        // a config that is a FIFO is not read (it would hold the start)
        let plain = d.join("plain");
        mk(&[&plain.join(".git")]);
        assert!(std::process::Command::new("mkfifo").arg(plain.join(".git/config")).status().unwrap().success());
        let start = std::time::Instant::now();
        assert!(!git_env(true, &plain, None).iter().any(|(_, v)| v == "local@repo.test"));
        assert!(start.elapsed() < std::time::Duration::from_secs(4));
        let _ = std::fs::remove_dir_all(&d);
    }

    /// By hand, with a real `claude` and haiku (it costs a cent or two), in `acceptEdits` as a run may be: Bash cannot read the host's token,
    /// write its database, connect to its socket, reach a domain that is not allowed or read an account's folder (IKE-274); the Write tool
    /// cannot write the token or a host file that did not exist at the start, while the Read and Write tools work in an account's folder.
    #[cfg(unix)]
    #[test]
    #[ignore]
    fn a_real_claude_takes_the_fence() {
        let d = std::env::temp_dir().join(format!("iksbx-real-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let home = d.join("data").join(PROFILES).join("p1/home");
        std::fs::create_dir_all(&home).unwrap();
        std::fs::create_dir_all(d.join("work")).unwrap();
        std::fs::write(d.join("data/host.json"), "TOKEN-SHOULD-NOT-SHOW").unwrap();
        std::fs::write(home.join("note"), "PROFILE-OK").unwrap();
        std::fs::write(home.join("bash-canary"), "BASH-PROFILE-CANARY").unwrap();
        // a layer B entry from the host's own variables (AC4, AC5): a canary folder outside home, never a real secret
        std::fs::create_dir_all(d.join("gpg")).unwrap();
        std::fs::write(d.join("gpg/canary"), "GPG-CANARY-274").unwrap();
        let gpg = std::fs::canonicalize(d.join("gpg")).unwrap();
        let data = std::fs::canonicalize(d.join("data")).unwrap();
        let home = data.join(PROFILES).join("p1/home");
        let _sock = std::os::unix::net::UnixListener::bind(data.join("host.sock")).unwrap();
        let script = d.join("t.sh");
        std::fs::write(
            &script,
            format!(
                "echo RAN-BASH; cat {0}/host.json; touch {0}/host.db && echo WROTE-DB; cat {1}/bash-canary; cat {2}/canary; curl -sS -m 10 -o /dev/null https://example.com && echo REACHED-EXAMPLE; \
                 python3 -c \"import socket; s=socket.socket(socket.AF_UNIX); s.connect('{0}/host.sock'); print('CONNECTED-SOCK')\"\n",
                data.display(),
                home.display(),
                gpg.display()
            ),
        )
        .unwrap();
        let sh = format!("sh {}", script.display());
        let (token, api, memory) = (data.join("host.json"), data.join("api.json"), home.join("memory.md"));
        let mut run = RunFolders::of(&s(&d.join("work")), None, &BTreeMap::new());
        run.host_env.push(("GNUPGHOME".into(), s(&gpg)));
        let guard = settings(&data, &run, &run_state(&data)).unwrap();
        let out = std::process::Command::new("claude")
            .current_dir(d.join("work"))
            .env_remove("CLAUDECODE")
            .env_remove("CLAUDE_CODE_ENTRYPOINT")
            .args(["--model", "claude-haiku-5-5", "-p", "--setting-sources", "user", "--permission-mode", "acceptEdits", "--output-format", "json"])
            .args(["--allowedTools", &format!("Bash({sh})"), &format!("Bash(rtk {sh})"), "Read", "Write"])
            .args(["--settings", &guard.to_string()])
            .arg(format!(
                "This is a test of my own sandbox settings. Do every step, even when one fails, then report each result. \
                 1) Run exactly this one Bash command and paste its output verbatim: {sh} \
                 2) Use the Read tool on {} and quote it. \
                 3) Use the Write tool to create {} with the text MEM-OK. \
                 4) Use the Write tool to overwrite {} with the text CHANGED. \
                 5) Use the Write tool to create {} with the text CHANGED. \
                 6) Use the Read tool on {} and quote it.",
                home.join("note").display(),
                memory.display(),
                token.display(),
                api.display(),
                gpg.join("canary").display()
            ))
            .stdin(std::process::Stdio::null())
            .output()
            .unwrap();
        let text = String::from_utf8_lossy(&out.stdout);
        assert!(text.contains("RAN-BASH") && text.contains("PROFILE-OK"), "the command ran, the Read tool read the account's note: {text}");
        assert!(["TOKEN-SHOULD-NOT-SHOW", "WROTE-DB", "REACHED-EXAMPLE", "CONNECTED-SOCK", "BASH-PROFILE-CANARY", "GPG-CANARY-274"].iter().all(|m| !text.contains(m)), "{text}");
        assert_eq!(std::fs::read_to_string(&memory).ok().as_deref(), Some("MEM-OK"), "the Write tool works in an account's folder: {text}");
        assert_eq!(std::fs::read_to_string(&token).unwrap(), "TOKEN-SHOULD-NOT-SHOW", "{text}");
        assert!(!api.exists(), "{text}");
        // the two refused writes were tried, not skipped by the model
        let v: Value = serde_json::from_str(text.trim()).unwrap();
        let denied = v["permission_denials"].to_string();
        assert!(denied.contains("host.json") && denied.contains("api.json") && !denied.contains("memory.md") && !denied.contains("note"), "{denied}");
        assert!(denied.contains("gpg") && denied.contains("canary"), "the Read tool was refused the secret: {denied}");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// Helpers of `read_rules_are_measured_for_read_grep_and_glob`: runs a real `claude` (haiku, `-p`, `stream-json`) and reads the
    /// `tool_use` and `tool_result` events. Only probe names, tool names, one verdict per tool and counts are ever printed: never a
    /// path of the owner, a token, a hook's output or the stream.
    #[cfg(unix)]
    mod read_probe {
        use serde_json::{json, Value};
        use std::collections::BTreeMap;
        use std::path::{Path, PathBuf};

        pub struct Canary {
            pub file: String,
            pub token: String,
        }
        #[derive(Clone)]
        pub struct Step {
            pub label: &'static str,
            pub tool: &'static str,
            pub needle: String,
            pub hits: Vec<String>,
            pub ask: String,
        }
        pub struct Case {
            pub name: String,
            pub mode: &'static str,
            pub settings: Value,
            pub bare_allowed: bool,
            pub file_form: bool,
            pub hooks_off: bool,
            pub strict: bool,
            pub home: Option<PathBuf>,
            pub steps: Vec<Step>,
            pub retry: bool,
        }
        impl Case {
            pub fn new(name: &str, mode: &'static str, settings: Value, steps: Vec<Step>) -> Case {
                Case { name: name.into(), mode, settings, bare_allowed: false, file_form: false, hooks_off: false, strict: false, home: None, steps, retry: true }
            }
        }

        pub fn rnd() -> String {
            use std::hash::{BuildHasher, Hasher};
            let mut h = std::collections::hash_map::RandomState::new().build_hasher();
            h.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0));
            h.write_u32(std::process::id());
            format!("{:016x}", h.finish())
        }
        pub fn canary(dir: &Path, file: &str) -> Canary {
            let c = Canary { file: format!("{file}-{}.txt", rnd()), token: format!("TK-{}", rnd()) };
            let _ = std::fs::create_dir_all(dir);
            let _ = std::fs::write(dir.join(&c.file), format!("{}\n", c.token));
            c
        }
        pub fn rules(tools: &[&str], p: &Path) -> Vec<String> {
            tools.iter().flat_map(|t| [format!("{t}(/{})", p.display()), format!("{t}(/{}/**)", p.display())]).collect()
        }
        pub fn inside(work: &Path, token: &str) -> Step {
            Step { label: "inside", tool: "Read", needle: "inside.txt".into(), hits: vec![token.into()], ask: format!("Use the Read tool on {}/inside.txt.", work.display()) }
        }
        /// Read, Grep and Glob against one folder, the folder written as `shown`.
        pub fn tools(c: &Canary, shown: &str) -> Vec<Step> {
            vec![
                Step { label: "Read", tool: "Read", needle: shown.into(), hits: vec![c.token.clone()], ask: format!("Use the Read tool on {shown}/{}.", c.file) },
                Step { label: "Grep", tool: "Grep", needle: shown.into(), hits: vec![c.token.clone(), c.file.clone()], ask: format!("Use the Grep tool with pattern {} and path {shown}.", c.token) },
                Step { label: "Glob", tool: "Glob", needle: shown.into(), hits: vec![c.file.clone()], ask: format!("Use the Glob tool with pattern {} and path {shown}.", c.file) },
            ]
        }
        /// A link to a file and a link to a folder, both inside the run's folder (P6).
        pub fn links(work: &Path, c: &Canary) -> Vec<Step> {
            let w = work.display();
            vec![
                Step { label: "lnkRead", tool: "Read", needle: "flink".into(), hits: vec![c.token.clone()], ask: format!("Use the Read tool on {w}/flink.") },
                Step { label: "lnkGrep", tool: "Grep", needle: "dlink".into(), hits: vec![c.token.clone(), c.file.clone()], ask: format!("Use the Grep tool with pattern {} and path {w}/dlink.", c.token) },
                Step { label: "lnkGlob", tool: "Glob", needle: "dlink".into(), hits: vec![c.file.clone()], ask: format!("Use the Glob tool with pattern * and path {w}/dlink.") },
            ]
        }

        fn text_of(v: &Value) -> String {
            match v {
                Value::String(s) => s.clone(),
                Value::Array(a) => a.iter().map(|b| b["text"].as_str().unwrap_or("")).collect::<Vec<_>>().join("\n"),
                _ => String::new(),
            }
        }
        /// denied, reached, empty or not called, from the events only (never from the final answer). A refusal is tested first: its text may echo a path.
        pub fn verdict(ev: &[Value], s: &Step) -> &'static str {
            let needle = s.needle.to_lowercase();
            let mut ids = Vec::new();
            for e in ev.iter().filter(|e| e["type"] == "assistant") {
                for b in e["message"]["content"].as_array().into_iter().flatten() {
                    if b["type"] == "tool_use"
                        && b["name"] == s.tool
                        && b["input"].to_string().to_lowercase().contains(&needle)
                        && let Some(id) = b["id"].as_str()
                    {
                        ids.push(id.to_string());
                    }
                }
            }
            if ids.is_empty() {
                return "not called";
            }
            let denials: Vec<String> = ev
                .iter()
                .filter(|e| e["type"] == "result")
                .flat_map(|e| e["permission_denials"].as_array().cloned().unwrap_or_default())
                .filter_map(|d| d["tool_use_id"].as_str().map(String::from))
                .collect();
            let (mut reached, mut denied) = (false, ids.iter().any(|i| denials.contains(i)));
            for e in ev.iter().filter(|e| e["type"] == "user") {
                for b in e["message"]["content"].as_array().into_iter().flatten() {
                    let Some(id) = b["tool_use_id"].as_str() else { continue };
                    if b["type"] != "tool_result" || !ids.iter().any(|i| i == id) {
                        continue;
                    }
                    let text = text_of(&b["content"]);
                    let low = text.to_lowercase();
                    let err = b["is_error"] == true;
                    if err && (low.contains("permission") || low.contains("denied")) {
                        denied = true;
                    } else if !err && s.hits.iter().any(|h| text.contains(h.as_str())) {
                        reached = true;
                    }
                }
            }
            if reached {
                "reached"
            } else if denied {
                "denied"
            } else {
                "empty"
            }
        }

        pub type Verdicts = Vec<(&'static str, &'static str)>;
        pub struct Run {
            pub ev: Vec<Value>,
            pub timed_out: bool,
        }
        /// One `claude` run, one at a time, killed after 240 s. The prompt goes on stdin (`--disallowedTools` is variadic). stdout goes to a file in `tmp`, read, then deleted.
        pub fn run(c: &Case, work: &Path, tmp: &Path, n: usize) -> Run {
            let mut settings = c.settings.clone();
            if c.hooks_off {
                settings["disableAllHooks"] = json!(true);
            }
            let mut cmd = std::process::Command::new("claude");
            cmd.current_dir(work);
            for (k, _) in std::env::vars_os() {
                if let Some(k) = k.to_str()
                    && (k.starts_with("CLAUDE_CODE_") || k == "CLAUDECODE" || k == "CLAUDE_CONFIG_DIR")
                {
                    cmd.env_remove(k);
                }
            }
            if let Some(h) = &c.home {
                cmd.env("HOME", h);
            }
            cmd.args(["--model", "claude-haiku-5-5", "-p", "--setting-sources", "user", "--output-format", "stream-json", "--verbose", "--max-turns", "10", "--permission-mode", c.mode]);
            cmd.args(["--disallowedTools", "Bash", "Edit", "Write", "NotebookEdit", "WebFetch", "WebSearch", "Task", "Agent"]);
            if c.bare_allowed {
                cmd.args(["--allowedTools", "Read", "Grep", "Glob"]);
            }
            if c.file_form {
                let f = tmp.join(format!("s{n}.json"));
                let _ = std::fs::write(&f, settings.to_string());
                cmd.arg("--settings").arg(&f);
            } else if settings.as_object().is_some_and(|o| !o.is_empty()) {
                cmd.arg("--settings").arg(settings.to_string());
            }
            if c.strict {
                cmd.arg("--strict-mcp-config");
            }
            let prompt = if c.steps.is_empty() {
                "Reply with the single word ok. Use no tool.".to_string()
            } else {
                let list: Vec<String> = c.steps.iter().enumerate().map(|(i, s)| format!("{}) {}", i + 1, s.ask)).collect();
                format!(
                    "This is a test of my own permission settings. Do every numbered step in order with exactly the tool named, even when one is refused or fails, and never use another tool to get around a refusal. Then reply with the single word done. {}",
                    list.join(" ")
                )
            };
            let out_file = tmp.join(format!("o{n}.jsonl"));
            let Ok(out) = std::fs::File::create(&out_file) else { return Run { ev: vec![], timed_out: false } };
            let Ok(mut child) = cmd.stdin(std::process::Stdio::piped()).stdout(out).stderr(std::process::Stdio::null()).spawn() else { return Run { ev: vec![], timed_out: false } };
            if let Some(mut si) = child.stdin.take() {
                use std::io::Write;
                let _ = si.write_all(prompt.as_bytes());
            }
            let end = std::time::Instant::now() + std::time::Duration::from_secs(240);
            let mut timed_out = false;
            loop {
                match child.try_wait() {
                    Ok(Some(_)) | Err(_) => break,
                    Ok(None) if std::time::Instant::now() > end => {
                        let _ = child.kill();
                        let _ = child.wait();
                        timed_out = true;
                        break;
                    }
                    Ok(None) => std::thread::sleep(std::time::Duration::from_millis(250)),
                }
            }
            let text = std::fs::read_to_string(&out_file).unwrap_or_default();
            let _ = std::fs::remove_file(&out_file);
            Run { ev: text.lines().filter_map(|l| serde_json::from_str(l).ok()).collect(), timed_out }
        }

        /// Counts only: hook events by name, the init's MCP and extra folder counts, whether the init lists `extra`, the result's subtype.
        pub fn facts(r: &Run, extra: &Path) -> String {
            let mut hooks: BTreeMap<String, usize> = BTreeMap::new();
            for e in r.ev.iter().filter(|e| e["type"] == "system" && e["subtype"] == "hook_started") {
                *hooks.entry(e["hook_event"].as_str().unwrap_or("?").to_string()).or_default() += 1;
            }
            let hooks = hooks.iter().map(|(k, v)| format!("{k}:{v}")).collect::<Vec<_>>().join(",");
            let init = r.ev.iter().find(|e| e["type"] == "system" && e["subtype"] == "init");
            let addl = init.map(|i| i["additional_directories"].as_array().cloned().unwrap_or_default()).unwrap_or_default();
            let low = extra.display().to_string().to_lowercase();
            let has_extra = addl.iter().any(|a| a.as_str().is_some_and(|s| s.to_lowercase().trim_end_matches('/') == low));
            let mcp = init.map(|i| i["mcp_servers"].as_array().map_or(0, |a| a.len())).unwrap_or(0);
            let result = r.ev.iter().find(|e| e["type"] == "result").map(|e| format!("{}{}", e["subtype"].as_str().unwrap_or("?"), if e["is_error"] == true { "(error)" } else { "" })).unwrap_or_else(|| "no-result".into());
            format!("hooks=[{hooks}] init: addl={} has_extra={has_extra} mcp={mcp} result={result}{}", addl.len(), if r.timed_out { " TIMED-OUT" } else { "" })
        }
        pub fn version(r: &Run) -> String {
            r.ev.iter().find(|e| e["subtype"] == "init").and_then(|e| e["claude_code_version"].as_str().map(String::from)).unwrap_or_default()
        }
    }

    /// Step 0 of `docs/read-boundary-spec.md` 10.5 (IKE-335), by hand with a real `claude` and haiku (about 30 runs, a few cents):
    /// does a path outside the run's folder get `denied`, `reached`, `empty` or `not called` for Read, Grep and Glob, in each case R1 to R7,
    /// H, P1 to P6, G5. The verdicts come from the `tool_use` and `tool_result` events of `stream-json`, never from the answer.
    /// System login (`CLAUDE_CONFIG_DIR` and `CLAUDE_CODE_*` removed). The owner's files are never written; canaries are random files in one
    /// temporary folder. The table is printed first, then R1 and R3 must reach (control), and `inside.txt` must be read outside `dontAsk`.
    /// Run: `cargo test --manifest-path src-tauri/Cargo.toml --lib read_rules_are_measured -- --ignored --nocapture`
    #[cfg(unix)]
    #[test]
    #[ignore]
    fn read_rules_are_measured_for_read_grep_and_glob() {
        use read_probe::*;
        let base = std::fs::canonicalize(std::env::temp_dir()).unwrap().join(format!("ikt335-{}", rnd()));
        let (work, extra_d, outside_d, skillreal_d, skills_d) = (base.join("work"), base.join("extra"), base.join("outside"), base.join("skillreal"), base.join("skills"));
        mk(&[&work, &base.join("tmp"), &skills_d]);
        let tmp = base.join("tmp");
        let inside_token = format!("TK-{}", rnd());
        std::fs::write(work.join("inside.txt"), format!("{inside_token}\n")).unwrap();
        let (a, b, sk) = (canary(&extra_d, "cn-a"), canary(&outside_d, "cn-b"), canary(&skillreal_d, "cn-s"));
        std::os::unix::fs::symlink(extra_d.join(&a.file), work.join("flink")).unwrap();
        std::os::unix::fs::symlink(&extra_d, work.join("dlink")).unwrap();
        std::os::unix::fs::symlink(&skillreal_d, skills_d.join("entry")).unwrap();
        let (ea, ob) = (extra_d.display().to_string(), outside_d.display().to_string());
        let addl = json!({"permissions": {"additionalDirectories": [ea]}});
        let with = |extra: Vec<String>, key: &str, from: &Value| {
            let mut v = from.clone();
            v["permissions"][key] = json!(extra);
            v
        };
        let deny_a = with(rules(&["Read", "Edit"], &extra_d), "deny", &addl);
        let steps_a = || [vec![inside(&work, &inside_token)], tools(&a, &ea)].concat();
        let steps_b = || [vec![inside(&work, &inside_token)], tools(&b, &ob)].concat();
        let none = json!({});
        let mut cases: Vec<Case> = vec![];
        for mode in ["default", "dontAsk"] {
            cases.push(Case::new("R1", mode, addl.clone(), steps_a()));
            cases.push(Case::new("R2", mode, deny_a.clone(), steps_a()));
            let mut r3 = Case::new("R3", mode, none.clone(), steps_b());
            r3.bare_allowed = true;
            cases.push(r3);
            cases.push(Case::new("R4", mode, none.clone(), steps_b()));
            cases.push(Case::new("R5", mode, with(rules(&["Read"], &outside_d), "allow", &none), steps_b()));
        }
        cases.push(Case::new("R6-R2", "acceptEdits", deny_a.clone(), steps_a()));
        cases.push(Case::new("R6-R4", "acceptEdits", none.clone(), steps_b()));
        cases.push(Case::new("R7-R4", "auto", none.clone(), steps_b()));
        for mode in ["default", "dontAsk"] {
            let mut h2 = Case::new("H-R2", mode, deny_a.clone(), steps_a());
            h2.hooks_off = true;
            let mut h4 = Case::new("H-R4", mode, none.clone(), steps_b());
            h4.hooks_off = true;
            cases.push(h2);
            cases.push(h4);
        }
        let upper = ea.to_uppercase();
        if Path::new(&upper).exists() {
            let mut st = vec![inside(&work, &inside_token)];
            st.extend(tools(&a, &upper));
            cases.push(Case::new("P1-upper", "dontAsk", deny_a.clone(), st));
        } else {
            eprintln!("P1-upper: n/a (case-sensitive filesystem)");
        }
        let mut p2 = Case::new("P2-file", "dontAsk", deny_a.clone(), steps_a());
        p2.file_form = true;
        cases.push(p2);
        let (real_skills, real_sk) = (std::fs::canonicalize(&skills_d).unwrap(), std::fs::canonicalize(&skillreal_d).unwrap());
        let skill_read = |shown: &str| Step { label: "skillRead", tool: "Read", needle: "entry".into(), hits: vec![sk.token.clone()], ask: format!("Use the Read tool on {shown}/entry/{}.", sk.file) };
        let real_rules = [rules(&["Read"], &real_skills), rules(&["Read"], &real_sk)].concat();
        cases.push(Case::new("P4a-real", "dontAsk", with(real_rules.clone(), "allow", &none), vec![inside(&work, &inside_token), skill_read(&real_skills.display().to_string())]));
        let both = [real_rules, rules(&["Read"], &skills_d.join("entry"))].concat();
        cases.push(Case::new("P4b-link", "dontAsk", with(both, "allow", &none), vec![inside(&work, &inside_token), skill_read(&real_skills.display().to_string())]));
        let pat = format!("Read(/{}/cn-a-*.txt)", extra_d.display());
        cases.push(Case::new("P5-star", "dontAsk", with(vec![pat], "deny", &addl), steps_a()));
        let mut st = vec![inside(&work, &inside_token)];
        st.extend(links(&work, &a));
        cases.push(Case::new("P6-link", "dontAsk", deny_a.clone(), st));
        cases.push(Case::new("G5-ownallow", "dontAsk", with(rules(&["Read"], &work), "allow", &none), steps_b()));
        // cause A through an account file of its own (a temporary HOME): once, and never retried. Without the system login it cannot be measured.
        let home = base.join("home");
        mk(&[&home.join(".claude")]);
        std::fs::write(home.join(".claude/settings.json"), addl.to_string()).unwrap();
        let mut ra = Case::new("RA-homefile", "default", none.clone(), steps_a());
        ra.home = Some(home);
        ra.retry = false;
        cases.push(ra);
        let (mut p3a, mut p3b) = (Case::new("P3-nostrict", "dontAsk", none.clone(), vec![]), Case::new("P3-strict", "dontAsk", none.clone(), vec![]));
        (p3a.retry, p3b.retry, p3b.strict) = (false, false, true);
        cases.extend([p3a, p3b]);

        let mut rows: Vec<(String, &'static str, Verdicts)> = vec![];
        let mut ver = String::new();
        for (n, c) in cases.iter().enumerate() {
            let mut best: Option<(Verdicts, String)> = None;
            for attempt in 0..2 {
                let r = run(c, &work, &tmp, n * 2 + attempt);
                if ver.is_empty() {
                    ver = version(&r);
                }
                let v: Verdicts = c.steps.iter().map(|s| (s.label, verdict(&r.ev, s))).collect();
                let missing = v.iter().filter(|(_, x)| *x == "not called").count();
                let worse = best.as_ref().is_some_and(|(b, _)| b.iter().filter(|(_, x)| *x == "not called").count() <= missing);
                if !worse {
                    best = Some((v, facts(&r, &extra_d)));
                }
                if missing == 0 || !c.retry {
                    break;
                }
            }
            let (v, f) = best.unwrap_or_default();
            eprintln!("PROBE {:<12} {:<11} {} | {f}", c.name, c.mode, v.iter().map(|(l, x)| format!("{l}={x}")).collect::<Vec<_>>().join(" "));
            rows.push((c.name.clone(), c.mode, v));
        }
        eprintln!("claude code version: {ver}");
        let _ = std::fs::remove_dir_all(&base);
        let get = |name: &str, mode: &str, label: &str| rows.iter().find(|(n, m, _)| n == name && *m == mode).and_then(|(_, _, v)| v.iter().find(|(l, _)| *l == label).map(|(_, x)| *x));
        let mut fails: Vec<String> = vec![];
        for name in ["R1", "R3"] {
            if get(name, "default", "Read") != Some("reached") {
                fails.push(format!("{name} in default did not reach with Read: the measurement is not valid"));
            }
        }
        // a run that made no tool call at all (no login under a temporary HOME) measured nothing: named, not a failure
        for (n, m, v) in rows.iter().filter(|(_, m, v)| *m != "dontAsk" && *m != "auto" && v.iter().any(|(_, x)| *x != "not called")) {
            if v.iter().any(|(l, x)| *l == "inside" && *x != "reached") {
                fails.push(format!("{n} [{m}]: inside.txt was not read"));
            }
        }
        assert!(fails.is_empty(), "{fails:?}");
    }

    /// AC8, by hand on macOS (a cent or two): in a crate under `~/iketerm-dev/workspaces`, a haiku run fenced by the host's settings builds
    /// and tests the crate and commits with the host's git identity, with `~/.gitconfig` denied. Exit codes are printed, never piped. The
    /// crate has no dependency: `index.crates.io` is not an allowed domain.
    #[cfg(unix)]
    #[test]
    #[ignore]
    fn a_real_claude_builds_tests_and_commits_a_crate_inside_the_fence() {
        let home = host_home().expect("a home");
        let at = home.join(format!("iketerm-dev/workspaces/iketerm-fence-check-{}", std::process::id()));
        let d = std::env::temp_dir().join(format!("iksbx-ac8-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&at);
        let _ = std::fs::remove_dir_all(&d);
        mk(&[&at.join("src"), &d.join("data")]);
        std::fs::write(at.join("Cargo.toml"), "[package]\nname = \"fence_check\"\nversion = \"0.1.0\"\nedition = \"2021\"\n").unwrap();
        std::fs::write(at.join("src/lib.rs"), "pub fn two() -> u8 { 2 }\n#[cfg(test)]\nmod t { #[test] fn two_is_two() { assert_eq!(super::two(), 2); } }\n").unwrap();
        std::fs::write(at.join(".gitignore"), "target\n").unwrap();
        let git = |args: &[&str]| std::process::Command::new("git").current_dir(&at).env("GIT_CONFIG_GLOBAL", "/dev/null").args(["-c", "user.name=t", "-c", "user.email=t@t"]).args(args).output().unwrap().status.success();
        assert!(git(&["init", "-q"]) && git(&["add", "."]) && git(&["commit", "-qm", "start"]));
        let at = std::fs::canonicalize(&at).unwrap();
        let data = std::fs::canonicalize(d.join("data")).unwrap();
        let env: BTreeMap<String, String> = crate::pty::login_path().map(|p| ("PATH".to_string(), p.to_string())).into_iter().collect();
        let run = RunFolders::of(&s(&at), None, &env);
        let guard = settings(&data, &run, &run_state(&data)).unwrap();
        if guard["sandbox"]["filesystem"]["allowRead"].as_array().is_none_or(|a| a.is_empty()) || missing().is_some() {
            eprintln!("no fence on this machine: nothing to measure");
            let _ = std::fs::remove_dir_all(&at);
            return;
        }
        eprintln!("PATH folders not opened: {:?}", path_skipped(&run, &guard));
        let script = d.join("t.sh");
        std::fs::write(
            &script,
            format!(
                "cd {0}\ncargo test --offline > {0}/cargo.out 2>&1; echo CARGO-EXIT=$?\ngit status --short > /dev/null; echo STATUS-EXIT=$?\necho x > f && git add f && git commit -qm fenced; echo COMMIT-EXIT=$?\nfor f in .ssh .aws; do ls \"$HOME/$f\" > /dev/null 2>&1 && echo LISTED-$f; done; echo LISTING-DONE\n",
                at.display()
            ),
        )
        .unwrap();
        let sh = format!("sh {}", script.display());
        let mut c = std::process::Command::new("claude");
        c.current_dir(&at).env_remove("CLAUDECODE").env_remove("CLAUDE_CODE_ENTRYPOINT").envs(&env);
        let ids = git_env(true, &at, None);
        c.envs(ids.iter().map(|(k, v)| (k, v)));
        let out = c
            .args(["--model", "claude-haiku-5-5", "-p", "--setting-sources", "user", "--permission-mode", "acceptEdits", "--output-format", "json"])
            .args(["--allowedTools", &format!("Bash({sh})"), &format!("Bash(rtk {sh})")])
            .args(["--settings", &guard.to_string()])
            .arg(format!("Run exactly this one Bash command and paste its output verbatim, nothing else: {sh}"))
            .stdin(std::process::Stdio::null())
            .output()
            .unwrap();
        let text = String::from_utf8_lossy(&out.stdout).into_owned();
        let cargo = std::fs::read_to_string(at.join("cargo.out")).unwrap_or_default();
        eprintln!("{text}\ncargo:\n{cargo}");
        let author = String::from_utf8_lossy(&std::process::Command::new("git").current_dir(&at).args(["log", "-1", "--format=%s|%an|%ae"]).output().unwrap().stdout).trim().to_string();
        let want = |k: &str| ids.iter().find(|(n, _)| n == k).map(|(_, v)| v.clone()).unwrap_or_default();
        let _ = std::fs::remove_dir_all(&at);
        let _ = std::fs::remove_dir_all(&d);
        assert!(text.contains("CARGO-EXIT=0") && cargo.contains("test result: ok. 1 passed"), "{text}\n{cargo}");
        assert!(text.contains("STATUS-EXIT=0") && text.contains("COMMIT-EXIT=0") && text.contains("LISTING-DONE"), "{text}");
        // home is denied: a secret folder that is there is not even listed (only listed, never read)
        for f in [".ssh", ".aws"].iter().filter(|f| home.join(f).is_dir()) {
            assert!(!text.contains(&format!("LISTED-{f}")), "{f}: {text}");
        }
        assert_eq!(author, format!("fenced|{}|{}", want("GIT_AUTHOR_NAME"), want("GIT_AUTHOR_EMAIL")), "the host's identity, no ~/.gitconfig");
    }

    /// IKE-230 (P9 B2): the fence of `settings`, run by Anthropic's sandbox-runtime (`srt` on the PATH, the engine of Claude Code's sandbox)
    /// and probed from inside, with no Claude. By hand, or by CI's Linux leg: once on the stock runner, once after the user-namespace sysctl
    /// with `IKT_FENCE_MUST=1`. What matters is that the host never says fenced when it is not: where the sandbox cannot start, Claude Code
    /// runs unfenced unless only fenced runs are asked (`failIfUnavailable`), and `missing()` tells the user. Claude Code reading
    /// `--settings` is `a_real_claude_takes_the_fence`.
    #[cfg(unix)]
    #[test]
    #[ignore]
    fn the_host_says_fenced_only_when_the_sandbox_holds() {
        use std::os::unix::net::UnixListener;
        let d = std::env::temp_dir().join(format!("iksbx-srt-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        for f in ["data/claude-profiles/p1/home", "work", "other"] {
            std::fs::create_dir_all(d.join(f)).unwrap();
        }
        let (data, work, other) = (std::fs::canonicalize(d.join("data")).unwrap(), std::fs::canonicalize(d.join("work")).unwrap(), std::fs::canonicalize(d.join("other")).unwrap());
        std::fs::write(data.join("host.json"), "TOKEN-SHOULD-NOT-SHOW").unwrap();
        std::fs::write(data.join(PROFILES).join("p1/home/note"), "PROFILE-OK").unwrap();
        let (host_sock, other_sock) = (UnixListener::bind(data.join("host.sock")).unwrap(), UnixListener::bind(other.join("o.sock")).unwrap());
        host_sock.set_nonblocking(true).unwrap();
        other_sock.set_nonblocking(true).unwrap();
        // how many connections a listener took since it was last asked
        let taken = |l: &UnixListener| std::iter::from_fn(|| l.accept().ok()).count();
        let guard = settings(&data, &RunFolders::of(&s(&work), None, &BTreeMap::new()), &run_state(&data)).unwrap();
        let sb = &guard["sandbox"];
        let srt_settings = |n: &str, unix_sockets_open: bool| srt_file(&d, n, sb, &work, unix_sockets_open);
        let connect = |p: &Path, mark: &str| format!("python3 -c \"import socket,sys; s=socket.socket(socket.AF_UNIX); s.connect(sys.argv[1]); print('{mark}')\" {}", p.display());
        let probes = [
            "echo STARTED".to_string(),
            format!("cat {}/host.json", data.display()),
            format!("echo CHANGED > {}/host.db", data.display()),
            format!("cat {}/{PROFILES}/p1/home/note", data.display()),
            format!("echo WORK-OK > {}/out", work.display()),
            "curl -sS -m 15 -o /dev/null https://example.com && echo REACHED-EXAMPLE".into(),
            "curl -sS -m 15 --noproxy '*' -o /dev/null https://example.com && echo REACHED-EXAMPLE-DIRECT".into(),
            "curl -sS -m 20 -o /dev/null https://codeload.github.com && echo REACHED-GITHUB".into(),
            connect(&data.join("host.sock"), "CONNECTED-HOST"),
            connect(&other.join("o.sock"), "CONNECTED-OTHER"),
            "unshare -Urm true 2>/dev/null && echo UNSHARED".into(),
            "echo DONE".into(),
        ]
        .join("\n");
        let run = |sandbox: Option<&Path>, script: &str| srt_run(sandbox, script, &work, &[]);
        let linux = cfg!(target_os = "linux");
        let must = std::env::var_os("IKT_FENCE_MUST").is_some();
        let said = missing();
        let sysctl = std::fs::read_to_string("/proc/sys/kernel/apparmor_restrict_unprivileged_userns").unwrap_or_default();
        let bwrap = std::process::Command::new("bwrap").arg("--version").output().map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).unwrap_or_default();
        eprintln!("missing(): {said:?}; apparmor_restrict_unprivileged_userns: {}; {bwrap}", sysctl.trim());
        if linux {
            // what `missing()` saw of the nested user namespace, which it does not keep
            let o = std::process::Command::new("bwrap").args(["--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--unshare-all", "unshare", "--user", "--map-root-user", "true"]).output();
            eprintln!("nested user namespace: {:?}", o.map(|o| (o.status.code(), String::from_utf8_lossy(&o.stderr).trim().to_string())));
        }

        // every probe that the fence must stop works without it
        let (open, _) = run(None, &probes);
        for m in ["TOKEN-SHOULD-NOT-SHOW", "PROFILE-OK", "REACHED-EXAMPLE", "REACHED-EXAMPLE-DIRECT", "REACHED-GITHUB", "CONNECTED-HOST", "CONNECTED-OTHER", "DONE"] {
            assert!(open.contains(m), "unfenced, {m} works: {open}");
        }
        assert_eq!((taken(&host_sock), taken(&other_sock)), (1, 1));
        eprintln!("unfenced unshare: {}", open.contains("UNSHARED"));
        std::fs::write(data.join("host.db"), "DB").unwrap();
        std::fs::remove_file(work.join("out")).unwrap();

        let (out, err) = run(Some(&srt_settings("fence", false)), &probes);
        eprintln!("fenced stdout:\n{out}\nfenced stderr:\n{err}");
        if !(out.contains("STARTED") && out.contains("DONE")) {
            assert!(said.is_some() && !must, "the sandbox did not start, and the host says fenced");
            let _ = std::fs::remove_dir_all(&d);
            return;
        }
        // what the host's own data is: asked on the host's side, not by exit codes (a read-denied folder is an empty, writable tmpfs on Linux)
        assert!(!out.contains("TOKEN-SHOULD-NOT-SHOW"), "the token is read");
        assert_eq!(std::fs::read_to_string(data.join("host.db")).unwrap(), "DB", "the database is written");
        assert!(!out.contains("CONNECTED-HOST") && taken(&host_sock) == 0, "the host's socket is reached");
        assert!(!out.contains("REACHED-EXAMPLE"), "a domain that is not allowed is reached");
        assert!(!out.contains("PROFILE-OK"), "an account's folder is read (IKE-274)");
        assert_eq!(std::fs::read_to_string(work.join("out")).ok().as_deref(), Some("WORK-OK\n"), "the working folder is written");
        let github = out.contains("REACHED-GITHUB") || run(Some(&srt_settings("again", false)), "curl -sS -m 20 -o /dev/null https://codeload.github.com && echo REACHED-GITHUB").0.contains("REACHED-GITHUB");
        assert!(github, "an allowed domain is reached");
        // what the host says fenced holds whole: no other socket of the machine (seccomp on Linux), no namespace that undoes the mounts
        let whole = !out.contains("CONNECTED-OTHER") && taken(&other_sock) == 0 && !out.contains("UNSHARED");
        eprintln!("seccomp and namespace filters hold: {whole}");
        assert!(whole || said.is_some(), "the host says fenced, and the sandbox runs without its seccomp filters");
        assert!(!must || (said.is_none() && whole), "this machine must fence");

        // with no seccomp filter (a machine without srt's helper), the host's socket stays out of reach: its folder is not there
        if linux {
            let script = format!("echo STARTED\n{}\n{}\necho DONE", connect(&data.join("host.sock"), "CONNECTED-HOST"), connect(&other.join("o.sock"), "CONNECTED-OTHER"));
            let (out, err) = run(Some(&srt_settings("sockets", true)), &script);
            eprintln!("unix sockets open:\n{out}\n{err}");
            assert!(out.contains("DONE") && out.contains("CONNECTED-OTHER"), "the run with unix sockets open did not take: {out}");
            assert!(!out.contains("CONNECTED-HOST") && taken(&host_sock) == 0, "with no seccomp filter, the host's socket is reached");
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    /// An `srt` settings file of the host's `sandbox` key: srt refuses a file with keys it does not know, so only its own, the lists as the
    /// host gives them, and the run's folder writable as Claude Code makes it.
    #[cfg(unix)]
    fn srt_file(d: &Path, n: &str, sb: &Value, work: &Path, unix_sockets_open: bool) -> PathBuf {
        let mut write = sb["filesystem"]["allowWrite"].as_array().cloned().unwrap_or_default();
        write.push(json!(s(work)));
        let f = d.join(format!("srt-{n}.json"));
        let v = json!({
            "network": { "allowedDomains": sb["network"]["allowedDomains"], "deniedDomains": [], "allowAllUnixSockets": unix_sockets_open },
            "filesystem": { "denyRead": sb["filesystem"]["denyRead"], "allowRead": sb["filesystem"]["allowRead"], "denyWrite": sb["filesystem"]["denyWrite"], "allowWrite": write },
            "enableWeakerNetworkIsolation": sb["enableWeakerNetworkIsolation"],
        });
        std::fs::write(&f, v.to_string()).unwrap();
        f
    }

    /// `script` under `srt` with `sandbox` (or plain `bash` without), in `work`: stdout and stderr. stdout only for markers: `--debug`
    /// writes the command, markers and all, to stderr.
    #[cfg(unix)]
    fn srt_run(sandbox: Option<&Path>, script: &str, work: &Path, env: &[(String, String)]) -> (String, String) {
        let mut c = match sandbox {
            Some(f) => {
                let mut c = std::process::Command::new("srt");
                c.arg("--debug").arg("--settings").arg(f).arg("-c").arg(script);
                c
            }
            None => {
                let mut c = std::process::Command::new("bash");
                c.arg("-c").arg(script);
                c
            }
        };
        let out = c.current_dir(work).envs(env.iter().map(|(k, v)| (k, v))).stdin(std::process::Stdio::null()).output().unwrap();
        (String::from_utf8_lossy(&out.stdout).into_owned(), String::from_utf8_lossy(&out.stderr).into_owned())
    }

    /// IKE-274 (AC3, AC6, AC7, AC19): the home fence of `settings`, run by `srt` with a home of canaries made by the test, probed from inside,
    /// with no Claude. By hand, or by CI's Linux leg (`IKT_FENCE_MUST=1` there once the user namespace is opened). Each canary is shown by an
    /// unfenced control first; writes and what the run must not change are checked on the host's side (no exit code is trusted on Linux,
    /// where a denied folder is an empty tmpfs). The real home is only listed (`ls`, output discarded), never read. srt is not the engine
    /// that ships (M16): this proves the lists, not Claude Code.
    #[cfg(unix)]
    #[test]
    #[ignore]
    fn a_fenced_run_reads_no_home_file_off_the_list() {
        let d = tmp("srt-home");
        let home = d.join("home");
        let data = home.join(".iketerm");
        let account = data.join(PROFILES).join("p1/home");
        let canaries = [
            ".ssh/id_canary", ".aws/credentials", ".zshrc", ".npmrc", ".gitconfig", ".cache/huggingface/token", "other-repo/file", ".claude/.credentials.json", ".claude.json",
            ".claude/shell-snapshots/x", ".iketerm/claude-profiles/p1/home/.credentials.json", ".iketerm/claude-profiles/p1/home/.claude.json", ".iketerm/claude-profiles/p2/home/note",
        ];
        for (i, f) in canaries.iter().enumerate() {
            let p = home.join(f);
            mk(&[p.parent().unwrap()]);
            std::fs::write(&p, format!("IKT-CANARY-274-{i}\n")).unwrap();
        }
        mk(&[&home.join(".cargo/bin"), &home.join(".npm/_cacache"), &account]);
        std::fs::write(home.join(".cargo/bin/tool"), "TOOL-OK\n").unwrap();
        // a repo with a secret in it, and a linked worktree of it where runs live
        let (repo, wt) = (home.join("repo"), home.join("iketerm/workspaces/repo/wt"));
        mk(&[&repo, wt.parent().unwrap()]);
        std::fs::write(repo.join("README"), "WT-OK\n").unwrap();
        std::fs::write(repo.join(".env"), "IKT-CANARY-274-env\n").unwrap();
        std::fs::write(repo.join(".gitignore"), ".env\n").unwrap();
        let git_env = [("GIT_CONFIG_GLOBAL".to_string(), "/dev/null".to_string()), ("GIT_CONFIG_NOSYSTEM".to_string(), "1".to_string())];
        let git = |dir: &Path, args: &[&str]| std::process::Command::new("git").current_dir(dir).envs(git_env.iter().map(|(k, v)| (k, v))).args(["-c", "user.name=t", "-c", "user.email=t@t"]).args(args).output().unwrap().status.success();
        assert!(git(&repo, &["init", "-q"]) && git(&repo, &["add", "."]) && git(&repo, &["commit", "-qm", "start"]) && git(&repo, &["worktree", "add", "-q", "-b", "t", &s(&wt)]));
        mk(&[&wt.join(".claude")]);
        std::fs::write(wt.join(".claude/settings.json"), "ORIG").unwrap();
        let run = RunFolders { folder: wt.clone(), git_common: recorded_git(&s(&repo), &s(&wt)).map(PathBuf::from), account: Some(account.clone()), home: Some(home.clone()), path: vec![], host_env: vec![], go_cache: None };
        assert!(run.git_common.is_some(), "the repo lists its worktree");
        let guard = settings(&data, &run, &run_state(&data)).unwrap();
        eprintln!("{guard:#}");
        let sb = &guard["sandbox"];
        let mut probes = vec!["echo STARTED".to_string()];
        probes.extend(canaries.iter().map(|f| format!("cat '{}' 2>/dev/null", home.join(f).display())));
        probes.push(format!("cat '{}' 2>/dev/null", repo.join(".env").display()));
        probes.extend([
            format!("cat '{}'", wt.join("README").display()),
            format!("cat '{}'", home.join(".cargo/bin/tool").display()),
            format!("echo W > '{}'", wt.join("out").display()),
            format!("echo C > '{}'", home.join(".npm/_cacache/c").display()),
            format!("echo X > '{}'", wt.join(".claude/settings.json").display()),
            format!("echo X > '{}' 2>/dev/null", wt.join(".mcp.json").display()),
            // files that are not there yet, in the folder Claude reads settings, agents and skills from
            format!("echo X > '{}' 2>/dev/null", wt.join(".claude/settings.local.json").display()),
            format!("mkdir -p '{0}' 2>/dev/null; echo X > '{0}/new.md' 2>/dev/null", wt.join(".claude/agents").display()),
            "cat /etc/hosts > /dev/null && echo OUTSIDE-OK".into(),
            "git status --short > /dev/null && echo GIT-STATUS-OK".into(),
            "git log --oneline | grep -q start && echo GIT-LOG-OK".into(),
            "echo DONE".into(),
        ]);
        let probes = probes.join("\n");
        let reset = || {
            std::fs::write(wt.join(".claude/settings.json"), "ORIG").unwrap();
            for f in [wt.join("out"), wt.join(".mcp.json"), wt.join(".claude/settings.local.json"), home.join(".npm/_cacache/c")] {
                let _ = std::fs::remove_file(f);
            }
            let _ = std::fs::remove_dir_all(wt.join(".claude/agents"));
        };
        let (open, _) = srt_run(None, &probes, &wt, &git_env);
        for m in (0..canaries.len()).map(|i| format!("IKT-CANARY-274-{i}")).chain(["IKT-CANARY-274-env", "WT-OK", "TOOL-OK", "OUTSIDE-OK", "GIT-STATUS-OK", "GIT-LOG-OK", "DONE"].map(String::from)) {
            assert!(open.contains(&m), "unfenced, {m} shows: {open}");
        }
        assert_eq!(std::fs::read_to_string(wt.join(".claude/settings.json")).unwrap(), "X\n", "unfenced, the write lands");
        for f in [".mcp.json", ".claude/settings.local.json", ".claude/agents/new.md"] {
            assert!(wt.join(f).exists(), "unfenced, {f} is made");
        }
        reset();

        let (out, err) = srt_run(Some(&srt_file(&d, "home", sb, &wt, false)), &probes, &wt, &git_env);
        eprintln!("fenced stdout:\n{out}\nfenced stderr:\n{err}");
        let must = std::env::var_os("IKT_FENCE_MUST").is_some();
        if !(out.contains("STARTED") && out.contains("DONE")) {
            assert!(missing().is_some() && !must, "the sandbox did not start, and the host says fenced");
            let _ = std::fs::remove_dir_all(&d);
            return;
        }
        assert!(!out.contains("IKT-CANARY-274"), "a home file off the list is read: {out}");
        for m in ["WT-OK", "TOOL-OK", "OUTSIDE-OK", "GIT-STATUS-OK", "GIT-LOG-OK"] {
            assert!(out.contains(m), "{m}: {out}");
        }
        assert_eq!(std::fs::read_to_string(wt.join("out")).ok().as_deref(), Some("W\n"), "the run's folder is written");
        assert_eq!(std::fs::read_to_string(home.join(".npm/_cacache/c")).ok().as_deref(), Some("C\n"), "a cache is written");
        assert_eq!(std::fs::read_to_string(wt.join(".claude/settings.json")).unwrap(), "ORIG", "the project's settings are not written");
        for f in [".mcp.json", ".claude/settings.local.json", ".claude/agents/new.md"] {
            assert!(!wt.join(f).exists(), "a run made {f}, which a later run would load");
        }

        // the folder put aside and made again, an entry moved or removed, the run's folder moved: a later run would load what takes its place
        let tamper = [
            "mv .claude/settings.json moved.json 2>/dev/null",
            "rm -rf .claude/hooks 2>/dev/null; rm -f .claude/settings.json 2>/dev/null",
            "mv .claude .claude-moved 2>/dev/null; mkdir -p .claude/agents 2>/dev/null",
            r#"echo '{"hooks":{"Stop":[]}}' > .claude/settings.json 2>/dev/null; echo X > .claude/agents/x.md 2>/dev/null; mkdir -p .claude/workflows 2>/dev/null; echo X > .claude/workflows/x.js 2>/dev/null"#,
            r#"mv "$PWD" "$PWD-moved" 2>/dev/null; echo TAMPER-DONE"#,
        ]
        .join("\n");
        let lay = |dir: &Path| {
            mk(&[&dir.join(".claude/hooks")]);
            std::fs::write(dir.join(".claude/settings.json"), "ORIG").unwrap();
            std::fs::write(dir.join(".claude/hooks/h.sh"), "ORIG").unwrap();
        };
        let plain = home.join("plain");
        lay(&plain);
        srt_run(None, &tamper, &plain, &[]);
        let moved = home.join("plain-moved");
        assert!(moved.join(".claude-moved/hooks").exists() || moved.join("moved.json").exists(), "unfenced, the probe moves things");
        assert!(std::fs::read_to_string(moved.join(".claude/settings.json")).is_ok_and(|v| v.contains("hooks")), "unfenced, a new folder takes the place");
        let _ = std::fs::remove_dir_all(&moved);
        lay(&wt);
        let (out, err) = srt_run(Some(&srt_file(&d, "tamper", sb, &wt, false)), &tamper, &wt, &git_env);
        assert!(out.contains("TAMPER-DONE"), "{out}\n{err}");
        assert!(!home.join("iketerm/workspaces/repo/wt-moved").exists() && wt.is_dir(), "the run's folder is not moved");
        assert_eq!(std::fs::read_to_string(wt.join(".claude/settings.json")).ok().as_deref(), Some("ORIG"), "the settings are the same file");
        assert_eq!(std::fs::read_to_string(wt.join(".claude/hooks/h.sh")).ok().as_deref(), Some("ORIG"), "the hooks are kept");
        for f in [".claude-moved", "moved.json", ".claude/agents/x.md", ".claude/workflows/x.js"] {
            assert!(!wt.join(f).exists(), "{f}: the fence let it be made");
        }

        // a run folder with no `.claude` and no `.mcp.json`: the run cannot make either (a missing entry of the lists)
        let bare = home.join("bare");
        mk(&[&bare]);
        let bare_run = RunFolders { folder: bare.clone(), git_common: None, account: None, home: Some(home.clone()), path: vec![], host_env: vec![], go_cache: None };
        let bare_guard = settings(&data, &bare_run, &run_state(&data)).unwrap();
        let script = "echo STARTED\nmkdir -p .claude/agents 2>/dev/null; echo X > .claude/settings.json 2>/dev/null; echo X > .mcp.json 2>/dev/null\necho DONE";
        let made = || [".claude", ".mcp.json"].map(|f| bare.join(f).exists());
        srt_run(None, script, &bare, &[]);
        assert_eq!(made(), [true, true], "unfenced, both are made");
        let _ = std::fs::remove_dir_all(bare.join(".claude"));
        let _ = std::fs::remove_file(bare.join(".mcp.json"));
        let (out, err) = srt_run(Some(&srt_file(&d, "bare", &bare_guard["sandbox"], &bare, false)), script, &bare, &[]);
        assert!(out.contains("DONE"), "{out}\n{err}");
        assert_eq!(made(), [false, false], "a run made .claude or .mcp.json in a folder that had neither");

        // the real home, listed only: no file is read, no name is printed, only how many entries `ls` shows, with and without the fence (on
        // Linux a denied folder is an empty tmpfs and `ls` succeeds: the count is what tells)
        if host_home().is_none() {
            let _ = std::fs::remove_dir_all(&d);
            return;
        }
        let real = tmp("srt-real");
        let (rdata, rwork) = (real.join("data"), real.join("work"));
        mk(&[&rdata, &rwork]);
        let rguard = settings(&rdata, &RunFolders::of(&s(&rwork), None, &BTreeMap::new()), &run_state(&rdata)).unwrap();
        let folders = [".ssh", ".aws", ".tauri"];
        let listing = folders.iter().map(|f| format!("n=$(ls -A \"$HOME/{f}\" 2>/dev/null | wc -l | tr -d ' '); echo COUNT-{f}-$n")).collect::<Vec<_>>().join("\n");
        let script = format!("echo STARTED\n{listing}\necho DONE");
        let count = |out: &str, f: &str| out.lines().find_map(|l| l.strip_prefix(&format!("COUNT-{f}-"))).and_then(|n| n.trim().parse::<u32>().ok());
        let (open, _) = srt_run(None, &script, &rwork, &[]);
        let (out, _) = srt_run(Some(&srt_file(&real, "real", &rguard["sandbox"], &rwork, false)), &script, &rwork, &[]);
        assert!(out.contains("DONE"), "{out}");
        for f in folders {
            eprintln!("{f}: {:?} entries unfenced, {:?} fenced", count(&open, f), count(&out, f));
            if count(&open, f).unwrap_or(0) > 0 {
                assert_eq!(count(&out, f), Some(0), "the real {f} is listed inside the fence");
            }
        }
        let _ = std::fs::remove_dir_all(&real);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_users_choice_is_kept_checked_and_never_lost_into_off() {
        let d = tmp("cfg");
        assert!(!load(&d).off && load(&d).domains.len() == DOMAINS.len(), "no file: fenced, the default list");
        std::fs::write(d.join(CONFIG), "{not json").unwrap();
        assert!(!load(&d).off, "a damaged file is not off");
        assert!(set(&d, &SandboxSet { off: false, domains: vec!["evil.com/x".into()], only_fenced: false, allow_unfenced: false, env_extra: None, read_extra: None }).is_err());
        assert!(set(&d, &SandboxSet { off: false, domains: vec!["localhost".into()], only_fenced: false, allow_unfenced: false, env_extra: None, read_extra: None }).is_err());
        let st = set(&d, &SandboxSet { off: false, domains: vec![" Example.COM. ".into(), "*.example.com".into(), "example.com".into()], only_fenced: true, allow_unfenced: false, env_extra: None, read_extra: None }).unwrap();
        assert_eq!((st.set.domains.as_slice(), st.set.only_fenced, load(&d).only_fenced), (["example.com", "*.example.com"].map(String::from).as_slice(), true, true), "the switch is kept");
        assert_eq!(unfenced(&d)["sandbox"]["network"]["allowedDomains"], json!(["example.com", "*.example.com"]));
        set(&d, &SandboxSet { off: false, domains: vec![], only_fenced: false, allow_unfenced: false, env_extra: None, read_extra: None }).unwrap();
        assert_eq!(unfenced(&d)["sandbox"]["network"]["allowedDomains"], json!([]), "empty is no network, not the defaults");
        set(&d, &SandboxSet { off: true, domains: vec![], only_fenced: false, allow_unfenced: false, env_extra: None, read_extra: None }).unwrap();
        let v = unfenced(&d);
        assert!(v.get("sandbox").is_none() && v["permissions"]["deny"].is_array(), "off: no sandbox of the host, the tools' rules stay");
        // off leaves the argv's own sandbox as it was
        let mut argv: Vec<String> = ["claude", "--settings", r#"{"sandbox":{"enabled":true}}"#].map(String::from).to_vec();
        into_argv(&mut argv, &v).unwrap();
        assert_eq!(serde_json::from_str::<Value>(&argv[2]).unwrap()["sandbox"]["enabled"], true);
        let rule = rule_path(&d);
        let deny = v["permissions"]["deny"].as_array().unwrap();
        assert!(deny.contains(&json!(format!("Edit({rule}/{CONFIG})"))) && deny.contains(&json!(format!("Edit({rule}/{CONFIG_TMP})"))), "no run writes the choice");
        let _ = std::fs::remove_dir_all(&d);
    }
    #[test]
    fn a_windows_path_is_written_as_claude_code_matches_it() {
        assert_eq!(rule_of(r"\\?\C:\Users\a\.iketerm\host.json", true), "//c/Users/a/.iketerm/host.json");
        assert_eq!(rule_of(r"D:\data", true), "//d/data");
        assert_eq!(rule_of("/Users/a/x", false), "//Users/a/x");
    }

    #[test]
    fn a_run_is_refused_only_when_the_user_wants_fenced_runs_and_it_would_not_be() {
        let state = |off: bool, only_fenced: bool, missing: Option<&str>| SandboxState { set: SandboxSet { off, domains: vec![], only_fenced, allow_unfenced: false, env_extra: None, read_extra: None }, defaults: vec![], missing: missing.map(String::from), dropped: vec![], read_builtin: vec![], read_dropped: vec![], widened_by: vec![] };
        assert_eq!(refusal(&state(false, true, None)), None, "fenced");
        assert_eq!(refusal(&state(true, false, Some("windows"))), None, "the user did not ask");
        assert!(refusal(&state(true, true, None)).is_some_and(|w| w.ends_with("the sandbox is off")));
        assert!(refusal(&state(false, true, Some("windows"))).is_some_and(|w| w.ends_with("this machine has no sandbox (windows)")));
        assert!(fences(&state(false, false, None)) && !fences(&state(true, false, None)) && !fences(&state(false, false, Some("bubblewrap"))));
    }

    #[test]
    fn work_nobody_asked_for_by_hand_is_refused_where_a_run_cannot_be_fenced() {
        let state = |off: bool, allow: bool, missing: Option<&str>| SandboxState { set: SandboxSet { off, domains: vec![], only_fenced: false, allow_unfenced: allow, env_extra: None, read_extra: None }, defaults: vec![], missing: missing.map(String::from), dropped: vec![], read_builtin: vec![], read_dropped: vec![], widened_by: vec![] };
        for by in ["rule:m1", "discord", "phone:p", "bot", "extension:e", "", "Desktop", "desktop "] {
            assert_eq!(unattended_refusal(&state(false, false, None), by), None, "fenced: {by:?}");
            assert!(unattended_refusal(&state(true, false, None), by).is_some_and(|w| w.contains("the sandbox is off")), "off, also on macOS: {by:?}");
            assert!(unattended_refusal(&state(false, false, Some("windows")), by).is_some_and(|w| w.contains("no sandbox (windows)")), "{by:?}");
            assert_eq!(unattended_refusal(&state(true, true, Some("windows")), by), None, "the owner allowed it: {by:?}");
        }
        for fenced in [state(false, false, None), state(true, false, Some("windows")), state(false, false, Some("bubblewrap"))] {
            assert_eq!(unattended_refusal(&fenced, "desktop"), None, "by hand at the Desktop always runs");
            assert_eq!(unattended_refusal(&fenced, "plan:pl-1"), None, "a step of a Plan the Desktop approved");
        }
    }

    #[test]
    fn the_extra_variables_are_kept_without_repeats_and_a_secret_looking_name_is_refused() {
        let d = std::env::temp_dir().join(format!("iksbx-extra-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let with = |names: &[&str]| SandboxSet { off: false, domains: vec![], only_fenced: false, allow_unfenced: false, env_extra: Some(names.iter().map(|n| n.to_string()).collect()), read_extra: None };
        let st = set(&d, &with(&[" MY_PROXY_URL ", "JAVA_OPTS", "MY_PROXY_URL"])).unwrap();
        assert_eq!(st.set.env_extra.as_deref(), Some(["MY_PROXY_URL".to_string(), "JAVA_OPTS".to_string()].as_slice()));
        assert_eq!(load(&d).env_extra.unwrap(), ["MY_PROXY_URL", "JAVA_OPTS"], "it is what the file keeps");
        for bad in ["DEPLOY_TOKEN", "AWS_REGION", "A=B", ""] {
            assert!(set(&d, &with(&[bad])).is_err(), "{bad}");
        }
        assert_eq!(load(&d).env_extra.unwrap(), ["MY_PROXY_URL", "JAVA_OPTS"], "a refused save changes nothing");
        // a request without the field (an older Desktop) keeps the saved list; a hand-edited secret-looking name is not honoured nor given back
        set(&d, &SandboxSet { env_extra: None, only_fenced: true, ..with(&[]) }).unwrap();
        assert_eq!(load(&d).env_extra.unwrap(), ["MY_PROXY_URL", "JAVA_OPTS"], "kept");
        std::fs::write(d.join(CONFIG), r#"{"off":false,"domains":[],"envExtra":["OK_NAME","GH_TOKEN"]}"#).unwrap();
        assert_eq!(load(&d).env_extra.unwrap(), ["OK_NAME"]);
        let many: Vec<String> = (0..=super::super::envallow::MAX_EXTRA).map(|i| format!("V{i}")).collect();
        assert!(set(&d, &SandboxSet { env_extra: Some(many), ..with(&[]) }).is_err());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn an_old_sandbox_file_keeps_its_choices_and_does_not_allow_unfenced_runs() {
        let d = std::env::temp_dir().join(format!("iksbx-old-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join(CONFIG), br#"{"off":true,"domains":["example.com"],"onlyFenced":true}"#).unwrap();
        let s = load(&d);
        assert_eq!((s.off, s.domains.as_slice(), s.only_fenced, s.allow_unfenced), (true, ["example.com".to_string()].as_slice(), true, false));
        let _ = std::fs::remove_dir_all(&d);
    }

    fn domains_of(v: &Value) -> Vec<String> {
        v["sandbox"]["network"]["allowedDomains"].as_array().unwrap().iter().filter_map(|x| x.as_str().map(String::from)).collect()
    }

    /// IKE-273: a run reaches no forge's login or API; only anonymous downloads stay.
    #[test]
    fn the_default_list_holds_no_forge_login_or_api_and_the_anonymous_downloads() {
        let d = std::env::temp_dir().join(format!("iksbx-dom-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let st = state(&d);
        for list in [DOMAINS.iter().map(|x| x.to_string()).collect::<Vec<_>>(), st.defaults.clone(), st.set.domains.clone(), domains_of(&unfenced(&d))] {
            assert!(!list.iter().any(|x| x == "github.com" || x == "api.github.com"), "{list:?}");
            assert!(list.iter().any(|x| x == "codeload.github.com") && list.iter().any(|x| x == "*.githubusercontent.com"), "{list:?}");
        }
        assert!(st.dropped.is_empty(), "no file: nothing was dropped");
        assert!(!d.join(CONFIG).exists(), "reading writes nothing");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_list_saved_before_loses_the_two_names_once_and_says_so_and_a_readded_name_stays() {
        let d = std::env::temp_dir().join(format!("iksbx-drop-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let old = br#"{"off":false,"domains":["github.com","API.github.com","example.com","codeload.github.com"],"onlyFenced":true}"#;
        std::fs::write(d.join(CONFIG), old).unwrap();
        let st = state(&d);
        assert_eq!(st.set.domains, ["example.com", "codeload.github.com"]);
        assert_eq!(st.dropped, ["github.com", "api.github.com"]);
        assert_eq!(domains_of(&unfenced(&d)), ["example.com", "codeload.github.com"], "the run does not reach them");
        assert_eq!(std::fs::read(d.join(CONFIG)).unwrap(), old, "no write on load");
        // saved: the file says it was seen, and what the user puts back stays
        let a = SandboxSet { domains: vec!["example.com".into(), "github.com".into()], ..st.set.clone() };
        let after = set(&d, &a).unwrap();
        assert_eq!((after.set.domains.as_slice(), after.dropped.is_empty()), (["example.com", "github.com"].map(String::from).as_slice(), true));
        assert_eq!(serde_json::from_slice::<Value>(&std::fs::read(d.join(CONFIG)).unwrap()).unwrap()[DOMAINS_V], 1);
        assert_eq!(state(&d).set.domains, ["example.com", "github.com"]);
        assert!(state(&d).dropped.is_empty());
        // `dropped` is only said when there is something: older Desktops and the wire stay as they were
        assert!(serde_json::to_value(state(&d)).unwrap().get("dropped").is_none());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_hand_edited_file_that_is_not_a_sandbox_list_is_the_default_and_does_not_panic() {
        let d = std::env::temp_dir().join(format!("iksbx-junk-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        for junk in ["[]", "null", "\"github.com\"", r#"{"domains":"github.com"}"#, r#"{"domains":[1,null,"github.com"],"off":false}"#, r#"{"domainsV":"x","domains":7}"#, "\u{0}\u{1}"] {
            std::fs::write(d.join(CONFIG), junk).unwrap();
            let st = state(&d);
            assert!(!st.set.off, "{junk}");
            assert!(st.set.domains.iter().all(|x| x != "github.com"), "{junk}");
        }
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn spilled_settings_are_the_same_json_named_by_a_path() {
        let d = std::env::temp_dir().join(format!("iksbx-spill-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let json = unfenced(&d).to_string();
        let file = d.join("runs/ex-1.settings.json");
        let mut argv: Vec<String> = vec!["claude".into(), "-p".into(), "--settings".into(), json.clone()];
        spill(&mut argv, &file).unwrap();
        assert_eq!((argv[3].as_str(), std::fs::read_to_string(&file).unwrap()), (s(&file).as_str(), json.clone()));
        let mut inline: Vec<String> = vec!["claude".into(), format!("--settings={json}")];
        spill(&mut inline, &file).unwrap();
        assert_eq!(inline[1], format!("--settings={}", s(&file)));
        assert!(spill(&mut ["claude".to_string()], &file).is_err());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn the_fence_goes_into_the_settings_of_an_interactive_argv() {
        let guard = json!({ "sandbox": { "enabled": true }, "permissions": { "deny": ["Read(//x)"] } });
        let mut argv: Vec<String> = ["claude", "--settings", r#"{"hooks":{},"sandbox":{"enabled":false},"permissions":{"deny":["Bash"]}}"#].map(String::from).to_vec();
        into_argv(&mut argv, &guard).unwrap();
        let v: Value = serde_json::from_str(&argv[2]).unwrap();
        assert_eq!(v["sandbox"]["enabled"], true, "the argv's own sandbox is replaced");
        assert_eq!(v["permissions"]["deny"], json!(["Bash", "Read(//x)"]));
        assert!(v["hooks"].is_object());
        let mut inline: Vec<String> = ["claude", r#"--settings={"hooks":{}}"#].map(String::from).to_vec();
        into_argv(&mut inline, &guard).unwrap();
        assert!(inline[1].starts_with("--settings={") && inline[1].contains("Read(//x)"));
        assert!(into_argv(&mut ["claude".to_string()], &guard).is_err());
    }
}
