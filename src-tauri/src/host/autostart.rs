//! Starts the host when the user logs in (IKE-100): `<exe> --host --data-dir <dir> --resident`, registered at the user level, no admin.
//! macOS: a LaunchAgent plist. Linux: a systemd user unit. Windows: a Task Scheduler task at logon. Debug builds (the Dev app) get names of
//! their own, so they never replace the release app's entry. It takes effect at the next login; the host that runs now is left alone.
use std::path::{Path, PathBuf};
use std::process::Command;

const DEV: bool = cfg!(debug_assertions);
const LABEL: &str = if DEV { "com.iketerm.host.dev" } else { "com.iketerm.host" };
const UNIT: &str = if DEV { "iketerm-host-dev.service" } else { "iketerm-host.service" };
const TASK: &str = if DEV { "ikeTerm Host (dev)" } else { "ikeTerm Host" };

fn xml(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

/// The macOS LaunchAgent. Not kept alive: a host that ended by `shutdown` stays ended until the next login.
pub fn plist(label: &str, exe: &Path, dir: &Path) -> String {
    let arg = |a: &str| format!("    <string>{}</string>\n", xml(a));
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n<plist version=\"1.0\">\n<dict>\n  <key>Label</key>\n  <string>{}</string>\n  <key>ProgramArguments</key>\n  <array>\n{}{}{}{}{}  </array>\n  <key>RunAtLoad</key>\n  <true/>\n</dict>\n</plist>\n",
        xml(label),
        arg(&exe.to_string_lossy()),
        arg("--host"),
        arg("--data-dir"),
        arg(&dir.to_string_lossy()),
        arg("--resident"),
    )
}

/// The systemd user unit. `%` is a specifier in a unit file, so it is doubled; arguments are quoted for the unit syntax.
pub fn unit(exe: &Path, dir: &Path) -> String {
    let q = |p: &Path| format!("\"{}\"", p.to_string_lossy().replace('\\', "\\\\").replace('"', "\\\"").replace('%', "%%"));
    format!("[Unit]\nDescription=ikeTerm host (keeps terminals running when the app is closed)\n\n[Service]\nExecStart={} --host --data-dir {} --resident\n\n[Install]\nWantedBy=default.target\n", q(exe), q(dir))
}

/// The arguments of `schtasks` that create the logon task. `/TR` is one argument: a quoted program path, then its arguments.
pub fn schtasks_create(name: &str, exe: &Path, dir: &Path) -> Vec<String> {
    let run = format!("\"{}\" --host --data-dir \"{}\" --resident", exe.to_string_lossy(), dir.to_string_lossy());
    ["/Create", "/TN", name, "/TR", &run, "/SC", "ONLOGON", "/RL", "LIMITED", "/F"].iter().map(|s| s.to_string()).collect()
}

fn plist_path(home: &Path) -> PathBuf {
    home.join("Library/LaunchAgents").join(format!("{LABEL}.plist"))
}

fn unit_path(home: &Path) -> PathBuf {
    home.join(".config/systemd/user").join(UNIT)
}

/// Writes the entry file of macOS (`mac`) or Linux. Separate from the OS commands, so tests can run it anywhere.
fn write_entry(home: &Path, mac: bool, exe: &Path, dir: &Path) -> Result<PathBuf, String> {
    let (path, text) = if mac { (plist_path(home), plist(LABEL, exe, dir)) } else { (unit_path(home), unit(exe, dir)) };
    std::fs::create_dir_all(path.parent().unwrap()).map_err(|e| e.to_string())?;
    std::fs::write(&path, text).map_err(|e| e.to_string())?;
    Ok(path)
}

/// Removes the entry file; one that is not there is not an error.
fn remove_entry(home: &Path, mac: bool) -> Result<(), String> {
    match std::fs::remove_file(if mac { plist_path(home) } else { unit_path(home) }) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

fn home() -> Result<PathBuf, String> {
    std::env::var_os("HOME").map(PathBuf::from).ok_or_else(|| "no home folder".to_string())
}

fn run(program: &str, args: &[String]) -> Result<(), String> {
    let out = Command::new(program).args(args).output().map_err(|e| format!("{program}: {e}"))?;
    if out.status.success() {
        return Ok(());
    }
    let say = String::from_utf8_lossy(if out.stderr.is_empty() { &out.stdout } else { &out.stderr }).trim().to_string();
    Err(format!("{program}: {}", if say.is_empty() { out.status.to_string() } else { say }))
}

/// Registers the host to start at login, or updates the entry (the app moved or was updated).
pub fn enable(exe: &Path, dir: &Path) -> Result<(), String> {
    if cfg!(windows) {
        return run("schtasks", &schtasks_create(TASK, exe, dir));
    }
    let mac = cfg!(target_os = "macos");
    write_entry(&home()?, mac, exe, dir)?;
    if mac {
        return Ok(());
    }
    run("systemctl", &["--user".into(), "enable".into(), UNIT.into()])
}

/// Removes the registration. Not being registered is not an error.
pub fn disable() -> Result<(), String> {
    if cfg!(windows) {
        return if enabled() { run("schtasks", &["/Delete".into(), "/TN".into(), TASK.into(), "/F".into()]) } else { Ok(()) };
    }
    let mac = cfg!(target_os = "macos");
    let home = home()?;
    if !mac && unit_path(&home).exists() {
        // best effort: a machine with no systemd has nothing to disable, and the unit file goes either way
        let _ = run("systemctl", &["--user".into(), "disable".into(), UNIT.into()]);
    }
    remove_entry(&home, mac)
}

pub fn enabled() -> bool {
    if cfg!(windows) {
        return run("schtasks", &["/Query".into(), "/TN".into(), TASK.into()]).is_ok();
    }
    home().map(|h| if cfg!(target_os = "macos") { plist_path(&h) } else { unit_path(&h) }.exists()).unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_home(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("ik-auto-{name}-{}", std::process::id() % 100000));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn the_launch_agent_runs_the_resident_host_at_login_and_escapes_what_xml_would_break() {
        let p = plist("com.iketerm.host", Path::new("/Apps/Ike & Term/iketerm"), Path::new("/Users/a<b>/.iketerm"));
        for part in ["<string>com.iketerm.host</string>", "<string>/Apps/Ike &amp; Term/iketerm</string>", "<string>--host</string>", "<string>--data-dir</string>", "<string>/Users/a&lt;b&gt;/.iketerm</string>", "<string>--resident</string>", "<key>RunAtLoad</key>\n  <true/>"] {
            assert!(p.contains(part), "{part} in {p}");
        }
        assert!(!p.contains("KeepAlive"), "a host that was shut down stays down until the next login");
    }

    #[test]
    fn the_systemd_unit_quotes_a_path_with_spaces_and_doubles_the_percent() {
        let u = unit(Path::new("/opt/Ike Term/iketerm"), Path::new("/home/a/100%/.iketerm"));
        assert!(u.contains("ExecStart=\"/opt/Ike Term/iketerm\" --host --data-dir \"/home/a/100%%/.iketerm\" --resident\n"), "{u}");
        assert!(u.contains("WantedBy=default.target"));
    }

    #[test]
    fn the_windows_task_runs_at_logon_as_a_limited_user_and_the_program_is_one_quoted_argument() {
        let a = schtasks_create("ikeTerm Host", Path::new(r"C:\Program Files\ikeTerm\iketerm.exe"), Path::new(r"C:\Users\a b\.iketerm"));
        assert_eq!(a[..4], ["/Create", "/TN", "ikeTerm Host", "/TR"]);
        assert_eq!(a[4], r#""C:\Program Files\ikeTerm\iketerm.exe" --host --data-dir "C:\Users\a b\.iketerm" --resident"#);
        assert_eq!(a[5..], ["/SC", "ONLOGON", "/RL", "LIMITED", "/F"]);
    }

    #[test]
    fn the_entry_file_is_written_where_the_os_looks_and_removed_again_and_removing_twice_is_fine() {
        for mac in [true, false] {
            let h = temp_home(if mac { "mac" } else { "lin" });
            let path = write_entry(&h, mac, Path::new("/x/iketerm"), Path::new("/d")).unwrap();
            assert!(path.starts_with(&h) && path.is_file());
            assert!(path.to_string_lossy().contains(if mac { "Library/LaunchAgents" } else { ".config/systemd/user" }));
            assert!(std::fs::read_to_string(&path).unwrap().contains("--resident"));
            // written again (the app moved): replaced, not appended
            write_entry(&h, mac, Path::new("/y/iketerm"), Path::new("/d")).unwrap();
            let text = std::fs::read_to_string(&path).unwrap();
            assert!(text.contains("/y/iketerm") && !text.contains("/x/iketerm"));
            remove_entry(&h, mac).unwrap();
            assert!(!path.exists());
            remove_entry(&h, mac).unwrap();
            let _ = std::fs::remove_dir_all(&h);
        }
    }

    /// Registers and unregisters for real on this machine (the Dev names): `cargo test real_registration -- --ignored --nocapture`.
    #[test]
    #[ignore = "changes the login items of the machine it runs on"]
    fn real_registration_round_trip() {
        let (exe, dir) = (std::env::current_exe().unwrap(), std::env::temp_dir().join("ik-auto-real"));
        let _ = disable();
        assert!(!enabled());
        enable(&exe, &dir).unwrap();
        assert!(enabled());
        enable(&exe, &dir).unwrap(); // again: updated in place
        if cfg!(target_os = "macos") {
            let file = plist_path(&home().unwrap());
            let lint = Command::new("plutil").arg("-lint").arg(&file).output().unwrap();
            assert!(lint.status.success(), "{}", String::from_utf8_lossy(&lint.stdout));
            println!("{}", std::fs::read_to_string(&file).unwrap());
        }
        disable().unwrap();
        assert!(!enabled());
        disable().unwrap(); // twice is fine
    }

    #[test]
    fn a_debug_build_has_names_of_its_own() {
        // tests build with debug assertions, like the Dev app
        assert!(LABEL.ends_with(".dev") && UNIT.contains("-dev") && TASK.contains("dev"));
    }
}
