use std::path::PathBuf;
use std::process::Command;
use std::sync::OnceLock;

#[cfg(feature = "gui")]
use tauri::{AppHandle, Manager, State};

pub(crate) fn default_shell() -> String {
    if cfg!(windows) {
        "powershell.exe".into()
    } else {
        std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into())
    }
}

/// What a test makes the login PATH, on its own thread.
#[cfg(test)]
pub(crate) mod test_login {
    use std::cell::Cell;
    thread_local!(static PATH: Cell<Option<&'static str>> = const { Cell::new(None) });

    pub(crate) fn get() -> Option<&'static str> {
        PATH.get()
    }

    /// `run` with `path` as the login PATH.
    pub(crate) fn with<T>(path: String, run: impl FnOnce() -> T) -> T {
        PATH.set(Some(Box::leak(path.into_boxed_str())));
        let out = run();
        PATH.set(None);
        out
    }
}

/// PATH from the user's login shell. A GUI app started from Finder gets a bare PATH,
/// so tools installed through nvm, such as `claude`, are missing without this.
pub fn login_path() -> Option<&'static str> {
    #[cfg(test)]
    if let Some(path) = test_login::get() {
        return Some(path);
    }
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

#[cfg(feature = "gui")]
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

#[cfg(feature = "gui")]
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

#[cfg(feature = "gui")]
pub(crate) fn build_launch(app: &AppHandle, command: &[String], cwd: Option<String>, config_dir: Option<String>, primary: Option<String>) -> Result<Launch, String> {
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

#[cfg(feature = "gui")]
/// Starts `command`, or the default shell when it is empty, in `cwd` (home when unset), as a session of the ikeTerm host. Output goes
/// out as `pty-data:<id>`, and `pty-exit:<id>` fires when the process ends. The caller picks `id`, so it can listen before the first byte
/// arrives. Returns the process id, which is also the pid in `~/.claude/sessions` for a `claude` tab. With no host it fails with the reason.
// A Tauri command takes its arguments flat, as the page sends them.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub fn pty_spawn(
    app: AppHandle,
    link: State<crate::pty_host::HostLink>,
    id: String,
    cols: u16,
    rows: u16,
    command: Vec<String>,
    cwd: Option<String>,
    config_dir: Option<String>,
    primary: Option<String>,
) -> Result<Option<u32>, String> {
    let core = link.connected()?;
    core.spawn(&id, cols, rows, &build_launch(&app, &command, cwd, config_dir, primary)?)
}

#[cfg(feature = "gui")]
#[tauri::command]
pub fn pty_write(link: State<crate::pty_host::HostLink>, id: String, data: String) -> Result<(), String> {
    link.connected()?.write(&id, &data)
}

#[cfg(feature = "gui")]
#[tauri::command]
pub fn pty_resize(link: State<crate::pty_host::HostLink>, id: String, cols: u16, rows: u16) -> Result<(), String> {
    link.connected()?.resize(&id, cols, rows)
}

#[cfg(feature = "gui")]
/// Unknown ids are a no-op, so a kill that races a spawn is safe. With no host there is nothing to stop.
#[tauri::command]
pub fn pty_kill(link: State<crate::pty_host::HostLink>, id: String) {
    if let Ok(core) = link.connected() {
        core.kill(&id);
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


    #[test]
    fn login_path_has_system_dirs() {
        if cfg!(unix) {
            assert!(login_path().unwrap().contains("/usr/bin"));
        }
    }
}
