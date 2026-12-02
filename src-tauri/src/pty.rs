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

/// What a terminal starts with: the program and its arguments, the folder, and the environment as changes to make to whatever the
/// process starting it inherits (`env` is set, `env_remove` is removed). The same for a PTY of this app and for one of the host.
pub struct Launch {
    pub argv: Vec<String>,
    pub cwd: PathBuf,
    pub env: std::collections::BTreeMap<String, String>,
    pub env_remove: Vec<String>,
}

/// The environment changes of a terminal. `inherited` is the names in the starting process's environment.
#[allow(clippy::too_many_arguments)]
pub(crate) fn launch_env(
    inherited: &[String],
    has_lang: bool,
    drop_api_key: bool,
    fullscreen: bool,
    config_dir: Option<&str>,
    claude_env: &[(String, String)],
    path: Option<&str>,
) -> (std::collections::BTreeMap<String, String>, Vec<String>) {
    let mut set = std::collections::BTreeMap::new();
    let mut remove: Vec<String> = Vec::new();
    set.insert("TERM".to_string(), "xterm-256color".to_string());
    // An app opened from Finder gets no locale, so the shell runs in "C" and Backspace erases one byte of a
    // Vietnamese letter, not the letter. Terminal.app sets a UTF-8 LANG the same way.
    if !has_lang {
        set.insert("LANG".into(), "en_US.UTF-8".into());
    }
    remove.extend(inherited.iter().filter(|k| crate::claude::is_session_var(k)).cloned());
    if drop_api_key {
        remove.push("ANTHROPIC_API_KEY".into());
    }
    // Set wins over remove: these come back after the removal of every inherited CLAUDE_CODE_* variable.
    if fullscreen {
        set.insert("CLAUDE_CODE_NO_FLICKER".into(), "1".into());
    }
    if let Some(dir) = config_dir {
        set.insert("CLAUDE_CONFIG_DIR".into(), dir.into());
    }
    for (key, value) in claude_env {
        // dropApiKey still wins: a key from Settings would bypass it.
        if !(drop_api_key && key == "ANTHROPIC_API_KEY") {
            set.insert(key.clone(), value.clone());
        }
    }
    if let Some(path) = path {
        set.insert("PATH".into(), path.into());
    }
    (set, remove)
}

fn build_launch(app: &AppHandle, command: &[String], cwd: Option<String>, config_dir: Option<String>, primary: Option<String>) -> Result<Launch, String> {
    let config = crate::config::load_config(app.clone());
    // A tab of another Claude account: checked before anything starts. None runs with the system account.
    let config_dir = match config_dir {
        Some(dir) => crate::accounts::allowed_config_dir(&crate::accounts::claude_dirs(app)?, &dir)?,
        None => {
            let is_claude = crate::claude::is_claude_command(command);
            crate::accounts::launch_config_dir(is_claude, config.claude_accounts, config.claude_account.as_deref(), &crate::accounts::claude_dirs(app)?)?
        }
    };
    let drop_api_key = !command.is_empty() && config.ask.drop_api_key;
    let fullscreen = config.claude_fullscreen && crate::claude::is_claude_command(command);
    let (command, claude_env) = claude_launch(command, &config.claude_args, &config.claude_env);
    // a Claude tab in a main worktree may not switch its branch (see `primary`)
    let command = if crate::claude::is_claude_command(&command) && command.get(1).is_none_or(|a| a != "auth") {
        let root = crate::config::worktree_root(app)?;
        command.into_iter().chain(crate::primary::claude_args(cwd.as_deref(), primary.as_deref(), &root)).collect()
    } else {
        command
    };
    let mut argv = crate::platform::pty_argv(&command);
    if argv.is_empty() {
        argv.push(default_shell());
    }
    let inherited: Vec<String> = std::env::vars().map(|(k, _)| k).collect();
    let has_lang = ["LANG", "LC_ALL", "LC_CTYPE"].iter().any(|k| std::env::var_os(k).is_some());
    let (env, env_remove) = launch_env(&inherited, has_lang, drop_api_key, fullscreen, config_dir.as_ref().and_then(|d| d.to_str()), &claude_env, login_path());
    let cwd = match cwd {
        Some(dir) => PathBuf::from(dir),
        None => app.path().home_dir().map_err(|e| e.to_string())?,
    };
    Ok(Launch { argv, cwd, env, env_remove })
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
    link: State<crate::pty_host::HostLink>,
    id: String,
    cols: u16,
    rows: u16,
    command: Vec<String>,
    cwd: Option<String>,
    config_dir: Option<String>,
    primary: Option<String>,
) -> Result<Option<u32>, String> {
    let launch = build_launch(&app, &command, cwd, config_dir, primary)?;
    // Through the host when there is one: the process then belongs to it, not to this app.
    if let Some(core) = link.core() {
        return core.spawn(&id, cols, rows, &launch);
    }
    let pair = native_pty_system()
        .openpty(size(cols, rows))
        .map_err(|e| e.to_string())?;
    let mut cmd = CommandBuilder::new(&launch.argv[0]);
    cmd.args(&launch.argv[1..]);
    for key in &launch.env_remove {
        cmd.env_remove(key);
    }
    for (key, value) in &launch.env {
        cmd.env(key, value);
    }
    cmd.cwd(&launch.cwd);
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
pub fn pty_write(state: State<PtyState>, link: State<crate::pty_host::HostLink>, id: String, data: String) -> Result<(), String> {
    if let Some(core) = link.core() {
        return core.write(&id, &data);
    }
    let mut sessions = state.0.lock().unwrap();
    let session = sessions.get_mut(&id).ok_or("pty not found")?;
    session
        .writer
        .write_all(data.as_bytes())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn pty_resize(state: State<PtyState>, link: State<crate::pty_host::HostLink>, id: String, cols: u16, rows: u16) -> Result<(), String> {
    if let Some(core) = link.core() {
        return core.resize(&id, cols, rows);
    }
    let sessions = state.0.lock().unwrap();
    let session = sessions.get(&id).ok_or("pty not found")?;
    session
        .master
        .resize(size(cols, rows))
        .map_err(|e| e.to_string())
}

/// Unknown ids are a no-op, so a kill that races a spawn is safe.
#[tauri::command]
pub fn pty_kill(state: State<PtyState>, link: State<crate::pty_host::HostLink>, id: String) {
    if let Some(core) = link.core() {
        return core.kill(&id);
    }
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
pub fn pty_kill_all(state: State<PtyState>, link: State<crate::pty_host::HostLink>) {
    // Through the host the terminals outlive the page: the page that starts next attaches to them again.
    if link.core().is_some() {
        return;
    }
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
    fn a_terminal_environment_is_the_changes_the_old_code_made_in_the_same_order_of_precedence() {
        let inherited: Vec<String> = ["PATH", "HOME", "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CONFIG_DIR", "ANTHROPIC_API_KEY", "FOO"].map(String::from).to_vec();
        let (set, remove) = launch_env(&inherited, false, true, true, Some("/p/home"), &[("MY".into(), "1".into()), ("ANTHROPIC_API_KEY".into(), "sk".into())], Some("/bin:/usr/bin"));
        assert_eq!(set.get("TERM").map(String::as_str), Some("xterm-256color"));
        assert_eq!(set.get("LANG").map(String::as_str), Some("en_US.UTF-8"), "no locale inherited, so a UTF-8 one is set");
        assert_eq!(set.get("CLAUDE_CODE_NO_FLICKER").map(String::as_str), Some("1"), "set wins over the removal of every CLAUDE_CODE_*");
        assert_eq!(set.get("CLAUDE_CONFIG_DIR").map(String::as_str), Some("/p/home"));
        assert_eq!(set.get("MY").map(String::as_str), Some("1"));
        assert!(!set.contains_key("ANTHROPIC_API_KEY"), "dropApiKey beats a key from Settings");
        assert_eq!(set.get("PATH").map(String::as_str), Some("/bin:/usr/bin"));
        let mut r = remove.clone();
        r.sort();
        assert_eq!(r, ["ANTHROPIC_API_KEY", "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CONFIG_DIR"], "session variables and the key go, other ones stay");
        // a locale already there is left alone; a key is kept when dropApiKey is off; no fullscreen, no account folder
        let (set, remove) = launch_env(&inherited, true, false, false, None, &[("ANTHROPIC_API_KEY".into(), "sk".into())], None);
        assert!(!set.contains_key("LANG") && !set.contains_key("CLAUDE_CODE_NO_FLICKER") && !set.contains_key("CLAUDE_CONFIG_DIR") && !set.contains_key("PATH"));
        assert_eq!(set.get("ANTHROPIC_API_KEY").map(String::as_str), Some("sk"));
        assert!(!remove.contains(&"ANTHROPIC_API_KEY".to_string()));
    }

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
