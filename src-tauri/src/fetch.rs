//! Runs a monitor's fetch command (the Desktop's monitors and a host's, IKE-209): `argv` with the login shell's PATH, a token filled
//! into its stdin, never on its command line, its output capped and the command killed when it runs too long.
use std::io::{Read, Write};
use std::process::{Command, Stdio};
use std::sync::mpsc::{channel, Receiver};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::lang::tr;

/// A fetch that prints more than this is cut off; monitors read lists, not dumps.
pub(crate) const MAX_OUTPUT: usize = 4 << 20;

#[derive(Serialize)]
pub struct ExecOutput {
    /// None when the command was killed for running too long.
    pub code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
}

/// `stdin` with `{{secret}}` replaced by the token. The token goes into a curl config line, so it must stay one quoted line.
pub fn fill_secret(stdin: &str, secret: Option<&str>) -> Result<String, String> {
    if !stdin.contains("{{secret}}") {
        return Ok(stdin.to_string());
    }
    let value = secret.ok_or_else(|| tr("Chưa lưu token. Mở Cài đặt › Tích hợp.", "No token saved. Open Settings › Integrations."))?;
    if !safe_secret(value) {
        return Err(tr("Token có ký tự không hợp lệ.", "The token has characters that are not allowed."));
    }
    Ok(stdin.replace("{{secret}}", value))
}

/// The tokens a monitor's fetch may name: those the templates of `monitor.ts` and `linear.ts` make (`jira:<site>`, `sentry:<site>`, with
/// the site as Settings keeps it, a path or a port included, and `linear:api`). The phone bot's, kept in the same store, is not one.
pub fn known_secret(name: &str) -> bool {
    let site = |h: &str| !h.is_empty() && h.len() <= 512 && h.chars().all(|c| c.is_ascii_graphic());
    name == "linear:api" || name.strip_prefix("jira:").or_else(|| name.strip_prefix("sentry:")).is_some_and(site)
}

/// No quote, backslash or line break: the value goes between double quotes in a curl config and a `security -i` line.
pub fn safe_secret(value: &str) -> bool {
    !value.is_empty() && !value.contains(['"', '\\', '\n', '\r'])
}

/// Reads a pipe on a thread of its own into a buffer the caller can take at any time: a grandchild that holds the pipe open (an `ssh` a
/// killed `git` started, on Windows) must not hold the caller. The receiver hears once when the pipe ends.
fn read_capped(mut from: impl Read + Send + 'static, max: usize) -> (Arc<Mutex<Vec<u8>>>, Receiver<()>) {
    let (buf, (tx, rx)) = (Arc::new(Mutex::new(Vec::new())), channel());
    let into = buf.clone();
    std::thread::spawn(move || {
        let mut chunk = [0u8; 8192];
        loop {
            match from.read(&mut chunk) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    let mut b = into.lock().unwrap_or_else(|e| e.into_inner());
                    let room = max.saturating_sub(b.len());
                    b.extend_from_slice(&chunk[..n.min(room)]);
                }
            }
        }
        let _ = tx.send(());
    });
    (buf, rx)
}

/// What was read by `until`: the readers are waited for no longer.
fn taken((buf, done): (Arc<Mutex<Vec<u8>>>, Receiver<()>), until: Instant) -> Vec<u8> {
    let _ = done.recv_timeout(until.saturating_duration_since(Instant::now()));
    let mut b = buf.lock().unwrap_or_else(|e| e.into_inner());
    std::mem::take(&mut *b)
}

/// `monitor_exec` with the token itself.
pub fn exec(cwd: Option<String>, argv: Vec<String>, stdin: Option<String>, token: Option<String>, timeout_secs: Option<u64>) -> Result<ExecOutput, String> {
    exec_checked(crate::git::guard::network, cwd, argv, stdin, token, timeout_secs)
}

/// `refused` says why nothing may start in a folder: `gh` and `glab` run git where they are started.
fn exec_checked(refused: fn(&std::path::Path) -> Option<String>, cwd: Option<String>, argv: Vec<String>, stdin: Option<String>, token: Option<String>, timeout_secs: Option<u64>) -> Result<ExecOutput, String> {
    let (program, args) = argv.split_first().ok_or("empty command")?;
    let input = match stdin {
        Some(text) => Some(fill_secret(&text, token.as_deref())?),
        None => None,
    };
    let cwd = cwd.filter(|d| !d.is_empty());
    if let Some(why) = cwd.as_deref().and_then(|dir| refused(std::path::Path::new(dir))) {
        return Err(why);
    }
    // the program and its `PATH` are those of the folder it starts in, the app's own when none is asked
    let folder = cwd.as_deref().map(std::path::PathBuf::from).unwrap_or_else(|| std::env::current_dir().unwrap_or_default());
    let found = crate::git::hardened::program_in(program, &folder);
    let mut cmd = Command::new(found.map_err(|_| tr(format!("Không chạy được {program}: không thấy trong PATH"), format!("Cannot run {program}: not found in PATH")))?);
    if let Some(path) = crate::git::hardened::clean_path_var(&folder) {
        cmd.env("PATH", path);
    }
    if let Some(dir) = cwd {
        cmd.current_dir(dir);
    }
    cmd.args(args);
    crate::platform::hide_window(&mut cmd);
    run_capped(cmd, input, Duration::from_secs(timeout_secs.unwrap_or(30).clamp(1, 300)))
}

/// Spawns `cmd` with piped output, writes `input` to its stdin, and ends it after `timeout`, with all it started: on unix it runs in
/// a process group of its own, on Windows in a job. A child of its own would keep the pipes open, and the reads would wait for it. The
/// output is waited for at most 2 s after the command ended, so a child that left the group and holds a pipe cannot hold the call.
pub fn run_capped(cmd: Command, input: Option<String>, timeout: Duration) -> Result<ExecOutput, String> {
    run_capped_to(cmd, input, timeout, MAX_OUTPUT)
}

/// `run_capped` keeping `max` bytes of each output in place of `MAX_OUTPUT`.
pub(crate) fn run_capped_to(cmd: Command, input: Option<String>, timeout: Duration, max: usize) -> Result<ExecOutput, String> {
    let got = run_captured(cmd, input, timeout, max)?;
    let text = |bytes: Vec<u8>| String::from_utf8_lossy(&bytes).into_owned();
    Ok(ExecOutput { code: got.code, stdout: text(got.stdout), stderr: text(got.stderr) })
}

/// What a command printed, byte for byte, and how it ended. `late`: its time ran out and it was ended.
pub(crate) struct Captured {
    pub code: Option<i32>,
    pub late: bool,
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
}

/// What a group over its time has to end by itself before it is killed: git removes its lock files in it.
/// ponytail: waited whole, on the path of a command that already ran over its time.
#[cfg(unix)]
const GRACE: Duration = Duration::from_secs(1);

pub(crate) fn run_captured(mut cmd: Command, input: Option<String>, timeout: Duration, max: usize) -> Result<Captured, String> {
    let program = cmd.get_program().to_string_lossy().into_owned();
    cmd.stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() }).stdout(Stdio::piped()).stderr(Stdio::piped());
    let cannot = |e: std::io::Error| tr(format!("Không chạy được {program}: {e}"), format!("Cannot run {program}: {e}"));
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut cmd, 0);
    #[cfg(windows)]
    let (mut child, job) = crate::platform::spawn_in_job(&mut cmd, false, 0).map_err(cannot)?;
    #[cfg(not(windows))]
    let mut child = cmd.spawn().map_err(cannot)?;
    let out = read_capped(child.stdout.take().ok_or("no stdout")?, max);
    let err = read_capped(child.stderr.take().ok_or("no stderr")?, max);
    let deadline = Instant::now() + timeout;
    // written on a thread of its own, after the readers and the clock start: a long input to a child that writes as it reads cannot hold
    // the call. The write ends when the child does (its end of the pipe closes).
    if let (Some(text), Some(mut pipe)) = (input, child.stdin.take()) {
        let writer = std::thread::Builder::new().name("stdin".into()).spawn(move || drop(pipe.write_all(text.as_bytes())));
        if let Err(e) = writer {
            let _ = child.kill();
            let _ = child.wait();
            return Err(e.to_string());
        }
    }
    // looked at again soon, then less often: most commands end in a few ms, and a caller runs many of them one after another
    let mut pause = Duration::from_millis(1);
    let (code, late) = loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break (status.code(), false);
        }
        if Instant::now() > deadline {
            #[cfg(unix)]
            // SAFETY: plain signals to the group this function made; the id is the child's, not yet waited for
            unsafe {
                libc::kill(-(child.id() as i32), libc::SIGTERM);
                std::thread::sleep(GRACE);
                libc::kill(-(child.id() as i32), libc::SIGKILL);
            }
            #[cfg(windows)]
            job.end();
            let _ = child.kill();
            let _ = child.wait();
            break (None, true);
        }
        std::thread::sleep(pause);
        pause = (pause * 2).min(Duration::from_millis(50));
    };
    let until = Instant::now() + Duration::from_secs(2);
    Ok(Captured { code, late, stdout: taken(out, until), stderr: taken(err, until) })
}


#[cfg(test)]
mod tests {
    use super::*;

    /// A child that writes as it reads, given more than a pipe holds: the call neither hangs on the write nor loses the time limit.
    #[test]
    fn a_long_input_to_a_child_that_echoes_it_is_read_whole() {
        let text = format!("{}\n", "x".repeat(99)).repeat(10_000);
        #[cfg(unix)]
        let cmd = Command::new("cat");
        #[cfg(windows)]
        let cmd = {
            let mut c = Command::new("findstr");
            c.arg("x");
            c
        };
        let got = run_capped(cmd, Some(text), Duration::from_secs(20)).unwrap();
        assert_eq!((got.code, got.stdout.matches('x').count()), (Some(0), 990_000));
    }

    /// `gh` and `glab` start git, and git its filters, from the folder.
    #[cfg(unix)]
    #[test]
    fn a_program_started_in_a_folder_is_searched_for_by_no_path_entry_that_leads_into_it() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("iketerm-execpath-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let tool = dir.join("iketerm-folder-tool");
        std::fs::write(&tool, "#!/bin/sh\n: > used\n").unwrap();
        std::fs::set_permissions(&tool, std::fs::Permissions::from_mode(0o755)).unwrap();
        let login = format!(".:{}:{}", dir.display(), std::env::var("PATH").unwrap());
        let here = || Some(dir.to_string_lossy().into_owned());
        let run = |argv: &[&str]| exec_checked(|_| None, here(), argv.iter().map(|a| a.to_string()).collect(), None, None, Some(20));
        let (named, seen) = crate::pty::test_login::with(login, || (run(&["iketerm-folder-tool"]), run(&["sh", "-c", "printf %s \"$PATH\""])));
        assert!(named.is_err() && !dir.join("used").exists(), "a program of the folder ran");
        let seen = seen.unwrap().stdout;
        assert!(seen.split(':').all(|entry| entry.starts_with('/') && std::path::Path::new(entry) != dir), "{seen}");
        // from a folder below a repo's top, the whole repo is left out
        std::fs::create_dir_all(dir.join(".git")).unwrap();
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        let login = format!("{}:{}", dir.display(), std::env::var("PATH").unwrap());
        let below = Some(dir.join("sub").to_string_lossy().into_owned());
        let named = crate::pty::test_login::with(login, || exec_checked(|_| None, below, vec!["iketerm-folder-tool".into()], None, None, Some(20)));
        assert!(named.is_err(), "a program of the repo ran");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_monitor_names_only_a_trackers_token() {
        for ok in ["jira:a.atlassian.net", "jira:company.com/jira", "sentry:sentry.io:9000", "sentry:my_sentry.local", "linear:api"] {
            assert!(known_secret(ok), "{ok}");
        }
        for no in ["jira:", "jira:a b", "discord:bot", "phone-bot", "linear:other", "sentry:a\nb"] {
            assert!(!known_secret(no), "{no}");
        }
    }

    #[test]
    fn the_secret_fills_the_placeholder_and_must_stay_one_quoted_line() {
        assert_eq!(fill_secret("url = \"x\"\n", None).unwrap(), "url = \"x\"\n");
        assert_eq!(fill_secret("header = \"Authorization: {{secret}}\"", Some("Basic abc=")).unwrap(), "header = \"Authorization: Basic abc=\"");
        assert!(fill_secret("{{secret}}", None).is_err());
        assert!(fill_secret("{{secret}}", Some("a\"b")).is_err());
        assert!(fill_secret("{{secret}}", Some("a\nurl = \"evil\"")).is_err());
    }

    /// IKE-276 AC25: a token with a quote, a backslash or a line break is refused, and one with a space, a dash or non-ASCII is kept.
    #[test]
    fn a_secret_with_a_quote_a_backslash_or_a_line_break_is_refused_and_non_ascii_is_kept() {
        for bad in ["", "a\"b", "a\\b", "a\nb", "a\rb"] {
            assert!(!safe_secret(bad), "{bad:?}");
        }
        for good in ["plain", "with space -A -T x", "änother", "日本 token", "tok\u{e9}n-\u{1f511}"] {
            assert!(safe_secret(good), "{good:?}");
        }
    }

    #[test]
    fn a_slow_command_is_killed_and_output_is_kept() {
        if cfg!(windows) {
            return;
        }
        let out = exec(None, vec!["/bin/sh".into(), "-c".into(), "echo hi; exec sleep 5".into()], None, None, Some(1)).unwrap();
        assert_eq!(out.code, None);
        assert_eq!(out.stdout, "hi\n");
        // a child of the command holds the pipes too: the whole group goes, the call returns at its limit
        let t = Instant::now();
        let out = exec(None, vec!["/bin/sh".into(), "-c".into(), "sleep 30; true".into()], None, None, Some(1)).unwrap();
        assert_eq!(out.code, None);
        assert!(t.elapsed() < Duration::from_secs(5), "{:?}", t.elapsed());
        let out = exec(None, vec!["/bin/sh".into(), "-c".into(), "cat".into()], Some("x={{secret}}".into()), None, Some(5));
        assert!(out.is_err(), "a missing token stops the run before it starts");
    }

    /// A child that ends while a process it started still holds the output pipe (an `ssh` left by `git`): the call returns 2 s after the
    /// end with what was written, not when the pipe closes. The grandchild is put in a group of its own so the group kill misses it, as on
    /// Windows.
    #[test]
    fn a_grandchild_holding_the_pipe_does_not_hold_the_call() {
        let t = Instant::now();
        let mut cmd = if cfg!(windows) {
            // `start /b` leaves ping with cmd's own output pipe; killing cmd does not take it
            let mut c = Command::new("cmd");
            c.args(["/C", "echo hi & start /b ping -n 20 127.0.0.1"]);
            c
        } else {
            let mut c = Command::new("/bin/sh");
            c.args(["-c", "echo hi; perl -e 'setpgrp(0,0); sleep 20' & exit 0"]);
            c
        };
        crate::platform::hide_window(&mut cmd);
        let out = run_capped(cmd, None, Duration::from_secs(1)).unwrap();
        assert!(t.elapsed() < Duration::from_secs(1 + 2 + 3), "{:?}", t.elapsed());
        assert!(out.stdout.contains("hi"), "{:?}", out.stdout);
    }

    #[test]
    fn nothing_starts_in_a_folder_that_is_refused() {
        let dir = std::env::temp_dir().join(format!("iketerm-exec-refused-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let run = |refused: fn(&std::path::Path) -> Option<String>| exec_checked(refused, Some(dir.to_string_lossy().into_owned()), ["git", "init", "-q", "made"].map(String::from).to_vec(), None, None, None);
        assert_eq!(run(|_| Some("why".into())).err(), Some("why".into()));
        assert!(!dir.join("made").exists());
        assert_eq!(run(|_| None).map(|o| o.code).ok(), Some(Some(0)));
        assert!(dir.join("made").exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}

#[cfg(test)]
mod path_tests {
    #[cfg(unix)]
    #[test]
    fn a_command_of_the_app_gets_the_path_of_its_folder_where_the_top_is_home() {
        let root = std::env::temp_dir().join(format!("iketerm-exechome-{}", std::process::id()));
        std::fs::create_dir_all(root.join(".git")).unwrap();
        std::fs::create_dir_all(root.join("sub")).unwrap();
        let root = std::fs::canonicalize(&root).unwrap();
        let folder = root.join("sub");
        let raw = format!("{}/bin:/usr/bin:/bin", folder.display());
        let argv = ["/bin/sh", "-c", "printf %s \"$PATH\""].map(String::from).to_vec();
        crate::git::hardened::TEST_HOME.set(Some(root.clone()));
        let out = crate::pty::test_login::with(raw, || super::exec_checked(|_| None, Some(folder.to_string_lossy().into_owned()), argv, None, None, Some(20)));
        crate::git::hardened::TEST_HOME.set(None);
        assert_eq!(out.unwrap().stdout, "/usr/bin:/bin");
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_command_in_a_folder_is_found_outside_it() {
        let root = std::env::temp_dir().join(format!("iketerm-program-{}", std::process::id()));
        let (repo, bin) = (root.join("repo"), root.join("bin"));
        let file = if cfg!(windows) { "ikt-tool.cmd" } else { "ikt-tool" };
        for (dir, said) in [(repo.join("tools"), "inside"), (bin.clone(), "outside")] {
            std::fs::create_dir_all(&dir).unwrap();
            let script = if cfg!(windows) { format!("@echo {said}\r\n") } else { format!("#!/bin/sh\necho {said}\n") };
            std::fs::write(dir.join(file), script).unwrap();
            #[cfg(unix)]
            std::fs::set_permissions(dir.join(file), std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
        }
        std::fs::write(repo.join("tools/ikt-only"), "").unwrap();
        std::fs::write(repo.join("tools/ikt-only.exe"), "").unwrap();
        let login = std::env::join_paths([std::path::PathBuf::from("tools"), repo.join("tools"), bin.clone()]).unwrap().into_string().unwrap();
        let in_repo = |name: &str| super::exec_checked(|_| None, Some(repo.to_string_lossy().into_owned()), vec![name.to_string()], None, None, Some(20));
        let (found, ran, only) = crate::pty::test_login::with(login, || (crate::git::hardened::program_in("ikt-tool", &repo), in_repo("ikt-tool"), in_repo("ikt-only")));
        // Windows spells the extension as PATHEXT does
        assert!(found.unwrap().to_string_lossy().eq_ignore_ascii_case(&bin.join(file).to_string_lossy()));
        assert_eq!(ran.unwrap().stdout.trim(), "outside");
        // only in the folder: nothing is started
        assert!(only.err().expect("refused").contains("PATH"));
        assert_eq!(crate::git::hardened::program_in("./ikt-tool", &repo), Ok("./ikt-tool".into()));
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_command_with_no_folder_is_found_by_the_same_rule() {
        let root = std::env::temp_dir().join(format!("iketerm-nofolder-{}", std::process::id()));
        for (dir, said) in [("near", "near"), ("bin", "outside")] {
            std::fs::create_dir_all(root.join(dir)).unwrap();
            // it says which one it is, and the `PATH` it got
            std::fs::write(root.join(dir).join("ikt-plain"), format!("#!/bin/sh\necho {said} \"$PATH\"\n")).unwrap();
            std::fs::set_permissions(root.join(dir).join("ikt-plain"), std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
        }
        // `near`, named from where the tests run
        let near = format!("{}{}", "../".repeat(32), root.join("near").strip_prefix("/").unwrap().display());
        let login = format!("{near}:{}", root.join("bin").display());
        // no folder: the folder's own check is not asked
        let out = crate::pty::test_login::with(login, || super::exec_checked(|_| Some("asked".into()), None, vec!["ikt-plain".into()], None, None, Some(20)));
        assert_eq!(out.unwrap().stdout.trim(), format!("outside {}", root.join("bin").display()));
        std::fs::remove_dir_all(&root).unwrap();
    }
}
