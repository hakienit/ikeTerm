//! Starts the host when the user logs in (IKE-100): `<exe> --host --data-dir <dir> --resident`, registered at the user level, no admin.
//! macOS: a LaunchAgent plist. Linux: a systemd user unit. Windows: a value in the user's Run key (a Task Scheduler logon task needs admin rights). Debug builds (the Dev app) get names of
//! their own, so they never replace the release app's entry. It takes effect at the next login; the host that runs now is left alone.
use std::path::{Path, PathBuf};
use std::process::Command;

const DEV: bool = cfg!(debug_assertions);
const LABEL: &str = if DEV { "com.iketerm.host.dev" } else { "com.iketerm.host" };
const UNIT: &str = if DEV { "iketerm-host-dev.service" } else { "iketerm-host.service" };
/// The name of the value in the user's Run key.
const RUN_NAME: &str = if DEV { "ikeTerm Host (dev)" } else { "ikeTerm Host" };
const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";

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
    let q = |p: &Path| format!("\"{}\"", p.to_string_lossy().replace('\\', "\\\\").replace('"', "\\\"").replace('%', "%%").replace('$', "$$"));
    format!("[Unit]\nDescription=ikeTerm host (keeps terminals running when the app is closed)\n\n[Service]\nExecStart={} --host --data-dir {} --resident\n\n[Install]\nWantedBy=default.target\n", q(exe), q(dir))
}

/// The arguments of `reg` that set the Run value. Its data is one command line: a quoted program path, then the arguments. HKCU is the
/// user's own part of the registry: no admin rights.
pub fn run_key_add(name: &str, exe: &Path, dir: &Path) -> Vec<String> {
    let line = format!("\"{}\" --host --data-dir \"{}\" --resident", exe.to_string_lossy(), dir.to_string_lossy());
    ["add", RUN_KEY, "/v", name, "/t", "REG_SZ", "/d", &line, "/f"].iter().map(|s| s.to_string()).collect()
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
    let mut cmd = Command::new(program);
    cmd.args(args);
    // No console window flashes on Windows: this runs on every app start and every Settings save.
    crate::platform::hide_window(&mut cmd);
    let out = cmd.output().map_err(|e| format!("{program}: {e}"))?;
    if out.status.success() {
        return Ok(());
    }
    let say = String::from_utf8_lossy(if out.stderr.is_empty() { &out.stdout } else { &out.stderr }).trim().to_string();
    Err(format!("{program}: {}", if say.is_empty() { out.status.to_string() } else { say }))
}

/// Registers the host to start at login, or updates the entry (the app moved or was updated).
pub fn enable(exe: &Path, dir: &Path) -> Result<(), String> {
    if cfg!(windows) {
        return run("reg", &run_key_add(RUN_NAME, exe, dir));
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
        return if enabled() { run("reg", &["delete".into(), RUN_KEY.into(), "/v".into(), RUN_NAME.into(), "/f".into()]) } else { Ok(()) };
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
        return run("reg", &["query".into(), RUN_KEY.into(), "/v".into(), RUN_NAME.into()]).is_ok();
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
        // systemd expands $VAR in a command line: a dollar in a path is written twice
        let d = unit(Path::new("/opt/a$b/iketerm"), Path::new("/home/a/.iketerm"));
        assert!(d.contains("\"/opt/a$$b/iketerm\""), "{d}");
    }

    #[test]
    fn the_windows_run_value_is_one_quoted_command_line_in_the_users_own_key() {
        let a = run_key_add("ikeTerm Host", Path::new(r"C:\Program Files\ikeTerm\iketerm.exe"), Path::new(r"C:\Users\a b\.iketerm"));
        assert_eq!(a[..4], ["add", RUN_KEY, "/v", "ikeTerm Host"]);
        assert!(RUN_KEY.starts_with("HKCU\\"), "the user's key: no admin rights");
        assert_eq!(a[4..6], ["/t", "REG_SZ"]);
        assert_eq!(a[7], r#""C:\Program Files\ikeTerm\iketerm.exe" --host --data-dir "C:\Users\a b\.iketerm" --resident"#);
        assert_eq!(a[8], "/f");
    }

    /// Windows, for real and with no admin rights (HKCU): the value is set, found, read back whole, replaced and removed. A value of its own
    /// name, so a runner or a developer's real entry is not touched.
    #[cfg(windows)]
    #[test]
    fn the_windows_run_value_is_really_set_read_back_and_removed() {
        let name = format!("ikeTerm Host test {}", std::process::id());
        let (exe, dir) = (Path::new(r"C:\Program Files\ikeTerm\iketerm.exe"), Path::new(r"C:\Users\a b\.iketerm"));
        let query = || Command::new("reg").args(["query", RUN_KEY, "/v", &name]).output().unwrap();
        run("reg", &run_key_add(&name, exe, dir)).unwrap();
        let out = String::from_utf8_lossy(&query().stdout).to_string();
        assert!(out.contains(r#""C:\Program Files\ikeTerm\iketerm.exe" --host --data-dir "C:\Users\a b\.iketerm" --resident"#), "{out}");
        run("reg", &run_key_add(&name, Path::new(r"C:\x\iketerm.exe"), dir)).unwrap(); // again: replaced
        let out = String::from_utf8_lossy(&query().stdout).to_string();
        assert!(out.contains(r"C:\x\iketerm.exe") && !out.contains("Program Files"), "{out}");
        run("reg", &["delete".into(), RUN_KEY.into(), "/v".into(), name.clone(), "/f".into()]).unwrap();
        assert!(!query().status.success(), "gone");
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
        assert!(LABEL.ends_with(".dev") && UNIT.contains("-dev") && RUN_NAME.contains("dev"));
    }
}
