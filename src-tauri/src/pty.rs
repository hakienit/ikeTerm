use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::process::Command;
use std::sync::{Mutex, OnceLock};

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Default)]
pub struct PtyState(Mutex<HashMap<String, Session>>);

struct Session {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        rows,
        cols,
        pixel_width: 0,
        pixel_height: 0,
    }
}

pub(crate) fn default_shell() -> String {
    if cfg!(windows) {
        "powershell.exe".into()
    } else {
        std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into())
    }
}

/// PATH from the user's login shell. A GUI app started from Finder gets a bare PATH,
/// so tools installed through nvm, such as `claude`, are missing without this.
pub fn login_path() -> Option<&'static str> {
    static LOGIN_PATH: OnceLock<Option<String>> = OnceLock::new();
    LOGIN_PATH
        .get_or_init(|| {
            if cfg!(windows) {
                return None;
            }
            // The marker keeps banners printed by shell startup files out of the value.
            let out = Command::new(default_shell())
                .args(["-ilc", "printf 'IKETERM_PATH=%s\\n' \"$PATH\""])
                .output()
                .ok()?;
            String::from_utf8_lossy(&out.stdout)
                .lines()
                .find_map(|line| line.strip_prefix("IKETERM_PATH=").map(str::to_owned))
        })
        .as_deref()
}

/// `command` with Settings' default arguments added, and the variables to set, when it starts Claude Code. Other commands are left alone.
fn claude_launch(command: &[String], args: &[String], env: &std::collections::BTreeMap<String, String>) -> (Vec<String>, Vec<(String, String)>) {
    if !crate::claude::is_claude_command(command) {
        return (command.to_vec(), vec![]);
    }
    // `claude auth login` signs an account in; session arguments like --model would break it.
    if command.get(1).is_some_and(|a| a == "auth") {
        return (command.to_vec(), vec![]);
    }
    let full = command.iter().chain(args).cloned().collect();
    (full, env.iter().map(|(k, v)| (k.clone(), v.clone())).collect())
}

/// Starts `command`, or the default shell when it is empty, under a PTY in `cwd`
/// (home when unset). Output goes out as `pty-data:<id>`, and `pty-exit:<id>` fires when
/// the process ends. The caller picks `id`, so it can listen before the first byte arrives.
/// Returns the process id, which is also the pid in `~/.claude/sessions` for a `claude` tab.
// A Tauri command takes its arguments flat, as the page sends them.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub fn pty_spawn(
    app: AppHandle,
    state: State<PtyState>,
    id: String,
    cols: u16,
    rows: u16,
    command: Vec<String>,
    cwd: Option<String>,
    config_dir: Option<String>,
    primary: Option<String>,
) -> Result<Option<u32>, String> {
    let config = crate::config::load_config(app.clone());
    // A tab of another Claude account: checked before anything starts. None runs with the system account.
    let config_dir = match config_dir {
        Some(dir) => crate::accounts::allowed_config_dir(&crate::accounts::claude_dirs(&app)?, &dir)?,
        None => {
            let is_claude = crate::claude::is_claude_command(&command);
            crate::accounts::launch_config_dir(is_claude, config.claude_accounts, config.claude_account.as_deref(), &crate::accounts::claude_dirs(&app)?)?
        }
    };
    let drop_api_key = !command.is_empty() && config.ask.drop_api_key;
    let fullscreen = config.claude_fullscreen && crate::claude::is_claude_command(&command);
    let (command, claude_env) = claude_launch(&command, &config.claude_args, &config.claude_env);
    // a Claude tab in a main worktree may not switch its branch (see `primary`)
    let command = if crate::claude::is_claude_command(&command) && command.get(1).is_none_or(|a| a != "auth") {
        let root = crate::config::worktree_root(&app)?;
        command.into_iter().chain(crate::primary::claude_args(cwd.as_deref(), primary.as_deref(), &root)).collect()
    } else {
        command
    };
    let pair = native_pty_system()
        .openpty(size(cols, rows))
        .map_err(|e| e.to_string())?;
    let argv = crate::platform::pty_argv(&command);
    let mut cmd = match argv.split_first() {
        Some((program, args)) => {
            let mut cmd = CommandBuilder::new(program);
            cmd.args(args);
            cmd
        }
        None => CommandBuilder::new(default_shell()),
    };
    cmd.env("TERM", "xterm-256color");
    // An app opened from Finder gets no locale, so the shell runs in "C" and Backspace erases one byte of a
    // Vietnamese letter, not the letter. Terminal.app sets a UTF-8 LANG the same way.
    if ["LANG", "LC_ALL", "LC_CTYPE"].iter().all(|k| std::env::var_os(k).is_none()) {
        cmd.env("LANG", "en_US.UTF-8");
    }
    for (key, _) in std::env::vars() {
        if crate::claude::is_session_var(&key) {
            cmd.env_remove(key);
        }
    }
    if drop_api_key {
        cmd.env_remove("ANTHROPIC_API_KEY");
    }
    // Set after the loop above, which removes every inherited CLAUDE_CODE_* variable.
    if fullscreen {
        cmd.env("CLAUDE_CODE_NO_FLICKER", "1");
    }
    // Set after the loop that drops an inherited CLAUDE_CONFIG_DIR.
    if let Some(dir) = config_dir {
        cmd.env("CLAUDE_CONFIG_DIR", dir);
    }
    for (key, value) in claude_env {
        // dropApiKey still wins: a key from Settings would bypass it.
        if !(drop_api_key && key == "ANTHROPIC_API_KEY") {
            cmd.env(key, value);
        }
    }
    if let Some(path) = login_path() {
        cmd.env("PATH", path);
    }
    let dir = match cwd {
        Some(dir) => PathBuf::from(dir),
        None => app.path().home_dir().map_err(|e| e.to_string())?,
    };
    cmd.cwd(dir);
    let child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;

    let pid = child.process_id();
    #[cfg(windows)]
    let app_for_exit = app.clone();
    let event = format!("pty-data:{id}");
    let exit_event = format!("pty-exit:{id}");
    std::thread::spawn(move || {
        let mut buf = [0u8; 8192];
        let mut pending = Vec::new();
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    pending.extend_from_slice(&buf[..n]);
                    let text = take_utf8(&mut pending);
                    if !text.is_empty() {
                        let _ = app.emit(&event, text);
                    }
                }
            }
        }
        let _ = app.emit(&exit_event, ());
    });

    state
        .0
        .lock()
        .unwrap()
        .insert(id.clone(), Session { master: pair.master, writer, child });
    // ConPTY keeps the output pipe open after the child exits, so the reader above never ends and
    // `pty-exit` never fires. Poll the child, and drop its session once it is gone: closing the master ends the reader.
    #[cfg(windows)]
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_millis(500));
        let state = app_for_exit.state::<PtyState>();
        let mut sessions = state.0.lock().unwrap();
        let Some(session) = sessions.get_mut(&id) else { return };
        if session.child.try_wait().ok().flatten().is_some() {
            let gone = sessions.remove(&id);
            drop(sessions);
            drop(gone); // closing the pseudo console can block, so not under the lock
            return;
        }
    });
    #[cfg(not(windows))]
    let _ = id;
    Ok(pid)
}

#[tauri::command]
pub fn pty_write(state: State<PtyState>, id: String, data: String) -> Result<(), String> {
    let mut sessions = state.0.lock().unwrap();
    let session = sessions.get_mut(&id).ok_or("pty not found")?;
    session
        .writer
        .write_all(data.as_bytes())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn pty_resize(state: State<PtyState>, id: String, cols: u16, rows: u16) -> Result<(), String> {
    let sessions = state.0.lock().unwrap();
    let session = sessions.get(&id).ok_or("pty not found")?;
    session
        .master
        .resize(size(cols, rows))
        .map_err(|e| e.to_string())
}

/// Unknown ids are a no-op, so a kill that races a spawn is safe.
#[tauri::command]
pub fn pty_kill(state: State<PtyState>, id: String) {
    let Some(mut session) = state.0.lock().unwrap().remove(&id) else {
        return;
    };
    let _ = session.child.kill();
    // Reap off the UI thread so the shell does not stay a zombie.
    std::thread::spawn(move || {
        let _ = session.child.wait();
    });
}

/// Kills every PTY. A reloaded page calls it first: the old page's terminals have no tab left to show them,
/// and its Claude sessions resume in new tabs.
#[tauri::command]
pub fn pty_kill_all(state: State<PtyState>) {
    let all: Vec<Session> = state.0.lock().unwrap().drain().map(|(_, s)| s).collect();
    for mut session in all {
        let _ = session.child.kill();
        std::thread::spawn(move || {
            let _ = session.child.wait();
        });
    }
}

/// Drains complete UTF-8 from `buf`. A trailing partial char stays for the next read.
/// Invalid bytes become U+FFFD.
pub(crate) fn take_utf8(buf: &mut Vec<u8>) -> String {
    let mut out = String::new();
    loop {
        let (good, invalid) = match std::str::from_utf8(buf) {
            Ok(_) => (buf.len(), None),
            Err(e) => (e.valid_up_to(), e.error_len()),
        };
        out.push_str(std::str::from_utf8(&buf[..good]).unwrap());
        match invalid {
            Some(len) => {
                out.push('\u{FFFD}');
                buf.drain(..good + len);
            }
            None => {
                buf.drain(..good);
                return out;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claude_tabs_get_the_default_args_and_env_other_tabs_do_not() {
        let args = vec!["--model".to_string(), "m".to_string()];
        let env = std::collections::BTreeMap::from([("FOO".to_string(), "1".to_string())]);
        let claude = vec!["claude".to_string(), "--resume".to_string(), "s".to_string()];
        let (cmd, vars) = claude_launch(&claude, &args, &env);
        assert_eq!(cmd, ["claude", "--resume", "s", "--model", "m"]);
        assert_eq!(vars, [("FOO".to_string(), "1".to_string())]);
        let (cmd, vars) = claude_launch(&["npm".to_string()], &args, &env);
        assert_eq!((cmd, vars.len()), (vec!["npm".to_string()], 0));
        assert_eq!(claude_launch(&[], &args, &env).0, Vec::<String>::new(), "the default shell stays a shell");
        let login: Vec<String> = ["claude", "auth", "login", "--claudeai"].map(String::from).to_vec();
        assert_eq!(claude_launch(&login, &args, &env).0, login, "a sign-in gets no session arguments");
    }

    #[test]
    fn take_utf8_keeps_split_char_and_replaces_invalid_byte() {
        let mut pending = vec![b'a', 0xC3];
        assert_eq!(take_utf8(&mut pending), "a");
        pending.push(0xA9);
        assert_eq!(take_utf8(&mut pending), "é");
        assert!(pending.is_empty());

        let mut pending = vec![0xFF, b'b'];
        assert_eq!(take_utf8(&mut pending), "\u{FFFD}b");
    }

    /// The work runs in its own thread and reports through a channel, so a hang fails the test with the stage it
    /// stopped at instead of holding the CI job. Closing a Windows pseudo console can block, and that happens
    /// after the result is sent.
    #[test]
    fn echo_output_reaches_reader() {
        use std::sync::atomic::{AtomicU8, Ordering};
        use std::sync::{mpsc, Arc};
        use std::time::{Duration, Instant};
        let stage = Arc::new(AtomicU8::new(0));
        let (done, result) = mpsc::channel();
        let at = stage.clone();
        std::thread::spawn(move || {
            let pair = native_pty_system().openpty(size(80, 24)).unwrap();
            at.store(1, Ordering::SeqCst); // pty open
            // `echo` is a cmd.exe builtin on Windows, not a program.
            let mut cmd = if cfg!(windows) { CommandBuilder::new("cmd.exe") } else { CommandBuilder::new("echo") };
            if cfg!(windows) {
                cmd.args(["/c", "echo", "iketerm-ok"]);
            } else {
                cmd.arg("iketerm-ok");
            }
            let mut child = pair.slave.spawn_command(cmd).unwrap();
            drop(pair.slave);
            at.store(2, Ordering::SeqCst); // child started

            // On Windows the reader sees no EOF while the master lives, so read until the text shows up.
            let mut reader = pair.master.try_clone_reader().unwrap();
            let mut writer = pair.master.take_writer().unwrap();
            let (tx, rx) = mpsc::channel();
            std::thread::spawn(move || {
                let mut buf = [0u8; 256];
                while let Ok(n) = reader.read(&mut buf) {
                    if n == 0 || tx.send(buf[..n].to_vec()).is_err() {
                        break;
                    }
                }
            });
            let (mut out, mut pending, mut answered) = (String::new(), Vec::new(), false);
            let end = Instant::now() + Duration::from_secs(15);
            while !out.contains("iketerm-ok") {
                let Some(left) = end.checked_duration_since(Instant::now()) else { break };
                let Ok(chunk) = rx.recv_timeout(left) else { break };
                pending.extend_from_slice(&chunk);
                out.push_str(&take_utf8(&mut pending));
                // ConPTY asks for the cursor position (`ESC [ 6 n`) and prints nothing until the terminal answers.
                // xterm.js answers in the app, so the test must too.
                if out.contains("\x1b[6n") && !answered {
                    answered = true;
                    writer.write_all(b"\x1b[1;1R").unwrap();
                    writer.flush().unwrap();
                }
            }
            at.store(3, Ordering::SeqCst); // output read
            let _ = done.send(out);
            let _ = child.wait();
            at.store(4, Ordering::SeqCst); // child reaped
        });
        let out = result
            .recv_timeout(Duration::from_secs(60))
            .unwrap_or_else(|_| panic!("no result after 60 s; stopped at stage {} (0 open, 1 spawn, 2 read)", stage.load(Ordering::SeqCst)));
        assert!(out.contains("iketerm-ok"), "got {out:?}");
    }

    #[test]
    fn login_path_has_system_dirs() {
        if cfg!(unix) {
            assert!(login_path().unwrap().contains("/usr/bin"));
        }
    }
}
